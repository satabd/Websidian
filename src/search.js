'use strict';
// Full-text search per vault with MiniSearch: prefix + fuzzy matching, title
// boosted, snippets with the matched terms highlighted.
//
// There is one index per vault. After a change, only the notes that changed are read and replaced in it. Work
// on it is shared: searches that come at the same time wait for the same job, and during a large update they
// are answered from the index as it is. It pauses regularly, so other visitors are served meanwhile.
// The indexes of large sites are kept, and searched, in a worker thread (searchworker.js).

const { createIndex, removeDoc, toHit, snippet } = require('./searchcore');
const { SearchWorker, WorkerGone } = require('./searchworker');

const SMALL = 200;      // changes worth waiting for, instead of answering from the index as it is
const SLICE = 15;       // ms of work before others get a turn
const MAX_ANSWERS = 500;
const PART = 100;       // hits checked at a time, when a worker found them
const pause = () => new Promise(r => setImmediate(r));

class SearchIndex {
  // `workerFrom`: sites with this many notes or more are searched in a worker thread.
  constructor({ workerFrom = Infinity } = {}) {
    this.byVault = new Map(); this.answers = new Map(); this.asked = new Map(); this.workerFrom = workerFrom; this.lastId = 0;
    this.worker = new SearchWorker({ onGone: () => { for (const [k, s] of this.byVault) if (s.n) this.byVault.delete(k); } });
  }

  // The index of a vault, up to date unless a large update is under way. `readText(vault, rel)` gives
  // { text, access } for one note.
  async ensure(vault, readText) {
    let s = this.byVault.get(vault.slug);
    if (!s) this.byVault.set(vault.slug, s = { ms: null, has: new Map(), seen: -1, ready: false, job: null, docs: 0, builtAt: 0, version: 0, read: 0, n: 0 });
    if (!s.ms && !s.n) { if (vault.notes.size >= this.workerFrom) s.n = ++this.lastId; else s.ms = createIndex(); }   // `n`: its number in the worker
    if (s.ready && s.seen === vault.contentGen) return s.ms;
    if (!s.job) {
      const todo = this._difference(vault, s);
      s.large = todo.length > SMALL;
      s.job = this._bring(vault, s, todo, readText).finally(() => { s.job = null; });
      s.job.catch(() => {});
    }
    if (s.ready && s.large) return s.ms;
    await s.job;
    return s.ms;
  }

  // Which notes are new, changed or gone: compares one value per note, reads nothing.
  _difference(vault, s) {
    s.next = vault.contentGen;
    const todo = [];
    for (const n of vault.notes.values()) if (!n.hidden && s.has.get(n.rel) !== stampOf(n)) todo.push(n.rel);
    for (const rel of s.has.keys()) { const n = vault.note(rel); if (!n || n.hidden) todo.push(rel); }
    return todo;
  }

  async _bring(vault, s, todo, readText) {
    const gen = s.next;
    let since = Date.now();
    for (let i = 0; i < todo.length; i += 16) {
      const docs = await Promise.all(todo.slice(i, i + 16).map(async rel => {
        const n = vault.note(rel);
        if (!n || n.hidden) return { rel, gone: true };
        const stamp = stampOf(n);
        let e; try { e = await readText(vault, rel); } catch { return { rel, gone: true, stamp }; }   // unreadable: not found until it changes
        s.read++;
        const aliases = Array.isArray(n.data.aliases) ? n.data.aliases.join(' ') : String(n.data.aliases || '');
        return { rel, stamp, doc: { access: e.access || null, rel, title: n.title, folder: n.folder, text: e.text, aliases, lang: n.data.lang || '' } };
      }));
      if (s.n) s.inWorker = await this.worker.ask('apply', { n: s.n, docs: docs.map(({ rel, doc }) => ({ rel, doc })) });
      for (const { rel, gone, stamp, doc } of docs) {
        if (!s.n) { removeDoc(s.ms, rel); if (doc) s.ms.add(doc); }
        if (stamp) s.has.set(rel, stamp); else if (gone) s.has.delete(rel);
        if (Date.now() - since > SLICE) { await pause(); since = Date.now(); }
      }
      s.version++;
    }
    s.seen = gen; s.ready = true; s.docs = s.n ? s.inWorker || 0 : s.ms.documentCount; s.builtAt = Date.now();
  }

  // Throw the index of a site (or of all) away.
  clear(slug) {
    for (const [k, s] of [...this.byVault]) if (!slug || k === slug) {
      this.byVault.delete(k);
      // Not before its last job is done, or that would put it back.
      if (s.n) Promise.resolve(s.job).catch(() => {}).then(() => this.worker.tell('forget', { n: s.n }));
    }
    this.answers.clear();
  }

  // `access` is what the indexed text itself asked for: it may be newer than the last update.
  // `allow`: (rel, access) => boolean, for a reader who may see only part of the vault. The index covers the whole
  // vault (a note's text never includes what it embeds), so filtering its hits is enough.
  query(ms, q, { limit = 25, allow = null } = {}) {
    const results = ms.search(q, allow ? { filter: r => allow(r.rel, r.access) } : undefined).slice(0, limit);
    return results.map(toHit);
  }

  // A search for one view of a vault, in an index of this thread. The same question is answered from memory
  // until something changes: in the index, or in what this reader may see.
  find(ms, vault, q, { limit = 25 } = {}) {
    const key = JSON.stringify([vault.cacheKey, q, limit]), now = this._now(vault), kept = this._kept(key, now);
    return kept || this._keep(key, now, this.query(ms, q, { limit, allow: mayFind(vault) }));
  }

  // The same for every site: `whole` is the vault itself, `vault` what this reader may see of it.
  async search(whole, vault, q, { limit = 25, readText } = {}) {
    for (let again = false; ; again = true) {
      try {
        await this.ensure(whole, readText);
        const s = this.byVault.get(whole.slug);
        if (!s) continue;   // thrown away just now
        if (!s.n) return this.find(s.ms, vault, q, { limit });
        return await this._inWorker(s, vault, q, limit);
      } catch (e) { if (again || !(e instanceof WorkerGone)) throw e; }   // once more, with a new worker
    }
  }

  async _inWorker(s, vault, q, limit) {
    const key = JSON.stringify([vault.cacheKey, q, limit]), now = this._now(vault), kept = this._kept(key, now);
    if (kept) return kept;
    // The same question from the same kind of reader at the same time is asked once.
    const same = key + now, busy = this.asked.get(same);
    if (busy) return busy;
    const job = (async () => {
      const allow = mayFind(vault), search = ++this.lastId, found = [];
      let open = true;
      try {
        let { total, hits } = await this.worker.ask('search', { n: s.n, search, q, count: Math.max(PART, limit * 2) });
        for (let from = 0; ;) {
          for (let i = 0; i < hits.length && found.length < limit; i++) if (allow(hits[i].rel, hits[i].access)) found.push({ at: from + i, access: hits[i].access });
          from += hits.length;
          if (found.length >= limit || from >= total || !hits.length) break;
          ({ hits } = await this.worker.ask('more', { search, from, count: PART * 10 }));
        }
        if (!found.length) return this._now(vault) === now ? this._keep(key, now, []) : [];
        open = false;
        const picked = await this.worker.ask('pick', { search, at: found.map(f => f.at) });
        // A note may have become private while the worker was busy. This check and the answer are one step.
        const out = picked.filter((h, i) => allow(h.rel, found[i].access));
        return this._now(vault) === now ? this._keep(key, now, out) : out;
      } finally { if (open) this.worker.tell('drop', { search }); }
    })();
    this.asked.set(same, job);
    try { return await job; } finally { if (this.asked.get(same) === job) this.asked.delete(same); }
  }

  // Changes with the index, and with what this reader may see.
  _now(vault) { const s = this.byVault.get(vault.slug); return `${s ? s.n : 0}|${s ? s.version : 0}|${s ? s.builtAt : 0}|${vault.listHash}|${vault.metaHash}`; }
  _kept(key, now) {
    const hit = this.answers.get(key);
    if (!hit || hit.now !== now) return null;
    this.answers.delete(key); this.answers.set(key, hit);
    return hit.hits;
  }
  _keep(key, now, hits) {
    this.answers.delete(key); this.answers.set(key, { now, hits });
    while (this.answers.size > MAX_ANSWERS) this.answers.delete(this.answers.keys().next().value);
    return hits;
  }
}

// May this reader find a note, when its indexed text asked for `access`?
const mayFind = vault => (rel, access) => {
  const n = vault.note(rel);
  return !!n && !n.hidden && (!vault.access || sameGroups(access, n.access) || vault.mayGroups(rel, access));
};

const stampOf = n => `${n.mtimeMs}-${n.size}-${n.sig}`;
const sameGroups = (a, b) => a === b || (!a && !b) || (!!a && !!b && a.length === b.length && a.every((g, i) => g === b[i]));

module.exports = { SearchIndex, snippet };
