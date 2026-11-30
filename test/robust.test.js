'use strict';
// What one odd request or one odd note must not do: end the server, make it hang, or (on a site with access
// rules) tell a reader about files they may not see. Each case was found by a review on 2026-11-29.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { makeVault } = require('./helpers');
const { SECRET_HEADER, VIEWER_HEADER } = require('../src/access');
const { cleanHtml } = require('../src/htmlsafe');

const PORT = 28200 + Math.floor(Math.random() * 600);
const SECRET = 'robust-viewer-secret-0123456789-abcdefgh';
const up = p => `http://127.0.0.1:${PORT}${p}`;
const staff = { [SECRET_HEADER]: SECRET, [VIEWER_HEADER]: Buffer.from(JSON.stringify({ user: 's', groups: ['staff'] })).toString('base64url') };

const FILES = {
  'Home.md': '# Home\n\n[[SecretBid|P1]] [[NoSuchNote|P2]] E1![[SecretBid]]E1 E2![[NoSuchNote]]E2 [offers](Acme/Private/SecretBid.md) ![p](Acme/Private/floorplan.png) [pdf](Acme/Private/tariff.pdf) D![[SecretSketch.excalidraw]]D [contact](/contact) [site](https://example.com/x) ![bad](%)\n\n## [[SecretBid|our offers]]\n\npublicword\n',
  'Fields.md': '---\nfile: ["[[tariff.pdf]]", "[[open.pdf]]"]\nlogo: " [[floorplan.png]]"\n---\nx\n',
  'NumberImage.md': '---\nimage: 5\ncover: [a.png]\nbanner: {a: 1}\n---\ntext\n',
  'BadCover.md': '---\ncover: "https://["\n---\ntext\n',
  'CssCover.md': '---\ncover: [\'foo:");position:fixed;inset:0;foo:("\']\nimage: "javascript:alert(1)"\n---\ntext\n',
  'Filter.base': 'views:\n  - type: table\n    name: V\n    filters: "file.mtime > now() - 1"\n',
  'Order.base': 'views:\n  - type: table\n    name: V\n    order: [5, {a: 1}]\n',
  'Links.base': 'views:\n  - type: table\n    name: V\n    order: [file.name, file.links]\n',
  'Loop.md': '# Loop\n\n' + '![[Loop]] '.repeat(40) + '\n',
  'A1.md': '![[B1]]\n\n'.repeat(30), 'B1.md': '![[C1]]\n\n'.repeat(30), 'C1.md': 'leaf '.repeat(200),
  'Acme/Private/SecretBid.md': 'zephyr zephyr\n', 'Acme/Private/floorplan.png': 'x', 'Acme/Private/tariff.pdf': 'x', 'open.pdf': 'x',
  'Acme/Private/SecretSketch.excalidraw.md': '---\nexcalidraw-plugin: parsed\n---\n',
};
let tmp, proc, exited = null;

before(async () => {
  tmp = makeVault(FILES);
  const cfg = path.join(tmp.root, '.cfg.json');
  fs.writeFileSync(cfg, JSON.stringify({
    port: PORT, host: '127.0.0.1', cacheDir: false, warm: false, log: false, rateLimit: { search: 10000 }, adminToken: 'admin-token',
    edit: { users: { ed: 'pw' }, allowFrom: ['127.0.0.1', '::1'] },
    sites: [
      { slug: 's', root: '.', home: 'Home', untrusted: true, access: { secret: SECRET, rules: [{ path: '{c}/Private', allow: ['staff'] }] }, embed: { publicBase: 'https://h.example/s/', fields: ['file', 'logo'], files: true } },
      { slug: 'late', root: '.', home: 'Home', access: { secret: SECRET, rules: [] } },   // nothing searches this one before its test
      { slug: 'open', root: '.', home: 'Home', embed: { publicBase: 'https://h.example/open/' } },
    ],
  }));
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, WEBSIDIAN_CONFIG: cfg }, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stderr.resume();
  await new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', d => { out += d; if (out.includes('listening')) resolve(); });
    proc.on('exit', code => { exited = code; reject(new Error('server exited ' + code)); });
    setTimeout(() => reject(new Error('server did not start')), 10000);
  });
});
after(() => { if (proc) proc.kill(); if (tmp) tmp.rm(); });

const get = (p, headers = {}) => fetch(up(p), { headers: { connection: 'close', ...headers }, redirect: 'manual', signal: AbortSignal.timeout(8000) });
const alive = async what => { assert.equal((await get('/_health')).status, 200, what); assert.equal(exited, null, what); };

test('no request ends the server', async () => {
  for (const p of ['/s/_embed/page?path[toString]=x', '/s/_embed/prerender?path[toString]=x', '/s/_embed/files?folder[toString]=x', '/s/_search?q[toString]=x', '/s/_graph.json?rel[toString]=x&depth[valueOf]=1',
    '/s/_embed/page?path=Home&path=Home', '/s/?token[length]=1', '/s/_explore?focus[toString]=1', '/s/%', '/s/%25', '/s/_drawing/%', '/s/Home?theme[toString]=1&shell[a]=1']) {
    const r = await get(p); await r.text();
    assert.ok(r.status < 600, p); await alive(p);
  }
  for (const cookie of ['a=%', 'websidian_edit_s=%E0%A4%A', 'websidian_s=%;b=%%']) { await (await get('/s/', { cookie })).text(); await alive(cookie); }
});

test('no note ends the server; it still shows', async () => {
  for (const site of ['s', 'open']) for (const p of ['NumberImage', 'BadCover', 'CssCover', 'Filter.base', 'Order.base', 'Home', 'Loop']) {
    for (const url of [`/${site}/${p}`, `/${site}/_embed/page?path=${p}`, `/${site}/_embed/prerender?path=${p}`]) {
      const r = await get(url); await r.text();
      assert.equal(r.status, 200, url); await alive(url);
    }
  }
  assert.match((await (await get('/s/_embed/page?path=Filter.base')).json()).html, /could not be read/);
});

test('reader views and scans at the same time: no request fails', async () => {
  const jobs = [];
  for (let i = 0; i < 40; i++) {
    if (i % 4 === 0) jobs.push(fetch(up('/_purge'), { method: 'POST', headers: { authorization: 'Bearer admin-token' } }));
    if (i % 5 === 0) fs.rmSync(path.join(tmp.root, `Temp${i}.md`), { force: true }); else fs.writeFileSync(path.join(tmp.root, `Temp${i}.md`), '[[Home]]');
    jobs.push(get('/s/_embed/site.json', { ...staff, [VIEWER_HEADER]: Buffer.from(JSON.stringify({ user: 'u', groups: ['g' + i] })).toString('base64url') }));
  }
  for (const r of await Promise.all(jobs)) { await r.text(); assert.equal(r.status, 200); }
  for (let i = 0; i < 40; i++) fs.rmSync(path.join(tmp.root, `Temp${i}.md`), { force: true });
  await alive('after the race');
});

test('values for the host: pictures are files or web addresses, never anything else', async () => {
  const page = async p => (await (await get('/open/_embed/page?path=' + p)).json()).data;
  for (const p of ['NumberImage', 'BadCover', 'CssCover']) assert.deepEqual(Object.keys(await page(p)).filter(k => ['cover', 'image', 'banner'].includes(k)), [], p);
  const pre = await (await get('/open/_embed/prerender?path=CssCover')).text();
  assert.doesNotMatch(pre, /position:fixed|javascript:/);
});

test('strange text takes a moment, not minutes', async () => {
  const { Renderer, detectDirection } = require('../src/render');
  const { extractTags, Vault } = require('../src/vault');
  const seo = require('../src/seo');
  const t = makeVault({ 'N.md': 'x' });
  const vault = new Vault({ slug: 'x', root: t.root }); await vault.scan();
  const renderer = new Renderer();
  const N = 60000, rep = (s, n = N) => s.repeat(Math.ceil(n / s.length));
  const inputs = { brackets: '`' + rep('[', 20000) + '`', 'one long word': rep('a'), 'spaces before a word': 'x' + rep(' ') + 'y', 'embeds never closed': '`' + rep('![[', 20000) + '`', footnotes: '`' + rep('[^a', 20000) + '`', 'angle brackets': '`' + rep('<a ', 20000) + '`' };
  const slow = [];
  const time = async (name, f) => { const t0 = Date.now(); await f(); const ms = Date.now() - t0; if (ms > 3000) slow.push(`${name}: ${ms} ms`); };
  for (const [name, text] of Object.entries(inputs)) {
    await time('render ' + name, () => renderer.renderSource(vault, 'N.md', text));
    await time('tags ' + name, () => extractTags(text, {}));
  }
  await time('direction', () => detectDirection(rep('deadbeef')));
  for (const s of ['<a ' + rep(' '), '</script' + rep(' '), rep('</script '), rep('<script'), rep('<a '), rep('<a x="'), rep('<svg>'), rep('<b>') + rep('</i>'), rep('<!--'), rep('<'), '<p ' + rep('a=') + '>', '<p ' + rep('a ') + '>', '<p style="' + rep('color:red;') + '">']) await time('clean ' + JSON.stringify(s.slice(0, 12)), () => cleanHtml(s));
  for (const s of [rep('<img '), rep('<p '), rep('<p>'), '<p>' + rep('<')]) { await time('firstImage', () => seo.firstImage(s)); await time('firstParagraph', () => seo.firstParagraph(s)); }
  t.rm();
  assert.deepEqual(slow, []);
});

test('notes that embed each other stay small', async () => {
  for (const p of ['Loop', 'A1']) {
    const t0 = Date.now(); const html = await (await get('/open/' + p)).text();
    assert.ok(html.length < 5_000_000, `${p}: ${html.length}`); assert.ok(Date.now() - t0 < 4000, p);
  }
  assert.match(await (await get('/open/B1')).text(), /leaf leaf/, 'ordinary embeds still work');
});

const HIDDEN = /SecretBid|floorplan|tariff|SecretSketch|Acme\/Private|zephyr/i;

test('access rules: hidden files leave no trace, and nothing tells a hidden note from one that does not exist', async () => {
  for (const p of ['/s/', '/s/_embed/page?path=', '/s/_embed/prerender?path=', '/s/_embed/page?path=Fields', '/s/Links.base', '/s/_embed/page?path=Links.base', '/s/_embed/site.json', '/s/_search?q=publicword', '/s/_search?q=offers', '/s/_graph.json']) {
    const t = await (await get(p)).text();
    const m = t.match(HIDDEN);
    assert.equal(m && t.slice(Math.max(0, m.index - 60), m.index + 60), null, p);
  }
  const html = (await (await get('/s/_embed/page?path=')).json()).html;
  assert.match(html, />?P1 P2 E1E1 E2E2/);
  assert.match(html, /DD/);
  assert.match(html, /href="\/contact"/); assert.match(html, /href="https:\/\/example\.com\/x"/);
  assert.equal((await (await get('/s/_embed/page?path=')).json()).headings.find(h => h.level === 2).text, 'our offers');
  assert.equal((await get('/s/Home?raw')).status, 404, 'the source names hidden targets');
  assert.equal((await get('/open/Home?raw')).status, 200);
  const data = async h => (await (await get('/s/_embed/page?path=Fields', h)).json()).data;
  assert.deepEqual(await data(), { file: ['/s/open.pdf'] });
  assert.deepEqual(await data(staff), { file: ['/s/Acme/Private/tariff.pdf', '/s/open.pdf'], logo: '/s/Acme/Private/floorplan.png' });
  // For a reader who may see them, links work as before.
  assert.match((await (await get('/s/_embed/page?path=', staff)).json()).html, /Acme\/Private\/SecretBid[\s\S]*zephyr/);
});

test('access rules: search says nothing about hidden notes, also right after one becomes hidden', async () => {
  const hits = await (await get('/s/_search?q=publicword')).json();
  assert.equal(hits.length, 1); assert.equal('score' in hits[0], false);
  assert.ok('score' in (await (await get('/open/_search?q=publicword')).json())[0]);

  const { Vault } = require('../src/vault'); const { viewFor } = require('../src/access');
  const { SearchIndex } = require('../src/search'); const { Renderer } = require('../src/render');
  const t = makeVault({ 'Plan.md': 'old text\n', 'Home.md': 'x\n' });
  try {
    const vault = new Vault({ slug: 'x', root: t.root, access: { rules: [] } }); await vault.scan();
    fs.writeFileSync(path.join(t.root, 'Plan.md'), '---\naccess: staff\n---\nNOWSECRET plans\n');   // not scanned yet
    const r = new Renderer(), index = new SearchIndex();
    const ms = await index.ensure(vault, (v, rel) => r.render(v, rel));
    const search = v => { const view = viewFor(vault, v); return index.query(ms, 'NOWSECRET', { allow: (rel, access) => !!view.note(rel) && view.mayGroups(rel, access) }).length; };
    assert.equal(search({ user: null, groups: [] }), 0);
    assert.equal(search({ user: 's', groups: ['staff'] }), 1);
  } finally { t.rm(); }
});

test('access rules: the search page itself checks the text it found, before the next scan', async () => {
  const f = path.join(tmp.root, 'Late.md');
  fs.writeFileSync(f, 'plain\n');
  for (let i = 0; i < 50 && (await get('/late/Late')).status !== 200; i++) await new Promise(r => setTimeout(r, 100));
  await new Promise(r => setTimeout(r, 900));          // any scan still waiting is done
  fs.writeFileSync(f, '---\naccess: staff\n---\nLATESECRET text\n');
  // Both at once, inside the same moment: the index is built from the new text, the list of notes is the old one.
  const [anyone, reader] = await Promise.all([get('/late/_search?q=LATESECRET'), get('/late/_search?q=LATESECRET', staff)]);
  assert.deepEqual(await anyone.json(), []);
  assert.equal((await reader.json()).length, 1, 'the test needs the new text to be in the index');
});

test('async errors go to Express, on an app, a router, and inside arrays and nested routers', async () => {
  const express = require('express'); const { asyncSafe } = require('../src/asyncsafe');
  const app = asyncSafe(express()), router = asyncSafe(express.Router()), inner = asyncSafe(express.Router());
  const boom = async () => { throw new Error('boom'); };
  app.get('/a', boom); router.get('/b', [(req, res, next) => next(), boom]); router.use('/c', boom); inner.post('/d', boom); router.use('/n', inner); app.use('/r', router);
  app.get('/fine', async (req, res) => { res.send(String(app.get('env') !== undefined)); });
  app.use((err, req, res, next) => { res.status(500).send('caught ' + err.message); }); // eslint-disable-line no-unused-vars
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const at = p => `http://127.0.0.1:${server.address().port}${p}`, o = { headers: { connection: 'close' }, signal: AbortSignal.timeout(3000) };
    for (const [p, method] of [['/a', 'GET'], ['/r/b', 'GET'], ['/r/c', 'GET'], ['/r/n/d', 'POST']]) assert.equal(await (await fetch(at(p), { ...o, method })).text(), 'caught boom', p);
    assert.equal(await (await fetch(at('/fine'), o)).text(), 'true');
  } finally { server.close(); }
});

test('access rules: the public counts are the public\'s', async () => {
  const health = (await (await get('/_health')).json()).sites, stats = (await (await get('/_stats')).json()).sites;
  const of = (list, slug) => list.find(s => s.slug === slug);
  assert.ok(of(health, 's').notes < of(health, 'open').notes);
  assert.ok(of(stats, 's').files < of(stats, 'open').files);
  assert.notEqual(of(stats, 's').listHash, of(stats, 'open').listHash);
});
