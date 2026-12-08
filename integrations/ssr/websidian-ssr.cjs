'use strict';
// Server-side rendering for pages that embed a vault with <websidian-vault>, so search engines (and readers on
// a slow phone) get the guide's text in the first HTML instead of after the script runs.
//
// No dependencies; Node 18+. The .cjs ending makes it work in both kinds of project:
//   const { connect } = require('./websidian-ssr.cjs');      import { connect } from './websidian-ssr.cjs';
// Works with Express, Connect, Fastify (raw req/res) and node:http.
//
//   const { middleware } = require('./websidian-ssr.cjs');
//   app.use(middleware({
//     src: 'https://docs.example.com/guides/',  // the vault on the Websidian server (site URL, trailing slash)
//     base: '/guides/',                         // where the vault lives on this site (route-base of the vault)
//     template: 'views/guides.html',            // the page with <websidian-vault routing="path" route-base="/guides/">
//   }));
//
// The Websidian site needs `embed.publicBase` (this site's URL for `base`, e.g. https://www.example.com/guides/).
// For every URL under `base` the middleware asks Websidian for the page (`/_embed/prerender`), then fills the
// template: the vault's article, the SEO tags in <head>, <title> (from the vault's set-title), <html lang/dir>,
// and the parts that can be filled without the script — breadcrumbs, `follow` card grids and text fields.
// `base` + "sitemap.xml" answers with the vault's sitemap (this site's URLs). Add to robots.txt:
//   Sitemap: https://www.example.com/guides/sitemap.xml
// The browser then runs the kit as usual; it keeps the server's article and takes its data, so the first page
// costs no extra request.
//
// connect() adds the rest: the embedded pages and parts follow this site's own sign-in. See "Security" in
// docs/01 Guide/Embedding in your website.md.
//
//   const wsd = connect({
//     server: 'http://127.0.0.1:8080/', site: 'profiles',   // Websidian, reachable from this server only
//     secret: process.env.WEBSIDIAN_VIEWER_SECRET,          // the site's access.secret
//     base: '/companies/',                                  // where its pages live on this site
//     viewer: req => req.user ? { user: req.user.id, groups: ['company:' + req.user.company] } : null,
//   });
//   app.use(wsd.gateway);                                   // /_vault/… : the kit's requests, checked one by one
//   app.use(wsd.pages({ template: 'views/company.html' })); // whole pages under `base`
//   res.send(await wsd.enrich(html, { req }));              // or: fill the parts of a page you already render
//
// Lower-level: `prerender({ src, path })` returns Websidian's answer; `fill(template, page, opts)` returns the HTML.

// Node's own modules. A server bundled as ES modules (esbuild, Vite SSR) has no `require` that works:
// process.getBuiltinModule (Node 20.16 and 22.3 on) does the same job there.
const builtin = typeof process.getBuiltinModule === 'function' ? name => process.getBuiltinModule(name) : name => require(name);
const fs = builtin('fs');
const zlib = builtin('zlib');
const { pipeline } = builtin('stream');
const gzip = builtin('util').promisify(zlib.gzip);
const http = builtin('http'), https = builtin('https');

const VERSION = 2;
const cache = new Map();   // request URL → { at, etag, json }
const MAX_CACHE = 3000, MAX_CHARS = 60e6;   // answers kept, and their total size

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const encPath = p => String(p).split('/').map(encodeURIComponent).join('/');

// Websidian's prerender answer for one page. Answers are kept `ttl` ms, then revalidated with their ETag
// (a 304 costs Websidian microseconds), and kept when Websidian is unreachable.
// Answers are kept per reader (`ident`: what the answer depends on; by default all the headers), never shared.
async function prerender({ src, path = '', hideTitle = false, addTitle = true, section = true, ident, map, ...rest }) {
  if (!src) throw new Error('websidian-ssr: `src` (the vault URL on the Websidian server) is required');
  const site = String(src).replace(/\/?$/, '/');
  const url = `${site}_embed/prerender?path=${encodeURIComponent(String(path).split('#')[0])}${hideTitle ? '&hideTitle=1' : ''}${section ? '' : '&section=0'}${addTitle ? '' : '&addTitle=0'}`;
  return getJson(url, { ident, map, ok: j => !!j.body, ...rest });
}

// A GET or HEAD request, with the few parts of fetch's answer used here. Not fetch itself: in some versions of
// Node (seen in 24.22.1), fetch stops the whole process when the connection closes while somebody still reads
// the answer slowly, and no try/catch can prevent it.
//   stream   the body, unpacked. Read it, or call drop().
const agents = {};
function request(url, { method = 'GET', headers = {}, redirect = 'error', signal } = {}) {
  const target = new URL(url);
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return Promise.reject(new Error('only http and https addresses work: ' + target.protocol));
  const lib = target.protocol === 'https:' ? https : http;
  const agent = agents[target.protocol] || (agents[target.protocol] = new lib.Agent({ keepAlive: true, scheduling: 'lifo' }));
  const ask = again => new Promise((resolve, reject) => {
    // With several addresses to try ("localhost"), the message can be empty; the code is there.
    const fail = e => reject(e.message ? e : Object.assign(new Error(e.code || 'no connection'), { code: e.code }));
    const req = lib.request(target, { method, headers, agent: again ? false : agent, signal }, res => {
      const status = res.statusCode, coding = String(res.headers['content-encoding'] || '').trim().toLowerCase();
      if (redirect === 'error' && status >= 300 && status < 400 && status !== 304) { res.destroy(); return reject(new Error('unexpected redirect')); }
      let stream = res;
      const unpack = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress }[coding];
      const empty = method === 'HEAD' || status === 204 || status === 304;
      if (unpack && !empty) { stream = unpack(); pipeline(res, stream, () => {}); }   // an error also ends `stream`
      stream.on('error', () => {});   // whoever reads it hears of it too; nobody reading must not stop the process
      resolve({
        status, ok: status >= 200 && status < 300, stream, empty,
        headers: { get: name => { const v = res.headers[name]; return v === undefined ? null : String(v); } },
        async text() { const parts = []; for await (const c of stream) parts.push(c); return new TextDecoder().decode(Buffer.concat(parts)); },
        drop() { if (empty) res.resume(); else res.destroy(); },
      });
    });
    req.on('error', e => {
      // A connection kept from before that Websidian closed just now. Nothing was answered: ask again, once, on a new one.
      if (!again && req.reusedSocket && (e.code === 'ECONNRESET' || e.code === 'EPIPE') && !(signal && signal.aborted)) return ask(true).then(resolve, reject);
      fail(e);
    });
    req.end();
  });
  return ask(false);
}

// Websidian itself did not answer (no connection, timeout, a server error), as opposed to a refusal or a mistake.
const isOutage = e => !!(e && e.outage);
const COOLDOWN = 5000;        // after no answer at all: do not make every visitor wait for the same timeout
const down = new Map();       // origin → { until, error }
const pending = new Map();    // the same question asked at the same time is asked once

// `map`: changes the answer's text before it is parsed (URLs, see remount); part of the cache key by its `key`.
async function getJson(url, { ident, map, ok = () => true, ttl = 15000, timeout = 5000, headers = {}, fetch: f = request }) {
  const key = JSON.stringify([url, ident === undefined ? headers : ident, map ? map.key : '']);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.json;
  const own = f === request, origin = new URL(url).origin;
  if (own) {
    const d = down.get(origin);
    if (d && Date.now() < d.until) { if (hit) return hit.json; throw d.error; }
    if (pending.has(key)) return pending.get(key);
  }
  const ask = (async () => {
    let res, text;
    try {
      res = await f(url, { redirect: 'error', headers: { Accept: 'application/json', 'Accept-Encoding': 'identity', ...(hit && hit.etag ? { 'If-None-Match': hit.etag } : {}), ...headers }, signal: AbortSignal.timeout(timeout) });
      if (res.status !== 304) text = await res.text(); else if (res.drop) res.drop();
    } catch (e) {
      const error = Object.assign(new Error(`websidian-ssr: no answer from ${origin}: ${(e.cause && e.cause.message) || e.message}`), { outage: true, status: 503 });
      if (own) down.set(origin, { until: Date.now() + COOLDOWN, error });
      if (hit && cache.get(key) === hit) return hit.json;   // Websidian is down: the last good answer beats an empty page
      throw error;
    }
    down.delete(origin);
    if (res.status === 304 && hit) { hit.at = Date.now(); return hit.json; }
    // Refused or gone: what was shown before must not be shown again.
    if (res.status >= 400 && res.status < 500) cache.delete(key);
    let json; try { json = JSON.parse(map ? map(text) : text); } catch { json = null; }
    if (!res.ok || !json || !ok(json)) {
      const outage = res.status >= 500 || res.status === 429;
      if (outage && hit && cache.get(key) === hit) return hit.json;
      throw Object.assign(new Error(`websidian-ssr: ${res.status} ${json && json.error ? json.error : ''} (${url.split('?')[0]})`), { status: res.status, outage });
    }
    // "Not found" is never kept: a page that was just added shows at once, and one that was just removed or
    // restricted cannot come back from here.
    if (json.status !== undefined && json.status !== 200) { cache.delete(key); return json; }
    keep(key, { at: Date.now(), etag: res.headers.get('etag'), json, chars: text.length });
    return json;
  })();
  if (!own) return ask;
  pending.set(key, ask);
  try { return await ask; } finally { pending.delete(key); }
}

function keep(key, value) {
  cache.delete(key); cache.set(key, value);
  let chars = 0; for (const v of cache.size > 100 || value.chars > 1e6 ? cache.values() : []) chars += v.chars || 0;
  for (const [k, v] of cache) { if (cache.size <= MAX_CACHE && chars <= MAX_CHARS) break; cache.delete(k); chars -= v.chars || 0; }
}

// Every different problem is said once a minute, so a wrong setting does not look like a working, empty page.
const said = new Map();
function report(e) {
  const text = String((e && e.message) || e), now = Date.now();
  if (now - (said.get(text) || 0) < 60000) return;
  if (said.size > 200) said.clear();
  said.set(text, now);
  console.error(text.startsWith('websidian-ssr') ? text : 'websidian-ssr: ' + ((e && e.stack) || text));
}
function addVary(res, value) {
  const had = res.getHeader ? String(res.getHeader('Vary') || '') : '';
  if (had !== '*' && !had.toLowerCase().split(/\s*,\s*/).includes(value.toLowerCase())) res.setHeader('Vary', had ? had + ', ' + value : value);
}

// ---- reading the host's HTML ----
// A small reader for the template: it knows tags, quoted attributes (which may hold ">"), comments, and
// elements whose content is not HTML. It changes nothing: edits are made to the text at the places it finds.
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', middot: '·', bull: '•', hellip: '…', ndash: '–', mdash: '—', lsaquo: '‹', rsaquo: '›', laquo: '«', raquo: '»', larr: '←', rarr: '→', times: '×', copy: '©', reg: '®', trade: '™', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
const decodeText = s => String(s).replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));/gi, (m, hex, dec, name) => {
  if (name) return Object.prototype.hasOwnProperty.call(NAMED, name) ? NAMED[name] : m;
  const n = hex ? parseInt(hex, 16) : Number(dec);
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : m;
});
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);

// One tag at `at`: { name, close, start, end, attrs: [{ name, value, start, end }], a }, or null.
function readTag(s, at) {
  let i = at + 1; const close = s[i] === '/'; if (close) i++;
  if (!/[a-z]/i.test(s[i] || '')) return null;
  let j = i; while (j < s.length && !/[\s/>]/.test(s[j])) j++;
  const t = { name: s.slice(i, j).toLowerCase(), close, start: at, end: -1, attrs: [], a: {} };
  i = j;
  while (i < s.length) {
    if (s[i] === '>') { t.end = i + 1; return t; }
    if (/[\s/]/.test(s[i])) { i++; continue; }
    const start = i; i++;
    while (i < s.length && !/[\s/>=]/.test(s[i])) i++;
    const attr = { name: s.slice(start, i).toLowerCase(), value: '', start, end: i };
    let k = i; while (k < s.length && /\s/.test(s[k])) k++;
    if (s[k] === '=') {
      k++; while (k < s.length && /\s/.test(s[k])) k++;
      const q = s[k] === '"' || s[k] === "'" ? s[k] : '';
      const from = q ? k + 1 : k;
      let e = from;
      if (q) { e = s.indexOf(q, from); if (e < 0) return null; } else while (e < s.length && !/[\s>]/.test(s[e])) e++;
      attr.value = decodeText(s.slice(from, e));
      i = attr.end = q ? e + 1 : e;
    }
    t.attrs.push(attr);
    if (!Object.prototype.hasOwnProperty.call(t.a, attr.name)) t.a[attr.name] = attr.value;   // the first one counts
  }
  return null;
}

// Every tag of the document, in order. Nothing inside comments, scripts and the like, or <template>.
function readTags(s) {
  const tags = []; let i = 0, templates = 0;
  while ((i = s.indexOf('<', i)) >= 0) {
    if (s.startsWith('<!--', i)) { const e = s.indexOf('-->', i + 4); if (e < 0) break; i = e + 3; continue; }
    const t = readTag(s, i);
    if (!t) { i++; continue; }
    i = t.end;
    if (t.name === 'template') { templates = Math.max(0, templates + (t.close ? -1 : 1)); continue; }
    if (!t.close && RAW_TEXT.has(t.name)) {
      const re = new RegExp('</' + t.name + '(?=[\\s/>])', 'gi'); re.lastIndex = t.end;
      const m = re.exec(s);
      t.textEnd = m ? m.index : s.length;
      const c = m ? readTag(s, m.index) : null;
      t.after = c ? c.end : s.length;
      i = t.after;
    }
    if (!templates) tags.push(t);
  }
  return tags;
}

// The kit's elements in the template: { name, a, open, innerStart, innerEnd, end }.
function kitElements(tags) {
  const out = [];
  tags.forEach((t, i) => {
    if (t.close || !/^websidian-(vault|note|list|files|cards|breadcrumbs|field|toc|backlinks|pager)$/.test(t.name)) return;
    let depth = 1;
    for (let k = i + 1; k < tags.length; k++) {
      if (tags[k].name !== t.name) continue;
      depth += tags[k].close ? -1 : 1;
      if (!depth) { out.push({ name: t.name, a: t.a, open: t, innerStart: t.end, innerEnd: tags[k].start, end: tags[k].end }); return; }
    }
  });
  return out;
}
// Which vault: the one with `id`, else the first. An element without `for` belongs to the first one, or to the
// vault it sits in, as in the browser.
function pickVault(els, id) { const v = els.filter(e => e.name === 'websidian-vault'); return id ? v.find(e => e.a.id === id) : v[0]; }
function belongs(el, vault, els) {
  if (el.a.for) return !!vault && el.a.for === vault.a.id;
  const vaults = els.filter(e => e.name === 'websidian-vault');
  return vault === (vaults.find(v => v.innerStart <= el.open.start && el.end <= v.innerEnd) || vaults[0]);
}
// An opening tag written again with classes added, and attributes set (a string, '' for a bare one) or dropped (null).
function openTag(s, tag, cls, set = {}) {
  let out = '', at = tag.start, hasClass = false;
  const seen = new Set();
  for (const x of tag.attrs) {
    if (x.name === 'class' && cls && !hasClass) {
      hasClass = true;
      const all = new Set([...x.value.split(/\s+/), ...cls.split(' ')].filter(Boolean));
      out += s.slice(at, x.start) + `class="${esc([...all].join(' '))}"`; at = x.end;
    } else if (Object.prototype.hasOwnProperty.call(set, x.name)) {
      out += s.slice(at, x.start).replace(/\s+$/, ''); at = x.end;
      if (set[x.name] !== null && !seen.has(x.name)) out += ' ' + x.name + (set[x.name] === '' ? '' : `="${esc(set[x.name])}"`);
      seen.add(x.name);
    }
  }
  const tail = s.slice(at, tag.end), slash = /\s*\/?>$/.exec(tail);
  const more = (cls && !hasClass ? ` class="${esc(cls)}"` : '') + Object.keys(set).filter(k => set[k] !== null && !seen.has(k)).map(k => ' ' + k + (set[k] === '' ? '' : `="${esc(set[k])}"`)).join('');
  return out + tail.slice(0, slash.index) + more + '>';
}
function applyEdits(s, edits) {
  let out = '', at = 0;
  for (const e of edits.sort((x, y) => x.start - y.start || x.end - y.end)) { if (e.start < at) continue; out += s.slice(at, e.start) + e.text; at = e.end; }
  return out + s.slice(at);
}

const isOn = (a, k) => a[k] !== undefined && a[k] !== 'false' && a[k] !== '0';
// A web address in full, or '' for anything else: one bad value must not stop the page.
function webUrl(v, src) {
  if (typeof v !== 'string' || !v) return '';
  try { const u = new URL(v, src || 'http://x'); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; }
}

function cardsHtml(page, a, src) {
  let items = (page.cards || []).slice();
  const show = a.show || 'all';
  if (show === 'notes') items = items.filter(i => i.kind !== 'folder');
  if (show === 'folders') items = items.filter(i => i.kind === 'folder');
  if (a.sort === 'updated') items.sort((x, y) => String((y.data || {}).updated || (y.data || {}).date || '').localeCompare(String((x.data || {}).updated || (x.data || {}).date || '')));
  if (Number(a.limit)) items = items.slice(0, Number(a.limit));
  return '<div class="wsd-cards">' + items.map(it => {
    const d = it.data || {}, meta = [];
    if (it.kind === 'folder') meta.push(it.count + (it.count === 1 ? ' page' : ' pages'));
    if (d.duration) meta.push(esc(d.duration));
    if (d.level) meta.push(esc(d.level));
    const cover = d.cover || d.image || d.banner;
    const desc = d.description || d.summary || '';
    return `<a class="wsd-card${it.kind === 'folder' ? ' is-folder' : ''}" href="${esc(it.url)}" data-wsd-path="${esc(it.path)}">`
      + (webUrl(cover, src) ? `<img class="wsd-card-cover" src="${esc(webUrl(cover, src))}" alt="" loading="lazy">` : '')
      + (d.icon ? `<span class="wsd-card-icon">${esc(d.icon)}</span>` : '')
      + `<span class="wsd-card-title" dir="auto">${esc(it.title)}</span>`
      + (desc ? `<span class="wsd-card-desc" dir="auto">${esc(desc)}</span>` : '')
      + (meta.length ? `<span class="wsd-card-meta">${meta.join(' · ')}</span>` : '') + '</a>';
  }).join('') + '</div>';
}

function crumbsHtml(page, a) {
  const crumbs = (page.crumbs || []).slice();
  if (a['home-label'] && crumbs[0]) crumbs[0] = { ...crumbs[0], title: a['home-label'] };
  const items = crumbs.map(c => `<a href="${esc(c.url)}" data-wsd-path="${esc(c.path)}">${esc(c.title)}</a>`);
  if (!isOn(a, 'no-current') && page.path !== '') items.push(`<span aria-current="page">${esc(page.title)}</span>`);
  return `<nav class="wsd-crumbs" aria-label="Breadcrumbs">${items.join(`<span class="wsd-sep">${esc(a.separator || '/')}</span>`)}</nav>`;
}

function tocHtml(page, a) {
  const [min = 2, max = min] = (a.levels || '2-3').split('-').map(Number);
  const hs = (page.headings || []).filter(h => h.level >= min && h.level <= max);
  if (hs.length < Number(a.min || 2)) return null;
  return `<div class="wsd-part-title">${esc(a.heading || 'On this page')}</div><nav class="wsd-toc">` + hs.map(h =>
    `<a class="wsd-toc-h${h.level - min + 1}" href="#${esc(encodeURIComponent(h.id))}" data-wsd-anchor="${esc(h.id)}" dir="auto">${esc(h.text)}</a>`).join('') + '</nav>';
}

function backlinksHtml(page, a) {
  const b = page.backlinks || [];
  if (!b.length) return null;
  return `<div class="wsd-part-title">${esc(a.heading || 'Linked from')}</div><ul class="wsd-backlinks">` + b.map(n =>
    `<li><a href="${esc(n.url)}" data-wsd-path="${esc(n.path)}" dir="auto">${esc(n.title)}</a>${n.folder ? `<span>${esc(n.folder)}</span>` : ''}</li>`).join('') + '</ul>';
}

function pagerHtml(page, a) {
  if (!page.prev && !page.next) return null;
  const labels = (a.labels || 'Previous|Next').split('|');
  const card = (n, cls, label) => n ? `<a class="${cls}" href="${esc(n.url)}" data-wsd-path="${esc(n.path)}"><span class="wsd-pager-label">${esc(label)}</span><span class="wsd-pager-title" dir="auto">${esc(n.title)}</span></a>` : '<span></span>';
  return `<nav class="wsd-pager" aria-label="Previous and next">${card(page.prev, 'wsd-prev', labels[0])}${card(page.next, 'wsd-next', labels[1] || 'Next')}</nav>`;
}

function fieldText(page, a) {
  const name = a.name || 'title';
  if (a.as && a.as !== 'text') return null;
  const data = page.data || {};
  const v = name === 'title' ? page.title : name === 'description' ? (data.description || data.summary || '') : data[name];
  if (v == null || v === '' || typeof v === 'object') return a.fallback != null ? a.fallback : null;
  return String(v);
}

function badUrl(v) {
  var s = ''; for (var i = 0; i < v.length && s.length < 20; i++) if (v.charCodeAt(i) > 32 && v.charCodeAt(i) !== 127) s += v.charAt(i);
  return /^(javascript|vbscript|data):/i.test(s);
}
function fillTemplate(tpl, item) {
  var val = function (k) {
    var v = item[k];
    if (v == null || v === false || v === '') return '';
    v = Array.isArray(v) ? v.join(', ') : String(v);
    return badUrl(v) ? '' : v;
  };
  var TOKEN = /\{([a-z][\w-]*)\}/gi;
  var put = function (s) { return s.replace(TOKEN, function (m, k) { return esc(val(k)); }); };
  // A tag is written again attribute by attribute: values go only inside quotes, never in names, handlers or styles.
  var tag = function (s) {
    var m = /^<\/?[a-z][^\s\/>{}]*/i.exec(s), out = m[0], rest = s.slice(m[0].length).replace(/\/?>$/, '');
    rest.replace(/([^\s"'<>\/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g, function (x, name, value) {
      if (/[{}]/.test(name)) return '';
      if (value === undefined) { out += ' ' + name; return ''; }
      var q = /^["']/.test(value) ? value.charAt(0) : '"', text = q === value.charAt(0) ? value.slice(1, -1) : value;
      if (/^(on.*|style|srcdoc)$/i.test(name)) text = text.replace(TOKEN, '');
      // The whole address counts, not each value: "{a}{b}" could spell a script together.
      else if (/^(href|src|action|formaction|poster|xlink:href|cite|data|ping|background)$/i.test(name) && badUrl(text.replace(TOKEN, function (y, k) { return val(k); }))) text = '';
      out += ' ' + name + '=' + q + put(text) + q;
      return '';
    });
    return out + (/\/>$/.test(s) ? '/>' : '>');
  };
  return tpl.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<([a-z][\w-]*)\b([^>]*?)\sdata-wsd-if="([\w-]+)"([^>]*)>([\s\S]*?)<\/\1>/gi, function (m, t, before, key, after, inner) { return val(key) ? '<' + t + before + after + '>' + inner + '</' + t + '>' : ''; })
    .replace(/<\/?[a-z](?:[^"'>]|"[^"]*"|'[^']*')*>|[^<]+|</gi, function (s) { return s === '<' ? '&lt;' : /^<\/?[a-z]/i.test(s) ? tag(s) : put(s); });   // a lone "<" must not start a tag with the value after it
}
function sizeText(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
function pickItems(items, o) {
  var get = function (it, k) { var v = k === 'title' ? it.title : (it.data || {})[k]; return v == null ? '' : v; };
  var w = /^([\w-]+)\s*=\s*(.*)$/.exec(o.where || '');
  if (w) items = items.filter(function (it) { return [].concat(get(it, w[1])).map(String).indexOf(w[2].trim()) >= 0; });
  var desc = (o.sort || '').charAt(0) === '-', key = (o.sort || '').replace(/^-/, '');
  if (key) items = items.slice().sort(function (a, b) { var c = String(get(a, key)).localeCompare(String(get(b, key)), undefined, { numeric: true }); return desc ? -c : c; });
  return Number(o.limit) ? items.slice(0, Number(o.limit)) : items;
}
function filesHtml(items, o, abs) {
  var show = o.show || 'all';
  if (show !== 'all') items = items.filter(function (f) { return show === 'media' ? f.kind === 'image' || f.kind === 'video' : f.kind !== 'image' && f.kind !== 'video'; });
  if (Number(o.limit)) items = items.slice(0, Number(o.limit));
  var media = items.filter(function (f) { return f.kind === 'image' || f.kind === 'video'; }), docs = items.filter(function (f) { return f.kind !== 'image' && f.kind !== 'video'; });
  var cap = function (f) { return o.captions ? '<figcaption dir="auto">' + esc(f.title) + '</figcaption>' : ''; };
  return (media.length ? '<div class="wsd-gallery">' + media.map(function (f) {
    var u = esc(abs(f.url));
    return '<figure>' + (f.kind === 'image' ? '<a href="' + u + '" target="_blank" rel="noopener"><img src="' + u + '" alt="' + esc(f.title) + '" loading="lazy"></a>' : '<video src="' + u + '" controls preload="metadata"></video>') + cap(f) + '</figure>';
  }).join('') + '</div>' : '') + (docs.length ? '<ul class="wsd-downloads">' + docs.map(function (f) {
    return '<li><a href="' + esc(abs(f.url)) + '" target="_blank" rel="noopener" dir="auto">' + esc(f.title) + '</a><span>' + esc(f.ext.toUpperCase()) + ' · ' + sizeText(f.size) + '</span></li>';
  }).join('') + '</ul>' : '');
}
const linkHtml = t => {
  const href = /^https?:\/\//i.test(t) ? t : /^[^\s@]+@[^\s@]+$/.test(t) ? 'mailto:' + t : /^\+?[\d\s().-]{5,}$/.test(t) ? 'tel:' + t.replace(/[^\d+]/g, '') : '';
  return href ? `<a href="${esc(href)}"${/^http/i.test(href) ? ' target="_blank" rel="noopener"' : ''}><bdi>${esc(t.replace(/^https?:\/\//i, '').replace(/\/$/, ''))}</bdi></a>` : esc(t);
};

// "./Projects/": inside the folder of the page being shown.
function folderOf(page) {
  if (!page) return '';
  if (page.kind === 'section' || /\/$/.test(page.path) || page.path === '') return page.path;
  const c = page.crumbs || []; return c.length ? c[c.length - 1].path : '';
}
const inner = body => body.slice(body.indexOf('>') + 1, body.lastIndexOf('</article><script'));
const trimPath = p => String(p).replace(/\/$/, '').replace(/\.md$/i, '');

// One section of a note: its heading and what follows, up to the next heading of the same level. Null when
// there is no such heading, or when cutting there would leave an element open in the host's page.
const VOID = new Set(['area', 'br', 'col', 'hr', 'img', 'input', 'source', 'track', 'wbr']);
function sectionOf(html, name, a) {
  const want = String(name).trim().toLowerCase();
  const id = want.replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-');
  const tags = readTags(html), hs = [];
  tags.forEach((t, i) => {
    if (t.close || !/^h[1-6]$/.test(t.name)) return;
    const end = tags.slice(i + 1).find(x => x.close && x.name === t.name);
    if (end) hs.push({ at: t.start, end: end.end, level: Number(t.name[1]), id: t.a.id || '', text: decodeText(html.slice(t.end, end.start).replace(/<[^<>]*>/g, '')).trim().toLowerCase() });
  });
  const i = hs.findIndex(x => x.id === name || x.id === id || x.text === want);
  if (i < 0) return null;
  const next = hs.slice(i + 1).find(x => isOn(a, 'shallow') || x.level <= hs[i].level);
  const part = html.slice(isOn(a, 'hide-title') ? hs[i].end : hs[i].at, next ? next.at : html.length);
  const open = [];
  for (const t of readTags(part)) {
    if (RAW_TEXT.has(t.name) && !t.close) continue;
    if (!t.close) { if (!VOID.has(t.name)) open.push(t.name); } else if (open.pop() !== t.name) return null;
  }
  return open.length ? null : part;
}

// The parts that need more than the page itself: notes, lists, files, and card grids of one folder.
// A part that cannot be filled is left as it is, and the kit fills it in the browser.
async function fillParts(template, { page, id, get, files, src }) {
  const s = String(template), els = kitElements(readTags(s)), vault = pickVault(els, id);
  const cur = folderOf(page);
  const relative = p => /^\.\//.test(p || '');
  const at = p => (relative(p) ? (page ? cur + p.slice(2) : null) : p || '');
  const abs = u => new URL(u, src).href;
  // A note may name another vault: compare its address with this one's, and leave it to the kit when unsure.
  const sameVault = a => { try { const u = new URL(a.src, src); const here = new URL(src); return u.pathname.replace(/\/?$/, '/') === here.pathname && (u.origin === here.origin || !/^([a-z]+:)?\/\//i.test(a.src)); } catch { return false; } };
  // A folder's items, or none when there is no such folder for this reader.
  const folder = async p => { const f = p.replace(/\/?$/, p ? '/' : ''); const r = await get(f, { section: false }); return r.status === 200 && r.path === f ? r : null; };
  const out = (el, before, cls, html) => {
    const show = html || (el.a.empty ? `<p class="wsd-empty">${esc(el.a.empty)}</p>` : '');
    return openTag(s, el.open, 'wsd wsd-part', { hidden: show ? null : '' }) + before + `<div class="${cls}" data-wsd-ssr>${show}</div></${el.name}>`;
  };
  const one = async el => {
    const a = el.a;
    if (el.name === 'websidian-note') {
      if (a.for || relative(a.path) ? !belongs(el, vault, els) : !(a.src && sameVault(a))) return null;
      const p = at(a.path); if (p === null) return null;
      const r = await get(p, { section: false, addTitle: false, hideTitle: !a.section && isOn(a, 'hide-title') });
      const gone = r.status !== 200 || (relative(a.path) && trimPath(r.path) !== trimPath(p));
      const part = gone ? null : a.section ? sectionOf(inner(r.body), a.section, a) : inner(r.body);
      if (gone && !isOn(a, 'optional')) return null;
      if (!gone && part === null) return null;
      return openTag(s, el.open, 'wsd wsd-note', { hidden: gone ? '' : null }) + (gone ? '' : `<div class="wsd-doc markdown-body" data-wsd-ssr${r.dir === 'rtl' ? ' dir="rtl"' : ''}>${part}</div>`) + '</websidian-note>';
    }
    if (!belongs(el, vault, els)) return null;
    const p = at(a.folder); if (p === null) return null;
    if (el.name === 'websidian-files') {
      const items = await files(p);
      return out(el, '', 'wsd-files', items ? filesHtml(items, { show: a.show, limit: a.limit, captions: isOn(a, 'captions') }, abs) : '');
    }
    if (el.name === 'websidian-cards') {
      if (!a.folder || isOn(a, 'follow')) return null;
      const f = await folder(p), empty = !f || !f.cards.length;
      return openTag(s, el.open, 'wsd wsd-part', { 'data-wsd-filled': '', hidden: empty ? '' : null }) + (empty ? '' : cardsHtml(f, a, src)) + '</websidian-cards>';
    }
    // websidian-list, with its own <template>
    const content = s.slice(el.innerStart, el.innerEnd);
    const t = /<template\b(?:[^"'>]|"[^"]*"|'[^']*')*>([\s\S]*)<\/template\s*>/i.exec(content);
    const f = await folder(p), show = a.show || 'notes';
    const items = pickItems((f ? f.cards : []).filter(it => (show === 'all' ? true : show === 'folders' ? it.kind === 'folder' : it.kind === 'note')), a);
    const html = items.map(it => fillTemplate(t ? t[1] : '<p><a href="{url}">{title}</a></p>', { ...it.data, title: it.title, path: it.path, kind: it.kind, count: it.count, url: it.url })).join('');
    return out(el, t ? t[0] : '', 'wsd-list', html);
  };
  const inVault = el => els.some(v => v.name === 'websidian-vault' && v.innerStart <= el.open.start && el.end <= v.innerEnd);
  const todo = els.filter(el => /^websidian-(note|list|files|cards)$/.test(el.name) && !inVault(el));
  const texts = await Promise.all(todo.map(el => one(el).catch(e => { if (!isOutage(e) && !(e.status >= 400 && e.status < 500 && !/publicBase/.test(e.message))) report(e); return null; })));
  return applyEdits(s, todo.map((el, i) => ({ start: el.open.start, end: el.end, text: texts[i] })).filter(e => e.text !== null));
}

// The template with the page filled in. `page` is prerender()'s answer. All changes are made to the template's
// own text, so nothing inside the page's content is ever taken for part of the template.
function fill(template, page, { id, src = '', setHtmlLang = true, head = true } = {}) {
  const s = String(template), tags = readTags(s), els = kitElements(tags), v = pickVault(els, id), edits = [];
  if (!v) throw new Error('websidian-ssr: the template has no <websidian-vault>…</websidian-vault>' + (id ? ` with id="${id}"` : ''));
  const headless = isOn(v.a, 'headless');
  edits.push({ start: v.open.start, end: v.end, text: openTag(s, v.open, 'wsd wsd-vault', v.a.theme && v.a['data-wsd-theme'] === undefined && !headless ? { 'data-wsd-theme': v.a.theme } : {})
    + (headless ? page.body.slice(page.body.lastIndexOf('<script type="application/json" data-wsd-page')) : page.body) + '</websidian-vault>' });
  // Parts that belong to this vault. They get the classes the script would give them, so the kit's styles apply
  // before it runs; an empty one is hidden, as the script hides it.
  for (const el of els) {
    if (page.status !== 200 || !belongs(el, v, els) || (v.innerStart <= el.open.start && el.end <= v.innerEnd)) continue;
    const a = el.a;
    let content;
    if (el.name === 'websidian-cards') { if ((a.folder && !isOn(a, 'follow')) || a['data-wsd-filled'] !== undefined) continue; content = cardsHtml(page, a, src); }
    else if (el.name === 'websidian-breadcrumbs') content = crumbsHtml(page, a);
    else if (el.name === 'websidian-toc') content = tocHtml(page, a);
    else if (el.name === 'websidian-backlinks') content = backlinksHtml(page, a);
    else if (el.name === 'websidian-pager') { if (a.sequence === 'tree') continue; content = pagerHtml(page, a); }
    else if (el.name !== 'websidian-field') continue;
    else if (a.as === 'link' || a.as === 'tags' || a.as === 'img') {
      const x = (page.data || {})[a.name];
      if (x == null || x === '' || (Array.isArray(x) && !x.length)) continue;
      if (a.as === 'tags') content = [].concat(x).map(y => `<span class="wsd-chip">${esc(y)}</span>`).join('');
      else if (typeof x !== 'string' && typeof x !== 'number') continue;
      else if (a.as === 'link') content = linkHtml(String(x));
      else { const u = webUrl(String(x), src); if (!u) continue; content = `<img src="${esc(u)}" alt="">`; }
    } else { const text = fieldText(page, a); if (text == null) continue; content = esc(text); }
    edits.push({ start: el.open.start, end: el.end, text: openTag(s, el.open, 'wsd wsd-part', { hidden: content == null ? '' : null }) + (content || '') + `</${el.name}>` });
  }
  if (!head) return applyEdits(s, edits);   // the host page has its own title and tags

  // The head ends at </head>, or (both may be left out) where the body starts.
  const isHead = new Set(['html', 'head', 'meta', 'link', 'title', 'base', 'script', 'style', 'noscript']);
  const stop = tags.find(t => (t.close && t.name === 'head') || t.name === 'body' || !isHead.has(t.name));
  const headEnd = stop ? stop.start : s.length;
  const inHead = tags.filter(t => !t.close && t.start < headEnd);
  // What Websidian says about this page replaces what the template says about every page.
  const ours = new Set(readTags(page.head).filter(t => t.name === 'meta').map(t => (t.a.property || t.a.name || '').toLowerCase()));
  ours.delete('robots');
  const drop = t => edits.push({ start: t.start, end: t.end + (/^\s*\n/.exec(s.slice(t.end)) || [''])[0].length, text: '' });
  for (const t of inHead) {
    if (t.name === 'meta' && ours.has((t.a.property || t.a.name || '').toLowerCase())) drop(t);
    else if (t.name === 'meta' && page.status !== 200 && /^description$/i.test(t.a.name || '')) drop(t);
    else if (t.name === 'link' && /^canonical$/i.test(t.a.rel || '')) drop(t);
  }
  const tpl = v.a['set-title'], title = inHead.find(t => t.name === 'title');
  let add = page.head + '\n';
  if (tpl && page.status === 200) {
    const text = `<title>${esc(tpl.replace('{title}', () => page.title).replace('{site}', () => page.site || ''))}</title>`;
    if (title) edits.push({ start: title.start, end: title.after, text }); else add = text + '\n' + add;
  }
  edits.push({ start: headEnd, end: headEnd, text: add });
  const html = tags.find(t => t.name === 'html' && !t.close);
  if (setHtmlLang && page.lang && html) edits.push({ start: html.start, end: html.end, text: openTag(s, html, '', { lang: page.lang, dir: page.dir === 'rtl' ? 'rtl' : 'ltr' }) });
  return applyEdits(s, edits);
}

// A base as it is in a URL: "/أدلة" is "/%D8%A3…/" there.
const basePath = b => new URL('/' + String(b).replace(/^\/+/, ''), 'http://x').pathname.replace(/\/*$/, '/');
// Websidian's own URLs inside a site. A vault folder may start with "_" too (_attachments), so they are named.
const OWN = /^_(edit|api|ask|embed|search|graph|explore|drawing|snippets|static|vendor)([/.]|$)/i;

// Express/Connect/node:http middleware for every URL under `base`.
// `template`: a file path (re-read when it changes), the HTML itself, or (req, page) => HTML | Promise<HTML>.
// `url`: req => the address as the visitor sees it, when a proxy or a router changed it (default: req.originalUrl,
//   else req.url). Example: a proxy that removes "/docs" needs url: req => '/docs' + req.url.
// `onError(e, req, res, next)`: otherwise an outage shows the plain template with status 503 (the kit tries again
//   in the browser), or next(e) when there is none; any other error (a setting, the template, `transform`) goes to
//   next(e). Every problem is also written to the console, once a minute.
// `reader(req)` (used by connect): { headers, ident } for this reader, or false when they may not see the page.
function middleware({ src, base, template, id, ttl, timeout = 5000, headers, setHtmlLang, transform, onError, url, reader, map, partSrc, onDenied } = {}) {
  if (!src) throw new Error('websidian-ssr: `src` is required');
  if (!template) throw new Error('websidian-ssr: `template` is required');
  if (typeof base !== 'string') throw new Error('websidian-ssr: `base` is required: where the vault lives on this site, e.g. "/guides/"');
  const prefix = basePath(base);
  const site = String(src).replace(/\/?$/, '/');
  let fileCache = null;
  const load = async (req, page) => {
    if (typeof template === 'function') return template(req, page);
    if (/<websidian-vault\b/i.test(template)) return template;
    const st = await fs.promises.stat(template);
    if (!fileCache || fileCache.mtimeMs !== st.mtimeMs) fileCache = { mtimeMs: st.mtimeMs, html: await fs.promises.readFile(template, 'utf8') };
    return fileCache.html;
  };
  const options = html => { const v = pickVault(kitElements(readTags(html)), id); return { hideTitle: !!(v && isOn(v.a, 'hide-title')), section: !(v && isOn(v.a, 'hide-section')) }; };
  return async function websidianSsr(req, res, next) {
    const pass = () => (next ? next() : (res.statusCode = 404, res.end()));
    let at;
    try { at = new URL(url ? url(req) : req.originalUrl || req.url, 'http://x'); } catch { return next ? next() : undefined; }
    const pathname = at.pathname;
    if (pathname !== prefix.slice(0, -1) && !pathname.startsWith(prefix)) return next ? next() : undefined;
    // Pages are only read: a form or an API call to a URL below `base` belongs to the host.
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') return next ? next() : (res.statusCode = 405, res.setHeader('Allow', 'GET, HEAD'), res.end());
    const private_ = reader ? 'private, no-cache' : 'no-cache';
    const redirect = (code, to) => { res.statusCode = code; res.setHeader('Cache-Control', private_); res.setHeader('Location', to + at.search); return res.end(); };
    if (pathname === prefix.slice(0, -1)) return redirect(301, prefix);
    let rest; try { rest = decodeURIComponent(pathname.slice(prefix.length)); } catch { rest = pathname.slice(prefix.length); }
    try {
      let who = { headers, ident: undefined };
      if (reader) {
        addVary(res, 'Cookie');
        who = await reader(req);
        if (!who) return deny(req, res, next, onDenied);
      }
      if (rest === 'sitemap.xml') {
        let r, text = '';
        try { r = await request(site + 'sitemap.xml', { headers: who.headers, redirect: 'error', signal: AbortSignal.timeout(timeout) }); text = await r.text(); } catch (e) { report(e); }
        res.statusCode = r ? r.status : 503;
        if (!r || !r.ok) { res.setHeader('Content-Type', 'text/plain; charset=utf-8'); if (res.statusCode === 503) res.setHeader('Retry-After', '60'); return res.end('The sitemap is not available right now.'); }
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        return res.end(text);
      }
      if (OWN.test(rest)) return pass();
      const ask = (p, o) => prerender({ src: site, path: p, ttl, timeout, headers: who.headers, ident: who.ident, map, ...o });
      let html = typeof template === 'function' ? null : await load(req, null);
      let opts = html ? options(html) : { hideTitle: false, section: true };
      let page = await ask(rest, opts);
      // A file of the host ("/guides/logo.png"), unless there is a note of that name ("Node.js").
      if (page.status !== 200 && /\.[a-z][a-z0-9]{1,4}$/i.test(rest)) return pass();
      // One URL per page: "Safety" goes to "Safety/", a bare note name to its full path.
      if (page.status === 200 && encPath(page.path) !== encPath(rest)) return redirect(reader ? 302 : 301, prefix + encPath(page.path));
      if (html === null) {
        html = await load(req, page);
        // Only now is it known how this template wants its page.
        const want = options(html);
        if (want.hideTitle !== opts.hideTitle || want.section !== opts.section) page = await ask(rest, opts = want);
      }
      html = await fillParts(html, { page, id, src: partSrc || site, get: ask, files: p => folderFiles(site, p, { ttl, timeout, headers: who.headers, ident: who.ident, map }) });
      html = fill(html, page, { id, src: partSrc || site, setHtmlLang });
      if (transform) html = await transform(html, page, req);
      res.statusCode = page.status || 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', private_);
      // Also as a header, so it does not depend on the template.
      if (page.head.includes('<meta name="robots" content="noindex">')) res.setHeader('X-Robots-Tag', 'noindex');
      res.end(html);
    } catch (e) {
      if (reader && (e.status === 401 || e.status === 403)) return deny(req, res, next, onDenied);
      report(e);
      if (onError) return onError(e, req, res, next);
      if (isOutage(e) && typeof template !== 'function') {
        try {
          const html = await load(req, null);
          res.statusCode = 503; res.setHeader('Retry-After', '60');   // a search engine comes back instead of keeping an empty page
          res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', private_);
          return res.end(html);
        } catch (e2) { report(e2); }
      }
      if (next) return next(e);
      res.statusCode = isOutage(e) ? 503 : 500; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('Not available right now.');
    }
  };
}

async function folderFiles(site, folder, opts) {
  const j = await getJson(`${site}_embed/files?folder=${encodeURIComponent(folder)}`, { ...opts, ok: x => Array.isArray(x.items) });
  return j.items;
}

function deny(req, res, next, onDenied) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (onDenied) return onDenied(req, res, next);
  res.statusCode = 401; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('Please sign in.');
}

// What the gateway passes on: the kit's data, search, and attachments of these types. Never a page, the
// editor, or anything that could run as this site's own page.
const FILE_TYPES = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg|pdf|mp3|m4a|ogg|oga|wav|flac|mp4|webm|mov|m4v)$/i;
const PASS_REQ = ['range', 'if-range', 'if-none-match', 'if-modified-since'];
const PASS_RES = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified', 'retry-after'];

// The embedded vault behind this site's own sign-in.
//   server   Websidian's address, with its basePath if it has one; only this server needs to reach it
//   site     the vault's slug
//   secret   the site's `access.secret` (32+ characters); needed with `viewer`
//   viewer   req => { user, groups } for a signed-in reader, null for anybody else, false to refuse.
//            Runs on every request. If it throws, the request is refused.
//   base     where the vault's pages live on this site (embed.publicBase is its full URL)
//   url      req => the address as the visitor sees it, when a proxy or a router changed it (see middleware)
//   mount    where the gateway lives; the kit and <websidian-vault src> use it (default /_vault/)
function connect({ server, site, secret, viewer, base = null, mount = '/_vault/', clientIp, url, ttl, timeout = 5000, onDenied } = {}) {
  if (!server || !site) throw new Error('websidian-ssr: connect() needs `server` and `site`');
  if (!/^[\w-]+$/.test(site)) throw new Error('websidian-ssr: `site` must be the slug of one site');
  if (viewer && !secret) throw new Error('websidian-ssr: `viewer` needs `secret` (the site\'s access.secret); without it nobody would be recognised');
  if (secret && String(secret).length < 32) throw new Error('websidian-ssr: `secret` must be at least 32 characters');
  const root = String(server).replace(/\/?$/, '/');
  const upstream = `${root}${site}/`;
  const sitePath = new URL(upstream).pathname;
  const prefix = basePath(mount), pagesAt = base === null ? null : basePath(base);
  if (prefix === '/') throw new Error('websidian-ssr: `mount` cannot be the site root');
  const mounted = `${prefix}${site}/`;
  const ipOf = clientIp || (req => (req.socket && req.socket.remoteAddress) || '');

  // Answers name Websidian's own URLs (/profiles/…); the browser must use the gateway's (/_vault/profiles/…).
  // They start either with Websidian's address or right after a quote.
  const remount = text => {
    const origin = (/^\{"v":\d+,"status":\d+,"origin":"(https?:\/\/[^"\\]+)"/.exec(text) || [])[1];
    const host = (/"url":"(https?:\/\/[^"\\/]+)\//.exec(text) || [])[1] || '';
    if (origin) text = text.split(origin + sitePath).join(host + mounted);
    return text.split('"' + sitePath).join('"' + mounted);
  };
  remount.key = mounted;

  // Who this is, once per request: { headers, ident }, or false.
  async function reader(req) {
    let v = null;
    if (viewer) {
      try { v = await viewer(req); } catch (e) { console.error('websidian-ssr: viewer() failed:', e && e.message); return false; }
      if (v === false) return false;
      if (v && (typeof v.user !== 'string' && typeof v.user !== 'number')) { console.error('websidian-ssr: viewer() must return { user, groups }, null or false'); return false; }
    }
    if (!secret) return { headers: {}, ident: '' };
    const groups = v && Array.isArray(v.groups) ? [...new Set(v.groups.map(String))].sort() : [];
    const payload = { user: v ? String(v.user) : null, groups, ip: String(ipOf(req) || '') };
    return {
      headers: { 'x-websidian-viewer-secret': String(secret), 'x-websidian-viewer': Buffer.from(JSON.stringify(payload)).toString('base64url') },
      ident: JSON.stringify([!!v, groups]),   // what an answer depends on
    };
  }

  async function gateway(req, res, next) {
    const pass = () => (next ? next() : (res.statusCode = 404, res.end()));
    let u; try { u = new URL(url ? url(req) : req.originalUrl || req.url, 'http://x'); } catch { return pass(); }
    if (!u.pathname.startsWith(prefix)) return pass();
    const end = (status, text) => { res.statusCode = status; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.end(text); };
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(405, 'Read only');
    let rest; try { rest = decodeURIComponent(u.pathname.slice(prefix.length)); } catch { return end(400, 'Bad path'); }
    if (/[\\\u0000-\u001f]/.test(rest) || rest.split('/').some(s => s === '..' || s === '.')) return end(400, 'Bad path');

    const lib = /^_(static|vendor)\//.test(rest);   // the kit and its libraries: no vault content
    if (!lib && !rest.startsWith(site + '/')) return pass();   // another connect() on the same mount may have it
    const p = lib ? rest : rest.slice(site.length + 1).replace(/^\/+/, '');
    const data = !lib && /^(_embed\/(site\.json|folder|page|files)|_search)$/.test(p);
    const file = !lib && !data && !OWN.test(p) && FILE_TYPES.test(p);
    if (!lib && !data && !file) {
      // A link to a note, opened on its own: go to this site's page for it.
      if (base !== null && !OWN.test(p) && !/\.[a-z][a-z0-9]{0,4}$/i.test(p)) { res.statusCode = 302; res.setHeader('Cache-Control', 'private, no-cache'); res.setHeader('Location', pagesAt + encPath(p)); return res.end(); }
      return end(404, 'Not found');
    }
    const query = new URLSearchParams();
    if (data) for (const k of ['path', 'folder', 'q', 'limit', 'tree']) if (u.searchParams.has(k)) query.set(k, u.searchParams.get(k));
    if (lib && u.searchParams.has('v')) query.set('v', u.searchParams.get('v'));

    const who = lib ? { headers: {} } : await reader(req);
    if (!who) return deny(req, res, next, data || file ? null : onDenied);
    const headers = { 'accept-encoding': 'identity', ...who.headers };
    for (const h of PASS_REQ) if (req.headers[h]) headers[h] = req.headers[h];
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout);
    res.on('close', () => ctl.abort());
    let r;
    try {
      r = await request(root + encPath(rest) + (query.toString() ? '?' + query : ''), { method: req.method, headers, redirect: 'manual', signal: ctl.signal });
      clearTimeout(timer);   // a long video is not a hung server
      if (r.status >= 300 && r.status < 400 && r.status !== 304) return end(404, 'Not found');
      if (r.status >= 500) return end(502, 'Not available right now');
      if (r.status === 401 || r.status === 403) return end(401, 'Please sign in.');
      const type = r.headers.get('content-type') || '';
      // Only what was asked for: data is JSON, a file is media or a PDF.
      if (data && r.status !== 304 && !/^application\/json\b/i.test(type)) return end(404, 'Not found');
      if (!data && r.status >= 400 && r.status !== 416) return end(404, 'Not found');
      if (file && r.status < 300 && !/^((image|audio|video)\/|application\/(pdf|ogg)\b)/i.test(type)) return end(404, 'Not found');
      res.statusCode = r.status;
      for (const h of PASS_RES) { const v = r.headers.get(h); if (v && !(h === 'content-length' && r.headers.get('content-encoding'))) res.setHeader(h, v); }   // it is already unpacked
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (lib) res.setHeader('Cache-Control', r.headers.get('cache-control') || 'no-cache');
      else {
        res.setHeader('Cache-Control', 'private, no-cache');
        addVary(res, 'Cookie');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');   // other sites cannot show these files
        // An SVG opened on its own would be a page of this site: no scripts in it.
        if (/svg/i.test(type)) res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
      }
      if (r.empty) { r.drop(); r = null; return res.end(); }
      if (data) {
        const text = await r.text(); r = null;
        let body = Buffer.from(remount(text));
        addVary(res, 'Accept-Encoding');
        if (body.length > 1400 && /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/i.test(String(req.headers['accept-encoding'] || ''))) { body = await gzip(body, { level: 1 }); res.setHeader('Content-Encoding', 'gzip'); }
        res.setHeader('Content-Length', String(body.length));
        return res.end(body);
      }
      const from = r.stream; r = null;
      from.on('error', () => res.destroy()).pipe(res);
    } catch (e) {
      clearTimeout(timer);
      if (!res.headersSent && !res.destroyed) end(502, 'Not available right now'); else res.destroy();
    } finally {
      if (r) r.drop();   // answered without using it
    }
  }

  const shared = { ttl, timeout, map: remount };
  // A page this server already renders: fills its parts and leaves its <head> alone. Which page of the vault
  // the parts belong to: `path`, or the vault element's `home`.
  async function enrich(html, { req, path, id } = {}) {
    if (!req) throw new Error('websidian-ssr: enrich() needs { req }: the parts are filled for that reader');
    const who = await reader(req);
    const v = pickVault(kitElements(readTags(String(html))), id);
    if (!who) return html;
    const ask = (p, o) => prerender({ src: upstream, path: p, headers: who.headers, ident: who.ident, ...shared, ...o });
    let page = null;
    if (v || path !== undefined) {
      try { page = await ask(path !== undefined ? path : v.a.home || '', { hideTitle: !!(v && isOn(v.a, 'hide-title')), section: !(v && isOn(v.a, 'hide-section')) }); }
      catch (e) { report(e); return html; }   // Websidian is down: the page still works, the kit tries again in the browser
    }
    if (page && page.status !== 200) return html;
    const out = await fillParts(html, { page, id, src: 'http://x' + mounted, get: ask,
      files: p => folderFiles(upstream, p, { headers: who.headers, ident: who.ident, ...shared }) });
    return (v && page ? fill(out, page, { id, src: 'http://x' + mounted, head: false }) : out).split('http://x' + mounted).join(mounted);
  }
  const pages = opts => {
    if (base === null) throw new Error('websidian-ssr: pages() needs `base` in connect()');
    return middleware({ src: upstream, base, url, ...shared, onDenied, ...opts, reader, partSrc: 'http://x' + mounted,
      transform: async (html, page, req) => { const h = html.split('http://x' + mounted).join(mounted); return opts.transform ? opts.transform(h, page, req) : h; } });
  };
  return { gateway, pages, enrich, reader, mount: mounted };
}

module.exports = { prerender, fill, fillParts, middleware, connect, VERSION, _cache: cache, _fillTemplate: fillTemplate, _request: request };
