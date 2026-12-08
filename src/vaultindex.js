'use strict';
// Everything Websidian knows about a vault besides the text: names, links, backlinks, folders, the navigation
// tree. It is kept up to date from the files that changed, never rebuilt from all of them:
//
//   _apply([{ rel, isNote, next }])   next: the file's new entry, or null when it is gone
//
// touches the entry, its name, its folder (and the folders above it), and the notes that link to a name that
// appeared or disappeared. The same code serves three kinds of index:
//
//   the vault          all files, changed by the watchdog and by scans (vault.js)
//   the public view    the files everybody may see, on a site with access rules (access.js); changed alongside
//   a reader's view    a layer over the public view that holds only what this reader sees in addition
//
// A layer writes to itself and reads through to the index below it, so it costs what it adds, not what it shows.

const crypto = require('crypto');

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byPath = (a, b) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);   // always the same order, also for "A" and "a"

// `order:` in frontmatter wins; everything without one keeps the natural sort,
// after everything with one. Non-numeric `order:` is ignored rather than trusted.
function compareOrder(a, b, fallbackA, fallbackB) {
  const na = a === undefined || a === null || a === '' || !Number.isFinite(Number(a)) ? Infinity : Number(a);
  const nb = b === undefined || b === null || b === '' || !Number.isFinite(Number(b)) ? Infinity : Number(b);
  if (na !== nb) return na - nb;
  return byPath(fallbackA, fallbackB);
}

function folderTitle(name, overrides) {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, name) && overrides[name]) return overrides[name];
  return name.replace(/^\d+[-_. ]*/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) || name;
}

// A fingerprint of a set that can be changed one member at a time: the sum of the members' hashes. The order
// in which things were added does not matter, so it equals the one of a fresh scan.
const MOD = 1n << 96n;
const hashOf = s => BigInt('0x' + crypto.createHash('sha1').update(s).digest('hex').slice(0, 24));
const add = (sum, s) => (sum + hashOf(s)) % MOD;
const sub = (sum, s) => (sum - hashOf(s) + MOD) % MOD;
const hex = sum => sum.toString(16).padStart(24, '0');

// A Map over another one: reads fall through, writes and removals stay here.
const GONE = Symbol('gone');
class Layer {
  constructor(under) { this.under = under; this.own = new Map(); }
  get(k) { if (!this.own.has(k)) return this.under.get(k); const v = this.own.get(k); return v === GONE ? undefined : v; }
  has(k) { return this.own.has(k) ? this.own.get(k) !== GONE : this.under.has(k); }
  set(k, v) { this.own.set(k, v); return this; }
  delete(k) { const had = this.has(k); if (this.under.has(k)) this.own.set(k, GONE); else this.own.delete(k); return had; }
  get size() { let n = this.under.size; for (const [k, v] of this.own) { if (v === GONE) n--; else if (!this.under.has(k)) n++; } return n; }
  * entries() {
    for (const e of this.under) if (!this.own.has(e[0])) yield e;
    for (const e of this.own) if (e[1] !== GONE) yield e;
  }
  [Symbol.iterator]() { return this.entries(); }
  * keys() { for (const e of this.entries()) yield e[0]; }
  * values() { for (const e of this.entries()) yield e[1]; }
  forEach(f, self) { for (const [k, v] of this.entries()) f.call(self, v, k, this); }
}

// The last part of a link target, as names are looked up: "Folder/Note.md" → "note".
function nameOf(target) {
  let t = String(target).trim().replace(/\\/g, '/');
  if (t.toLowerCase().endsWith('.md')) t = t.slice(0, -3);
  return t.slice(t.lastIndexOf('/') + 1).toLowerCase();
}
const parentOf = folder => (folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '');

// One folder of the navigation tree. Its lists are made when first asked for, so opening one folder of a large
// vault does not build the others. Folders first, `order:` then natural sort, hidden notes left out.
class FolderNode {
  constructor(index, path) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const rel = path ? index.folderNoteRel(path) : null, note = rel ? index.notes.get(rel) : null;
    this.name = name; this.path = path; this.rel = rel;
    // An explicit `folderNames` entry in the config beats the folder note's title.
    const named = index.folderNames && Object.prototype.hasOwnProperty.call(index.folderNames, name) ? index.folderNames[name] : '';
    this.title = path ? named || (note && note.title) || folderTitle(name, index.folderNames) : index.title;
    this.url = rel ? index.folderUrl(path) : null;
    this.order = note && note.data ? note.data.order : undefined;
    Object.defineProperty(this, 'index', { value: index, enumerable: false });
    for (const k of ['_folders', '_notes', '_count', '_places']) Object.defineProperty(this, k, { value: undefined, writable: true, enumerable: false });
  }
  get folders() {
    if (!this._folders) {
      this._folders = [...(this.index.kids.get(this.path) || [])].map(p => this.index._node(p)).filter(Boolean)
        .sort((a, b) => compareOrder(a.order, b.order, a.name, b.name));
    }
    return this._folders;
  }
  // A folder note becomes the folder itself, so it is not listed again inside it.
  get notes() {
    if (!this._notes) {
      const ix = this.index, out = [];
      for (const rel of ix.members.get(this.path) || []) {
        const n = ix.notes.get(rel);
        if (n) { if (rel !== this.rel) out.push({ rel, title: n.title, url: ix.noteUrl(rel), lang: n.data.lang, order: n.data.order }); continue; }
        const f = ix.files.get(rel);
        if (f) out.push({ rel, title: f.base, url: ix.fileUrl(rel), isBase: true });
      }
      this._notes = out.sort((a, b) => compareOrder(a.order, b.order, a.rel, b.rel));
    }
    return this._notes;
  }
  // Pages in this folder and below it, without its own folder note.
  get count() {
    if (this._count === undefined) this._count = this.notes.length + this.folders.reduce((sum, f) => sum + f.count + (f.rel ? 1 : 0), 0);
    return this._count;
  }
  // The notes in reading order, and where each one is, for previous/next.
  get places() {
    if (!this._places) { const list = this.notes.filter(n => !n.isBase).map(n => n.rel); this._places = { list, at: new Map(list.map((rel, i) => [rel, i])) }; }
    return this._places;
  }
}

class VaultIndex {
  // An empty index, or (with `under`) a layer over another one.
  _startIndex(under = null) {
    const map = k => (under ? new Layer(under[k]) : new Map());
    this.notes = map('notes');            // rel -> entry
    this.files = map('files');            // rel -> entry (everything that is not a note)
    this.byBase = map('byBase');          // lower basename (no ext) -> [rel], sorted
    this.fileByBase = map('fileByBase');  // lower filename (with ext) -> [rel], sorted
    this.linkers = map('linkers');        // lower name a link asks for -> Set of notes with such a link
    this.outLinks = map('outLinks');      // rel -> [notes it links to]
    this.backlinks = map('backlinks');    // rel -> [notes linking here], sorted
    this.members = map('members');        // folder -> Set of visible notes and bases directly in it
    this.filesIn = map('filesIn');        // folder -> Set of files (not notes) directly in it
    this.kids = map('kids');              // folder -> Set of sub-folders with something visible below them
    this._under = under;
    this._changed = under ? new Set() : null;   // a layer: the folders that differ from the index below
    this._nodes = new Map();
    this._sorted = null;
    this._sums = under ? { ...under._sums } : { list: 0n, links: 0n, meta: 0n, visible: 0 };
  }

  // Fingerprints: which files there are; which notes link to which; titles, frontmatter, tags and links.
  get listHash() { return hex(this._sums.list); }
  get linkHash() { return hex(this._sums.links); }
  get metaHash() { return hex((this._sums.list * 3n + this._sums.links * 5n + this._sums.meta) % MOD); }

  // A Set in one of the maps, safe to change: a layer gets its own copy first.
  _ownSet(map, key) {
    let set = map.get(key);
    if (!set) map.set(key, set = new Set());
    else if (map instanceof Layer && !map.own.has(key)) map.set(key, set = new Set(set));
    return set;
  }
  _dropFrom(map, key, value) {
    if (!map.get(key) || !map.get(key).has(value)) return;
    const set = this._ownSet(map, key); set.delete(value);
    if (!set.size) map.delete(key);
  }
  // Sorted lists are replaced, not changed in place: somebody may be reading the old one.
  // A name can belong to thousands of notes (every company has a Services.md), so its place is looked up.
  _insert(map, key, rel) {
    const old = map.get(key) || [];
    let from = 0, to = old.length;
    while (from < to) { const mid = (from + to) >> 1, order = byPath(old[mid], rel); if (!order) return; if (order < 0) from = mid + 1; else to = mid; }
    map.set(key, [...old.slice(0, from), rel, ...old.slice(from)]);
  }
  _take(map, key, rel) { const left = (map.get(key) || []).filter(r => r !== rel); if (left.length) map.set(key, left); else map.delete(key); }

  // This folder's list or title changed: its node and those of the folders above it are made again when needed.
  _touch(folder) {
    for (let f = folder; ; f = parentOf(f)) {
      this._nodes.delete(f);
      if (this._changed) this._changed.add(f);
      if (!f) return;
    }
  }
  _show(folder, rel, isNote) {
    if (isNote) this._sums.visible++;
    this._ownSet(this.members, folder).add(rel);
    for (let f = folder; f; f = parentOf(f)) {
      const kids = this.kids.get(parentOf(f));
      if (kids && kids.has(f)) break;
      this._ownSet(this.kids, parentOf(f)).add(f);
    }
    this._touch(folder); this._sorted = null;
  }
  _hide(folder, rel, isNote) {
    if (isNote) this._sums.visible--;
    this._dropFrom(this.members, folder, rel);
    for (let f = folder; f && !this.members.has(f) && !this.kids.has(f); f = parentOf(f)) this._dropFrom(this.kids, parentOf(f), f);
    this._touch(folder); this._sorted = null;
  }

  // Returns whether anything changed that other pages can show (names, titles, frontmatter, links, folders).
  _apply(changes) {
    const names = new Set(), relink = new Set();
    let any = false;
    const shown = (e, isNote) => !!e && (isNote ? !e.hidden : e.ext === '.base');
    for (const { rel, isNote, next } of changes) {
      const map = isNote ? this.notes : this.files, old = map.get(rel) || null;
      if (old === next || (!old && !next)) continue;
      any = true;
      const entry = next || old, base = isNote ? this.byBase : this.fileByBase, name = (isNote ? entry.base : entry.name).toLowerCase();
      if (next) map.set(rel, next); else map.delete(rel);
      if (!old || !next) {
        if (next) { this._insert(base, name, rel); this._sums.list = add(this._sums.list, rel); }
        else { this._take(base, name, rel); this._sums.list = sub(this._sums.list, rel); }
        if (isNote) names.add(name);
        else if (next) this._ownSet(this.filesIn, entry.folder).add(rel); else this._dropFrom(this.filesIn, entry.folder, rel);
      }
      if (isNote) {
        if (old) this._sums.meta = sub(this._sums.meta, rel + '\n' + old.sig);
        if (next) this._sums.meta = add(this._sums.meta, rel + '\n' + next.sig);
        for (const t of old ? old.links : []) this._dropFrom(this.linkers, nameOf(t), rel);
        for (const t of next ? next.links : []) this._ownSet(this.linkers, nameOf(t)).add(rel);
        relink.add(rel);
      }
      const was = shown(old, isNote), is = shown(next, isNote);
      if (is && !was) this._show(entry.folder, rel, isNote);
      else if (was && !is) this._hide(entry.folder, rel, isNote);
      else if (is && isNote) { this._touch(entry.folder); }
    }
    // A name that appeared or disappeared can change where links to it lead.
    for (const name of names) for (const rel of this.linkers.get(name) || []) relink.add(rel);
    for (const rel of relink) this._relink(rel);
    return any;
  }

  _relink(rel) {
    const n = this.notes.get(rel), before = this.outLinks.get(rel) || [], now = [];
    if (n) for (const t of n.links) { const to = this.resolveNote(t, rel); if (to && to !== rel && !now.includes(to)) now.push(to); }
    for (const to of before) if (!now.includes(to)) { this._take(this.backlinks, to, rel); this._sums.links = sub(this._sums.links, rel + '>' + to); }
    for (const to of now) if (!before.includes(to)) { this._insert(this.backlinks, to, rel); this._sums.links = add(this._sums.links, rel + '>' + to); }
    if (now.length) this.outLinks.set(rel, now); else if (before.length) this.outLinks.delete(rel);
  }

  // ---- what is read from it -------------------------------------------------

  // The navigation node of a folder that has something visible in it, or null.
  _node(path) {
    if (this._under && !this._changed.has(path)) return this._under._node(path);
    if (path && !this.members.has(path) && !this.kids.has(path)) return null;
    let node = this._nodes.get(path);
    if (!node) this._nodes.set(path, node = new FolderNode(this, path));
    return node;
  }
  getTree() { return this._node(''); }
  folderNode(folder) { return this._node(folder || ''); }

  // Visible notes in path order. Kept until a note appears, disappears or is hidden: do not change the array.
  visibleNotesSorted() {
    if (this._under && !this._sorted) {
      const mine = [...this.notes.own.values()].filter(n => n !== GONE && !n.hidden);
      if (!mine.length) return this._under.visibleNotesSorted();
    }
    if (!this._sorted) this._sorted = [...this.notes.values()].filter(n => !n.hidden).map(n => n.rel).sort(byPath);
    return this._sorted.map(rel => this.notes.get(rel));
  }
  // The files (not notes) directly in a folder.
  filesOf(folder) { return [...(this.filesIn.get(folder) || [])].map(rel => this.files.get(rel)).filter(Boolean); }
  get visibleCount() { return this._sums.visible; }

  neighbours(rel) {
    const none = { prev: null, next: null }, n = this.notes.get(rel);
    // A folder note is the section's landing page, not a step inside it: its
    // "next" would be its own first child, which reads as a loop.
    if (!n || n.hidden || this.folderOfNote(rel) !== null) return none;
    const node = this._node(n.folder), i = node ? node.places.at.get(rel) : undefined;
    if (i === undefined) return none;
    const at = k => this.notes.get(node.places.list[k]) || null;
    return { prev: i > 0 ? at(i - 1) : null, next: i < node.places.list.length - 1 ? at(i + 1) : null };
  }
}

module.exports = { VaultIndex, Layer, FolderNode, collator, byPath, compareOrder, folderTitle };
