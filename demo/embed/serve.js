'use strict';
// Embedding demo: host pages that pull their content from Websidian.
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

// /guides/… : the RumailaHub mockup with server-side rendering (integrations/ssr). Each guide has a real URL
// with its text, title and SEO tags in the HTML, as a search engine sees it. rumailahub.html stays the
// script-only version; this route serves the same page with path routing instead of #/ links.
const { middleware: websidianSsr } = require('../../integrations/ssr/websidian-ssr.cjs');
const guidesTemplate = () => fs.readFileSync(path.join(ROOT, 'rumailahub.html'), 'utf8')
  .replace('<websidian-vault id="guides"', '<websidian-vault id="guides" routing="path" route-base="/guides/"')
  .replace(/href="#\//g, 'href="/guides/')
  .replace('src="switcher.js"', 'src="/switcher.js"');
const guides = websidianSsr({
  src: 'http://127.0.0.1:8093/rumaila/',
  base: '/guides/',
  template: () => guidesTemplate(),
  // The host fills its own hero and picks its layout from the page, as its script does after load.
  transform: (html, page) => {
    // Same rule as the page's script: home and folder pages show cards, a guide shows the article.
    const reading = page.status !== 200 || (page.path !== '' && !page.path.endsWith('/') && page.kind !== 'section');
    return html
      .replace('<body>', `<body${reading ? ' class="reading"' : ''}>`)
      .replace(/(<h1 id="heroTitle">)[\s\S]*?(<\/h1>)/, `$1${page.path === '' ? 'Guides' : escapeText(page.title)}$2`)
      .replace(/(<p id="heroText">)[\s\S]*?(<\/p>)/, `$1${escapeText((page.data && page.data.description) || '')}$2`);
  },
});
function escapeText(s) { return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

// /companies/, /tender, /workspace: company profiles and page parts that follow the site's own sign-in.
const hub = require('./hub/server');

http.createServer((req, res) => hub(req, res, () => {
  if (/^\/guides(\/|$)/.test(req.url)) return guides(req, res, () => { res.writeHead(404).end('not found'); });
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, path.normalize(p).replace(/^([/\\])+/, ''));
  if (!file.startsWith(ROOT) || /(^|[\\/])(serve|server)\.js$/.test(file) || (/[\\/]hub[\\/]/.test(file) && !/\.css$/.test(file))) { res.writeHead(404).end('not found'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
})).listen(HOST_PORT, '127.0.0.1', () => console.log(`embed demo host pages on http://127.0.0.1:${HOST_PORT}/`));
