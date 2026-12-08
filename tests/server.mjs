// Static server for the Playwright tests: the project root (one level up) on the given port.
// Python's http.server was used before; it queues only 5 connections, and from macOS 27 on the rest are
// reset, so pages came up without their scripts and tests failed at random.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};

const server = createServer(async (req, res) => {
  const notFound = () => res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  try {
    let file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return notFound();
    let info = await stat(file);
    if (info.isDirectory()) info = await stat((file = path.join(file, 'index.html')));
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch {
    notFound();
  }
});
server.listen({ port: Number(process.argv[2] || 4317), backlog: 1024 });
