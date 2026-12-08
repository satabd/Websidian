'use strict';
// Vault index: knows every file in an Obsidian vault, resolves wikilinks the
// way Obsidian does (by basename, shortest path wins), and watches the folder
// so the index refreshes when files are added, removed or renamed.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const yaml = require('js-yaml');
const { resolveAccess, noteAccess, needsOf } = require('./access');
const { VaultIndex, collator, byPath, compareOrder, folderTitle } = require('./vaultindex');
const { watchFolders, sharedFolder } = require('./folderwatch');

const NOTE_EXT = '.md';
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp', '.avif']);

function toPosix(p) { return p.split(path.sep).join('/'); }

function parseFrontmatter(src) {
  if (!src.startsWith('---')) return { data: {}, body: src };
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { data: {}, body: src };
  let data = {};
  try { data = yaml.load(m[1]) || {}; } catch { data = {}; }
  if (typeof data !== 'object' || Array.isArray(data)) data = {};
  return { data, body: src.slice(m[0].length) };
}

// A note's title from its frontmatter, falling back to the file name.
//
// YAML parses an unquoted `title: 2026-09-21` as a Date, and String(Date) is "Sun Sep 21 2026 03:00:00
// GMT+0300 (…)" — which is what a daily note written by an agent would show in the sidebar and the
// graph. A date-only value keeps the date the author wrote; anything with a time keeps the whole ISO
// stamp, which is at least short and unambiguous.
function frontmatterTitle(value, fallback) {
  if (value == null) return fallback;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const iso = value.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
  }
  const title = String(value);
  return title.trim() ? title : fallback;
}

// Targets of [[wikilinks]] and ![[embeds]] in a note body, without heading/alias parts.
function extractLinkTargets(body) {
  const out = [];
  const clean = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  for (const m of clean.matchAll(/\[\[([^\]|#]+)/g)) { const t = m[1].trim(); if (t && !/\.(png|jpe?g|gif|svg|webp|pdf|mp4|mp3)$/i.test(t)) out.push(t); }
  return out;
}

// Tags of a note, Obsidian style: frontmatter `tags`/`tag` (list or comma/space
// separated, with or without #) plus inline #tags outside code. A tag needs at
// least one non-digit character; nested tags keep their slashes (#a/b).
const TAG_RE = /(^|[\s(,;])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;
function extractTags(body, data) {
  const out = new Set();
  for (const key of ['tags', 'tag']) {
    const v = data && data[key];
    const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\s]+/) : [];
    for (const t of list) { const s = String(t == null ? '' : t).trim().replace(/^#/, ''); if (s) out.add(s); }
  }
  const clean = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '').replace(/%%[\s\S]*?%%/g, '').replace(/\[[^\[\]\n]{0,1000}\]\([^()\n]{0,2000}\)/g, ' ');
  for (const m of clean.matchAll(TAG_RE)) out.add(m[2].replace(/\/+$/, ''));
  return [...out].filter(Boolean);
}

class Vault extends VaultIndex {
  constructor(site) {
    super();
    this.slug = site.slug;
    this.title = site.title || site.slug;
    this.root = path.resolve(site.root);
    this.home = site.home || null;
    this.exclude = site.exclude || [];
    this.excludeStatus = new Set(site.excludeStatus || []);
    this.onlyPublished = !!site.onlyPublished;
    this.folderNames = site.folderNames || {};
    this.sectionIndex = site.sectionIndex;   // false turns folder pages off entirely
    this.codeLinks = site.codeLinks || null;
    this.basePath = (site.basePath || '').replace(/\/$/, '');
    this.brand = site.brand || {};
    this.auth = site.auth && (site.auth.users || site.auth.token) ? site.auth : null;
    this.access = resolveAccess(site.access, site.slug);   // per-reader rules (access.js), or null
    this.cacheKey = site.slug;   // render cache and search index; a reader's view has its own
    this.saveIndex = site.saveIndex; // true or false; unset: kept, except with access rules (server.js)
    this.webhook = site.webhook || null;
    this.edit = site.edit;          // editor settings; resolved in editor.js against the global `edit`
    this.agents = site.agents;      // `false` turns the editor's agent panel off for this site
    this.untrusted = !!site.untrusted;
    this.excalidraw = site.excalidraw === false || site.excalidraw === 'image' ? 'image' : 'viewer'; // "image": only the plugin's exported picture, no viewer
    this.snippetsCfg = site.snippets === undefined ? !site.untrusted : site.snippets; // untrusted: an agent could write CSS, so off unless asked // true = Obsidian's enabled ones, "all", [names], or false
    this.snippets = [];          // [{ name, abs, mtimeMs }] CSS snippets to include on every page
    this._startIndex();              // notes, files, names, links, folders (vaultindex.js)
    this.restricted = new Map();     // group -> Map(rel -> isNote): what needs that group (access.js)
    this.dirs = new Map();           // folder on disk -> { files: Set(rel), dirs: Set(folder) }, hidden notes included
    this.indexGen = 0;               // goes up when something other pages can show changed; never for a check that found nothing
    this.contentGen = 0;             // goes up when any file changed
    this.rescanSeconds = Number(site.rescanSeconds) > 0 ? Number(site.rescanSeconds) : 0;   // fixed time between safety checks
    this.work = { scans: 0, checked: 0, read: 0, missed: 0 };   // what keeping up to date has cost (shown by tests and benchmarks)
    this.store = null;               // what was read before the last restart (indexstore.js), if it is kept
    this._queue = Promise.resolve();
    this._waitingScan = null;
    this._pending = new Map();       // path from the watcher -> was it added, removed or renamed?
    this.onChange = null;
  }

  isExcluded(rel, isDir) {
    const parts = rel.split('/');
    if (parts.some(p => p.startsWith('.'))) return true; // .obsidian, .trash, dotfiles
    for (const pat of this.exclude) {
      if (pat.startsWith('*.')) { if (!isDir && rel.toLowerCase().endsWith(pat.slice(1).toLowerCase())) return true; }
      else if (rel === pat || rel.startsWith(pat.replace(/\/$/, '') + '/')) return true;
    }
    return false;
  }

  // ---- keeping up to date ---------------------------------------------------
  // Every change goes through one queue, so two of them never mix. Reading happens first; then all changes are
  // applied at once, without a pause in between, so a request sees the vault before or after, never half of it.
  _run(job) {
    const done = this._queue.then(job);
    this._queue = done.catch(() => {});
    return done;
  }

  // Compare every file with what is known. Files that did not change are not read, and when nothing changed
  // nothing is made again. `force` reads every note again. Returns the vault.
  scan({ force = false } = {}) {
    // A scan that has not started yet will see everything this one would.
    if (this._waitingScan && !force) return this._waitingScan;
    const job = this._run(async () => { if (this._waitingScan === job) this._waitingScan = null; await this._scanAll(force); return this; });
    if (!force) this._waitingScan = job;
    return job;
  }

  // Only these paths (files or folders, relative to the vault): what the watchdog, the editor and agents report.
  // `deep`: folders whose whole content may be new (they appeared, or were renamed).
  update(paths, { deep = () => false } = {}) {
    const list = [...new Set([...paths].map(p => String(p).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')))];
    return this._run(() => this._updateSome(list, deep));
  }

  async _scanAll(force) {
    this.work.scans++;
    const found = new Map();
    if (!await this._walk('', found)) {
      // The root itself cannot be read (a drive that is not there right now): keep what we have.
      console.warn(`[${this.slug}] cannot read ${this.root}; keeping the last known content`);
      return 0;
    }
    const gone = [];
    for (const map of [this.notes, this.files]) for (const rel of map.keys()) if (!found.has(rel)) gone.push(rel);
    await this._scanSnippets();
    return this._bring(found, gone, force);
  }

  // The files below a folder: rel -> { mtimeMs, size }. False when that folder cannot be read.
  async _walk(folder, found) {
    let entries;
    try { entries = await fsp.readdir(path.join(this.root, folder), { withFileTypes: true }); } catch { return false; }
    const files = [], folders = [];
    for (const e of entries) {
      const rel = folder ? folder + '/' + e.name : e.name;
      if (this.isExcluded(rel, e.isDirectory())) continue;
      if (e.isDirectory()) folders.push(rel); else if (e.isFile()) files.push(rel);
    }
    await inBatches(files, 64, async rel => { const st = await this._stat(rel); if (st) found.set(rel, st); });
    for (const f of folders) await this._walk(f, found);
    return true;
  }
  async _stat(rel) {
    this.work.checked++;
    try { const st = await fsp.stat(path.join(this.root, rel)); return st.isFile() ? { mtimeMs: st.mtimeMs, size: st.size, ctimeMs: st.ctimeMs } : null; } catch { return null; }
  }

  // Everything known under a path: the file itself, or all files below the folder.
  _known(rel) {
    if (this.notes.has(rel) || this.files.has(rel)) return [rel];
    const out = [];
    (function below(dirs, folder) { const d = dirs.get(folder); if (!d) return; out.push(...d.files); for (const f of d.dirs) below(dirs, f); })(this.dirs, rel);
    return out;
  }

  async _updateSome(list, deep) {
    if (list.includes('') || list.length > 1000) return this._scanAll(false);
    const found = new Map(), gone = new Set(), parents = new Map();
    const walked = new Set();   // folders read with everything below them
    const inWalked = rel => { for (let f = rel; f; f = f.slice(0, Math.max(0, f.lastIndexOf('/')))) if (walked.has(f)) return true; return false; };
    let snippets = false;
    for (const rel of list) {
      const parts = rel.split('/');
      if (parts[0] === '.obsidian') { snippets = true; continue; }
      if (parts.some(p => p.startsWith('.'))) continue;   // dotfiles and dot-folders (.git, .trash); "..", too
      const parent = parts.slice(0, -1).join('/');
      if (!parents.has(parent)) parents.set(parent, new Set());
      parents.get(parent).add(parts[parts.length - 1]);
    }
    if (parents.size) {
      let rootReal; try { rootReal = await fsp.realpath(this.root); } catch { return this._scanAll(false); }
      // The highest folders first, so what is below a new folder is read once.
      for (const [parent, names] of [...parents].sort((a, b) => a[0].split('/').length * !!a[0] - b[0].split('/').length * !!b[0])) {
        if (parent && (this.isExcluded(parent, true) || inWalked(parent))) continue;
        let entries;
        try {
          // The folder must be where its name says: not a link to another place, and not another spelling of
          // its name (Windows and macOS ignore case). If it is anything else, the full comparison decides.
          const real = await fsp.realpath(path.join(this.root, parent));
          if (toPosix(path.relative(rootReal, real)) !== parent) return this._scanAll(false);
          entries = await fsp.readdir(real, { withFileTypes: true });
        } catch (e) {
          if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return this._scanAll(false);
          for (const rel of this._known(parent)) gone.add(rel);
          continue;
        }
        // A name may be reported in another spelling than it has on disk: upper and lower case on Windows and
        // macOS, another form of an accented letter. So every spelling of it is looked at.
        const fold = s => s.normalize('NFC').toLowerCase();
        const bySpelling = new Map(), here = this.dirs.get(parent) || { files: [], dirs: [] };
        for (const e of entries) { const k = fold(e.name); if (!bySpelling.has(k)) bySpelling.set(k, []); bySpelling.get(k).push(e); }
        const wanted = new Set([...names].map(fold)), onDisk = new Set(entries.map(e => e.name));
        for (const rel of [...here.files, ...here.dirs]) {
          const name = rel.slice(rel.lastIndexOf('/') + 1);
          if (wanted.has(fold(name)) && !onDisk.has(name)) for (const r of this._known(rel)) gone.add(r);
        }
        for (const name of names) {
          const rel = parent ? parent + '/' + name : name;
          const matches = bySpelling.get(fold(name)) || [];
          if (!matches.length && name.includes('~')) return this._scanAll(false);   // a short Windows name ("REPORT~1.MD")
          for (const e of matches) {
            const at = parent ? parent + '/' + e.name : e.name, known = this._known(at);
            if (this.isExcluded(at, e.isDirectory()) || !(e.isDirectory() || e.isFile())) { for (const r of known) gone.add(r); continue; }
            if (e.isFile()) {
              for (const r of known) if (r !== at) gone.add(r);     // was a folder
              const st = await this._stat(at);
              if (st) found.set(at, st); else if (known.includes(at)) gone.add(at);
              continue;
            }
            // A folder: its files report their own changes, unless it has just appeared here.
            if (known.length && !known.includes(at) && !deep(rel)) continue;
            const below = new Map();
            if (!await this._walk(at, below)) return this._scanAll(false);
            walked.add(at);
            for (const [r, st] of below) found.set(r, st);
            for (const r of known) if (!below.has(r)) gone.add(r);
          }
        }
      }
    }
    for (const rel of found.keys()) gone.delete(rel);
    if (snippets) await this._scanSnippets();
    const named = new Set(list.map(rel => rel.normalize('NFC').toLowerCase()));   // somebody says these changed: read them, whatever their time says
    return this._bring(found, [...gone], rel => named.has(rel.normalize('NFC').toLowerCase()));
  }

  // Read what is new or changed, then apply everything in one step. Returns how many files changed.
  async _bring(found, gone, force) {
    const changed = [];
    for (const [rel, st] of found) {
      const old = this.notes.get(rel) || this.files.get(rel);
      if (force === true || (force && force(rel)) || !old || old.mtimeMs !== st.mtimeMs || old.size !== st.size) changed.push([rel, st]);
    }
    const fresh = [];
    // The first time, notes that are still as they were before the restart are not read. After that, what
    // somebody says has changed is always read.
    const first = !this.indexGen && force !== true;
    await inBatches(changed, 32, async ([rel, st]) => { fresh.push(await this._entry(rel, st, first)); });

    const changes = [];
    let touched = 0;
    for (const next of fresh) {
      const isNote = next.ext === NOTE_EXT, old = (isNote ? this.notes : this.files).get(next.rel);
      if (!old || old.sig !== next.sig || old.mtimeMs !== next.mtimeMs || old.size !== next.size) touched++;
      if (old && old.sig === next.sig) { old.mtimeMs = next.mtimeMs; old.size = next.size; continue; }   // only its text (or picture) changed
      changes.push({ rel: next.rel, isNote, next });
    }
    for (const rel of gone) {
      const isNote = this.notes.has(rel);
      if (this.store && isNote) this.store.remove(rel);
      if (isNote || this.files.has(rel)) { changes.push({ rel, isNote, next: null }); touched++; }
    }
    if (first && this.store) { const there = new Set(fresh.map(n => n.rel)); this.store.keep(rel => there.has(rel)); }
    if (touched) this.contentGen++;
    const before = this.listHash;
    if (changes.length) this._commit(changes);
    if (changes.length || !this.indexGen) this.indexGen++;
    if (this.listHash !== before && this.onChange) this.onChange();
    return touched;
  }

  // One step, no waiting in it.
  _commit(changes) {
    for (const { rel, isNote, next } of changes) {
      const old = (isNote ? this.notes : this.files).get(rel);
      if (old && !next) this._unlist(old); else if (!old && next) this._list(next);
      if (!this.access) continue;
      for (const g of old && old.needs ? neededGroups(old.needs) : []) { const m = this.restricted.get(g); if (m) { m.delete(rel); if (!m.size) this.restricted.delete(g); } }
      for (const g of next && next.needs ? neededGroups(next.needs) : []) { if (!this.restricted.has(g)) this.restricted.set(g, new Map()); this.restricted.get(g).set(rel, isNote); }
    }
    this._apply(changes);
    // What everybody may see follows in the same step: a note that became private is gone from it now.
    if (this._public) this._public._apply(changes.map(c => ({ ...c, next: c.next && !c.next.needs ? c.next : null })));
  }
  _list(entry) {
    const dir = f => { let d = this.dirs.get(f); if (!d) this.dirs.set(f, d = { files: new Set(), dirs: new Set() }); return d; };
    dir(entry.folder).files.add(entry.rel);
    for (let f = entry.folder; f;) { const up = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''; dir(up).dirs.add(f); f = up; }
  }
  _unlist(entry) {
    const d = this.dirs.get(entry.folder); if (d) d.files.delete(entry.rel);
    for (let f = entry.folder; f;) {
      const here = this.dirs.get(f), up = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '';
      if (here && (here.files.size || here.dirs.size)) break;
      this.dirs.delete(f); const above = this.dirs.get(up); if (above) above.dirs.delete(f);
      f = up;
    }
  }

  // What is known about one file. `sig` stands for everything another page can show about it: when only the
  // text of a note changes, it stays the same.
  async _entry(rel, st, trustSaved = false) {
    const name = rel.slice(rel.lastIndexOf('/') + 1), ext = path.extname(name).toLowerCase();
    const n = { rel, abs: path.join(this.root, rel), base: path.basename(name, ext), name, ext, mtimeMs: st.mtimeMs, size: st.size, folder: rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '', sig: '', links: [] };
    if (ext === NOTE_EXT) {
      let got = trustSaved && this.store ? this.store.get(rel, st) : null;
      if (!got) {
        this.work.read++;
        const now = Date.now();
        let data = {}, links = [], tags = [], access = null, head = '', ok = true;
        try {
          const src = await fsp.readFile(n.abs, 'utf8');
          const parsed = parseFrontmatter(src); data = parsed.data;
          head = src.slice(0, src.length - parsed.body.length);
          links = extractLinkTargets(parsed.body);
          tags = extractTags(parsed.body, data);
          access = this.access ? noteAccess(data, src) : null;
        } catch { ok = false; access = []; head = '\0unreadable'; /* keep defaults; readable by nobody on a site with access rules */ }
        got = { data, links, tags, access, sig: crypto.createHash('sha1').update(JSON.stringify([head, links, tags, access])).digest('base64') };
        if (this.store) this.store.set(rel, st, ok ? got : null, now);
      }
      const { data, links, tags, access } = got;
      n.data = data; n.tags = tags; n.links = links; n.access = access;
      n.title = frontmatterTitle(data.title, n.base);
      // An Excalidraw drawing note: embedded with ![[…]] and opened through the
      // viewer, but never a note in the navigation, search or graph.
      n.drawing = /\.excalidraw$/i.test(n.base) || data['excalidraw-plugin'] !== undefined;
      n.unpublished = (this.excludeStatus.size > 0 && this.excludeStatus.has(String(data.status)))
        || (this.onlyPublished && data.publish !== true)
        || data.publish === false;
      n.hidden = n.unpublished || n.drawing;
      n.sig = got.sig;
    }
    if (this.access) n.needs = needsOf(this.access, rel, n.access);   // null: everybody may read it
    return n;
  }

  // Vault CSS snippets (.obsidian/snippets/*.css). By default the ones enabled
  // in Obsidian (appearance.json) are included on every page of this site.
  async _scanSnippets() {
    this.snippets = [];
    if (this.snippetsCfg === false) return;
    const dir = path.join(this.root, '.obsidian', 'snippets');
    let names = [];
    try { names = (await fsp.readdir(dir)).filter(f => f.toLowerCase().endsWith('.css')).map(f => f.slice(0, -4)); } catch { return; }
    let wanted;
    if (Array.isArray(this.snippetsCfg)) wanted = new Set(this.snippetsCfg);
    else if (this.snippetsCfg === 'all') wanted = new Set(names);
    else {
      try { const app = JSON.parse(await fsp.readFile(path.join(this.root, '.obsidian', 'appearance.json'), 'utf8')); wanted = new Set(app.enabledCssSnippets || []); } catch { wanted = new Set(); }
    }
    for (const name of names.sort()) {
      if (!wanted.has(name)) continue;
      const abs = path.join(dir, name + '.css');
      try { const st = await fsp.stat(abs); this.snippets.push({ name, abs, mtimeMs: st.mtimeMs }); } catch { /* skip */ }
    }
  }
  snippet(name) { return this.snippets.find(s => s.name === name) || null; }

  // Other-language editions of a note: explicit frontmatter (`translation:`,
  // `translations:` as a name, a list, or {lang: name}) plus a heuristic —
  // two notes with different `lang` that link to each other.
  translationsOf(rel) {
    const n = this.notes.get(rel); if (!n) return [];
    const out = new Map();
    const add = (target, langHint) => {
      const t = this.notes.get(target); if (!t || t.hidden || t.rel === rel) return;
      const lang = String(t.data.lang || langHint || '').trim(); if (!lang) return;
      if (!out.has(t.rel)) out.set(t.rel, { lang, rel: t.rel, title: t.title, url: this.noteUrl(t.rel) });
    };
    for (const key of ['translation', 'translations']) {
      const v = n.data[key]; if (v == null) continue;
      const each = (x, langHint) => { const s = String(x).replace(/^\[\[|\]\]$/g, '').split('|')[0]; const r = this.resolveNote(s, rel); if (r) add(r, langHint); };
      if (Array.isArray(v)) v.forEach(x => each(x));
      else if (typeof v === 'object') for (const [lang, name] of Object.entries(v)) each(name, lang);
      else each(v);
    }
    // Heuristic only for real language codes (en, ar, pt-BR…), so "bilingual" notes are not paired.
    const isLangCode = l => /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(l);
    const myLang = String(n.data.lang || '');
    if (isLangCode(myLang)) for (const t of n.links) {
      const target = this.resolveNote(t, rel); if (!target || target === rel) continue;
      const tn = this.notes.get(target); if (!tn || !tn.data.lang || !isLangCode(String(tn.data.lang)) || String(tn.data.lang) === myLang) continue;
      const back = tn.links.some(x => this.resolveNote(x, target) === rel);
      if (back) add(target);
    }
    return [...out.values()].sort((a, b) => collator.compare(a.lang, b.lang));
  }

  // ---- lookup -------------------------------------------------------------

  note(rel) { return this.notes.get(rel) || null; }
  bases() { return [...this.files.values()].filter(f => f.ext === '.base').sort((a, b) => collator.compare(a.rel, b.rel)); }
  file(rel) { return this.files.get(rel) || null; }

  homeRel() {
    if (this.home) {
      const r = this.resolveNote(this.home, '');
      if (r) return r;
    }
    for (const cand of ['index', 'home', 'readme', 'start here']) {
      const hit = this.byBase.get(cand);
      if (hit) return hit[0];
    }
    const first = this.visibleNotesSorted()[0];
    return first ? first.rel : null;
  }

  // Pick the best match among candidate relative paths: prefer the same folder
  // as the linking note, then the shortest path (Obsidian's rule).
  _best(cands, fromRel) {
    if (!cands || !cands.length) return null;
    if (cands.length === 1) return cands[0];
    const fromDir = fromRel ? fromRel.slice(0, fromRel.lastIndexOf('/') + 1) : '';
    const same = cands.filter(c => c.startsWith(fromDir) && !c.slice(fromDir.length).includes('/'));
    if (same.length) return same[0];
    return [...cands].sort((a, b) => a.length - b.length || byPath(a, b))[0];
  }

  resolveNote(target, fromRel) {
    let t = target.trim().replace(/\\/g, '/').replace(/^\.?\//, '');
    if (!t) return null;
    if (t.toLowerCase().endsWith(NOTE_EXT)) t = t.slice(0, -NOTE_EXT.length);
    if (this.notes.has(t + NOTE_EXT)) return t + NOTE_EXT;
    // relative to the linking note's folder
    if (fromRel) {
      const fromDir = fromRel.slice(0, fromRel.lastIndexOf('/') + 1);
      const rel = path.posix.normalize(fromDir + t) + NOTE_EXT;
      if (this.notes.has(rel)) return rel;
    }
    // by basename, case-insensitive
    const base = t.includes('/') ? t.slice(t.lastIndexOf('/') + 1) : t;
    const cands = this.byBase.get(base.toLowerCase());
    if (!cands) return null;
    if (t.includes('/')) {
      const suffix = cands.filter(c => c.toLowerCase().endsWith(t.toLowerCase() + NOTE_EXT));
      if (suffix.length) return this._best(suffix, fromRel);
    }
    return this._best(cands, fromRel);
  }

  resolveFile(target, fromRel) {
    const t = target.trim().replace(/\\/g, '/').replace(/^\.?\//, '');
    if (!t) return null;
    if (this.files.has(t)) return t;
    if (fromRel) {
      const fromDir = fromRel.slice(0, fromRel.lastIndexOf('/') + 1);
      const rel = path.posix.normalize(fromDir + t);
      if (this.files.has(rel)) return rel;
    }
    const name = t.includes('/') ? t.slice(t.lastIndexOf('/') + 1) : t;
    return this._best(this.fileByBase.get(name.toLowerCase()), fromRel);
  }

  // The drawing behind `Sketch.excalidraw` (or `Sketch`): the plugin's
  // `Sketch.excalidraw.md` note when it is published, else a plain
  // `.excalidraw` JSON file. Null when there is none, or when the site shows
  // drawings as images only.
  resolveDrawing(target, fromRel) {
    if (this.excalidraw === 'image') return null;
    const stem = target.trim().replace(/\.excalidraw(\.md)?$/i, '');
    const n = this.resolveNote(stem + '.excalidraw', fromRel);
    if (n) { const note = this.notes.get(n); if (note && note.drawing && !note.unpublished) return n; }
    const f = this.resolveFile(stem + '.excalidraw', fromRel);
    return f || null;
  }
  isDrawing(rel) {
    const n = this.notes.get(rel);
    if (n) return this.excalidraw !== 'image' && n.drawing && !n.unpublished;
    const f = this.files.get(rel);
    return !!f && f.ext === '.excalidraw' && this.excalidraw !== 'image';
  }

  // Resolve a wikilink target to { kind: 'note'|'file', rel } or null.
  resolve(target, fromRel) {
    const ext = path.posix.extname(target).toLowerCase();
    if (ext && ext !== NOTE_EXT) {
      const f = this.resolveFile(target, fromRel);
      if (f) return { kind: 'file', rel: f, isImage: IMAGE_EXT.has(ext) };
    }
    const n = this.resolveNote(target, fromRel);
    if (n) return { kind: 'note', rel: n };
    const f = this.resolveFile(target, fromRel);
    if (f) return { kind: 'file', rel: f, isImage: IMAGE_EXT.has(path.posix.extname(f).toLowerCase()) };
    return null;
  }

  // URL helpers ---------------------------------------------------------------
  siteUrl() { return this.basePath + '/' + this.slug + '/'; }
  noteUrl(rel) {
    // A folder note lives at its folder's URL, so every link, backlink and
    // sitemap entry points at `/site/Guide/` rather than `/site/Guide/Guide`.
    const folder = this.folderOfNote(rel);
    if (folder !== null) return this.folderUrl(folder);
    return this.siteUrl() + rel.replace(/\.md$/i, '').split('/').map(encodeURIComponent).join('/');
  }
  fileUrl(rel) { return this.siteUrl() + rel.split('/').map(encodeURIComponent).join('/'); }
  drawingUrl(rel) { return this.siteUrl() + '_drawing/' + rel.split('/').map(encodeURIComponent).join('/'); }
  folderUrl(folder) { return folder ? this.siteUrl() + folder.split('/').map(encodeURIComponent).join('/') + '/' : this.siteUrl(); }

  // ---- folder notes ---------------------------------------------------------
  // Obsidian's convention: `Guide/Guide.md` is the page for the folder `Guide`.
  // `Guide/index.md` works too, for vaults that came from a static generator.
  folderNoteRel(folder) {
    if (!folder) return null;
    const base = folder.split('/').pop();
    for (const cand of [`${folder}/${base}.md`, `${folder}/index.md`]) {
      const n = this.notes.get(cand);
      if (n && !n.hidden) return cand;
    }
    return null;
  }

  // The folder a note is the folder note *of*, or null when it is an ordinary note.
  folderOfNote(rel) {
    const n = this.notes.get(rel);
    if (!n || !n.folder) return null;
    return this.folderNoteRel(n.folder) === rel ? n.folder : null;
  }

  // Backlinks and folder neighbours, for the page footer.
  backlinksOf(rel) { return (this.backlinks.get(rel) || []).map(r => this.notes.get(r)).filter(n => n && !n.hidden); }
  // ---- the watchdog ---------------------------------------------------------
  // The system says which file changed, and only that file is looked at. It can miss changes (network drives,
  // some Docker mounts, a flood of changes), so a safety check compares all files from time to time: after one
  // minute, then less and less often (every five minutes) as long as it finds nothing the watchdog missed. When
  // it does find something, it goes back to once a minute. Set `rescanSeconds` on a site for a fixed time.
  // Where the watchdog may hear nothing (network drives, and Windows folders in Docker), it stays at once a minute.
  watch() {
    this._shared = sharedFolder(this.root);
    if (this._shared && !this.rescanSeconds) console.log(`[${this.slug}] ${this.root} is on ${this._shared}, where changes may not be reported; checking all files every minute`);
    this._openWatcher();
    this._every = 60;
    this._planCheck();
  }
  close() {
    this._closed = true;
    clearTimeout(this._checkTimer); clearTimeout(this._eventTimer);
    for (const t of this._settling || []) clearTimeout(t);
    if (this._watcher) this._watcher.close();
    this._watcher = null;
  }

  _openWatcher() {
    if (this._watcher) { try { this._watcher.close(); } catch { /* already gone */ } }
    this._watcher = null;
    const warn = e => {
      if (!this._warned) console.warn(`[${this.slug}] cannot watch every folder (${e.message}); checking all files every minute instead`);
      this._warned = true;
    };
    try {
      // Windows and macOS watch a whole tree themselves. Elsewhere Node imitates that and loses track of
      // replaced files, so each folder is watched instead (folderwatch.js).
      if (process.platform === 'win32' || process.platform === 'darwin') {
        this._watcher = fs.watch(this.root, { recursive: true }, (type, name) => this._heard(type, name));
        this._watcher.on('error', () => { this._watcher = null; this._every = 60; this._planCheck(); });
      } else {
        const w = this._watcher = watchFolders(this.root, {
          skip: rel => this._ignored(rel),
          heard: (type, rel) => this._heard(type, rel),
          failed: e => { warn(e); this._every = 60; this._planCheck(); },
        });
        w.ready.catch(e => { if (this._watcher !== w) return; warn(e); w.close(); this._watcher = null; this._every = 60; this._planCheck(); });
      }
    } catch (e) { warn(e); }
  }

  // Not part of the site: .git, .trash, a cache… Only Obsidian's CSS snippets matter.
  _ignored(rel) {
    if (rel.split('/').some(p => p.startsWith('.'))) return !/^\.obsidian(\/snippets(\/|$)|\/appearance\.json$|$)/.test(rel);
    return this.isExcluded(rel, false);
  }

  _heard(type, name) {
    if (this._closed) return;
    // No name: the system lost track of what changed.
    const rel = name == null ? '' : toPosix(String(name));
    if (rel && this._ignored(rel)) return;
    this._lastEvent = Date.now(); this._hears = true; this._deaf = false;
    this._pending.set(rel, this._pending.get(rel) || type === 'rename');
    // The first change starts the clock and later ones do not reset it, so constant writing cannot hold it back.
    if (!this._eventTimer) this._eventTimer = setTimeout(() => { this._eventTimer = null; this._handle().catch(e => { console.warn(`[${this.slug}] update failed: ${e.message}`); this.scan().catch(() => {}); }); }, 300);
  }

  async _handle() {
    const heard = this._pending; this._pending = new Map();
    // With one watch per folder: first watch what has appeared, then read it.
    if (this._watcher && this._watcher.refresh) for (const [rel, renamed] of heard) if (rel && renamed && this._watcher && this._watcher.refresh) await this._watcher.refresh(rel);
    const isNew = [...heard].filter(([rel, renamed]) => rel && renamed && !this.dirs.has(rel)).map(([rel]) => rel);
    await this.update(heard.keys(), { deep: rel => heard.get(rel) === true });
    // A folder that has just appeared may still be filling up, and on Linux its first files can come before its
    // own watch. Look at it again a little later.
    const folders = isNew.filter(rel => this.dirs.has(rel) && !isNew.some(up => rel.startsWith(up + '/')));   // the highest ones cover the rest
    if (folders.length && !this._closed) {
      this._settling = this._settling || new Set();
      for (const ms of [2000, 10000]) {
        const t = setTimeout(() => { this._settling.delete(t); this.update(folders, { deep: () => true }).catch(() => {}); }, ms);
        if (t.unref) t.unref();
        this._settling.add(t);
      }
    }
  }

  _planCheck() {
    clearTimeout(this._checkTimer);
    if (this._closed) return;
    this._checkTimer = setTimeout(() => this._check(), (this.rescanSeconds || (this._watcher && this._watcher.complete !== false ? this._every : 60)) * 1000);
    if (this._checkTimer.unref) this._checkTimer.unref();
  }
  async _check() {
    let found = 0;
    try { found = await this._run(() => this._scanAll(false)); } catch { /* next time */ }
    const busy = this._pending.size || Date.now() - (this._lastEvent || 0) < 5000;   // the watchdog is on it already
    if (found && !busy) {
      this.work.missed += found;
      this._every = 60;
      this._deaf = !this._hears;   // it has not reported a single change so far
      this._openWatcher();   // it may be watching a folder that was replaced
    } else {
      this._every = this._shared || this._deaf ? 60 : Math.min(300, this._every * 2);
      if (!this._watcher) this._openWatcher();
    }
    this._planCheck();
  }
}

async function inBatches(list, size, job) {
  for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(job));
}
// The groups to file something under: those of its shortest condition. Whoever may see it has one of them.
function neededGroups(needs) { return needs.reduce((a, b) => (b.length < a.length ? b : a)); }

module.exports = { Vault, parseFrontmatter, folderTitle, extractLinkTargets, extractTags, IMAGE_EXT, collator, compareOrder };
