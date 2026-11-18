'use strict';
// Embedding demo: six host pages that pull their content from Websidian.
//
//   npm run demo:embed      →  host pages  http://127.0.0.1:8094/
//                              Websidian   http://127.0.0.1:8093/   (demo/websidian.config.json)
//
// The host pages are served from a different origin (another port) on purpose: that is how a real site
// embeds a vault, and it exercises the CORS allowlist in the demo config (`embed.origins`).
// Set WEBSIDIAN_EMBED_ONLY=1 to serve the host pages without starting Websidian (it runs elsewhere).
const http = require('http');
const fs = require('fs');
const path = require('path');

const HOST_PORT = Number(process.env.EMBED_DEMO_PORT || process.env.PORT || 8094);
const ROOT = __dirname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

if (!process.env.WEBSIDIAN_EMBED_ONLY) {
  process.env.WEBSIDIAN_CONFIG = path.join(__dirname, '..', 'websidian.config.json');
  delete process.env.PORT;   // PORT is for the host pages; Websidian keeps the port in its config (8093)
  require('../../src/server.js');
}

http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, path.normalize(p).replace(/^([/\\])+/, ''));
  if (!file.startsWith(ROOT) || path.basename(file) === 'serve.js') { res.writeHead(404).end('not found'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}).listen(HOST_PORT, '127.0.0.1', () => console.log(`embed demo host pages on http://127.0.0.1:${HOST_PORT}/`));
