// serve.mjs — the dev static server for the capture harnesses (the
// roster/pursuit/verbs179/profile11 pattern). file:// blocks ES modules,
// so the repo is served over http://127.0.0.1:8123.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    let p = normalize(join(root, url.pathname));
    if (!p.startsWith(root)) { res.writeHead(403); res.end(); return; }
    if (url.pathname === '/') p = join(root, 'index.html');
    const body = await readFile(p);
    res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}).listen(8123, '127.0.0.1', () => console.log('serving on http://127.0.0.1:8123'));
