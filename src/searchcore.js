'use strict';
// What searching needs in both the main thread and the worker (search.js, searchworker.js). It loads nothing else.

const MiniSearch = require('minisearch');

const escapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');   // as in render.js

function createIndex() {
  return new MiniSearch({
    fields: ['title', 'text', 'aliases'],
    storeFields: ['access', 'rel', 'title', 'folder', 'text', 'lang', 'aliases'],
    idField: 'rel',
    // MiniSearch can mark notes as gone and clean up later, in the background. That cleaning fails when notes
    // are added meanwhile, and then never runs again. So a note's words are taken out at once (see removeDoc).
    autoVacuum: false,
    tokenize: s => s.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(t => t.length > 1),
    searchOptions: { boost: { title: 4, aliases: 3 }, prefix: true, fuzzy: term => (term.length > 4 ? 0.2 : false), combineWith: 'AND' },
  });
}
// Exactly the words that were put in, from the stored copy of the note.
function removeDoc(ms, rel) { if (ms.has(rel)) ms.remove({ ...ms.getStoredFields(rel), rel }); }
const toHit = r => ({ rel: r.rel, title: r.title, folder: r.folder, lang: r.lang, score: Math.round(r.score * 100) / 100, terms: r.terms, snippet: snippet(r.text, r.terms) });

// ~160 chars around the first matched term, terms wrapped in <mark>. HTML-escaped.
function snippet(text, terms) {
  const t = String(text || ''); if (!t) return '';
  const lower = t.toLowerCase();
  let at = -1;
  for (const term of terms) { const i = lower.indexOf(term.toLowerCase()); if (i >= 0 && (at < 0 || i < at)) at = i; }
  const start = Math.max(0, (at < 0 ? 0 : at) - 60);
  let piece = t.slice(start, start + 170);
  if (start > 0) piece = '…' + piece;
  if (start + 170 < t.length) piece += '…';
  let html = escapeHtml(piece);
  if (terms.length) {
    const re = new RegExp('(' + terms.map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'giu');
    html = html.replace(re, '<mark>$1</mark>');
  }
  return html;
}

module.exports = { createIndex, removeDoc, toHit, snippet };
