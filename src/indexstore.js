'use strict';
// What was read from each note, saved between starts: after a restart, only notes that changed are read.
//
// It is kept in 256 parts, and only the parts with a changed note are written again. A saved note is used only
// when its date, size and change time (set by the system, not by programs) are all the same, and they were not
// from the moment it was read: a second edit in that moment could look the same. Everything is ignored after
// an update of Node or of the code that reads notes, so an older understanding of a note is never used.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const v8 = require('v8');
const crypto = require('crypto');

const WAIT = 2000;        // ms: changes are collected before they are written
const TOO_FRESH = 2000;   // ms between a change and reading it

const CODE = (() => {
  const h = crypto.createHash('sha256').update(process.version + process.arch);
  for (const f of ['vault.js', 'access.js', 'indexstore.js']) h.update(fs.readFileSync(path.join(__dirname, f)));
  return h.digest('hex');
})();

const partOf = rel => crypto.createHash('sha1').update(rel).digest('hex').slice(0, 2);
const sameFile = (a, st) => a[0] === st.mtimeMs && a[1] === st.size && a[2] === st.ctimeMs;

class IndexStore {
  // `key`: what else the saved values depend on (for example whether the site has access rules).
  constructor({ dir, key = '', wait = WAIT }) {
    this.dir = dir; this.key = CODE + ' ' + key; this.wait = wait;
    this.parts = new Map();   // part -> Map(rel -> { st, value })
    this.dirty = new Set(); this.timer = null; this.writing = null;
  }

  _part(rel) { const p = partOf(rel); if (!this.parts.has(p)) this.parts.set(p, new Map()); return [p, this.parts.get(p)]; }

  async load() {
    let names = []; try { names = await fsp.readdir(this.dir); } catch { return; }
    for (const name of names) {
      const m = /^([0-9a-f]{2})\.idx$/.exec(name); if (!m) continue;
      try {
        const saved = v8.deserialize(await fsp.readFile(path.join(this.dir, name)));
        if (saved.key === this.key && saved.notes instanceof Map) this.parts.set(m[1], saved.notes);
      } catch { /* cut off or damaged: those notes are read again */ }
    }
  }

  // What was read from this note, if the file is still exactly the same.
  get(rel, st) {
    const e = this._part(rel)[1].get(rel);
    return e && sameFile(e.st, st) ? e.value : null;
  }
  // `now`: when reading began.
  set(rel, st, value, now) {
    const fresh = Math.max(st.mtimeMs, st.ctimeMs) > now - TOO_FRESH;
    if (!value || fresh || st.ctimeMs === undefined) return this.remove(rel);
    const [p, part] = this._part(rel);
    part.set(rel, { st: [st.mtimeMs, st.size, st.ctimeMs], value }); this._changed(p);
  }
  remove(rel) { const [p, part] = this._part(rel); if (part.delete(rel)) this._changed(p); }
  // Only these notes exist now.
  keep(has) { for (const [p, part] of this.parts) for (const rel of [...part.keys()]) if (!has(rel)) { part.delete(rel); this._changed(p); } }

  _changed(p) {
    this.dirty.add(p);
    if (this.timer || this.closed) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, this.wait);
    if (this.timer.unref) this.timer.unref();
  }

  flush() {
    this.writing = (this.writing || Promise.resolve()).then(async () => {
      const todo = [...this.dirty]; this.dirty.clear();
      for (const p of todo) {
        const file = path.join(this.dir, p + '.idx'), part = this.parts.get(p);
        try {
          if (!part || !part.size) { await fsp.rm(file, { force: true }); continue; }
          await fsp.mkdir(this.dir, { recursive: true });
          // Written next to it and then swapped, so a part is always whole. Only this user may read it.
          await fsp.writeFile(file + '.tmp', v8.serialize({ key: this.key, notes: part }), { mode: 0o600 });
          await fsp.rename(file + '.tmp', file);
        } catch (e) {
          // An older part is harmless: its notes have changed, and are read again.
          if (!this.warned) console.warn(`cannot save the index in ${this.dir}: ${e.message}`);
          this.warned = true;
        }
      }
    });
    return this.writing;
  }
  close() { this.closed = true; clearTimeout(this.timer); this.timer = null; }
}

module.exports = { IndexStore };
