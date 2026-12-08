'use strict';
// Rendered note HTML for a page on somebody else's origin (the prerender endpoint). A trusted site keeps raw
// HTML in its notes, and the embed kit cleans it in the browser; server-rendered HTML reaches the host page
// without the kit, so it is cleaned here.
//
// Not a filter that looks for bad things: the output is written again from scratch. Only known tags and
// attributes are written, every attribute is quoted, and any "<" that does not start one of them becomes text.
// Frames, SVG, MathML, forms' targets and the like are left out; the kit shows them once it runs.

const TAGS = new Set(('a abbr article aside audio b bdi bdo blockquote br caption center cite code col colgroup dd del details dfn div dl dt em '
  + 'figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img input ins kbd label li mark nav ol p picture pre q rp rt ruby s samp section small source span '
  + 'strike strong sub summary sup table tbody td tfoot th thead time tr track u ul var video wbr').split(' '));
const VOID = new Set(['br', 'col', 'hr', 'img', 'input', 'source', 'track', 'wbr']);
// Dropped together with what is inside them: their content is not ordinary HTML.
const RAW = 'script|style|template|noscript|textarea|title|xmp|iframe|noembed|noframes|plaintext|svg|math|object|embed|select|option';
const ATTRS = new Set(('align alt checked cite class colspan controls data-display data-drawing data-kind data-page data-path data-tab data-title data-view datetime decoding '
  + 'dir disabled headers height hidden href id lang loading loop muted open poster preload rel reversed role rowspan scope span src start style tabindex target title type value width').split(' '));
const URLS = new Set(['href', 'src', 'poster', 'cite']);

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', tab: '\t', newline: '\n', nbsp: ' ', sol: '/', lpar: '(', rpar: ')' };
function decode(s) {
  return String(s).replace(/&#x([0-9a-f]+);?|&#(\d+);?|&([a-z]+);/gi, (m, hex, dec, name) => {
    if (name) { const c = ENT[name.toLowerCase()]; return c === undefined ? m : c; }
    const n = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  });
}
const attr = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// http(s), mailto, tel, or no scheme at all. Browsers ignore spaces and control characters in a scheme.
function safeUrl(v) {
  const s = [...v].filter(c => c.codePointAt(0) > 0x20 && c.codePointAt(0) !== 0x7f).join('');
  const m = /^([^/?#:]*):/.exec(s);
  return !m || /^(https?|mailto|tel)$/i.test(m[1]);
}
// Only what Websidian itself writes and simple alignment: nothing that can move, cover or load anything.
const STYLE = /^\s*(?:text-align\s*:\s*(?:left|right|center|justify|start|end)|vertical-align\s*:\s*(?:top|middle|bottom|baseline)|(?:max-)?(?:width|height)\s*:\s*\d{1,4}(?:\.\d{1,2})?(?:px|em|rem|%)?|(?:background-)?color\s*:\s*(?:[a-z]{1,30}|#[0-9a-f]{3,8}))\s*$/i;
const safeStyle = v => v.length < 500 && v.split(';').filter(x => x.trim()).every(x => STYLE.test(x));

function writeTag(name, rest) {
  let out = '<' + name;
  const seen = new Set();
  const re = /([^\s"'<>/=]+)(?:\s{0,20}=\s{0,20}(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g;
  let m;
  while ((m = re.exec(rest))) {
    const k = m[1].toLowerCase();
    if (!ATTRS.has(k) || seen.has(k)) continue;
    const has = m[2] !== undefined || m[3] !== undefined || m[4] !== undefined;
    const v = decode(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] || '');
    if (URLS.has(k) && !safeUrl(v)) continue;
    if (k === 'style' && !safeStyle(v)) continue;
    seen.add(k);
    out += has ? ` ${k}="${attr(v)}"` : ` ${k}`;
  }
  // Task-list boxes only: never a field a reader could type into.
  if (name === 'input') out = /\stype="checkbox"/.test(out) ? out.replace(/ disabled(="[^"]*")?/, '') + ' disabled' : null;
  return out === null ? '' : out + '>';
}

// The end of the tag that starts at `i`: the index after its ">", or -1. Quoted values may hold ">".
const MAX_TAG = 20000, MAX_DEPTH = 500;
function tagEnd(s, i) {
  const stop = Math.min(s.length, i + MAX_TAG);
  let quote = '', value = false;   // value: just after "=", where a quote starts a quoted value
  for (let k = i; k < stop; k++) {
    const c = s[k];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '>') return k + 1;
    if (value && (c === '"' || c === "'")) { quote = c; value = false; } else if (c === '=') value = true; else if (!/\s/.test(c)) value = false;
  }
  return -1;
}

function cleanHtml(html) {
  const s = String(html).replace(/\u0000/g, ''), low = s.toLowerCase();
  const open = [], count = new Map();
  const close = () => { const n = open.pop(); count.set(n, count.get(n) - 1); return `</${n}>`; };
  const isRaw = new RegExp(`^(?:${RAW})$`);
  const name = /<(\/?)([a-z][^\s/>]*)/iy;
  const lastGt = s.lastIndexOf('>');   // after it no tag can end: the rest is text
  let out = '', i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { out += s.slice(i); break; }
    if (lt > lastGt) { out += s.slice(i).split('<!--')[0].replace(/</g, '&lt;'); break; }
    out += s.slice(i, lt);
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? s.length : e + 3; continue; }
    name.lastIndex = lt;
    const m = name.exec(s);
    const end = m ? tagEnd(s, name.lastIndex) : -1;
    if (end < 0) { out += '&lt;'; i = lt + 1; continue; }
    i = end;
    const tag = m[2].toLowerCase();
    if (!m[1] && isRaw.test(tag)) {
      // As in a browser, one that is never closed takes the rest of the document.
      const e = low.indexOf('</' + tag, end);
      if (e < 0) break;
      const gt = s.indexOf('>', e); i = gt < 0 ? s.length : gt + 1;
      continue;
    }
    if (!TAGS.has(tag)) continue;                          // an unknown tag goes, its content stays
    if (m[1]) {
      // Close only what was opened here, so a note can never close an element of the host page.
      if (!count.get(tag)) continue;
      while (open[open.length - 1] !== tag) out += close();
      out += close();
    } else {
      if (!VOID.has(tag) && open.length >= MAX_DEPTH) continue;
      const t = writeTag(tag, s.slice(name.lastIndex, end - 1));
      out += t;
      if (t && !VOID.has(tag)) { open.push(tag); count.set(tag, (count.get(tag) || 0) + 1); }
    }
  }
  while (open.length) out += close();
  return out;
}

module.exports = { cleanHtml, safeUrl };
