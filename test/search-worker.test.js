'use strict';
// Large sites are searched in a worker thread (src/searchworker.js). Are the answers the same as without it, for
// every reader? Is anything shown that became private while the worker was busy? What if the worker stops?
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeVault } = require('./helpers');
const { Vault } = require('../src/vault');
const { viewFor } = require('../src/access');
const { Renderer } = require('../src/render');
const { SearchIndex } = require('../src/search');

const r = new Renderer(), readText = (v, rel) => r.readText(v, rel);
const READERS = [undefined, { user: 'a', groups: ['company:co1'] }, { user: 'b', groups: ['company:co2', 'company:co3'] }, { user: 's', groups: ['staff'] }];
const ACCESS = { rules: [{ path: '{company}/Private', allow: ['company:{company}', 'staff'] }] };

async function setup(files, access = ACCESS) {
  const t = makeVault(files), vault = new Vault({ slug: 'x', root: t.root, access });
  await vault.scan();
  const index = new SearchIndex({ workerFrom: 1 }), local = new SearchIndex();
  return {
    vault, index, local,
    find: (q, reader, o = {}) => index.search(vault, viewFor(vault, reader), q, { readText, ...o }),
    plain: (q, reader, o = {}) => local.search(vault, viewFor(vault, reader), q, { readText, ...o }),
    write: async (rel, text) => { const f = path.join(t.root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); await vault.update([rel]); },
    remove: async rel => { fs.rmSync(path.join(t.root, rel)); await vault.update([rel]); },
    end: async () => { vault.close(); await index.worker.close(); t.rm(); },
  };
}

test('the same hits, order, scores and words as without a worker, for every reader, while notes change', async () => {
  const words = ['crane', 'pump', 'valve', 'safety', 'permit', 'تصريح', 'السلامة', 'welding', "O'Brien", '<b>bold</b>'];
  const text = i => `---\ntitle: ${words[i % 7]} ${i}\naliases: [nick${i % 11}]\n---\n` + Array.from({ length: 12 }, (x, k) => words[(i * 7 + k * 3) % words.length]).join(' ') + ` only${i}`;
  const files = {};
  for (let i = 0; i < 400; i++) files[`co${i % 5}/${i % 3 ? 'Public' : 'Private'}/N${i}.md`] = text(i);
  const s = await setup(files);
  const questions = ['crane', 'crane pump', 'saftey', 'تصريح', 'nick3', 'only17', 'perm', 'brien', 'nothinglikeit', 'bold'];
  try {
    for (let round = 0; round < 4; round++) {
      for (const reader of READERS) for (const q of questions) for (const limit of [1, 25, 50]) {
        assert.deepEqual(await s.find(q, reader, { limit }), await s.plain(q, reader, { limit }), `${q} ${limit} ${JSON.stringify(reader)} round ${round}`);
      }
      for (let k = 0; k < 6; k++) await s.write(`co${k % 5}/${k % 2 ? 'Public' : 'Private'}/New${round}-${k}.md`, text(round * 50 + k + 3));
      await s.write('co1/Public/N1.md', text(round * 13 + 2)); await s.remove(`co${(round * 15 + 4) % 5}/Public/N${round * 15 + 4}.md`);
    }
    assert.equal(s.index.byVault.get('x').ms, null, 'the index is in the worker only');
    const { n } = s.index.byVault.get('x'), stats = await s.index.worker.ask('stats', { n });
    const ms = s.local.byVault.get('x').ms;
    assert.deepEqual(stats, { documents: ms.documentCount, terms: ms.termCount, open: 0 });
    assert.equal(s.index.byVault.get('x').docs, ms.documentCount);
  } finally { await s.end(); }
});

test('allowed notes far down the list are found, and no words of the hidden ones leave the worker', async () => {
  const files = {};
  for (let i = 0; i < 1500; i++) files[`co1/Private/Crane ${i}.md`] = `---\ntitle: crane crane\n---\ncrane crane SECRET${i}`;
  files['co9/Plan.md'] = 'a long text in which the word is found once, so it comes last: crane. ' + 'other words '.repeat(60);
  const s = await setup(files);
  try {
    const seen = []; const ask = s.index.worker.ask;
    s.index.worker.ask = async function (m, a) { const v = await ask.call(this, m, a); seen.push([m, JSON.stringify(v)]); return v; };
    assert.deepEqual((await s.find('crane')).map(h => h.rel), ['co9/Plan.md']);
    const answers = seen.filter(([m]) => m !== 'apply');
    assert.ok(answers.some(([m]) => m === 'more')); assert.doesNotMatch(answers.map(a => a[1]).join(), /SECRET/);
    assert.equal((await s.find('crane', { user: 'a', groups: ['company:co1'] })).length, 25);
  } finally { await s.end(); }
});

test('a note that becomes private, hidden or removed while the worker is busy is not shown', async () => {
  for (const step of ['search', 'pick']) for (const how of ['private', 'removed']) {
    const s = await setup({ 'Plan.md': 'plans with WORDS', 'Other.md': 'plans too' }, { rules: [] });
    try {
      assert.equal((await s.find('plans')).length, 2);
      s.index.answers.clear();
      const ask = s.index.worker.ask; let changed = 0;
      s.index.worker.ask = async function (m, a) {
        const v = await ask.call(this, m, a);
        if (m === step && !changed++) { if (how === 'private') await s.write('Plan.md', '---\naccess: staff\n---\nplans with WORDS'); else await s.remove('Plan.md'); }
        return v;
      };
      assert.deepEqual((await s.find('plans')).map(h => h.rel), ['Other.md'], `${how} during ${step}`);
      assert.equal(changed, 1);
      assert.deepEqual((await s.find('plans')).map(h => h.rel), ['Other.md'], 'and nothing older is remembered');
      assert.equal((await s.find('plans', { user: 's', groups: ['staff'] })).length, how === 'private' ? 2 : 1);
      assert.equal((await s.index.worker.ask('stats', { n: s.index.byVault.get('x').n })).open, 0);
    } finally { await s.end(); }
  }
});

test('the indexed text may be newer than the list of notes: its own access line decides', async () => {
  const s = await setup({ 'Plan.md': 'old', 'Home.md': 'x' }, { rules: [] });
  try {
    fs.writeFileSync(path.join(s.vault.root, 'Plan.md'), '---\naccess: staff\n---\nNOWSECRET plans\n');   // the vault has not heard of it
    assert.deepEqual(await s.find('NOWSECRET'), []);
    assert.equal((await s.find('NOWSECRET', { user: 's', groups: ['staff'] })).length, 1);
  } finally { await s.end(); }
});

test('the same question at the same time is asked once for one kind of reader, never across readers', async () => {
  const s = await setup({ 'co1/Private/Bid.md': 'crane bid', 'Home.md': 'crane' });
  try {
    await s.find('home');
    const ask = s.index.worker.ask; let asked = 0;
    s.index.worker.ask = function (m, a) { if (m === 'search') asked++; return ask.call(this, m, a); };
    const mine = { user: 'a', groups: ['company:co1'] };
    const all = await Promise.all([s.find('crane'), s.find('crane'), s.find('crane', mine), s.find('crane', mine), s.find('crane')]);
    assert.deepEqual(all.map(h => h.length), [1, 1, 2, 2, 1]); assert.equal(asked, 2);
    await s.find('crane'); assert.equal(asked, 2, 'then it is remembered');
    assert.equal(s.index.asked.size, 0);
  } finally { await s.end(); }
});

test('a worker that stops: the search is done again with a new one, and one that keeps stopping is left alone', async () => {
  const s = await setup({ 'A.md': 'crane', 'B.md': 'pump' }), warn = console.warn, warned = [];
  console.warn = (...a) => warned.push(a.join(' '));
  const crash = () => s.index.worker.ask('crash').catch(() => {});
  try {
    assert.equal((await s.find('crane')).length, 1);
    const down = crash(), during = s.find('pump');   // asked while it is stopping
    assert.deepEqual((await during).map(h => h.rel), ['B.md']); await down;
    assert.equal(warned.length, 1);
    await crash(); assert.equal(s.index.byVault.size, 0);
    assert.equal((await s.find('crane')).length, 1);
    await crash();
    await assert.rejects(s.find('crane'), /keeps stopping/);
    s.index.worker.crashes = s.index.worker.crashes.map(t => t - 61e3);
    assert.equal((await s.find('crane')).length, 1, 'a minute later it is tried again');
    assert.equal(s.index.asked.size, 0); assert.equal(s.index.worker.waiting.size, 0);
  } finally { console.warn = warn; await s.end(); }
});

test('a purge while the index is being made leaves nothing behind', async () => {
  const files = {}; for (let i = 0; i < 200; i++) files[`N${i}.md`] = 'crane ' + i;
  const s = await setup(files);
  try {
    const first = s.find('crane'); await new Promise(k => setImmediate(k));
    const old = s.index.byVault.get('x').n; s.index.clear('x');
    const second = await s.find('crane', undefined, { limit: 50 });
    assert.equal((await first).length, 25); assert.equal(second.length, 50);
    const now = s.index.byVault.get('x').n; assert.notEqual(now, old);
    assert.equal((await s.index.worker.ask('stats', { n: now })).documents, 200);
    assert.equal((await s.index.worker.ask('stats', { n: old })).documents, 0);
  } finally { await s.end(); }
});

test('the worker never keeps a program running, but a search that is under way is finished', () => {
  const t = makeVault({ 'A.md': 'crane' });
  try {
    const code = `const { SearchIndex } = require('./src/search'), { Vault } = require('./src/vault'), { viewFor } = require('./src/access'), { Renderer } = require('./src/render');
      (async () => { const v = new Vault({ slug: 'x', root: process.argv[1] }), r = new Renderer(), i = new SearchIndex({ workerFrom: 1 }); await v.scan();
      console.log((await i.search(v, viewFor(v), 'crane', { readText: (x, rel) => r.readText(x, rel) })).length); })()`;
    const out = require('child_process').spawnSync(process.execPath, ['-e', code, t.root], { cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 15000 });
    assert.equal(out.stdout.trim(), '1', out.stderr); assert.equal(out.status, 0);
  } finally { t.rm(); }
});
