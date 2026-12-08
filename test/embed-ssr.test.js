'use strict';
// Search engines and embedded vaults: /_embed/prerender (src/embed.js), the host-URL canonical and sitemap
// (src/seo.js, embed.publicBase), and the host-side helper integrations/ssr/websidian-ssr.cjs.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { makeVault } = require('./helpers');
const ssr = require('../integrations/ssr/websidian-ssr.cjs');

const PORT = 25000 + Math.floor(Math.random() * 600);   // a range no other test file uses
const HOST_PORT = PORT + 600;
const url = p => `http://127.0.0.1:${PORT}${p}`;
const BASE = 'https://www.example.com/guides/';
let tmp, proc, host;

const FILES = {
  'Guides.md': '---\ndescription: All the guides\n---\n# Guides\n\nStart with [[Permit]].\n',
  'Safety/Safety.md': '---\ndescription: Staying safe\nicon: 🦺\n---\n# Safety\n',
  'Safety/Permit.md': '---\ndescription: The written approval before risky work\nlang: en\ntranslations:\n  ar: "[[تصريح]]"\nchecked: 2026-11-01\n---\n# Permit\n\nNo permit, no work. See [[Glossary#Permit|the glossary]] and ![[pic.svg]].\n\n## When\ntext\n\n## Who signs\ntext\n',
  'Safety/تصريح.md': '---\nlang: ar\n---\n# تصريح العمل\n\nلا عمل بدون تصريح. [[Permit]]\n',
  'Glossary.md': '# Glossary\n\n## Permit\nA written approval. Back to [[Permit]].\n',
  'Private.md': '---\nnoindex: true\n---\n# Private\n\n</script><script>alert(1)</script>\n',
  'attachments/pic.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>',
};

const TEMPLATE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Host</title>
<meta name="description" content="host default"></head><body>
<header><websidian-breadcrumbs for="g" separator="›" home-label="Home"></websidian-breadcrumbs></header>
<h1><websidian-field for="g" name="title"></websidian-field></h1>
<p class="checked"><websidian-field for="g" name="checked" fallback="—"></websidian-field></p>
<websidian-vault id="g" src="${url('/site/')}" routing="path" route-base="/guides/" set-title="{title} · Host"></websidian-vault>
<aside><websidian-toc for="g"></websidian-toc><websidian-backlinks for="g"></websidian-backlinks></aside>
<websidian-cards for="g" follow></websidian-cards>
</body></html>`;

before(async () => {
  tmp = makeVault(FILES);
  const cfg = path.join(tmp.root, 'cfg.json');
  fs.writeFileSync(cfg, JSON.stringify({
    port: PORT, host: '127.0.0.1', cacheDir: false, warm: false, log: false, publicUrl: 'https://docs.example.com',
    sites: [
      { slug: 'site', root: '.', home: 'Guides', embed: { publicBase: 'https://www.example.com/guides', fields: ['checked'] } },
      { slug: 'plain', root: '.', home: 'Guides' },
    ],
  }));
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, WEBSIDIAN_CONFIG: cfg }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', d => { out += d; if (out.includes('listening')) resolve(); });
    proc.stderr.on('data', d => { out += d; });
    proc.on('exit', code => reject(new Error('server exited ' + code + '\n' + out)));
    setTimeout(() => reject(new Error('server did not start\n' + out)), 10000);
  });
  const mw = ssr.middleware({ src: url('/site/'), base: '/guides/', template: TEMPLATE, ttl: 0 });
  host = http.createServer((req, res) => mw(req, res, () => { res.statusCode = 404; res.end('host 404'); }));
  await new Promise(r => host.listen(HOST_PORT, '127.0.0.1', r));
});
after(() => { if (proc) proc.kill(); if (host) host.close(); if (tmp) tmp.rm(); });

const hostGet = p => fetch(`http://127.0.0.1:${HOST_PORT}${p}`, { redirect: 'manual' });

test('prerender: needs embed.publicBase', async () => {
  const r = await fetch(url('/plain/_embed/prerender?path=Safety/Permit'));
  assert.equal(r.status, 404);
  assert.match((await r.json()).error, /publicBase/);
});

test('prerender: host URLs, SEO tags, hreflang, JSON-LD and the page data for the kit', async () => {
  const r = await fetch(url('/site/_embed/prerender?path=' + encodeURIComponent('Safety/Permit')));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.status, 200);
  assert.equal(j.url, BASE + 'Safety/Permit');
  assert.match(j.head, /<link rel="canonical" href="https:\/\/www\.example\.com\/guides\/Safety\/Permit">/);
  assert.match(j.head, /<meta name="description" content="The written approval before risky work">/);
  assert.match(j.head, /hreflang="en" href="https:\/\/www\.example\.com\/guides\/Safety\/Permit"/);
  assert.match(j.head, /hreflang="ar" href="https:\/\/www\.example\.com\/guides\/Safety\/%D8%AA%D8%B5%D8%B1%D9%8A%D8%AD"/);
  const ld = JSON.parse(j.head.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(ld['@graph'][0]['@type'], 'Article');
  assert.deepEqual(ld['@graph'][1].itemListElement.map(i => i.item), [BASE, BASE + 'Safety/', BASE + 'Safety/Permit']);
  // Links to notes go to the host; attachments stay on Websidian (publicUrl).
  assert.match(j.body, /href="https:\/\/www\.example\.com\/guides\/Glossary#permit"/);
  assert.match(j.body, /src="https:\/\/docs\.example\.com\/site\/attachments\/pic\.svg"/);
  assert.doesNotMatch(j.body, /href="\/site\//);
  // The page JSON the kit takes over, with the Websidian paths it routes by.
  const data = JSON.parse(j.body.match(/<script type="application\/json" data-wsd-page data-wsd-key="([^"]*)">([\s\S]*?)<\/script>/)[2]);
  assert.equal(data.path, 'Safety/Permit');
  assert.equal(data.data.checked, '2026-11-01');
  assert.deepEqual(j.headings.filter(h => h.level === 2).map(h => h.text), ['When', 'Who signs']);
  assert.ok(j.backlinks.some(b => b.url === BASE + 'Glossary'));
  // Cards: the guide's siblings, at host URLs.
  assert.ok(j.cards.some(c => c.url === BASE + 'Safety/%D8%AA%D8%B5%D8%B1%D9%8A%D8%AD'));
});

test('prerender: a page cannot break out of its JSON block; noindex and missing pages', async () => {
  const j = await (await fetch(url('/site/_embed/prerender?path=Private'))).json();
  assert.match(j.head, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(j.head, /ld\+json/);
  const json = j.body.slice(j.body.indexOf('data-wsd-page'));
  assert.equal((json.match(/<\/script>/g) || []).length, 1, 'only the JSON block\'s own closing tag');
  const nf = await (await fetch(url('/site/_embed/prerender?path=Nope'))).json();
  assert.equal(nf.status, 404);
  assert.match(nf.head, /noindex/);
  assert.match(nf.body, /data-wsd-status="404"/);
});

test('sitemap and the Websidian page itself name the host URLs; noindex notes are left out', async () => {
  const xml = await (await fetch(url('/site/sitemap.xml'))).text();
  assert.match(xml, /<loc>https:\/\/www\.example\.com\/guides\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/www\.example\.com\/guides\/Safety\/Permit<\/loc>/);
  assert.match(xml, /<loc>https:\/\/www\.example\.com\/guides\/Safety\/<\/loc>/);
  assert.doesNotMatch(xml, /Private/);
  const page = await (await fetch(url('/site/Safety/Permit'))).text();
  assert.match(page, /<link rel="canonical" href="https:\/\/www\.example\.com\/guides\/Safety\/Permit">/);
  const plain = await (await fetch(url('/plain/Safety/Permit'))).text();
  assert.match(plain, /<link rel="canonical" href="https:\/\/docs\.example\.com\/plain\/Safety\/Permit">/);
});

test('helper: the host page arrives with the guide, its head tags and filled parts', async () => {
  const r = await hostGet('/guides/Safety/Permit');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<title>Permit · Host<\/title>/);
  assert.doesNotMatch(html, /host default/, 'the template\'s own description is replaced');
  assert.equal((html.match(/rel="canonical"/g) || []).length, 1);
  assert.match(html, /<html lang="en" dir="ltr">/);
  assert.match(html, /No permit, no work\./);
  assert.match(html, /<websidian-vault id="g"[^>]*class="wsd wsd-vault"><article class="wsd-doc markdown-body" data-wsd-ssr/);
  assert.match(html, /<nav class="wsd-crumbs"[^>]*><a href="https:\/\/www\.example\.com\/guides\/" data-wsd-path="">Home<\/a><span class="wsd-sep">›<\/span>/);
  assert.match(html, /name="title" class="wsd wsd-part">Permit<\/websidian-field>/);
  assert.match(html, /name="checked" fallback="—" class="wsd wsd-part">2026-11-01<\/websidian-field>/);
  assert.match(html, /<nav class="wsd-toc"><a class="wsd-toc-h1" href="#when"/);
  assert.match(html, /<ul class="wsd-backlinks">/);
  assert.match(html, /class="wsd-card" href="https:\/\/www\.example\.com\/guides\/Safety\/%D8%AA%D8%B5%D8%B1%D9%8A%D8%AD"/);
});

test('helper: Arabic page turns the page right-to-left; folders, home, 404, sitemap, redirect', async () => {
  const ar = await (await hostGet('/guides/Safety/' + encodeURIComponent('تصريح'))).text();
  assert.match(ar, /<html lang="ar" dir="rtl">/);
  assert.match(ar, /<title>تصريح · Host<\/title>/);   // a note's title is its file name unless frontmatter sets one
  assert.match(ar, /<article class="wsd-doc markdown-body" data-wsd-ssr data-path="Safety\/تصريح" data-kind="note" dir="rtl" lang="ar">/);
  const folder = await (await hostGet('/guides/Safety/')).text();
  assert.match(folder, /class="wsd-card" href="https:\/\/www\.example\.com\/guides\/Safety\/Permit"/);
  const home = await (await hostGet('/guides/')).text();
  assert.match(home, /class="wsd-card is-folder" href="https:\/\/www\.example\.com\/guides\/Safety\/"/);
  assert.match(home, /<websidian-toc for="g" class="wsd wsd-part" hidden><\/websidian-toc>/, 'an empty part is hidden');
  const nf = await hostGet('/guides/Nope');
  assert.equal(nf.status, 404);
  assert.match(await nf.text(), /noindex/);
  const sm = await hostGet('/guides/sitemap.xml');
  assert.equal(sm.status, 200);
  assert.match(await sm.text(), /<loc>https:\/\/www\.example\.com\/guides\/Glossary<\/loc>/);
  const bare = await hostGet('/guides');
  assert.equal(bare.status, 301);
  assert.equal(bare.headers.get('location'), '/guides/');
  assert.equal((await hostGet('/elsewhere')).status, 404);
});

test('helper: keeps the last good answer when Websidian stops answering', async () => {
  const fake = async () => { throw new Error('down'); };
  const first = await ssr.prerender({ src: url('/site/'), path: 'Glossary', ttl: 0 });
  const again = await ssr.prerender({ src: url('/site/'), path: 'Glossary', ttl: 0, fetch: fake });
  assert.equal(again.title, first.title);
  await assert.rejects(ssr.prerender({ src: url('/site/'), path: 'Never asked', ttl: 0, fetch: fake }), /down/);
});
