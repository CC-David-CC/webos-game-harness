import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';

const root = await realpath(import.meta.dirname);
const rootFiles = new Set(['index.html', 'style.css', 'host.js']);
const contentTypes = new Map([
  ['.html', 'text/html; charset=UTF-8'], ['.js', 'text/javascript; charset=UTF-8'],
  ['.mjs', 'text/javascript; charset=UTF-8'], ['.css', 'text/css; charset=UTF-8'],
  ['.json', 'application/json'], ['.png', 'image/png'], ['.svg', 'image/svg+xml'],
  ['.wasm', 'application/wasm'],
]);

export async function startPreview(port = 9876) {
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      const url = new URL(request.url, 'http://127.0.0.1');
      const name = decodeURIComponent(url.pathname).slice(1) || 'index.html';
      if (!rootFiles.has(name) && !/^dist\/(?:[\w.@+-]+\/)*[\w.@+-]+$/.test(name)) throw Error('Unknown asset');
      const file = await realpath(path.resolve(root, name));
      if (rootFiles.has(name) ? file !== path.join(root, name) : !file.startsWith(path.join(root, 'dist') + path.sep)) {
        throw Error('Unknown asset');
      }
      const data = await readFile(file);
      response.writeHead(200, {'Content-Type': contentTypes.get(path.extname(file)) ?? 'application/octet-stream',
        'Cache-Control': 'no-cache', 'Content-Length': data.byteLength, 'X-Content-Type-Options': 'nosniff'});
      response.end(request.method === 'HEAD' ? undefined : data);
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    }
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 9876);
  const { origin } = await startPreview(port);
  console.log(`WebOS Game Harness at ${origin}/`);
}
