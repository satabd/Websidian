'use strict';
// Headless embedding (src/embed.js + public/websidian-embed.*): the JSON API another site's page reads,
// its CORS rules per site, and the kit's own files.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { makeVault } = require('./helpers');
const { pickData, settingsFor } = require('../src/embed');

const PORT = 24200 + Math.floor(Math.random() * 600);   // a range no other test file uses
const url = p => `http://127.0.0.1:${PORT}${p}`;
const get = (p, headers = {}) => fetch(url(p), { headers, redirect: 'manual' });
const ORIGIN = 'https://www.example.com';
let tmp, proc;

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>';
const FILES = {
  'Welcome.md': '---\ntitle: The Course\ndescription: Start here\ncover: "[[hero.svg]]"\nsecret: do-not-leak\n---\n# The Course\n\nGo to [[Lesson A]].\n',
  'Module/Module.md': '---\ntitle: Module One\ndescription: The first module\nicon: ☕\norder: 1\n---\n# Module One\n\nIntro.\n',
  'Module/Lesson A.md': '---\norder: 1\nduration: 10 min\nupdated: 2026-11-18\ntags: [one, "#two"]\n---\n# Lesson A\n\n## Part one\ntext\n\n## Part two\nSee [[Lesson B]].\n',
  'Module/Lesson B.md': '---\norder: 2\n---\n# Lesson B\n\nBack to [[Lesson A]].\n',
  'Loose/Note.md': '# Loose note\n',
  'attachments/hero.svg': SVG,
};

before(async () => {
  tmp = makeVault(FILES);
  const cfg = path.join(tmp.root, 'cfg.json');
  fs.writeFileSync(cfg, JSON.stringify({
    port: PORT, host: '127.0.0.1', cacheDir: false, warm: false, log: false,
    sites: [
      { slug: 'open', root: '.', home: 'Welcome' },
      { slug: 'listed', root: '.', embed: { origins: [ORIGIN] } },
      { slug: 'off', root: '.', embed: false },
      { slug: 'private', root: '.', auth: { users: { u: 'p' } }, embed: { origins: [ORIGIN] } },
      { slug: 'agent', root: '.', untrusted: true },
      { slug: 'agent2', root: '.', untrusted: true, embed: { origins: '*' } },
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
});
after(() => { if (proc) proc.kill(); if (tmp) tmp.rm(); });

test('site.json: the tree, the home and only the whitelisted frontmatter', async () => {
  const r = await get('/open/_embed/site.json', { Origin: ORIGIN });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const j = await r.json();
  assert.equal(j.site, 'open');
  assert.equal(j.home.title, 'The Course');
  assert.equal(j.home.path, '');
  assert.match(j.home.data.cover, /\/open\/attachments\/hero\.svg$/, 'a [[wikilink]] cover becomes the attachment URL');
  assert.equal(j.home.data.secret, undefined, 'keys outside the whitelist stay out');
  const mod = j.tree.folders.find(f => f.title === 'Module One');
  assert.equal(mod.path, 'Module/');
  assert.equal(mod.data.icon, '☕');
  assert.deepEqual(mod.notes.map(n => n.path), ['Module/Lesson A', 'Module/Lesson B']);
  assert.deepEqual(mod.notes[0].data.tags, ['one', 'two']);
  assert.equal(mod.notes[0].data.updated, '2026-11-18', 'a YAML date is sent as its day');
});

test('page: a note with headings, breadcrumbs, prev/next and backlinks', async () => {
  const j = await (await get('/open/_embed/page?path=' + encodeURIComponent('Module/Lesson A'))).json();
  assert.equal(j.kind, 'note');
  assert.equal(j.title, 'Lesson A');
  assert.equal(j.hasH1, true);
  assert.deepEqual(j.headings.filter(h => h.level === 2).map(h => h.text), ['Part one', 'Part two']);
  assert.deepEqual(j.crumbs.map(c => c.path), ['', 'Module/']);
  assert.equal(j.prev, null);
  assert.deepEqual(j.next, { title: 'Lesson B', path: 'Module/Lesson B' });
  assert.deepEqual(j.backlinks.map(b => b.path).sort(), ['', 'Module/Lesson B']);
  assert.match(j.html, /href="\/open\/Module\/Lesson%20B"/, 'links in the body point at the public site; the kit turns them into routes');
});

test('page: home, folder note, generated section, bare name and missing page', async () => {
  const home = await (await get('/open/_embed/page?path=')).json();
  assert.equal(home.title, 'The Course');
  const folder = await (await get('/open/_embed/page?path=Module/')).json();
  assert.equal(folder.title, 'Module One');
  assert.equal(folder.path, 'Module/');
  assert.deepEqual(folder.section.items.map(i => i.title), ['Lesson A', 'Lesson B']);
  const loose = await (await get('/open/_embed/page?path=Loose/')).json();
  assert.equal(loose.kind, 'section');
  assert.deepEqual(loose.section.items.map(i => i.path), ['Loose/Note']);
  const bare = await (await get('/open/_embed/page?path=' + encodeURIComponent('Lesson B'))).json();
  assert.equal(bare.path, 'Module/Lesson B', 'a bare note name resolves like a wikilink');
  const missing = await get('/open/_embed/page?path=Nope');
  assert.equal(missing.status, 404);
  assert.equal((await get('/open/_embed/page?path=../secret')).status, 400);
});

test('page: HTML fragment for a server-side include, and ETag revalidation', async () => {
  const r = await get('/open/_embed/page?format=html&path=' + encodeURIComponent('Module/Lesson A'));
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /^<article class="wsd-doc markdown-body" data-path="Module\/Lesson A"/);
  assert.match(html, /rel="next" href="\/open\/Module\/Lesson B"/);
  const again = await get('/open/_embed/page?format=html&path=' + encodeURIComponent('Module/Lesson A'), { 'If-None-Match': r.headers.get('etag') });
  assert.equal(again.status, 304);
});

test('CORS: an allowlist answers only its own origins', async () => {
  const ok = await get('/listed/_embed/site.json', { Origin: ORIGIN });
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
  const other = await get('/listed/_embed/site.json', { Origin: 'https://evil.example' });
  assert.equal(other.status, 200, 'same data as the public site, but the browser will not hand it to that page');
  assert.equal(other.headers.get('access-control-allow-origin'), null);
  const search = await get('/listed/_search?q=lesson', { Origin: ORIGIN });
  assert.equal(search.headers.get('access-control-allow-origin'), ORIGIN, 'search answers the same origins');
});

test('CORS: embed off, private sites and agent (untrusted) sites', async () => {
  assert.equal((await get('/off/_embed/site.json')).status, 404);
  const noAuth = await get('/private/_embed/site.json', { Origin: ORIGIN });
  assert.equal(noAuth.status, 401, 'the site login still applies');
  const auth = await get('/private/_embed/site.json', { Origin: ORIGIN, Authorization: 'Basic ' + Buffer.from('u:p').toString('base64') });
  assert.equal(auth.status, 200);
  assert.equal(auth.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(auth.headers.get('access-control-allow-credentials'), 'true');
  assert.equal((await get('/agent/_embed/site.json')).status, 404, 'untrusted sites need an explicit embed setting');
  assert.equal((await get('/agent2/_embed/site.json', { Origin: ORIGIN })).headers.get('access-control-allow-origin'), '*');
});

test('the kit itself: script and stylesheet served to any origin', async () => {
  for (const f of ['websidian-embed.js', 'websidian-embed.css']) {
    const r = await get('/_static/' + f, { Origin: ORIGIN });
    assert.equal(r.status, 200, f);
    assert.equal(r.headers.get('access-control-allow-origin'), '*', f);
  }
  const js = await (await get('/_static/websidian-embed.js')).text();
  for (const el of ['websidian-vault', 'websidian-nav', 'websidian-toc', 'websidian-search', 'websidian-breadcrumbs', 'websidian-pager', 'websidian-backlinks', 'websidian-cards', 'websidian-field', 'websidian-progress', 'websidian-complete', 'websidian-note']) {
    assert.ok(js.includes(`'${el}'`), `${el} is defined`);
  }
});

test('pickData and settingsFor', () => {
  const fakeVault = { resolveFile: t => (t === 'x.png' ? 'img/x.png' : null), fileUrl: r => '/s/' + r };
  const d = pickData(fakeVault, 'a.md', { cover: '[[x.png]]', banner: 'missing.png', image: 'https://cdn.example/y.png', tags: '#a b', password: 'no', nested: { a: 1 } }, ['cover', 'banner', 'image', 'tags', 'nested']);
  assert.deepEqual(d, { cover: '/s/img/x.png', image: 'https://cdn.example/y.png', tags: ['a', 'b'] });
  assert.equal(settingsFor({ embed: false }, {}), null);
  assert.equal(settingsFor({}, { embed: false }), null);
  assert.deepEqual(settingsFor({}, { embed: { origins: ['a'] } }).origins, ['a']);
  assert.ok(settingsFor({ embed: { fields: ['price'] } }, {}).fields.includes('price'));
});
