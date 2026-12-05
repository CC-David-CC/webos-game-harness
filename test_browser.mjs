import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

import { GAMES } from './games.mjs';
import { startPreview } from './serve.mjs';

const selection = process.argv.slice(2);
const games = selection.length && selection[0] !== 'all' ? selection : GAMES;
for (const id of games) if (!GAMES.includes(id)) throw Error(`Unknown game: ${id}`);
if (!process.env.CHROME_BIN) throw Error('Set CHROME_BIN to the Chromium executable.');

const out = path.resolve(process.env.WEBOS_TEST_OUTPUT ?? 'browser-results');
await mkdir(out, { recursive: true });
const { server, origin } = await startPreview(0);
const rows = [];
const tiers = {
  phone: { width: 520, height: 930, hasTouch: true, isMobile: false },
  desktop: { width: 1320, height: 1000 },
  '4k': { width: 3840, height: 2160 },
};
const expectedFrames = { phone: [390,780], desktop: [960,640], '4k': [1440,900] };
let browser;
try {
  const angle = process.env.CHROME_ANGLE ?? 'swiftshader';
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_BIN,
    headless: process.env.CHROME_HEADFUL !== '1',
    args: ['--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--use-angle=' + angle,
      '--disk-cache-size=33554432', ...(angle === 'swiftshader' ? [] : ['--use-gl=angle'])],
  });
  for (const game of games) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && !message.location().url?.endsWith('/favicon.ico')) errors.push(message.text()); });
    page.on('response', response => {
      if (response.status() >= 400 && !new URL(response.url()).pathname.endsWith('/favicon.ico')) {
        errors.push(`HTTP ${response.status()} ${new URL(response.url()).pathname}`);
      }
    });
    const row = {game, tiers: {}, errors};
    try {
      await page.setViewport(tiers.desktop);
      await page.goto(`${origin}/?game=${game}`, {waitUntil: 'domcontentloaded'});
      await page.waitForFunction(id => document.querySelector('#game-select')?.value === id &&
         document.querySelector('#mount-host')?.dataset.state === 'mounted', {timeout: 25000}, game);
      if (game === 'robot-workbench') {
        const joint = '::-p-xpath(//label[contains(., "base_to_link1")]/input)';
        await page.waitForSelector(joint);
        const view = await page.waitForSelector('.robotbench canvas', {timeout: 10000});
        row.browser = await browser.version();
        row.renderer = await view.evaluate(canvas => {
          const gl = canvas.getContext('webgl2');
          const info = gl.getExtension('WEBGL_debug_renderer_info');
          return gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
        });
        const before = await view.screenshot();
        await page.$eval(joint, input => {
          input.value = String(Number(input.max) + 100);
          input.dispatchEvent(new Event('change', {bubbles: true}));
        });
        row.joint = await page.$eval(joint, input => ({value: Number(input.value), limit: Number(input.max)}));
        if (Math.abs(row.joint.value - row.joint.limit) > 1e-8) throw Error('Robot joint did not clamp.');
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        if (Buffer.from(before).equals(Buffer.from(await view.screenshot()))) {
          throw Error('Robot geometry did not move.');
        }
      }
      for (const [tier, size] of Object.entries(tiers)) {
        await page.setViewport(size);
        await page.click(`#tier-${tier}`);
        await page.waitForFunction(() => {
          const host = document.querySelector('#mount-host');
          return [...host.querySelectorAll('button, input, canvas, [tabindex]')].some(el => {
            const bounds = el.getBoundingClientRect();
            return bounds.width > 2 && bounds.height > 2;
          });
        }, {timeout: 15000});
        await page.waitForFunction(([width,height]) => {
          const rect = document.querySelector('#stage-viewport').getBoundingClientRect();
          return Math.abs(rect.width-width)<1 && Math.abs(rect.height-height)<1;
        }, {timeout:10000}, expectedFrames[tier]);
        const stage = await page.$('#stage-viewport');
        row.tiers[tier] = await stage.boundingBox();
        await stage.screenshot({path: path.join(out, `${game}-${tier}.png`)});
      }
      await page.click('#btn-unmount');
      await page.waitForFunction(() => document.querySelector('#mount-host').dataset.state === 'closed'
        && !document.querySelector('#mount-host').firstElementChild);
      row.status = errors.length ? 'fail' : 'pass';
    } catch (error) {
      row.status = 'fail';
      errors.push(error.message);
    } finally {
      await page.close();
    }
    rows.push(row);
    console.log(`${row.status.toUpperCase()} ${game}${errors.length ? '  ' + errors.join(' | ') : ''}`);
    await writeFile(path.join(out, 'summary.json'), JSON.stringify(rows, null, 2) + '\n');
  }
} finally {
  await browser?.close();
  server.close();
}
if (rows.some(row => row.status === 'fail')) process.exitCode = 1;
