'use strict';
// Search indexes of large sites, in a worker thread, so searches don't hold up pages. This file is both sides:
// required, it exports SearchWorker; started as a worker, it answers it.
//
// Who may see what is decided by the main thread only. It gets the hits in order, without their text, until it
// has enough allowed ones, and then asks for the words around the match of those (see SearchIndex.search).

const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

// A crash that keeps coming back (out of memory, for example) must not start the same work all the time.
const MAX_CRASHES = 3, CRASH_WINDOW = 600e3, REST = 60e3;

class WorkerGone extends Error {}

class SearchWorker {
  constructor({ onGone = () => {} } = {}) { this.onGone = onGone; this.waiting = new Map(); this.last = 0; this.crashes = []; this.worker = null; }

  _start() {
    const now = Date.now();
    this.crashes = this.crashes.filter(t => now - t < CRASH_WINDOW);
    if (this.crashes.length >= MAX_CRASHES && now - this.crashes[this.crashes.length - 1] < REST) throw new Error('the search worker keeps stopping; trying again in a minute');
    const w = this.worker = new Worker(__filename, { workerData: { websidianSearch: true } });
    w.unref();   // it never keeps the server running, except while somebody waits (see ask)
    w.on('message', ({ id, value, error }) => {
      const job = this.waiting.get(id); if (!job || job.worker !== w) return;
      this.waiting.delete(id); if (!this.waiting.size) w.unref();
      if (error) job.reject(new Error(error)); else job.resolve(value);
    });
    const gone = why => {
      if (this.worker !== w) return;
      this.worker = null; this.crashes.push(Date.now());
      if (!this.closed) console.warn(`search worker stopped (${why}); its indexes are made again when somebody searches`);
      for (const [id, job] of [...this.waiting]) if (job.worker === w) { this.waiting.delete(id); job.reject(new WorkerGone(why)); }
      this.onGone();
    };
    w.on('error', e => gone(e.message));
    w.on('exit', code => gone('exit ' + code));
    return w;
  }

  // What a method of `methods` below returns.
  ask(method, args) {
    return new Promise((resolve, reject) => {
      const worker = this.worker || this._start(), id = ++this.last;
      worker.postMessage({ id, method, args });
      this.waiting.set(id, { resolve, reject, worker });
      worker.ref();
    });
  }
  // Only for a worker that runs: nothing is started to forget something.
  tell(method, args) { if (this.worker) this.worker.postMessage({ id: 0, method, args }); }

  close() { this.closed = true; return this.worker ? this.worker.terminate() : Promise.resolve(); }
}

if (!isMainThread && workerData && workerData.websidianSearch) {
  const { createIndex, removeDoc, toHit } = require('./searchcore');
  const indexes = new Map();   // number of an index -> MiniSearch
  const open = new Map();      // number of a search -> its hits, until they are picked
  const index = n => { let ms = indexes.get(n); if (!ms) indexes.set(n, ms = createIndex()); return ms; };
  const part = (hits, from, count) => ({ total: hits.length, hits: hits.slice(from, from + count).map(h => ({ rel: h.rel, access: h.access })) });
  const methods = {
    // Puts these notes in, in place of what was there. Without `doc`, the note is only taken out.
    apply({ n, docs }) { const ms = index(n); for (const { rel, doc } of docs) { removeDoc(ms, rel); if (doc) ms.add(doc); } return ms.documentCount; },
    search({ n, search, q, count }) { const hits = index(n).search(q); open.set(search, hits); return part(hits, 0, count); },
    more({ search, from, count }) { return part(open.get(search) || [], from, count); },
    // The words come from the same copy of the note whose `access` was checked, even if the index has changed.
    pick({ search, at }) { const hits = open.get(search) || []; open.delete(search); return at.map(i => toHit(hits[i])); },
    drop({ search }) { open.delete(search); },
    forget({ n }) { indexes.delete(n); },
    stats({ n }) { const ms = index(n); return { documents: ms.documentCount, terms: ms.termCount, open: open.size }; },
    crash() { process.exit(7); },   // for the tests
  };
  parentPort.on('message', ({ id, method, args }) => {
    let answer;
    try { answer = { id, value: methods[method](args || {}) }; } catch (e) { answer = { id, error: e.message || String(e) }; }
    if (id) parentPort.postMessage(answer);
  });
}

module.exports = { SearchWorker, WorkerGone };
