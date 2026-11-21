import esbuild from 'esbuild';
import path from 'node:path';
import fs from 'node:fs';

const harnessDir = import.meta.dirname;
const root = path.resolve(process.env.WEBOS_ROOT ?? path.join(harnessDir, '../WebOS'));
const appsDir = path.join(root, 'apps');
const outDir = path.join(harnessDir, 'dist');

if (!fs.existsSync(outDir)) {
  fs.mkdirSync(outDir, { recursive: true });
}

import { GAMES } from './games.mjs';

const nodePaths = [path.join(harnessDir, 'node_modules')];

// Custom resolver plugin
const resolverPlugin = {
  name: 'harness-resolver',
  setup(build) {
    // Resolve @webos/learning-game-core
    build.onResolve({ filter: /^@webos\/learning-game-core(?:\/(core|experience|odds))?$/ }, args => {
      const entry = args.path.split('/')[2] ?? 'core';
      return { path: path.join(root, 'libraries/learning-game-core', entry + '.mjs') };
    });

  },
};

export async function bundleGame(gameName) {
  const gDir = path.join(appsDir, gameName);
  let entry = path.join(gDir, 'index.mjs');
  if (!fs.existsSync(entry)) {
    entry = path.join(gDir, 'src/mount.ts');
  }

  const gameOutput = path.join(outDir, gameName);
  const outfile = path.join(gameOutput, 'index.mjs');
  console.log(`Bundling ${gameName} from ${entry}...`);
  const t0 = performance.now();
  let manifest = {};
  try { manifest = JSON.parse(await fs.promises.readFile(path.join(gDir, 'app.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }

  for (const asset of manifest.assets ?? []) {
    if (!/^(?:[\w.@+-]+\/)*[\w.@+-]+$/.test(asset) || asset.split('/').some(part => ['.', '..'].includes(part))) {
      throw Error(`Invalid asset in ${gameName}: ${asset}`);
    }
    const source = asset.startsWith('node_modules/') ?
      path.join(harnessDir, asset) : path.join(gDir, asset);
    const output = path.join(gameOutput, asset);
    await fs.promises.mkdir(path.dirname(output), {recursive: true});
    await fs.promises.copyFile(source, output);
  }
  for (const [worker, file] of Object.entries(manifest.workers ?? {})) {
    if (!/^[a-z0-9-]+$/.test(worker) || !/^src\/[\w./-]+$/.test(file) || file.split('/').includes('..')) {
      throw Error(`Invalid worker in ${gameName}: ${worker}`);
    }
    await esbuild.build({
      entryPoints: [path.join(gDir, file)], bundle: true, platform: 'browser',
      format: 'esm', target: 'es2022', nodePaths,
      outfile: path.join(gameOutput, 'workers', worker + '.mjs'),
    });
  }
  await esbuild.build({
    entryPoints: {index: entry},
    bundle: true,
    splitting: true,
    format: 'esm',
    outdir: gameOutput,
    outExtension: {'.js': '.mjs'},
    chunkNames: 'chunks/[name]-[hash]',
    loader: {'.svg': 'file', '.png': 'file', '.woff2': 'file', '.woff': 'file'},
    nodePaths,
    plugins: [resolverPlugin],
    target: 'es2022',
    sourcemap: false,
    legalComments: 'eof',
    minify: false,
    logLevel: 'warning',
  });
  await fs.promises.writeFile(path.join(gameOutput, 'index.css'), '', { flag: 'ax' })
    .catch(error => { if (error.code !== 'EEXIST') throw error; });
  const t1 = performance.now();
  console.log(`✓ ${gameName} bundled in ${(t1 - t0).toFixed(0)}ms (${(fs.statSync(outfile).size / 1024).toFixed(1)} KB)`);
}

async function main() {
  const target = process.argv[2];
  if (target && target !== 'all') {
    if (!GAMES.includes(target)) throw Error(`Unknown game: ${target}`);
    await bundleGame(target);
    return;
  }

  console.log(`Starting bundling for all ${GAMES.length} games...`);
  const success = [];
  const failed = [];

  for (const game of GAMES) {
    try {
      await bundleGame(game);
      success.push(game);
    } catch (err) {
      console.error(`✗ ${game} failed:`, err.message);
      failed.push({ game, error: err.message });
    }
  }

  console.log(`\nBundle Summary: ${success.length} succeeded, ${failed.length} failed.`);
  if (failed.length > 0) {
    console.log('Failed games:', failed.map(f => f.game).join(', '));
    process.exitCode = 1;
  }
}

if (process.argv[1] && process.argv[1].endsWith('build.mjs')) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
