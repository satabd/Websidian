'use strict';
// The index saved between starts (src/indexstore.js). After a restart, is everything the same as reading every
// note, is only what changed read, and can a saved note ever hide a change or show something private?
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { makeVault } = require('./helpers');
const { Vault } = require('../src/vault');
const { viewFor } = require('../src/access');
const { IndexStore } = require('../src/indexstore');
const { RenderCache } = require('../src/cache');

const OLD = new Date(Date.now() - 60e3);
// Read long after they were written: a note read right after a change is not trusted (see below).
async function start(root, dir, { access, key = 'k', age = 10e3, ...site } = {}) {
  const v = new Vault({ slug: 'x', root, access, ...site });
  v.store = new IndexStore({ dir, key, wait: 1 });
  const set = v.store.set; v.store.set = function (rel, st, value, now) { return set.call(this, rel, st, value, now + age); };
  await v.store.load(); await v.scan();
  return v;
}
const stop = async v => { await v.store.flush(); v.store.close(); v.close(); };
const picture = v => JSON.stringify({ list: v.listHash, link: v.linkHash, meta: v.metaHash,
  notes: [...v.notes.values()].sort((a, b) => (a.rel < b.rel ? -1 : 1)).map(n => ({ ...n, back: v.backlinksOf(n.rel).map(b => b.rel || b) })), files: [...v.files.keys()].sort() },
  (k, x) => (x instanceof Set ? [...x] : x instanceof Map ? [...x] : x));

test('after a restart everything is the same, dates too, and only what changed is read', async () => {
  const files = { 'Home.md': '---\ntitle: Home\ndate: 2026-01-02\nnested: {a: [1, 2026-03-04]}\n---\n[[A]] #tag', 'A.md': '[[Home]]', 'د/ملاحظة.md': 'x', 'pic.png': 'p' };
  for (let i = 0; i < 300; i++) files[`f/N${i}.md`] = `---\naliases: [n${i}]\n---\n[[N${i + 1}]]`;
  const t = makeVault(files), dir = path.join(t.root, '.saved'), w = (rel, s) => fs.writeFileSync(path.join(t.root, rel), s);
  try {
    let v = await start(t.root, dir); assert.equal(v.work.read, 303); await stop(v);
    v = await start(t.root, dir); assert.equal(v.work.read, 0);
    assert.ok(v.note('Home.md').data.date instanceof Date); assert.ok(v.note('Home.md').data.nested.a[1] instanceof Date);
    const fresh = async () => { const f = new Vault({ slug: 'x', root: t.root }); await f.scan(); f.close(); return f; };
    assert.equal(picture(v), picture(await fresh())); await stop(v);

    // Changed, new, moved and removed while it was stopped.
    w('A.md', '---\ntitle: Changed\n---\n[[N5]]'); w('New.md', '[[A]]'); fs.rmSync(path.join(t.root, 'f/N7.md')); fs.renameSync(path.join(t.root, 'f/N8.md'), path.join(t.root, 'Moved.md'));
    v = await start(t.root, dir); assert.equal(v.work.read, 3); assert.equal(picture(v), picture(await fresh()));
    // And while it runs.
    w('f/N9.md', '[[Home]]'); await v.update(['f/N9.md']); fs.rmSync(path.join(t.root, 'f/N10.md')); await v.update(['f/N10.md']);
    assert.equal([...v.store.parts.values()].reduce((n, p) => n + p.size, 0), v.notes.size, 'a removed note leaves the saved index at once');
    await stop(v);
    v = await start(t.root, dir); assert.equal(v.work.read, 0); assert.equal(picture(v), picture(await fresh()));
    const saved = [...v.store.parts.values()].reduce((n, p) => n + p.size, 0); assert.equal(saved, v.notes.size, 'nothing is kept of removed notes');
    await stop(v);
  } finally { t.rm(); }
});

test('one edit writes one small part, not the whole index', async () => {
  const files = {}; for (let i = 0; i < 2000; i++) files[`N${i}.md`] = 'text ' + i;
  const t = makeVault(files), dir = path.join(t.root, '.saved');
  try {
    const v = await start(t.root, dir); await v.store.flush();
    const times = () => Object.fromEntries(fs.readdirSync(dir).map(f => [f, fs.statSync(path.join(dir, f)).ino + ':' + fs.statSync(path.join(dir, f)).mtimeMs]));
    const a = times(); assert.ok(Object.keys(a).length > 200);
    await new Promise(k => setTimeout(k, 20));
    fs.writeFileSync(path.join(t.root, 'N5.md'), 'changed'); await v.update(['N5.md']); await v.store.flush();
    const b = times(); assert.equal(Object.keys(b).filter(f => a[f] !== b[f]).length, 1);
    await v.scan(); await v.store.flush(); assert.deepEqual(times(), b, 'a check that finds nothing writes nothing');
    await stop(v);
  } finally { t.rm(); }
});

test('an edit that keeps the date and the size is still seen', async () => {
  const t = makeVault({ 'Plan.md': '---\naccess: staff\n---\nx', 'Home.md': 'h' }), dir = path.join(t.root, '.saved'), f = path.join(t.root, 'Plan.md');
  try {
    fs.writeFileSync(f, '---\naccezz: staff\n---\nx'); fs.utimesSync(f, OLD, OLD);
    let v = await start(t.root, dir, { access: { rules: [] } }); assert.ok(viewFor(v).note('Plan.md')); await stop(v);
    await new Promise(k => setTimeout(k, 30));
    fs.writeFileSync(f, '---\naccess: staff\n---\nx'.padEnd(fs.statSync(f).size)); fs.utimesSync(f, OLD, OLD);   // now private; same date, same size
    v = await start(t.root, dir, { access: { rules: [] } });
    assert.equal(viewFor(v).note('Plan.md'), null); assert.equal(v.work.read, 1); await stop(v);
  } finally { t.rm(); }
});

test('a note read right after it changed, or with a date in the future, is read again', async () => {
  const t = makeVault({ 'A.md': 'a', 'B.md': 'b' }), dir = path.join(t.root, '.saved');
  try {
    let v = await start(t.root, dir, { age: 0 }); await stop(v);
    v = await start(t.root, dir); assert.equal(v.work.read, 2); await stop(v);
    const later = new Date(Date.now() + 3600e3); fs.utimesSync(path.join(t.root, 'A.md'), later, later);
    v = await start(t.root, dir); await stop(v);
    v = await start(t.root, dir); assert.equal(v.work.read, 1); await stop(v);
  } finally { t.rm(); }
});

test('damaged parts, another folder, other rules, and notes that cannot be read', async () => {
  const files = {}; for (let i = 0; i < 60; i++) files[`N${i}.md`] = 'text ' + i;
  const t = makeVault(files), dir = path.join(t.root, '.saved');
  try {
    let v = await start(t.root, dir); await stop(v);
    const names = fs.readdirSync(dir).sort(); assert.ok(names.every(n => /^[0-9a-f]{2}\.idx$/.test(n)));
    const part = n => v.store.parts.get(n.slice(0, 2)).size, lost = part(names[0]) + part(names[1]) + part(names[2]);
    fs.truncateSync(path.join(dir, names[0]), 20); fs.writeFileSync(path.join(dir, names[1]), ''); fs.writeFileSync(path.join(dir, names[2]), 'not an index');
    fs.writeFileSync(path.join(dir, 'zz.idx.tmp'), 'half');
    v = await start(t.root, dir); assert.equal(v.notes.size, 60); assert.equal(v.work.read, lost); await stop(v);
    v = await start(t.root, dir, { key: 'other' }); assert.equal(v.work.read, 60); await stop(v);
    // A purge reads everything, whatever is saved.
    v = await start(t.root, dir, { key: 'other' }); assert.equal(v.work.read, 0); await v.scan({ force: true }); assert.equal(v.work.read, 60); await stop(v);
    // Where nothing can be saved, the site still works.
    const warn = console.warn; const said = []; console.warn = m => said.push(m);
    try { v = await start(t.root, path.join(t.root, 'N1.md', 'index')); assert.equal(v.notes.size, 60); await stop(v); } finally { console.warn = warn; }
    assert.equal(said.length, 1);
    // What could not be read is never saved as if it were empty.
    const store = new IndexStore({ dir: path.join(t.root, '.s2') }); store.set('A.md', { mtimeMs: 1, size: 1, ctimeMs: 1 }, null, 1e12);
    assert.equal(store.get('A.md', { mtimeMs: 1, size: 1, ctimeMs: 1 }), null); store.close();
  } finally { t.rm(); }
});

test('a note that could not be read is read again after a restart', async () => {
  const t = makeVault({ 'A.md': '---\ntitle: Real title\n---\na' }), dir = path.join(t.root, '.saved'), fsp = require('fs/promises'), real = fsp.readFile;
  try {
    fsp.readFile = async (f, ...a) => { if (String(f).endsWith('A.md')) throw Object.assign(new Error('locked'), { code: 'EBUSY' }); return real(f, ...a); };
    let v; try { v = await start(t.root, dir); assert.equal(v.note('A.md').title, 'A'); await stop(v); } finally { fsp.readFile = real; }
    v = await start(t.root, dir); assert.equal(v.note('A.md').title, 'Real title'); await stop(v);
  } finally { t.rm(); }
});

test('forgetting what was saved: only its own files, in its own folder', async () => {
  const t = makeVault({ 'x.md': 'x' }), cache = new RenderCache({ dir: path.join(t.root, 'c') });
  try {
    const at = path.join(t.root, 'c/site'); fs.mkdirSync(at + '/index', { recursive: true });
    const page = 'a'.repeat(40) + '.json';
    for (const f of [page, 'notes.json', 'index/0f.idx', 'index/0f.idx.tmp', 'index/mine.txt']) fs.writeFileSync(path.join(at, f), 'x');
    assert.equal(await cache.forgetSaved('site', { index: false }), 1); assert.ok(fs.existsSync(path.join(at, 'index/0f.idx')));
    assert.equal(await cache.forgetSaved('site'), 2);
    assert.deepEqual(fs.readdirSync(at).sort(), ['index', 'notes.json']); assert.deepEqual(fs.readdirSync(at + '/index'), ['mine.txt']);
    for (const bad of ['..', '.', '', 'a/b', '../c']) { assert.equal(cache.indexDir(bad), null); assert.equal(await cache.forgetSaved(bad), 0); }
    assert.equal(new RenderCache({ dir: path.join(t.root, 'c'), enabled: false }).indexDir('site'), null);
  } finally { t.rm(); }
});

test('the server: kept for an open site, never for one with access rules unless asked, and old private pages are removed', async () => {
  const secret = 'index-store-secret-0123456789-abcdefgh';
  const t = makeVault({ 'open/A.md': 'a', 'priv/Bid.md': '---\naccess: staff\ntitle: BIDSECRET\n---\nBIDSECRET', 'priv/Home.md': 'h', 'asked/B.md': 'b', 'off/C.md': 'c' });
  for (const d of ['open/A.md', 'priv/Bid.md', 'priv/Home.md', 'asked/B.md', 'off/C.md']) fs.utimesSync(path.join(t.root, d), OLD, OLD);
  await new Promise(k => setTimeout(k, 2200));   // not read right after they were made
  const port = 31800 + Math.floor(Math.random() * 400), cfg = path.join(t.root, 'cfg.json'), saved = path.join(t.root, 'cache');
  const access = { secret, rules: [] };
  fs.writeFileSync(cfg, JSON.stringify({ port, host: '127.0.0.1', cacheDir: 'cache', warm: true, log: false, adminToken: 'admin-token', sites: [
    { slug: 'open', root: 'open' }, { slug: 'priv', root: 'priv', access }, { slug: 'asked', root: 'asked', access, saveIndex: true }, { slug: 'off', root: 'off', saveIndex: false }] }));
  // Left by an older version, or from before the site had rules.
  const old = path.join(saved, 'priv', 'b'.repeat(40) + '.json'); fs.mkdirSync(path.join(saved, 'priv/index'), { recursive: true });
  fs.writeFileSync(old, 'BIDSECRET'); fs.writeFileSync(path.join(saved, 'priv/index/0a.idx'), 'BIDSECRET');
  const run = async () => {
    const proc = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, WEBSIDIAN_CONFIG: cfg }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((ok, no) => { let out = ''; proc.stdout.on('data', d => { out += d; if (out.includes('listening')) ok(); }); proc.on('exit', c => no(new Error('exit ' + c))); setTimeout(() => no(new Error('no start')), 15000); });
    return proc;
  };
  const reads = async () => Object.fromEntries((await (await fetch(`http://127.0.0.1:${port}/_stats`, { headers: { authorization: 'Bearer admin-token', connection: 'close' } })).json()).sites.map(s => [s.slug, s.work.read]));
  let proc;
  try {
    proc = await run(); await reads();
    assert.equal(fs.existsSync(old), false); assert.equal(fs.existsSync(path.join(saved, 'priv/index/0a.idx')), false);
    const has = s => { try { return fs.readdirSync(path.join(saved, s, 'index')).length > 0; } catch { return false; } };
    for (const end = Date.now() + 8000; !(has('open') && has('asked')) && Date.now() < end;) await new Promise(k => setTimeout(k, 100));
    assert.deepEqual(['open', 'asked', 'priv', 'off'].map(has), [true, true, false, false]);
    const all = fs.readdirSync(saved, { recursive: true }).map(f => path.join(saved, String(f))).filter(f => fs.statSync(f).isFile());
    assert.ok(all.every(f => !fs.readFileSync(f).includes('BIDSECRET')));
    const gone = new Promise(k => proc.once('exit', k)); proc.kill(); await gone;
    proc = await run();
    assert.deepEqual(await reads(), { open: 0, priv: 2, asked: 0, off: 1 });
  } finally { if (proc) proc.kill(); await new Promise(k => setTimeout(k, 200)); t.rm(); }
});
