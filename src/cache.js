'use strict';
// Render cache. An entry is valid while the note's own stamp (mtime+size) and
// the stamps of every note it transcludes are unchanged, and the vault still
// gives the answers it was rendered with (where each link leads: render.js).
//
// Layer 1: in-memory Map with an LRU cap (sub-millisecond hits).
// Layer 2: JSON files on disk, so a restart does not re-render everything and
//          entries evicted from memory can come back without a re-render.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

class RenderCache {
  constructor({ dir, enabled = true, maxEntries = 2000 } = {}) {
    this.dir = dir; this.disk = enabled && !!dir;
    this.maxEntries = Math.max(1, maxEntries | 0);
    this.mem = new Map();
    this.stats = { hits: 0, diskHits: 0, misses: 0, renders: 0, evictions: 0 };
    if (this.disk) fs.mkdirSync(dir, { recursive: true });
  }

  _key(site, rel) { return site + ':' + rel; }
  _diskPath(site, rel) {
    return path.join(this.dir, site, crypto.createHash('sha1').update(rel).digest('hex') + '.json');
  }
  // A reader's view of a site ("site~key", access.js) stays in memory: there can be many, and what they
  // show is restricted.
  _onDisk(site) { return this.disk && !site.includes('~'); }
  _touch(key, entry) {
    // Map keeps insertion order: delete + set moves the key to the "most recent" end.
    this.mem.delete(key); this.mem.set(key, entry);
    while (this.mem.size > this.maxEntries) { this.mem.delete(this.mem.keys().next().value); this.stats.evictions++; }
  }

  async get(site, rel, stamp, validateDeps) {
    const key = this._key(site, rel);
    let entry = this.mem.get(key);
    let fromDisk = false;
    if (!entry && this._onDisk(site)) {
      try { entry = JSON.parse(await fsp.readFile(this._diskPath(site, rel), 'utf8')); fromDisk = true; } catch { entry = null; }
    }
    if (entry && entry.stamp === stamp && await validateDeps(entry)) {
      this._touch(key, entry);
      if (fromDisk) this.stats.diskHits++; else this.stats.hits++;
      return entry;
    }
    this.stats.misses++;
    return null;
  }

  async set(site, rel, entry) {
    this.stats.renders++;
    this._touch(this._key(site, rel), entry);
    if (this._onDisk(site)) {
      const p = this._diskPath(site, rel);
      try { await fsp.mkdir(path.dirname(p), { recursive: true }); await fsp.writeFile(p, JSON.stringify(entry)); } catch (e) { console.warn('cache write failed:', e.message); }
    }
  }

  // Drop everything (memory and disk). Used by the purge endpoint.
  async clear(site) {
    for (const k of [...this.mem.keys()]) if (!site || k.startsWith(site + ':') || k.startsWith(site + '~')) this.mem.delete(k);
    if (this.disk) {
      const target = site ? path.join(this.dir, site) : this.dir;
      await fsp.rm(target, { recursive: true, force: true }).catch(() => {});
      await fsp.mkdir(this.dir, { recursive: true }).catch(() => {});
    }
  }

  // Where a site's saved index goes, or null.
  indexDir(site) { return this.disk && /^[\w-][\w.-]*$/.test(site) ? path.join(this.dir, site, 'index') : null; }

  // For a site with access rules: older versions, and the time before it had rules, may have left pages or an
  // index on disk that are private now. Only files made by this class and indexstore.js are removed.
  async forgetSaved(site, { index = true } = {}) {
    const at = this.indexDir(site); if (!at) return 0;
    let removed = 0;
    for (const [dir, ours] of [[path.dirname(at), /^[0-9a-f]{40}\.json$/], ...(index ? [[at, /^[0-9a-f]{2}\.idx(\.tmp)?$/]] : [])]) {
      let names = []; try { names = await fsp.readdir(dir); } catch { /* nothing there */ }
      for (const name of names) if (ours.test(name)) {
        try { await fsp.unlink(path.join(dir, name)); removed++; } catch (e) { console.warn(`cannot remove ${path.join(dir, name)}, which may hold private text: ${e.message}`); }
      }
    }
    return removed;
  }

  size() { return this.mem.size; }
}

module.exports = { RenderCache };
