'use strict';
// Only what changed is processed (src/vault.js, src/vaultindex.js, src/access.js, src/render.js, src/search.js).
// Two questions: is the result always the same as working everything out from scratch, for every reader, and
// is the work really limited to what changed?
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const http = require('http');
const { spawn } = require('child_process');
const { makeVault } = require('./helpers');
const { Vault, compareOrder } = require('../src/vault');
const { viewFor, publicView, pathAllowed, ANON, SECRET_HEADER, VIEWER_HEADER } = require('../src/access');
const { Layer, byPath } = require('../src/vaultindex');
const { watchFolders } = require('../src/folderwatch');
const { Renderer, sameAnswers } = require('../src/render');
const { SearchIndex } = require('../src/search');
const { buildGraph } = require('../src/graph');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) { let v; try { v = await check(); } catch { v = false; } if (v) return v; if (Date.now() > end) assert.fail('never happened: ' + what); await sleep(40); }
}

// ---- the result --------------------------------------------------------------------------------------------

// What an index must contain, worked out the long way from the files a reader may see.
function fromScratch(vault, notes, files) {
  const bare = Object.assign(Object.create(Object.getPrototypeOf(vault)), { slug: vault.slug, basePath: '', folderNames: vault.folderNames, title: vault.title, home: vault.home });
  const names = new Map(), fileNames = new Map();
  const put = (m, k, v) => m.set(k, [...(m.get(k) || []), v].sort(byPath));
  for (const n of notes.values()) put(names, n.base.toLowerCase(), n.rel);
  for (const f of files.values()) put(fileNames, f.name.toLowerCase(), f.rel);
  Object.assign(bare, { notes, files, byBase: names, fileByBase: fileNames });
  const back = {};
  for (const n of notes.values()) for (const to of new Set(n.links.map(t => bare.resolveNote(t, n.rel)))) if (to && to !== n.rel) (back[to] = back[to] || []).push(n.rel);
  for (const k of Object.keys(back)) back[k].sort(byPath);
  const visible = [...notes.values()].filter(n => !n.hidden).sort((a, b) => byPath(a.rel, b.rel));
  const folderNote = f => { if (!f) return null; for (const c of [`${f}/${f.split('/').pop()}.md`, `${f}/index.md`]) { const n = notes.get(c); if (n && !n.hidden) return c; } return null; };
  const inTree = [...visible.map(n => ({ rel: n.rel, folder: n.folder, order: n.data.order, title: n.title })), ...[...files.values()].filter(f => f.ext === '.base').map(f => ({ rel: f.rel, folder: f.folder, title: f.base, isBase: true }))];
  const folders = new Set(['']);
  for (const n of inTree) for (let f = n.folder; f; f = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '') folders.add(f);
  const tree = f => {
    const own = folderNote(f), note = own && notes.get(own);
    const subs = [...folders].filter(x => x && (x.includes('/') ? x.slice(0, x.lastIndexOf('/')) : '') === f).map(tree).sort((a, b) => compareOrder(a.order, b.order, a.name, b.name));
    const list = inTree.filter(n => n.folder === f && n.rel !== own).sort((a, b) => compareOrder(a.order, b.order, a.rel, b.rel)).map(n => [n.rel, n.title]);
    return { name: f.split('/').pop(), path: f, rel: own, order: note ? note.data.order : undefined, title: f ? (note ? vault.folderNames[f.split('/').pop()] || note.title : undefined) : vault.title, folders: subs, notes: list, count: list.length + subs.reduce((s, x) => s + x.count + (x.rel ? 1 : 0), 0) };
  };
  const neighbours = {};
  for (const n of visible) {
    if (folderNote(n.folder) === n.rel) { neighbours[n.rel] = [null, null]; continue; }
    const s = visible.filter(x => x.folder === n.folder && folderNote(x.folder) !== x.rel).sort((a, b) => compareOrder(a.data.order, b.data.order, a.rel, b.rel));
    const i = s.indexOf(n);
    neighbours[n.rel] = [i > 0 ? s[i - 1].rel : null, i < s.length - 1 ? s[i + 1].rel : null];
  }
  const filesIn = {};
  for (const f of files.values()) (filesIn[f.folder] = filesIn[f.folder] || []).push(f.rel);
  for (const k of Object.keys(filesIn)) filesIn[k].sort(byPath);
  return { notes: [...notes.keys()].sort(byPath), files: [...files.keys()].sort(byPath), names: sorted(names), fileNames: sorted(fileNames), back: sortKeys(back), visible: visible.map(n => n.rel), count: visible.length, tree: tree(''), neighbours, filesIn: sortKeys(filesIn) };
}
const sortKeys = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
const sorted = m => sortKeys(Object.fromEntries([...m]));

// The same, as the index has it.
function asKept(v) {
  const tree = n => ({ name: n.name, path: n.path, rel: n.rel, order: n.order, title: n.rel || !n.path ? n.title : undefined, folders: n.folders.map(tree), notes: n.notes.map(x => [x.rel, x.title]), count: n.count });
  const neighbours = {};
  for (const n of v.visibleNotesSorted()) { const x = v.neighbours(n.rel); neighbours[n.rel] = [x.prev && x.prev.rel, x.next && x.next.rel]; }
  const filesIn = {};
  for (const f of v.filesIn.keys()) filesIn[f] = v.filesOf(f).map(x => x.rel).sort(byPath);
  assert.equal(v.notes.size, [...v.notes.keys()].length); assert.equal(v.files.size, [...v.files.values()].length);
  return { notes: [...v.notes.keys()].sort(byPath), files: [...v.files.keys()].sort(byPath), names: sorted(v.byBase), fileNames: sorted(v.fileByBase), back: sorted(v.backlinks), visible: v.visibleNotesSorted().map(n => n.rel), count: v.visibleCount, tree: tree(v.getTree()), neighbours, filesIn: sortKeys(filesIn) };
}

const ACCESS = { rules: [{ path: '{c}/Private', allow: ['company:{c}', 'staff'] }, { path: '**/Members', allow: ['signed-in'] }, { path: 'co1/Private/Deep', allow: ['boss'] }] };
const READERS = [ANON, { user: 'm', groups: [] }, { user: 'a', groups: ['company:co1'] }, { user: 's', groups: ['staff'] }, { user: 'b', groups: ['boss', 'company:co1', 'team'] }];
function groupsOf(n) { return n.access; }
function mayRead(vault, entry, viewer) {
  const g = groupsOf(entry);
  return pathAllowed(vault.access, entry.rel, viewer) && (!g || g.some(x => x === 'public' || (x === 'signed-in' ? viewer.user !== null : viewer.groups.includes(x))));
}
function checkAll(vault, where) {
  for (const viewer of READERS) {
    const only = m => new Map([...m].filter(([, e]) => mayRead(vault, e, viewer)));
    const view = viewFor(vault, viewer);
    assert.deepEqual(asKept(view), fromScratch(vault, only(vault.notes), only(vault.files)), `${where}: ${viewer.user || 'visitor'}`);
  }
  assert.deepEqual(asKept(vault), fromScratch(vault, vault.notes, vault.files), where + ': everything');
}

test('hundreds of random changes: always the same as working it out from scratch, for every reader', async () => {
  const seed0 = Number(process.env.SEED) || 1 + Math.floor(Math.random() * 1e6);
  for (let round = 0; round < 3; round++) {
    let seed = seed0 + round;
    const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    const pick = a => a[rnd(a.length)];
    const FOLDERS = ['', 'co1', 'co2', 'co1/Private', 'co1/Private/Deep', 'co2/Private', 'co1/Members', 'co2/Projects', 'Guides', 'Guides/A'];
    const NAMES = ['Home', 'Services', 'services', 'Plan', 'co1', 'co2', 'index', 'A', 'Note 10', 'Note 9', 'Sketch.excalidraw'];
    const target = () => pick([pick(NAMES), `${pick(FOLDERS) || 'x'}/${pick(NAMES)}`, '../' + pick(NAMES), 'Nowhere', pick(NAMES) + '.md']);
    const text = () => {
      const fm = [];
      if (rnd(3) === 0) fm.push(`title: T${rnd(5)}`);
      if (rnd(3) === 0) fm.push(`order: ${rnd(4)}`);
      if (rnd(4) === 0) fm.push(pick(['access: staff', 'access: signed-in', 'access: [boss, staff]', 'access: public', 'access:', 'access: company:co1', 'bad: [yaml\naccess: staff']));
      if (rnd(6) === 0) fm.push('publish: false');
      return (fm.length ? `---\n${fm.join('\n')}\n---\n` : '') + `text ${rnd(1e6)} ` + Array.from({ length: rnd(4) }, () => `[[${target()}]]`).join(' ') + (rnd(5) === 0 ? ' #tag' : '');
    };
    const t = makeVault({ 'Home.md': 'start [[Plan]]' });
    const vault = new Vault({ slug: 'f', root: t.root, title: 'Fuzz', access: ACCESS, folderNames: { Guides: 'The Guides' } });
    try {
      await vault.scan();
      const at = rel => path.join(t.root, rel);
      for (let step = 0; step < 60; step++) {
        const touched = [], log = [];
        for (let k = 1 + rnd(4); k > 0; k--) {
          const all = []; (function walk(d) { for (const e of fs.readdirSync(at(d) || t.root, { withFileTypes: true })) { const r = d ? d + '/' + e.name : e.name; if (e.isDirectory()) walk(r); else all.push(r); } })('');
          const folder = pick(FOLDERS), op = rnd(9);
          const file = (folder ? folder + '/' : '') + pick(NAMES) + pick(['.md', '.md', '.md', '.png', '.base']);
          if (op <= 4 || !all.length) { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), file.endsWith('.md') ? text() : 'x'.repeat(rnd(9))); touched.push(file); log.push('write ' + file); }
          else if (op <= 6) { const f = pick(all); fs.rmSync(at(f)); touched.push(f); log.push('delete ' + f); }
          else if (op === 7) { const f = pick(all), to = (folder ? folder + '/' : '') + pick(NAMES) + path.extname(f); fs.mkdirSync(path.dirname(at(to)), { recursive: true }); fs.renameSync(at(f), at(to)); touched.push(f, to); log.push(`move ${f} → ${to}`); }
          else {
            // a whole folder moves, comes back or goes: only the folder itself is reported
            const from = pick(FOLDERS.slice(1)), to = pick(['co3', 'Guides/B', 'co2/Private/Old', 'co1/Members/X']);
            if (fs.existsSync(at(from)) && !to.startsWith(from + '/') && !fs.existsSync(at(to))) { fs.mkdirSync(path.dirname(at(to)), { recursive: true }); fs.renameSync(at(from), at(to)); touched.push(from, to); log.push(`folder ${from} → ${to}`); }
            else if (fs.existsSync(at(from)) && rnd(2)) { fs.rmSync(at(from), { recursive: true }); touched.push(from); log.push('folder gone ' + from); }
          }
        }
        if (rnd(3) === 0) viewFor(vault, pick(READERS));   // some views exist before the change, some do not
        await vault.update(touched, { deep: () => true });
        const where = `SEED=${seed0} round ${round} step ${step} (${log.join('; ')})`;
        // Nothing was overlooked: a full comparison finds no difference.
        const gen = vault.contentGen;
        if (step % 5 === 0) { await vault.scan(); assert.equal(vault.contentGen, gen, where + ': the full check found something the update missed'); }
        checkAll(vault, where);
      }
      // A vault that has just started gets the same fingerprints, so browsers' copies stay valid after a restart.
      const fresh = new Vault({ slug: 'f', root: t.root, title: 'Fuzz', access: ACCESS, folderNames: { Guides: 'The Guides' } });
      await fresh.scan();
      for (const viewer of READERS) for (const k of ['listHash', 'linkHash', 'metaHash']) assert.equal(viewFor(vault, viewer)[k], viewFor(fresh, viewer)[k], `SEED=${seed0} ${k} ${viewer.user}`);
    } finally { vault.close(); t.rm(); }
  }
});

test('a layer reads through, and never changes what is below it', () => {
  const under = new Map([['a', 1], ['b', 2]]), l = new Layer(under);
  l.set('a', 10).set('c', 3); assert.equal(l.delete('b'), true); assert.equal(l.delete('zz'), false);
  assert.deepEqual([...l].sort(), [['a', 10], ['c', 3]]); assert.equal(l.size, 2);
  assert.equal(l.has('b'), false); assert.equal(l.get('b'), undefined);
  l.set('b', 5); l.delete('c'); l.delete('c');
  assert.deepEqual([...l.keys()].sort(), ['a', 'b']); assert.deepEqual([...l.values()].sort(), [10, 5]); assert.equal(l.size, 2);
  const seen = []; l.forEach((v, k) => seen.push(k + v)); assert.deepEqual(seen.sort(), ['a10', 'b5']);
  assert.deepEqual([...under], [['a', 1], ['b', 2]]);
});

test('a reader\'s view costs what it adds, and never reaches into the public view', async () => {
  const files = { 'Home.md': '[[Bid]] [[Open]]' };
  for (let i = 0; i < 300; i++) { files[`co${i}/co${i}.md`] = `[[Open]] c${i}`; files[`co${i}/Private/Bid.md`] = `secret [[Open]] [[co${i}]]`; files[`co${i}/Private/f.pdf`] = 'x'; }
  files['Open.md'] = 'open';
  const t = makeVault(files);
  const vault = new Vault({ slug: 'x', root: t.root, access: ACCESS });
  try {
    await vault.scan();
    const anon = viewFor(vault), before = JSON.stringify(asKept(anon));
    const view = viewFor(vault, { user: 'u', groups: ['company:co7'] });
    assert.deepEqual([...view.notes.own.keys()], ['co7/Private/Bid.md']);
    assert.deepEqual([...view.files.own.keys()], ['co7/Private/f.pdf']);
    let own = 0; for (const k of Object.keys(view)) if (view[k] instanceof Layer) own += view[k].own.size;
    assert.ok(own < 25, `the layer holds ${own} entries, not ${anon.notes.size}`);
    assert.equal(view.folderNode('co8'), anon.folderNode('co8'), 'folders that are the same are shared');
    assert.notEqual(view.folderNode('co7'), anon.folderNode('co7'));
    assert.equal(view.resolveNote('Bid', 'Home.md'), 'co7/Private/Bid.md'); assert.equal(anon.resolveNote('Bid', 'Home.md'), null);
    assert.deepEqual(view.backlinksOf('co7/Private/Bid.md').map(n => n.rel), ['Home.md']);
    assert.equal(view.backlinksOf('Open.md').length, 302); assert.equal(anon.backlinksOf('Open.md').length, 301);
    viewFor(vault, { user: 's', groups: ['staff'] }); view.getTree(); view.visibleNotesSorted(); buildGraph(view);
    assert.equal(JSON.stringify(asKept(anon)), before);
    for (const rel of ['co7/Private/Bid.md', 'co7/Private/f.pdf']) assert.equal(anon.note(rel) || anon.file(rel), null);

    // A note that becomes private leaves the public view in the same step, also for a view made earlier.
    fs.writeFileSync(path.join(t.root, 'Open.md'), '---\naccess: staff\n---\nopen');
    await vault.update(['Open.md']);
    assert.equal(anon.note('Open.md'), null); assert.equal(view.note('Open.md'), null);
    assert.equal(anon.resolveNote('Open', ''), null); assert.equal(viewFor(vault, { user: 's', groups: ['staff'] }).resolveNote('Open', ''), 'Open.md');
    assert.equal(anon.backlinks.has('Open.md'), false);
  } finally { vault.close(); t.rm(); }
});

// ---- the work ----------------------------------------------------------------------------------------------

test('work: one change reads one file, and a check that finds nothing changes nothing', async () => {
  const files = {}; for (let i = 0; i < 400; i++) files[`f${i % 20}/Note ${i}.md`] = `n${i} [[Note ${(i + 1) % 400}]]`;
  const t = makeVault(files);
  const vault = new Vault({ slug: 'x', root: t.root });
  try {
    await vault.scan();
    const state = () => [vault.indexGen, vault.contentGen, vault.listHash, vault.linkHash, vault.metaHash].join();
    const nodes = () => vault.getTree().folders.map(f => [f.path, f]);
    const work = async f => { const a = { ...vault.work }; await f(); return Object.fromEntries(Object.entries(vault.work).map(([k, v]) => [k, v - a[k]])); };
    const was = state();
    assert.deepEqual(await work(() => vault.scan()), { scans: 1, checked: 400, read: 0, missed: 0 });
    assert.equal(state(), was);

    const old = new Map(nodes()); for (const f of old.values()) f.notes;
    const [gen, content] = [vault.indexGen, vault.contentGen];
    fs.writeFileSync(path.join(t.root, 'f3/Note 3.md'), 'other words [[Note 4]]');
    assert.deepEqual(await work(() => vault.update(['f3/Note 3.md'])), { scans: 0, checked: 1, read: 1, missed: 0 });
    assert.deepEqual([vault.indexGen, vault.contentGen], [gen, content + 1], 'only its text changed: nothing other pages show');
    for (const [p, f] of nodes()) assert.equal(f, old.get(p), p);

    fs.writeFileSync(path.join(t.root, 'f3/Note 3.md'), '---\ntitle: New title\n---\nother words [[Note 5]]');
    await vault.update(['f3/Note 3.md']);
    assert.equal(vault.indexGen, gen + 1);
    for (const [p, f] of nodes()) (p === 'f3' ? assert.notEqual : assert.equal)(f, old.get(p), p);
    assert.equal(vault.folderNode('f3').notes.find(n => n.rel === 'f3/Note 3.md').title, 'New title');
    assert.ok(vault.backlinksOf('f5/Note 5.md').some(n => n.rel === 'f3/Note 3.md')); assert.ok(!vault.backlinksOf('f4/Note 4.md').some(n => n.rel === 'f3/Note 3.md'));

    // Same size, same time, other text (a restored file): read again because it was named.
    const twin = path.join(t.root, 'f7/Note 7.md'), write = title => { fs.writeFileSync(twin, `---\ntitle: ${title}\n---\n`); fs.utimesSync(twin, 1700000000, 1700000000); };
    write('AAAA'); await vault.update(['f7/Note 7.md']); write('BBBB'); await vault.update(['f7/Note 7.md']);
    assert.equal(vault.note('f7/Note 7.md').title, 'BBBB');
    write('CCCC'); await vault.scan(); assert.equal(vault.note('f7/Note 7.md').title, 'BBBB', 'a comparison cannot see it');
    await vault.scan({ force: true }); assert.equal(vault.note('f7/Note 7.md').title, 'CCCC');

    // Only links to the new name are looked at again.
    let asked = 0; const real = vault._relink; vault._relink = function (rel) { asked++; return real.call(this, rel); };
    fs.writeFileSync(path.join(t.root, 'f1/Brand new.md'), 'hello'); await vault.update(['f1/Brand new.md']);
    assert.equal(asked, 1); delete vault._relink;
    assert.deepEqual(await work(() => vault.update(['.git/index', '.trash/x.md', '../outside.md', 'f1/nothing here.md'])), { scans: 0, checked: 0, read: 0, missed: 0 });
  } finally { vault.close(); t.rm(); }
});

test('work: the root cannot be read for a moment: the site keeps its pages', async () => {
  const t = makeVault({ 'A.md': 'a' });
  const vault = new Vault({ slug: 'x', root: t.root }); await vault.scan();
  const warn = console.warn; console.warn = () => {};
  try { vault.root = path.join(t.root, 'gone'); await vault.scan(); assert.equal(vault.notes.size, 1); } finally { console.warn = warn; vault.close(); t.rm(); }
});

test('the watchdog: edits, new, moved and removed files and folders, without a full scan', async () => {
  const t = makeVault({ 'Home.md': '[[Late]]', 'a/One.md': 'one', 'a/b/Two.md': 'two', 'node_modules/x.md': 'no' });
  const vault = new Vault({ slug: 'x', root: t.root, exclude: ['node_modules'] });
  const at = (...p) => path.join(t.root, ...p);
  try {
    await vault.scan(); vault.watch(); await sleep(300);
    const scans = vault.work.scans;
    fs.writeFileSync(at('a/One.md'), '---\ntitle: Uno\n---\none');
    await until(() => vault.note('a/One.md').title === 'Uno', 'an edit');
    fs.writeFileSync(at('Late.md'), 'late');
    await until(() => vault.backlinksOf('Late.md').length === 1, 'a new note gets its link');
    fs.mkdirSync(at('co/Projects/Deep'), { recursive: true });
    for (let i = 0; i < 30; i++) fs.writeFileSync(at('co/Projects/Deep', `P${i}.md`), 'p' + i);
    fs.writeFileSync(at('co/co.md'), '---\ntitle: Company\n---\n');
    await until(() => vault.note('co/co.md') && vault.folderNode('co/Projects/Deep') && vault.folderNode('co/Projects/Deep').count === 30, 'a copied company folder');
    fs.renameSync(at('co'), at('renamed'));
    await until(() => vault.note('renamed/co.md') && vault.folderNode('renamed/Projects/Deep').count === 30 && !vault.note('co/co.md') && !vault.folderNode('co'), 'a renamed folder');
    fs.renameSync(at('Late.md'), at('a/b/Late.md'));
    await until(() => vault.note('a/b/Late.md') && !vault.note('Late.md'), 'a moved note');
    fs.rmSync(at('a'), { recursive: true });
    await until(() => !vault.folderNode('a') && vault.notes.size === 32, 'a removed folder');
    // Saving the way editors do: write next to it, then swap.
    fs.writeFileSync(at('Home.md.tmp'), '---\ntitle: Swapped\n---\n'); fs.renameSync(at('Home.md.tmp'), at('Home.md'));
    await until(() => vault.note('Home.md').title === 'Swapped', 'a swapped file');
    // Node's own watch on Linux follows the replaced file, and never reports the new one.
    fs.writeFileSync(at('Home.md'), '---\ntitle: Edited after the swap\n---\n');
    await until(() => vault.note('Home.md').title === 'Edited after the swap', 'an edit after a swap');
    fs.writeFileSync(at('renamed/Projects/Deep/P3.md'), '---\ntitle: Moved and edited\n---\n');
    await until(() => vault.note('renamed/Projects/Deep/P3.md').title === 'Moved and edited', 'an edit in a moved folder');
    fs.mkdirSync(at('renamed/New folder')); fs.writeFileSync(at('renamed/New folder/N.md'), 'n');
    await until(() => vault.note('renamed/New folder/N.md'), 'a new folder in a moved folder');
    fs.rmSync(at('renamed/New folder'), { recursive: true });
    await until(() => !vault.note('renamed/New folder/N.md'), 'and it is removed');
    assert.equal(vault.file('Home.md.tmp'), null);
    // Constant writing does not hold changes back.
    let n = 0; const noise = setInterval(() => fs.writeFileSync(at('noise.txt'), String(n++)), 50);
    try { fs.writeFileSync(at('Quick.md'), 'q'); await until(() => vault.note('Quick.md'), 'a change during constant writing', 3000); } finally { clearInterval(noise); }
    // New folders are read again a little later (after 2 s and 10 s); that is not what is measured here.
    await sleep(700); for (const t of vault._settling || []) clearTimeout(t);
    const before = { ...vault.work };
    fs.mkdirSync(at('.git/objects'), { recursive: true }); for (let i = 0; i < 20; i++) fs.writeFileSync(at('.git/objects', 'o' + i), 'x');
    fs.writeFileSync(at('node_modules/y.md'), 'no');
    await sleep(700);
    assert.equal(vault.note('node_modules/y.md'), null);
    assert.ok(vault.work.checked - before.checked <= 2, 'git and excluded folders cost nothing'); assert.equal(vault.work.read, before.read);
    if (process.platform === 'win32' || process.platform === 'darwin') {
      fs.renameSync(at('Quick.md'), at('QUICK.md'));
      await until(() => vault.note('QUICK.md') && !vault.note('Quick.md'), 'only upper and lower case changed');
    }
    assert.equal(vault.work.scans - scans <= 1, true, `${vault.work.scans - scans} full scans`);
    const gen = vault.contentGen; await vault.scan(); assert.equal(vault.contentGen, gen, 'nothing was overlooked');
  } finally { vault.close(); t.rm(); }
});

test('many notes with one name: always in the order of a full sort, without sorting them all each time', async () => {
  const { VaultIndex } = require('../src/vaultindex');
  const ix = Object.create(VaultIndex.prototype), map = new Map(), all = [];
  let seed = 3; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const names = ['a', 'A', 'b', 'é', 'e', 'É', '2', '10', '02', 'ا', 'أ', 'z z', 'z-z', '', '_'];
  for (let i = 0; i < 1500; i++) { const rel = names[rnd(15)] + names[rnd(15)] + rnd(9) + '/' + names[rnd(15)] + '.md'; if (!all.includes(rel)) all.push(rel); ix._insert(map, 'n', rel); ix._insert(map, 'n', rel); }
  assert.deepEqual(map.get('n'), [...all].sort(byPath));
  const before = map.get('n'); ix._insert(map, 'n', 'new.md'); assert.equal(before.length, all.length, 'a list somebody may be reading is not changed');

  let compared = 0;
  const { collator } = require('../src/vaultindex'), compare = collator.compare;
  Object.defineProperty(collator, 'compare', { configurable: true, value: (a, b) => { compared++; return compare(a, b); } });
  try { const m = new Map(); for (let i = 0; i < 2000; i++) ix._insert(m, 'n', `co${(i * 7919) % 2000}/Services.md`); assert.equal(m.get('n').length, 2000); } finally { delete collator.compare; }
  assert.ok(compared > 0 && compared < 2000 * 12, compared + ' comparisons');
});

test('a new folder is read once, however many of its folders and files are reported', async () => {
  const t = makeVault({ 'Home.md': 'h' });
  const vault = new Vault({ slug: 'x', root: t.root });
  try {
    await vault.scan();
    fs.mkdirSync(path.join(t.root, 'co/Projects/Deep'), { recursive: true });
    const files = []; for (let i = 0; i < 30; i++) { files.push(`co/Projects/Deep/P${i}.md`); fs.writeFileSync(path.join(t.root, files[i]), 'p'); }
    const before = vault.work.checked;
    await vault.update(['co/Projects/Deep', ...files, 'co/Projects', 'co'], { deep: () => true });
    assert.equal(vault.folderNode('co/Projects/Deep').count, 30);
    assert.equal(vault.work.checked - before, 30);
  } finally { vault.close(); t.rm(); }
});

test('one watch per folder (Linux): ignored folders are left alone, and a refused watch is reported once', async () => {
  const t = makeVault({ 'Home.md': 'h', 'a/One.md': '1', 'a/b/Two.md': '2', 'c/Three.md': '3', '.git/x': 'x', 'node_modules/y.md': 'y' });
  const real = fs.watch, opened = [], closed = [], refused = new Set(); let w;
  fs.watch = dir => {
    const rel = path.relative(t.root, dir).split(path.sep).join('/');
    if (refused.has(rel)) throw Object.assign(new Error('System limit for number of file watchers reached'), { code: 'ENOSPC' });
    opened.push(rel); return { on() {}, close() { closed.push(rel); } };
  };
  try {
    let failures = 0;
    const start = () => watchFolders(t.root, { skip: rel => rel.startsWith('.') || rel === 'node_modules', heard() {}, failed() { failures++; } });
    w = start(); await w.ready;
    assert.deepEqual(opened.sort(), ['', 'a', 'a/b', 'c']); assert.equal(w.complete, true);
    fs.renameSync(path.join(t.root, 'a'), path.join(t.root, 'd'));
    await w.refresh('a'); await w.refresh('d'); await w.refresh('Home.md');
    assert.deepEqual(closed.sort(), ['a', 'a/b'], 'a moved folder is not watched under its old name');
    assert.equal(w.size, 4); assert.ok(opened.includes('d/b'));
    w.close(); assert.equal(w.size, 0);
    refused.add('c'); refused.add('d/b'); w = start(); await w.ready;
    assert.equal(w.complete, false); assert.equal(failures, 1); assert.equal(w.size, 2);
  } finally { fs.watch = real; if (w) w.close(); t.rm(); }
});

test('when some folders cannot be watched, all files are checked every minute', () => {
  const vault = new Vault({ slug: 'x', root: __dirname }), real = global.setTimeout, waits = [];
  global.setTimeout = (f, ms) => { waits.push(ms); return { unref() {} }; };
  try {
    vault._every = 300;
    vault._watcher = { complete: true, close() {} }; vault._planCheck();
    vault._watcher = { complete: false, close() {} }; vault._planCheck();
  } finally { global.setTimeout = real; vault.close(); }
  assert.deepEqual(waits, [300000, 60000]);
});

test('the safety check: less often while it finds nothing, often again after the watchdog missed something', async () => {
  const t = makeVault({ 'A.md': 'a' });
  const vault = new Vault({ slug: 'x', root: t.root });
  try {
    await vault.scan();
    let opened = 0; vault._openWatcher = function () { opened++; this._watcher = { close() {} }; };   // a watchdog that hears nothing
    vault.watch();
    const every = [];
    for (let i = 0; i < 4; i++) { every.push(vault._every); await vault._check(); }
    assert.deepEqual([...every, vault._every], [60, 120, 240, 300, 300]);
    fs.writeFileSync(path.join(t.root, 'B.md'), 'b');
    await vault._check();
    assert.ok(vault.note('B.md')); assert.equal(vault._every, 60); assert.equal(vault.work.missed, 1); assert.equal(opened, 2, 'and it is started again');
    // It has never heard anything, so it may be on a drive that reports nothing: once a minute, until it does.
    await vault._check(); await vault._check(); assert.equal(vault._every, 60);
    vault._heard('change', 'B.md'); await until(() => !vault._pending.size, 'the change is handled'); vault._lastEvent = 0;
    await vault._check(); assert.equal(vault._every, 120);
    // A watchdog that does hear changes and misses one gets its longer waits back.
    fs.writeFileSync(path.join(t.root, 'C.md'), 'c');
    await vault._check(); assert.equal(vault._every, 60); await vault._check(); assert.equal(vault._every, 120);
    // A folder shared with another computer: always once a minute.
    vault._shared = 'NFS'; await vault._check(); await vault._check(); assert.equal(vault._every, 60);
  } finally { vault.close(); t.rm(); }
});

test('links out of the vault are not followed, and other spellings are not trusted', async t0 => {
  const t = makeVault({ 'In.md': 'in', 'real/X.md': 'x' }), out = makeVault({ 'Secret.md': 'OUTSIDE', 'sub/More.md': 'OUTSIDE' });
  const vault = new Vault({ slug: 'x', root: t.root });
  try {
    await vault.scan();
    try { fs.symlinkSync(out.root, path.join(t.root, 'link'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { return t0.skip('links cannot be made here'); }
    await vault.update(['link', 'link/Secret.md', 'link/sub', 'link/sub/More.md'], { deep: () => true });
    assert.deepEqual([...vault.notes.keys()].sort(), ['In.md', 'real/X.md']);
    // A folder replaced by a link to somewhere else.
    fs.rmSync(path.join(t.root, 'real'), { recursive: true });
    fs.symlinkSync(out.root, path.join(t.root, 'real'), process.platform === 'win32' ? 'junction' : 'dir');
    await vault.update(['real/Secret.md', 'real/X.md'], { deep: () => true });
    assert.deepEqual([...vault.notes.keys()], ['In.md']);
    await vault.update(['IN.MD', 'in.md']);
    assert.deepEqual([...vault.notes.keys()], ['In.md']);
    // A change reported in another spelling still reaches the real file (Windows and macOS ignore case).
    fs.writeFileSync(path.join(t.root, 'In.md'), '---\ntitle: Changed\n---\n'); await vault.update(['IN.md']);
    assert.equal(vault.note('In.md').title, 'Changed');
    if (process.platform === 'win32' || process.platform === 'darwin') {
      fs.renameSync(path.join(t.root, 'In.md'), path.join(t.root, 'iN.md')); await vault.update(['iN.md']);
      assert.deepEqual([...vault.notes.keys()], ['iN.md'], 'only the new spelling is left');
    }
  } finally { vault.close(); t.rm(); out.rm(); }
});

// ---- rendered pages ----------------------------------------------------------------------------------------

test('a rendered page stays until something it uses changes', async () => {
  const t = makeVault({ 'A.md': '[[B]] [[Later]] ![[pic.png]] ![[C]] [md](sub/D.md) ![[Sketch.excalidraw]]', 'B.md': 'b', 'C.md': '---\ntitle: Cee\n---\nc', 'sub/D.md': 'd', 'other/E.md': 'e' });
  const vault = new Vault({ slug: 'x', root: t.root }), r = new Renderer();
  const w = async (rel, text) => { fs.mkdirSync(path.dirname(path.join(t.root, rel)), { recursive: true }); fs.writeFileSync(path.join(t.root, rel), text); await vault.update([rel]); };
  const rm = async rel => { fs.rmSync(path.join(t.root, rel)); await vault.update([rel]); };
  try {
    await vault.scan();
    let page = JSON.parse(JSON.stringify(await r.render(vault, 'A.md')));   // as it comes back from the disk
    const check = async (kept, what) => {
      const fresh = await r.render(vault, 'A.md');
      assert.equal(sameAnswers(vault, page), kept, what);
      if (kept) assert.equal(page.html, fresh.html, what); else { assert.notEqual(page.html, fresh.html, what); page = fresh; }
    };
    await check(true, 'nothing changed');
    await w('other/F.md', 'f'); await w('other/photo.png', 'x'); await rm('other/E.md'); await w('B.md', 'other text');
    await check(true, 'other files come, go and change');
    await w('Later.md', 'x'); await check(false, 'a link gets its note');
    await w('pic.png', 'x'); await check(false, 'a picture appears');
    await w('sub/sub.md', 's'); await check(true, 'a folder note elsewhere');
    await w('B/B.md', 'b2'); await check(true, 'another note of the same name further away');
    await rm('B.md'); await check(false, 'a link moves to another note');
    await w('C.md', '---\ntitle: New\n---\nc'); await check(false, 'the title of an embedded note');
    await rm('sub/D.md'); await check(false, 'a Markdown link loses its note');
    await w('Sketch.excalidraw', '{}'); await check(false, 'a drawing appears');
    await w('Later/index.md', 'i'); await rm('Later.md'); await check(false, 'a note is gone');
  } finally { vault.close(); t.rm(); }
});

test('a page with very many links is tied to the whole list of files instead', async () => {
  const t = makeVault({ 'A.md': Array.from({ length: 3200 }, (x, i) => `[[N${i}]]`).join(' '), 'B.md': 'b' });
  const vault = new Vault({ slug: 'x', root: t.root });
  try {
    await vault.scan();
    const page = JSON.parse(JSON.stringify(await new Renderer().render(vault, 'A.md')));
    assert.equal(page.asked, null); assert.equal(sameAnswers(vault, page), true);
    fs.writeFileSync(path.join(t.root, 'N5.md'), 'x'); await vault.update(['N5.md']);
    assert.equal(sameAnswers(vault, page), false);
  } finally { vault.close(); t.rm(); }
});

// ---- search ------------------------------------------------------------------------------------------------

test('search: only changed notes are read, one job for everybody, and it answers during a large update', async () => {
  const word = i => 'x' + require('crypto').createHash('md5').update('w' + i).digest('hex').slice(0, 14);   // unlike each other: the search forgives typing mistakes
  const files = {}; for (let i = 0; i < 600; i++) files[`f${i % 6}/N${i}.md`] = `common ${word(i)}`;
  files['Secret.md'] = 'common hiddenword';
  const t = makeVault(files), r = new Renderer(), index = new SearchIndex();
  const vault = new Vault({ slug: 'x', root: t.root, access: { rules: [] } });
  const w = (rel, text) => fs.writeFileSync(path.join(t.root, rel), text);
  let read = 0, hold = null;
  const text = async (v, rel) => { read++; if (hold) await hold; return r.readText(v, rel); };
  const find = async (q, viewer) => index.find(await index.ensure(vault, text), viewFor(vault, viewer), q).map(h => h.rel);
  try {
    await vault.scan();
    const all = await Promise.all(Array.from({ length: 12 }, () => find(word(17))));
    assert.deepEqual(all, all.map(() => ['f5/N17.md'])); assert.equal(read, 601, 'twelve searches, one index');
    await find('common'); await vault.scan(); await find('common'); assert.equal(read, 601);
    w('f5/N17.md', 'zebra'); await vault.update(['f5/N17.md']);
    assert.deepEqual(await find('zebra'), ['f5/N17.md']); assert.equal(read, 602);
    assert.deepEqual(await find(word(17)), []);
    fs.rmSync(path.join(t.root, 'f5/N17.md')); await vault.update(['f5/N17.md']);
    assert.deepEqual(await find('zebra'), []); assert.equal(read, 602);

    // A large update is under way: the old index answers, but never with what is no longer allowed or there.
    for (let i = 0; i < 400; i++) if (i !== 17) w(`f${i % 6}/N${i}.md`, `common ${word(1000 + i)}`);
    w('Secret.md', '---\naccess: staff\n---\ncommon hiddenword'); fs.rmSync(path.join(t.root, 'f5/N599.md'));
    await vault.scan();
    let go; hold = new Promise(k => { go = k; });
    const quick = await Promise.race([Promise.all([find('hiddenword'), find(word(599)), find(word(500))]), sleep(1500).then(() => 'waited')]);
    assert.deepEqual(quick, [[], [], ['f2/N500.md']]);
    hold = null; go();
    await until(async () => { await find('common'); return read === 602 + 400; }, 'the update is done');
    await until(async () => (await find(word(1042))).length === 1 && !index.byVault.get('x').job, 'and can be found');
    assert.equal(read, 602 + 400);
    assert.deepEqual(await find('hiddenword'), []); assert.deepEqual(await find('hiddenword', { user: 's', groups: ['staff'] }), ['Secret.md']);
    // Answers are remembered per reader, and only until something changes.
    const real = index.query; let asked = 0; index.query = function (...a) { asked++; return real.apply(this, a); };
    await find('common'); await find('common'); assert.ok(asked <= 1);
    asked = 0; w('Secret.md', 'common hiddenword'); await vault.update(['Secret.md']);
    assert.deepEqual(await find('hiddenword'), ['Secret.md']); assert.equal(asked, 1);
  } finally { vault.close(); t.rm(); }
});

test('search: constant changes leave nothing behind, and break nothing', async () => {
  const word = (i, n) => 'x' + require('crypto').createHash('md5').update(i + 'w' + n).digest('hex').slice(0, 14);
  const files = {}; for (let i = 0; i < 150; i++) files[`N${i}.md`] = `---\naliases: [Alias ${word(i, 'a')}]\n---\n` + Array.from({ length: 30 }, (x, k) => word(i, k)).join(' ');
  const t = makeVault(files), r = new Renderer(), index = new SearchIndex();
  const vault = new Vault({ slug: 'x', root: t.root });
  const text = (v, rel) => r.readText(v, rel);
  const failed = []; const onError = e => failed.push(e); process.on('unhandledRejection', onError);
  const warn = console.warn; const warned = []; console.warn = (...a) => warned.push(a.join(' '));
  try {
    await vault.scan(); await index.ensure(vault, text);
    for (let round = 1; round <= 6; round++) {
      for (let i = 0; i < 150; i++) fs.writeFileSync(path.join(t.root, `N${i}.md`), `---\naliases: [Alias ${word(i, 'a' + round)}]\n---\n` + Array.from({ length: 30 }, (x, k) => word(i, round * 100 + k)).join(' '));
      await vault.scan();
      const ms = await index.ensure(vault, text);
      assert.equal(index.find(ms, vault, word(7, round * 100))[0].rel, 'N7.md');
      assert.equal(index.find(ms, vault, word(7, 'a' + round))[0].rel, 'N7.md');
      assert.equal(index.find(ms, vault, word(7, (round - 1) * 100)).length, 0); assert.equal(index.find(ms, vault, word(7, 'a' + (round - 1 || ''))).length, 0);
      await sleep(20);
    }
    const s = index.byVault.get('x'), fresh = new SearchIndex();
    assert.equal(s.ms.termCount, (await fresh.ensure(vault, text)).termCount, 'no words of older versions are left');
    assert.equal(s.ms.documentCount, 150); assert.equal(s.ms.dirtCount, 0);
    for (let i = 0; i < 150; i++) fs.rmSync(path.join(t.root, `N${i}.md`));
    await vault.scan(); assert.equal((await index.ensure(vault, text)).termCount, 0);
    await sleep(200);
    assert.deepEqual(failed, []); assert.deepEqual(warned, [], 'MiniSearch warns when words do not match');
  } finally { process.off('unhandledRejection', onError); console.warn = warn; vault.close(); t.rm(); }
});

// ---- over HTTP, on a large site ----------------------------------------------------------------------------

const PORT = 29000 + Math.floor(Math.random() * 400), SECRET = 'incremental-secret-0123456789-abcdefgh';
const as = groups => ({ [SECRET_HEADER]: SECRET, [VIEWER_HEADER]: Buffer.from(JSON.stringify({ user: 'u', groups })).toString('base64url') });
let big, proc;
before(async () => {
  const files = { 'Companies.md': 'all' };
  for (let i = 0; i < 260; i++) { files[`co${i}/co${i}.md`] = `---\ntitle: Company ${i}\nsector: s${i % 3}\n---\n[[co${i}/Plan|Plan]] public ${i}`; files[`co${i}/Projects/P.md`] = `project ${i}`; files[`co${i}/Projects/Q.md`] = 'q'; files[`co${i}/Private/Bid${i}.md`] = `bidsecret${i}`; files[`co${i}/Private/doc${i}.pdf`] = 'x'; }
  files['co5/Private/Plan.md'] = 'PLANSECRET';
  big = makeVault(files);
  const cfg = path.join(big.root, '.cfg.json');
  fs.writeFileSync(cfg, JSON.stringify({ port: PORT, host: '127.0.0.1', cacheDir: false, warm: false, log: false, rateLimit: { search: 1e6 },
    sites: [{ slug: 's', root: '.', home: 'Companies', untrusted: true, rescanSeconds: 1, access: { secret: SECRET, rules: ACCESS.rules }, embed: { files: true, fields: ['sector'], publicBase: 'https://h.example/c/' } }] }));
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, WEBSIDIAN_CONFIG: cfg }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, no) => { let out = ''; proc.stdout.on('data', d => { out += d; if (out.includes('listening')) ok(); }); proc.on('exit', c => no(new Error('exit ' + c))); setTimeout(() => no(new Error('no start')), 15000); });
});
after(() => { if (proc) proc.kill(); if (big) big.rm(); });
// Not fetch: in Node 24.22.1 it stops the process when a large answer is not read before the connection closes.
const get = (p, headers = {}) => new Promise((ok, no) => {
  http.get(new URL(p, `http://127.0.0.1:${PORT}`), { agent: false, headers }, r => {
    const parts = []; r.on('data', d => parts.push(d)); r.on('error', no);
    r.on('end', () => ok(new Response([204, 304].includes(r.statusCode) ? null : Buffer.concat(parts), { status: r.statusCode, headers: Object.entries(r.headers).flatMap(([k, v]) => [v].flat().map(x => [k, x])) })));
  }).on('error', no);
});
const json = async (p, h) => (await get(p, h)).json();

test('large site: the tree comes in parts, and the parts make up the whole, for every reader', async () => {
  for (const headers of [{}, as(['company:co5']), as(['staff'])]) {
    const whole = (await json('/s/_embed/site.json', headers)).tree, first = await json('/s/_embed/site.json?tree=auto', headers);
    assert.equal(first.partial, true); assert.ok(JSON.stringify(first).length < JSON.stringify(whole).length / 2);
    const clean = n => { const { partial, first: f, ...rest } = n; return rest; };
    const grow = async n => ({ ...clean(n), folders: await Promise.all(n.folders.map(async f => { const { folder } = await json('/s/_embed/folder?path=' + encodeURIComponent(f.path), headers); assert.equal(folder.count, f.count); return grow(folder); })) });
    const five = n => ({ ...n, folders: n.folders.slice(0, 8) });
    assert.deepEqual(await grow(five(first.tree)), five(whole));
  }
  assert.equal((await get('/s/_embed/folder?path=co5/Private')).status, 404);
  assert.equal((await get('/s/_embed/folder?path=co5/Private', as(['company:co6']))).status, 404);
  assert.deepEqual((await json('/s/_embed/folder?path=co5/Private', as(['company:co5']))).folder.notes.map(n => n.title), ['Bid5', 'Plan']);
  assert.deepEqual((await json('/s/_embed/files?folder=co5/Private', as(['company:co5']))).items.map(i => i.name), ['doc5.pdf']);
  assert.deepEqual((await json('/s/_embed/files?folder=co5/Private', as(['company:co6']))).items, []);
});

test('large site: labels change when the answer does, not when files are checked; answers are compressed', async () => {
  const urls = ['/s/_embed/site.json', '/s/_embed/site.json?tree=auto', '/s/_embed/folder?path=co9', '/s/_embed/page?path=co9/Projects/P', '/s/_embed/prerender?path=co9/', '/s/_embed/files?folder=co9', '/s/co9/Projects/P'];
  const tags = async h => Object.fromEntries(await Promise.all(urls.map(async u => [u, (await get(u, h)).headers.get('etag')])));
  const a = await tags(), mine = await tags(as(['company:co9']));
  const scans = async () => (await json('/_stats')).sites[0].work.scans;
  const from = await scans(); await until(async () => (await scans()) >= from + 2, 'two safety checks', 10000);
  assert.deepEqual(await tags(), a);
  for (const u of urls) { if (u !== '/s/co9/Projects/P') assert.equal((await get(u, { 'if-none-match': a[u] })).status, 304, u); assert.notEqual(mine[u], a[u], u + ': never shared between readers'); }
  // Somebody else's text changes: only what shows it gets a new label.
  fs.writeFileSync(path.join(big.root, 'co20/Projects/P.md'), 'changed words');
  await until(async () => /changed words/.test((await json('/s/_embed/page?path=co20/Projects/P')).html), 'the edit');
  await sleep(600);
  assert.deepEqual(await tags(), a);
  fs.writeFileSync(path.join(big.root, 'co9/Projects/New.md'), 'n');
  await until(async () => (await json('/s/_embed/page?path=co9/Projects/P')).prev, 'the new neighbour');
  const b = await tags();
  for (const u of ['/s/_embed/site.json', '/s/_embed/folder?path=co9', '/s/_embed/page?path=co9/Projects/P']) assert.notEqual(b[u], a[u], u);

  const raw = (p, enc) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port: PORT, path: p, headers: enc ? { 'accept-encoding': enc } : {} }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => ok({ h: r.headers, body: Buffer.concat(c) })); }).on('error', no));
  const plain = await raw(urls[0]);
  for (const enc of ['gzip', 'br, gzip;q=0.5']) { const z = await raw(urls[0], enc); assert.equal(z.h['content-encoding'], 'gzip'); assert.ok(z.body.length < plain.body.length / 4); assert.equal(zlib.gunzipSync(z.body).toString(), plain.body.toString()); assert.equal(z.h.etag, plain.h.etag); }
  for (const enc of ['', 'identity', 'gzip;q=0', 'br']) assert.equal((await raw(urls[0], enc)).h['content-encoding'], undefined, enc);
  assert.match(plain.h.vary, /Accept-Encoding/); assert.match(plain.h['cache-control'], /private/);
});

test('large site: the menu holds the way to this page, and the rest is one request away', async () => {
  const html = await (await get('/s/co250/Projects/P')).text();
  const nav = html.slice(html.indexOf('<aside class="sidebar"'), html.indexOf('</aside>'));
  assert.ok(nav.length < 120000, nav.length + ' characters');
  assert.match(nav, /href="\/s\/co250\/Projects\/P" dir="auto" aria-current="page"/);
  assert.match(nav, /class="nav-note" href="\/s\/co250\/Projects\/Q"/);
  assert.match(nav, /<details class="nav-folder" data-nav="co3"><summary>[\s\S]{0,200}<a class="nav-note nav-wait" href="\/s\/co3\/">/);
  assert.match(nav, /<button type="button" class="nav-more" data-nav="">Show 59 more…<\/button>/);
  assert.doesNotMatch(nav, /Bid|Private|co3\/Projects/);
  const part = await (await get('/s/_nav?path=co3&shell=1&theme=dark')).text();
  assert.match(part, /data-nav="co3\/Projects"/); assert.match(part, /shell=1&amp;theme=dark/); assert.doesNotMatch(part, /Private|Bid/);
  assert.equal(((await (await get('/s/_nav?path=')).text()).match(/<details/g) || []).length, 260);
  assert.equal((await get('/s/_nav?path=co5/Private')).status, 404);
  assert.match(await (await get('/s/_nav?path=co5/Private', as(['company:co5']))).text(), /Bid5/);
  assert.match(await (await get('/s/_nav?path=co5', as(['company:co5']))).text(), /Private/);
  assert.equal((await get('/s/_nav?path=' + encodeURIComponent('"><script>'))).status, 404);
});

test('large site: a page is rendered once for all readers, except where it differs for one', async () => {
  const renders = async () => (await json('/_stats')).cache.renders;
  const page = async (p, h) => (await json('/s/_embed/page?path=' + p, h)).html;
  await page('co40/');
  let n = await renders();
  for (let i = 10; i < 20; i++) await page('co40/', as(['company:co' + i]));
  assert.equal(await renders(), n, 'ten readers, no new page');
  // This page links to a private note: a link for its own company, plain text for everybody else.
  const links = /href="\/s\/co5\/Private\/Plan"/;
  assert.doesNotMatch(await page('co5/'), links); n = await renders();
  assert.match(await page('co5/', as(['company:co5'])), links); assert.equal(await renders(), n + 1);
  for (let i = 0; i < 3; i++) { assert.doesNotMatch(await page('co5/'), links); assert.doesNotMatch(await page('co5/', as(['company:co6'])), links); assert.match(await page('co5/', as(['company:co5'])), links); }
  assert.equal(await renders(), n + 1);
  // Another file appears: nothing is rendered again.
  fs.writeFileSync(path.join(big.root, 'co41/photo.png'), 'x');
  await until(async () => (await json('/s/_embed/files?folder=co41')).items.length === 1, 'the photo');
  await page('co40/'); await page('co5/', as(['company:co5']));
  assert.equal(await renders(), n + 1);
  // Pages that were opened before follow the links that appear and go, for everybody and for one reader.
  const opened = async h => /href="\/s\/Arrives"/.test(await page('co70/Projects/Link', h));
  fs.writeFileSync(path.join(big.root, 'co70/Projects/Link.md'), '[[Arrives]]');
  await until(async () => (await get('/s/_embed/page?path=co70/Projects/Link')).status === 200, 'the page');
  for (let i = 0; i < 3; i++) { assert.equal(await opened(), false); assert.equal(await opened(as(['company:co70'])), false); }
  fs.writeFileSync(path.join(big.root, 'Arrives.md'), 'here');
  await until(() => opened(), 'a link for everybody'); assert.equal(await opened(as(['company:co70'])), true);
  fs.rmSync(path.join(big.root, 'Arrives.md'));
  await until(async () => !(await opened()), 'and without it'); assert.equal(await opened(as(['company:co70'])), false);
  // The private note goes: the company's page changes with it.
  fs.rmSync(path.join(big.root, 'co5/Private/Plan.md'));
  await until(async () => !links.test(await page('co5/', as(['company:co5']))), 'the link goes');
});
