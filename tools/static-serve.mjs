// static-serve.mjs — minimal static file server for the roster harness
// (Chrome blocks ES modules over file://; the Art Critic's frames need a
// real http origin). Usage: node tools/static-serve.mjs [port]
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { dirname, resolve, join, extname, sep } from 'path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = parseInt(process.argv[2] || '8321', 10);
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.png': 'image/png', '.json': 'application/json',
};
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const p = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (p !== root && !p.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
    const data = await readFile(p);
    res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
}).listen(port, '127.0.0.1', () => console.log(`serving on http://127.0.0.1:${port}`));
