'use strict';
// The helper on other people's sites (integrations/ssr/websidian-ssr.cjs): templates written in every way HTML
// allows, odd addresses, wrong settings, outages, and both module systems. Each case was found by a review on
// 2026-11-29. The server here is a small stand-in for Websidian, so it can also fail on demand.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const http = require('http');
const zlib = require('zlib');
const path = require('path');
const { execFileSync } = require('child_process');
const FILE = path.join(__dirname, '..', 'integrations', 'ssr', 'websidian-ssr.cjs');
const ssr = require(FILE);
const { prerender, fill, fillParts, middleware, connect, _cache, _fillTemplate } = ssr;

const page = (over = {}) => ({
  v: 1, status: 200, path: 'Guide/Permit', kind: 'note', title: 'Permit', description: 'About permits', lang: 'ar', dir: 'rtl', site: 'Docs', url: 'https://www.example.com/guides/Guide/Permit',
  head: '<link rel="canonical" href="https://www.example.com/guides/Guide/Permit">\n<meta name="description" content="About permits">\n<meta property="og:title" content="Permit">\n<meta name="twitter:card" content="summary">',
  body: '<article class="wsd-doc markdown-body" data-wsd-ssr data-path="Guide/Permit"><h1>Permit</h1><p>THE ARTICLE</p></article><script type="application/json" data-wsd-page data-wsd-key="Guide/Permit">{}</script>',
  data: { sector: 'Lifting' }, crumbs: [{ title: 'Docs', path: '', url: 'https://www.example.com/guides/' }, { title: 'Guide', path: 'Guide/', url: 'https://www.example.com/guides/Guide/' }],
  cards: [], headings: [], backlinks: [], prev: null, next: null, translations: [], ...over,
});

let server, base, mode, hits, delay;
before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); hits.push(req.url);
    const send = (status, body, type = 'application/json') => setTimeout(() => { if (!res.destroyed) { res.writeHead(status, { 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); } }, delay);
    if (mode === 'hang') return;
    if (mode === 'error') return send(500, { error: 'broken' });
    if (mode === 'setup') return send(404, { error: 'Set embed.publicBase for this site' });
    if (u.pathname.endsWith('sitemap.xml')) return send(200, '<urlset/>', 'application/xml');
    const p = u.searchParams.get('path') || '';
    const known = { '': 'Home', 'Guide/Permit': 'Permit', 'Guide/Node.js': 'Node.js', '_Internal/Memo': 'Memo', 'Glossary': 'Glossary', 'أدلة/تصريح': 'تصريح' };
    if (p === 'Permit') return send(200, page());
    if (!(p in known)) return send(200, page({ status: 404, path: p, head: '<meta name="robots" content="noindex">', body: '<article data-wsd-ssr>Not found</article><script type="application/json" data-wsd-page data-wsd-key="x" data-wsd-status="404">{}</script>' }));
    const h1 = u.searchParams.get('hideTitle') === '1' ? '' : `<h1>${known[p]}</h1>`;
    send(200, page({ path: p, title: known[p], body: `<article class="wsd-doc" data-wsd-ssr>${h1}<p>TEXT OF ${known[p]}</p></article><script type="application/json" data-wsd-page data-wsd-key="${p}">{}</script>` }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/docs/`;
});
after(() => { server.closeAllConnections(); server.close(); });
let logged; const realError = console.error;
beforeEach(() => { mode = 'ok'; hits = []; delay = 0; _cache.clear(); logged = []; console.error = (...a) => logged.push(a.join(' ')); });
after(() => { console.error = realError; });

const TPL = '<!doctype html><html lang="en"><head><title>T</title></head><body><websidian-vault id="v"></websidian-vault></body></html>';
// Runs a middleware as node:http, Express or Connect would; resolves to what the host sees.
function run(mw, url, { method = 'GET', headers = {}, req = {} } = {}) {
  return new Promise(resolve => {
    const h = {};
    const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, getHeader: k => h[k.toLowerCase()], on() {}, end: body => resolve({ status: res.statusCode, headers: h, body: String(body || '') }), headersSent: false };
    if (req.vary) h.vary = req.vary;
    Promise.resolve(mw({ method, url, headers, socket: {}, ...req }, res, e => resolve({ next: true, error: e, headers: h }))).catch(e => resolve({ threw: e }));
  });
}

test('templates: ">" and other text in attributes, quotes, entities, capitals, line breaks', () => {
  const t = (vault, rest = '') => fill(`<html><head><title>T</title></head><body>${vault}${rest}</body></html>`, page());
  assert.match(t('<websidian-vault set-title="{title} > Docs"></websidian-vault>'), /<title>Permit &gt; Docs<\/title>[\s\S]*set-title="\{title\} > Docs" class="wsd wsd-vault"><article/);
  assert.match(t('<websidian-vault></websidian-vault>', '<websidian-breadcrumbs separator=">"></websidian-breadcrumbs>'), /<websidian-breadcrumbs separator=">" class="wsd wsd-part"><nav[\s\S]*<span class="wsd-sep">&gt;<\/span>/);
  assert.match(t('<websidian-vault set-title="{title} &middot; Q&amp;A &#8250; &#x2014;"></websidian-vault>'), /<title>Permit · Q&amp;A › —<\/title>/);
  assert.match(t("<websidian-vault class='tall box'></websidian-vault>"), /<websidian-vault class="tall box wsd wsd-vault">/);
  assert.match(t('<websidian-vault class=tall id=v></websidian-vault>'), /class="tall wsd wsd-vault" id=v>/);
  assert.match(t('<WEBSIDIAN-VAULT\n  ID="v"\n  class="a"\n></WEBSIDIAN-VAULT >', '<websidian-field\nfor="v"\nname="sector"></websidian-field>'), /THE ARTICLE[\s\S]*>Lifting<\/websidian-field>/);
  assert.match(t('<websidian-vault theme="nord"></websidian-vault>'), /theme="nord" class="wsd wsd-vault" data-wsd-theme="nord">/);
  assert.doesNotMatch(t('<websidian-vault theme="nord" data-wsd-theme="host"></websidian-vault>'), /data-wsd-theme="nord"/);
});

test('templates: comments, scripts, text areas and <template> are not the page', () => {
  const decoys = '<!-- <websidian-vault></websidian-vault> --><script>var s = "<websidian-vault></websidian-vault>";</script><textarea><websidian-vault></websidian-vault></textarea><template><websidian-vault></websidian-vault></template>';
  const html = fill(`<html><head></head><body>${decoys}<websidian-vault id="real"></websidian-vault></body></html>`, page());
  assert.ok(html.includes(decoys), 'left exactly as they were');
  assert.match(html, /<websidian-vault id="real" class="wsd wsd-vault"><article/);
  assert.equal(html.split('THE ARTICLE').length, 2);
  assert.throws(() => fill('<html><!-- <websidian-vault></websidian-vault> --></html>', page()), /no <websidian-vault>/);
  // What a note says is never read as part of the template.
  const nasty = fill('<html><head><title>T</title></head><body><websidian-vault></websidian-vault><websidian-field name="sector"></websidian-field></body></html>',
    page({ body: '<article data-wsd-ssr></head><title>X</title><websidian-field name="title"></websidian-field> $& $1</article><script type="application/json" data-wsd-page>{}</script>' }));
  assert.match(nasty, /<websidian-field name="title"><\/websidian-field> \$& \$1<\/article>/);
  assert.equal((nasty.match(/rel="canonical"/g) || []).length, 1);
});

test('head: tags are replaced however they are written, added when missing, and the host\'s own stay', () => {
  const h = fill(`<html class="x" lang=en><head><meta content="old" name=description><link href="/old" rel=canonical><meta property='og:title' content='Old'><meta property="og:image" content="/keep.png"><meta name="viewport" content="w"><meta name="robots" content="nofollow"><title data-rh="true">Old</title></head><body><websidian-vault set-title="{title}"></websidian-vault></body></html>`, page());
  assert.equal((h.match(/name="?description/g) || []).length, 1); assert.doesNotMatch(h, /old|Old/);
  assert.equal((h.match(/canonical/g) || []).length, 1); assert.equal((h.match(/og:title/g) || []).length, 1);
  assert.match(h, /keep\.png/); assert.match(h, /viewport/); assert.match(h, /nofollow/);
  assert.match(h, /<title>Permit<\/title>/);
  assert.match(h, /<html class="x" lang="ar" dir="rtl">/);
  // </head>, <head> and <title> may be left out.
  for (const t of ['<!doctype html><meta charset=utf-8><body><p>x</p><websidian-vault set-title="{title}"></websidian-vault>', '<!doctype html><html><meta charset=utf-8><script>if (a < b) {}</script><main><websidian-vault set-title="{title}"></websidian-vault></main>']) {
    const out = fill(t, page());
    const canonical = out.indexOf('rel="canonical"'), title = out.indexOf('<title>Permit</title>');
    assert.ok(canonical > 0 && title > 0 && canonical < out.search(/<body|<main/) && title < out.search(/<body|<main/), out.slice(0, 300));
  }
});

test('head: a page that must not be indexed says so in the response too', async () => {
  const mw = middleware({ src: base, base: '/guides/', template: '<websidian-vault></websidian-vault>' });
  assert.equal((await run(mw, '/guides/nope')).headers['x-robots-tag'], 'noindex');
  assert.equal((await run(mw, '/guides/Glossary')).headers['x-robots-tag'], undefined);
});

test('several vaults: each part is filled from its own, a note only from the vault it names', async () => {
  const get = p => prerender({ src: base, path: p });
  const opts = { page: page(), get, files: async () => [], src: base };
  const note = attrs => fillParts(`<websidian-vault id="a"></websidian-vault><websidian-vault id="b"></websidian-vault><websidian-note ${attrs}></websidian-note>`, { ...opts, id: 'a' });
  assert.match(await note(`src="${base}" path="Glossary"`), /TEXT OF Glossary/);
  assert.match(await note(`src='${base.slice(0, -1)}' path="Glossary"`), /TEXT OF Glossary/);
  assert.match(await note('for="a" path="Glossary"'), /TEXT OF Glossary/);
  for (const other of [`src="${base.replace('/docs/', '/two/')}" path="Glossary"`, 'src="https://elsewhere.example/docs/" path="Glossary"', 'for="b" path="Glossary"', 'path="Glossary"', 'src="http://[" path="Glossary"']) assert.doesNotMatch(await note(other), /TEXT OF/, other);
  const two = '<websidian-vault id="a"></websidian-vault><websidian-vault id="b"></websidian-vault><websidian-field name="title"></websidian-field><websidian-field for="b" name="title"></websidian-field>';
  assert.equal((fill(two, page(), { id: 'b', head: false }).match(/>Permit<\/websidian-field>/g) || []).length, 1, 'without "for" it is the first vault\'s');
  assert.match(fill(two, page(), { id: 'a', head: false }), /<websidian-field name="title" class="wsd wsd-part">Permit/);
});

test('list templates: quotes, ">" and nested templates in the host\'s markup; folders with special names', async () => {
  const asked = [];
  const get = async p => { asked.push(p); return page({ path: p, cards: [{ kind: 'note', title: 'One', path: p + 'One', url: '/x', data: {} }] }); };
  const html = await fillParts('<websidian-vault></websidian-vault><websidian-list folder="Q&amp;A/" hidden><template data-x="a > b"><b title="a > {title}">{title}</b><my-badge>{title}</my-badge></template></websidian-list>', { page: page(), get, files: async () => [], src: base });
  assert.deepEqual(asked, ['Q&A/']);
  assert.match(html, /<websidian-list folder="Q&amp;A\/" class="wsd wsd-part"><template data-x="a > b">[\s\S]*<div class="wsd-list" data-wsd-ssr><b title="a > One">One<\/b><my-badge>One<\/my-badge><\/div>/);
});

test('list templates: a value never becomes code, whatever the template looks like', () => {
  const t = _fillTemplate;
  assert.equal(t("<a onclick=\"a.map(x => go('{title}'))\">x</a>", { title: "');alert(1)//" }), "<a onclick=\"a.map(x => go(''))\">x</a>");
  assert.equal(t('<a {flag} data-{flag}="1" b>x</a>', { flag: 'onmouseover=alert(1)' }), '<a b>x</a>');
  assert.equal(t('<a href="{a}{b}">x</a>', { a: 'java', b: 'script:alert(1)' }), '<a href="">x</a>');
  assert.equal(t('<a href="/p/{a}?q={b}" title=\'{a}\'>x</a>', { a: '"\'><i>', b: 'javascript:x' }), '<a href="/p/&quot;&#39;&gt;&lt;i&gt;?q=" title=\'&quot;&#39;&gt;&lt;i&gt;\'>x</a>');
  assert.equal(t('<img src={logo} alt={t} />', { logo: '/a b.png', t: 'x onerror=alert(1)' }), '<img src="/a b.png" alt="x onerror=alert(1)"/>');
  for (const [tpl, v] of [['<{tag}>x</{tag}>', { tag: 'script' }], ['</{tag}><{tag} src=//evil>', { tag: 'script' }], ['<{a}{b}>', { a: 'scr', b: 'ipt' }], ['<scr{a}>x</scr{a}>', { a: 'ipt' }], ['<s{a} onload={b}>', { a: 'vg', b: 'alert(1)' }]]) assert.doesNotMatch(t(tpl, v), /<\/?(script|svg)/i, tpl);
  assert.equal(t('<{tag}>x</{tag}>', { tag: 'script' }), '&lt;script>x&lt;/script>');
  assert.equal(t('a < b {title}', { title: '<i>' }), 'a &lt; b &lt;i&gt;');
  assert.equal(t('<!-- {title} --><p>{title}</p>', { title: '--><script>' }), '<p>--&gt;&lt;script&gt;</p>');
});

test('one odd value does not stop a page', () => {
  const cards = ['https://[', 'javascript:alert(1)', 5, ['x'], 'foo:");position:fixed', '/a.png'].map((cover, i) => ({ kind: 'note', title: 'C' + i, path: 'c' + i, url: '/c', data: { cover } }));
  const html = fill('<websidian-vault></websidian-vault><websidian-cards follow></websidian-cards>', page({ cards }), { src: base, head: false });
  assert.equal((html.match(/class="wsd-card"/g) || []).length, 6);
  assert.equal((html.match(/<img class="wsd-card-cover"/g) || []).length, 1);
  assert.doesNotMatch(html, /javascript|position:fixed|style=/, 'and no style attributes: a strict Content-Security-Policy refuses them');
});

test('function templates get the page as their vault wants it', async () => {
  const mw = middleware({ src: base, base: '/guides/', template: () => '<websidian-vault hide-title></websidian-vault>' });
  assert.doesNotMatch((await run(mw, '/guides/Glossary')).body, /<h1>/);
});

test('addresses: non-English and unusual bases, notes that look like files, query strings, changed URLs', async () => {
  for (const b of ['/أدلة/', 'أدلة', '/my guides/', 'guides/']) {
    const mw = middleware({ src: base, base: b, template: TPL }), at = new URL('/' + b.replace(/^\//, '').replace(/\/?$/, '/'), 'http://x').pathname;
    assert.equal((await run(mw, at + 'Glossary')).status, 200, b);
    const r = await run(mw, at.slice(0, -1) + '?utm=1');
    assert.deepEqual([r.status, r.headers.location], [301, at + '?utm=1'], b);
  }
  const mw = middleware({ src: base, base: '/guides/', template: TPL });
  assert.match((await run(mw, '/guides/Guide/Node.js')).body, /TEXT OF Node\.js/);
  assert.match((await run(mw, '/guides/_Internal/Memo')).body, /TEXT OF Memo/);
  assert.equal((await run(mw, '/guides/logo.png')).next, true, 'a file of the host is the host\'s');
  assert.equal((await run(mw, '/guides/_embed/page')).next, true);
  assert.equal((await run(mw, '/guides/Permit?utm=1')).headers.location, '/guides/Guide/Permit?utm=1');
  for (const m of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.equal((await run(mw, '/guides/Glossary', { method: m })).next, true, m + ' is the host\'s');
  assert.equal((await run(mw, '/guidesX')).next, true);
  // A proxy removed "/docs", or a router rewrote the address: say what the visitor sees.
  const proxied = middleware({ src: base, base: '/docs/guides/', template: TPL, url: req => '/docs' + req.url });
  assert.equal((await run(proxied, '/guides/Permit')).headers.location, '/docs/guides/Guide/Permit');
  assert.throws(() => middleware({ src: base, template: TPL }), /`base` is required/);
  const gw = connect({ server: base.replace('docs/', ''), site: 'docs', base: '/أدلة/', mount: '_v' }).gateway;
  assert.equal((await run(gw, '/_v/docs/Release%201.2')).headers.location, '/' + encodeURIComponent('أدلة') + '/Release%201.2');
  assert.equal((await run(gw, '/_v/docs/%2F%2Fevil.example')).headers.location, '/' + encodeURIComponent('أدلة') + '/evil.example');
});

test('gateway: the query survives without URLSearchParams.size (Node 18.0–18.15)', async () => {
  const size = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, 'size');
  if (size) delete URLSearchParams.prototype.size;
  try {
    const gw = connect({ server: base.replace('docs/', ''), site: 'docs' }).gateway;
    await run(gw, '/_vault/docs/_embed/page?path=Glossary');
    assert.equal(hits[0], '/docs/_embed/page?path=Glossary');
  } finally { if (size) Object.defineProperty(URLSearchParams.prototype, 'size', size); }
});

test('headers the host already set stay', async () => {
  const c = connect({ server: base.replace('docs/', ''), site: 'docs', base: '/g/' });
  assert.equal((await run(c.pages({ template: TPL }), '/g/Glossary', { req: { vary: 'Origin' } })).headers.vary, 'Origin, Cookie');
  assert.equal((await run(c.pages({ template: TPL }), '/g/Glossary', { req: { vary: 'cookie' } })).headers.vary, 'cookie');
});

test('mistakes are said, not hidden behind an empty page', async () => {
  mode = 'setup';
  let r = await run(middleware({ src: base, base: '/g/', template: TPL }), '/g/');
  assert.equal(r.next, true); assert.match(r.error.message, /publicBase/); assert.ok(logged.some(l => /publicBase/.test(l)));
  const c = connect({ server: base.replace('docs/', ''), site: 'docs' });
  logged = [];
  assert.equal(await c.enrich('<p>x</p><websidian-vault></websidian-vault>', { req: { headers: {}, socket: {} } }), '<p>x</p><websidian-vault></websidian-vault>', 'the host\'s page still works');
  mode = 'ok';
  r = await run(middleware({ src: base, base: '/g/', template: TPL, transform: () => { throw new Error('my transform broke'); } }), '/g/');
  assert.equal(r.next, true); assert.match(r.error.message, /my transform/); assert.ok(logged.some(l => /my transform broke/.test(l)));
  r = await run(middleware({ src: base, base: '/g/', template: '/no/such/file.html' }), '/g/');
  assert.match(r.error.message, /ENOENT/);
  const before = logged.length;
  await run(middleware({ src: base, base: '/g/', template: '/no/such/file.html' }), '/g/');
  assert.equal(logged.length, before, 'the same problem is said once a minute');
});

test('an outage: status 503, the last good page, no waiting for every visitor, and a quick recovery', async () => {
  const mw = middleware({ src: base, base: '/g/', template: TPL, ttl: 0, timeout: 300 });
  assert.match((await run(mw, '/g/Glossary')).body, /TEXT OF Glossary/);
  mode = 'error';
  assert.match((await run(mw, '/g/Glossary')).body, /TEXT OF Glossary/, 'the last good page');
  let r = await run(mw, '/g/');
  assert.deepEqual([r.status, r.headers['retry-after']], [503, '60']); assert.match(r.body, /<websidian-vault id="v">/, 'the plain page: the kit tries again in the browser');
  r = await run(mw, '/g/sitemap.xml');
  assert.deepEqual([r.status, r.headers['content-type']], [500, 'text/plain; charset=utf-8']);
  r = await run(middleware({ src: base, base: '/g/', template: () => TPL, timeout: 300 }), '/g/');
  assert.deepEqual([r.next, r.error.status], [true, 500], 'a function template needs a page: the host decides');
  mode = 'ok';
  assert.equal((await run(mw, '/g/')).status, 200, 'one page that fails does not close the rest');

  mode = 'hang';
  let t0 = Date.now();
  assert.match((await run(mw, '/g/Glossary')).body, /TEXT OF Glossary/);
  assert.ok(Date.now() - t0 < 1500); hits = []; t0 = Date.now();
  for (let i = 0; i < 5; i++) assert.match((await run(mw, '/g/Glossary')).body, /TEXT OF Glossary/);
  assert.equal((await run(mw, '/g/Guide/Permit')).status, 503);
  assert.ok(Date.now() - t0 < 200, 'nobody waits again'); assert.deepEqual(hits, []);
  t0 = Date.now();
  assert.equal((await run(mw, '/g/sitemap.xml')).status, 503); assert.ok(Date.now() - t0 < 1500, 'the sitemap has a time limit too');
});

test('the same question at the same time is asked once, and never shared between readers', async () => {
  await new Promise(r => setTimeout(r, 5100));   // the pause after the outage above
  delay = 100;
  const ask = ident => prerender({ src: base, path: 'Glossary', ident });
  await Promise.all([ask('a'), ask('a'), ask('a'), ask('b')]);
  assert.equal(hits.length, 2);
});

// The helper asks with node:http: fetch can stop the host's whole process (see request() in the helper).
test('requests: packed answers, redirects, broken answers, time limits, and connections that were closed meanwhile', async () => {
  const text = 'مرحبا '.repeat(20000), seen = new Set(); let closeNext = false;
  const s = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname; seen.add(req.socket);
    if (closeNext) { closeNext = false; return req.socket.destroy(); }
    if (p === '/gzip') { res.setHeader('content-encoding', 'gzip'); return res.end(zlib.gzipSync(text)); }
    if (p === '/br') { res.setHeader('content-encoding', 'br'); return res.end(zlib.brotliCompressSync(text)); }
    if (p === '/broken') { res.setHeader('content-encoding', 'gzip'); return res.end('not gzip'); }
    if (p === '/cut') { res.setHeader('content-length', 500000); res.write('x'.repeat(1000)); return setTimeout(() => req.socket.destroy(), 30); }
    if (p === '/stuck') { res.setHeader('content-length', 10); return res.write('x'); }
    if (p === '/moved') { res.statusCode = 302; res.setHeader('location', 'http://127.0.0.1:1/'); return res.end('moved'); }
    if (p === '/same') { res.statusCode = 304; return res.end(); }
    res.end(text);
  });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const { port } = s.address(), at = p => `http://127.0.0.1:${port}${p}`, ask = (p, o) => ssr._request(at(p), o);
  try {
    for (const p of ['/', '/gzip', '/br']) assert.equal(await (await ask(p)).text(), text, p);
    await assert.rejects(ask('/moved'), /redirect/);
    const moved = await ask('/moved', { redirect: 'manual' }); assert.equal(moved.status, 302); moved.drop();
    await assert.rejects(async () => (await ask('/broken')).text());
    await assert.rejects(async () => (await ask('/cut')).text(), 'half an answer is not an answer');
    await assert.rejects(async () => (await ask('/stuck', { signal: AbortSignal.timeout(200) })).text(), 'the time limit covers the body');
    await assert.rejects(ssr._request('file:///etc/passwd'), /http/);
    for (const p of ['/cut', '/broken', '/stuck']) (await ask(p)).drop();   // nobody reads these
    (await ask('/broken'));
    // The same connection is used again after answers without a body, and a closed one is replaced.
    await (await ask('/')).text(); await new Promise(r => setTimeout(r, 50)); seen.clear();
    for (let i = 0; i < 5; i++) { const r = await ask('/same'); assert.equal(r.status, 304); r.drop(); await new Promise(r => setTimeout(r, 10)); }
    const head = await ask('/', { method: 'HEAD' }); assert.equal(head.empty, true); head.drop(); await new Promise(r => setTimeout(r, 10));
    assert.equal(seen.size, 1);
    await (await ask('/')).text(); await new Promise(r => setTimeout(r, 50));   // the connection of a HEAD without a length is not used again
    closeNext = true; assert.equal(await (await ask('/')).text(), text);
  } finally { s.closeAllConnections(); s.close(); }
  await assert.rejects(ask('/'), e => e.message.length > 0);
});

test('gateway: visitors who download slowly, stop, or whose file is cut off never stop the host', async () => {
  const size = 3e6, body = Buffer.alloc(size, 97); let cut = false;
  const up = http.createServer((req, res) => {
    res.setHeader('connection', 'close'); res.setHeader('content-type', 'image/png'); res.setHeader('content-length', size);
    if (!cut) return res.end(body);
    res.write(body.subarray(0, 1000)); setTimeout(() => req.socket.destroy(), 30);
  });
  await new Promise(r => up.listen(0, '127.0.0.1', r));
  const { gateway } = connect({ server: `http://127.0.0.1:${up.address().port}/`, site: 'docs', mount: '/wsd', viewer: () => null, secret: 'a-test-secret-that-is-long-enough-0123456789' });
  const host = http.createServer((req, res) => gateway(req, res));
  await new Promise(r => host.listen(0, '127.0.0.1', r));
  const get = f => new Promise((ok, no) => { http.get({ host: '127.0.0.1', port: host.address().port, path: '/wsd/docs/Photo.png', agent: false }, r => f(r, ok)).on('error', no); });
  const read = (r, ok) => { let n = 0; r.on('data', d => n += d.length); r.on('error', () => ok('cut off')); r.on('end', () => ok(n)); };
  try {
    assert.deepEqual(await Promise.all([0, 1, 2, 3].map(i => get((r, ok) => { read(r, ok); r.pause(); setTimeout(() => r.resume(), 600 + i * 50); }))), [size, size, size, size]);
    await get((r, ok) => { r.once('data', () => { r.destroy(); ok(); }); });
    cut = true; assert.equal(await get(read), 'cut off', 'never shown as a complete file');
    cut = false; assert.equal(await get(read), size);
  } finally { host.closeAllConnections(); host.close(); up.closeAllConnections(); up.close(); }
});

test('works with require, with import, and in an ES module project', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wsd-esm-'));
  try {
    fs.copyFileSync(FILE, path.join(dir, 'websidian-ssr.cjs'));
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    fs.writeFileSync(path.join(dir, 'app.js'), "import { connect, middleware, prerender, fill } from './websidian-ssr.cjs';\nimport all from './websidian-ssr.cjs';\nconsole.log([connect, middleware, prerender, fill, all.connect].every(f => typeof f === 'function'));\n");
    assert.equal(execFileSync(process.execPath, [path.join(dir, 'app.js')], { encoding: 'utf8' }).trim(), 'true');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('works inside a server bundled as ES modules, where require() throws (esbuild, Vite SSR)', { skip: typeof process.getBuiltinModule !== 'function' && 'needs Node 20.16 or 22.3' }, () => {
  // What esbuild puts in place of require() in an ESM bundle: found in a real app's production build (2026-12-07).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wsd-bundle-'));
  try {
    fs.writeFileSync(path.join(dir, 'app.mjs'), `import fs from 'node:fs'; import http from 'node:http';
const src = fs.readFileSync(${JSON.stringify(FILE)}, 'utf8');
const require = x => { throw new Error('Dynamic require of "' + x + '" is not supported'); };
const module = { exports: {} };
new Function('module', 'exports', 'require', src)(module, module.exports, require);
const { connect, _request } = module.exports;
const s = http.createServer((q, r) => r.end('ok')).listen(0, '127.0.0.1', async () => {
  const r = await _request('http://127.0.0.1:' + s.address().port + '/');
  console.log(typeof connect, r.status, await r.text()); s.close();
});
`);
    assert.equal(execFileSync(process.execPath, [path.join(dir, 'app.mjs')], { encoding: 'utf8' }).trim(), 'function 200 ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
