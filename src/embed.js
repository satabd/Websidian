'use strict';
// Headless embedding: a vault as the content of somebody else's web page.
//
// The iframe modes (?embed=1, ?shell=1) hand a host a finished page. This module hands it data instead,
// so the host lays the vault out in its own hero, toolbar, columns and footer with the custom elements in
// public/websidian-embed.js:
//
//   GET /:site/_embed/site.json            the navigation tree, home, brand and per-note metadata
//   GET /:site/_embed/site.json?tree=auto  the same, but a large vault sends only the first level of its tree
//   GET /:site/_embed/folder?path=Guide/   one folder of the tree, for the rest of it
//   GET /:site/_embed/page?path=Guide/X    one rendered page with its breadcrumbs, prev/next, backlinks,
//                                          translations and (for folders) the section listing
//   GET /:site/_embed/files?folder=Photos  a folder's attachments (only with `embed.files: true`)
//   GET /:site/_embed/page?path=…&format=html   the same page as an HTML fragment, for a server-side include
//
// `path` is the page's URL below the site (what the public site shows after /site/), so a deep link in the
// host page mirrors the public site. A bare note name resolves like a wikilink.
//
// Cross-origin access (CORS), per site `embed` or top-level `embed`:
//   embed: false                       no embed API for this site
//   embed: { origins: ["https://www.example.com"] }   only these pages may read it from the browser
//   (unset)                            any origin for a public site; none for a site with `auth`;
//                                      the API is off for an `untrusted` site unless `embed` is set
// Same-origin requests always work. A site with `auth` answers with credentials allowed for listed origins.

const { escapeHtml } = require('./render');
const { folderTitle, collator } = require('./vault');
const { isServableAttachment } = require('./untrusted');
const { cleanHtml } = require('./htmlsafe');
const { viewFor, baseOf } = require('./access');
const { renderBase } = require('./bases');
const { sectionPage } = require('./sections');
const { viewerHtml } = require('./excalidraw');
const fsp = require('fs/promises');
const crypto = require('crypto');
const gzip = require('util').promisify(require('zlib').gzip);

const EMBED_VERSION = 1;
const SMALL_TREE = 500;    // up to so many notes, the whole tree is sent at once
const KEEP_FROM = 20000;   // answers of this many characters are kept ready until something changes
const KEEP = 20;

// Frontmatter keys a host page can use for its hero, cards and lesson lists. Everything else in the
// frontmatter stays out unless the site lists it in `embed.fields`.
const FIELDS = ['schema', 'title', 'description', 'summary', 'tags', 'status', 'duration', 'level', 'difficulty', 'cover', 'image', 'banner',
  'icon', 'updated', 'date', 'created', 'author', 'authors', 'lang', 'order', 'aliases', 'category', 'audience', 'persona', 'type', 'kicker', 'cta'];
const IMAGE_FIELDS = new Set(['cover', 'image', 'banner']);
// Sent only when the site lists them in `embed.fields`. `[[licence.pdf]]` becomes the attachment's URL, or
// nothing when the reader may not see that file; any other value stays as it is.
const LINK_FIELDS = new Set(['logo', 'photo', 'file']);

function settingsFor(siteCfg, config) {
  const own = siteCfg ? siteCfg.embed : undefined;
  const top = config.embed;
  if (own === false || (own === undefined && top === false)) return null;
  const pick = (o, k) => (o && typeof o === 'object' && o[k] !== undefined ? o[k] : undefined);
  return {
    explicit: own !== undefined && own !== false,
    origins: pick(own, 'origins') !== undefined ? pick(own, 'origins') : pick(top, 'origins'),
    fields: [...new Set([...FIELDS, ...((pick(top, 'fields') || [])), ...((pick(own, 'fields') || []))].map(String))],
    // Where the vault lives on the host site, for search engines (canonical URLs, sitemap, prerender).
    publicBase: normalBase(pick(own, 'publicBase')),
    // List a folder's attachments (<websidian-files>): off unless the site asks, since it names files no note links to.
    files: pick(own, 'files') === true,
  };
}

function normalBase(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  try { const u = new URL(v.trim()); if (!/^https?:$/.test(u.protocol)) return null; return u.href.replace(/[?#].*$/, '').replace(/\/?$/, '/'); } catch { return null; }
}

function webUrl(v) { try { return /^https?:$/.test(new URL(v, 'https://x').protocol); } catch { return false; } }

// Plain JSON values only: a YAML date becomes its day, objects are dropped (they are rarely meant for display).
function plainValue(v) {
  if (v == null) return undefined;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v.toISOString().slice(0, 10);
  if (typeof v === 'string') return /^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(v) ? v.slice(0, 10) : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) { const a = v.map(plainValue).filter(x => x !== undefined && typeof x !== 'object'); return a.length ? a : undefined; }
  return undefined;
}

function pickData(vault, rel, data, fields) {
  const out = {};
  if (!data) return out;
  for (const k of fields) {
    let v = plainValue(data[k]);
    if (v === undefined) continue;
    if (IMAGE_FIELDS.has(k)) {
      if (typeof v !== 'string') continue;   // one picture: a file of the vault, or a web address
      // `cover: "[[hero.png]]"` or `cover: attachments/hero.png` → the attachment's URL; a full URL stays.
      const target = v.replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim();
      if (/^(https?:)?\/\//i.test(target)) { if (!webUrl(target)) continue; v = target; }
      else {
        const f = vault.resolveFile(target, rel);
        if (!f) continue;
        v = vault.fileUrl(f);
      }
    }
    if (LINK_FIELDS.has(k)) {
      const one = x => {
        if (typeof x !== 'string') return x;
        const s = x.trim();
        if (/^(https?:)?\/\//i.test(s)) return s;
        const f = vault.resolveFile(s.replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim(), rel);
        return f ? vault.fileUrl(f) : /^!?\[\[/.test(s) || vault.viewer ? undefined : s;
      };
      v = Array.isArray(v) ? v.map(one).filter(x => x !== undefined) : one(v);
      if (v === undefined || (Array.isArray(v) && !v.length)) continue;
    }
    if (k === 'tags') v = (Array.isArray(v) ? v : String(v).split(/[\s,]+/)).map(t => String(t).replace(/^#/, '')).filter(Boolean);
    out[k] = v;
  }
  return out;
}

// The page's path below the site URL, decoded: "Guide/Install", "Guide/" for a folder, "" for the home.
function pathOf(vault, url) {
  const site = vault.siteUrl();
  if (!url.startsWith(site)) return '';
  try { return decodeURIComponent(url.slice(site.length)); } catch { return url.slice(site.length); }
}
const notePath = (vault, rel) => (rel === vault.homeRel() ? '' : pathOf(vault, vault.noteUrl(rel)));

function treeJson(vault, node, fields) {
  return {
    kind: 'folder',
    title: node.title,
    path: node.path ? node.path + '/' : '',
    rel: node.rel || null,
    count: node.count,
    data: node.rel ? pickData(vault, node.rel, vault.note(node.rel)?.data, fields) : {},
    folders: node.folders.map(f => treeJson(vault, f, fields)),
    notes: node.notes.map(n => n.isBase
      ? { kind: 'base', title: n.title, rel: n.rel, path: pathOf(vault, n.url), data: {} }
      : { kind: 'note', title: n.title, rel: n.rel, path: notePath(vault, n.rel), data: pickData(vault, n.rel, vault.note(n.rel)?.data, fields) }),
  };
}
// One folder without what is in its sub-folders. `first`: the first page in a sub-folder without a page of its own.
function folderJson(vault, node, fields) {
  const first = f => { if (f.rel) return f.path + '/'; if (f.notes.length) return f.notes[0].isBase ? pathOf(vault, f.notes[0].url) : notePath(vault, f.notes[0].rel); for (const x of f.folders) { const p = first(x); if (p != null) return p; } return null; };
  const one = treeJson(vault, { path: node.path, title: node.title, rel: node.rel, count: node.count, folders: [], notes: node.notes }, fields);
  one.folders = node.folders.map(f => ({ ...treeJson(vault, { path: f.path, title: f.title, rel: f.rel, count: f.count, folders: [], notes: [] }, fields), first: first(f), partial: true }));
  return one;
}

function crumbsOf(vault, rel, folderPath) {
  const out = [{ title: vault.title, path: '' }];
  const parts = (folderPath != null ? folderPath : rel.replace(/\.(md|base)$/i, '').split('/').slice(0, -1).join('/')).split('/').filter(Boolean);
  let sofar = '';
  for (const p of parts) {
    sofar = sofar ? `${sofar}/${p}` : p;
    const node = vault.folderNode(sofar);
    out.push({ title: node ? node.title : folderTitle(p, vault.folderNames), path: sofar + '/' });
  }
  return out;
}

function sectionItems(vault, node, fields) {
  if (!node) return [];
  const items = node.folders.map(f => ({ kind: 'folder', title: f.title, path: f.path + '/', count: f.count, data: f.rel ? pickData(vault, f.rel, vault.note(f.rel)?.data, fields) : {} }));
  for (const n of node.notes) {
    items.push(n.isBase
      ? { kind: 'base', title: n.title, path: pathOf(vault, n.url), data: {} }
      : { kind: 'note', title: n.title, path: notePath(vault, n.rel), data: pickData(vault, n.rel, vault.note(n.rel)?.data, fields) });
  }
  return items;
}

const brief = (vault, n) => (n ? { title: n.title, path: notePath(vault, n.rel) } : null);

// The HTML fragment for a server-side include: the article and its footer, links pointing at the public site.
function fragment(p) {
  const nav = (p.prev || p.next) ? `<nav class="wsd-pager">${p.prev ? `<a rel="prev" href="${escapeHtml(p.prevUrl)}">← ${escapeHtml(p.prev.title)}</a>` : '<span></span>'}${p.next ? `<a rel="next" href="${escapeHtml(p.nextUrl)}">${escapeHtml(p.next.title)} →</a>` : ''}</nav>` : '';
  return `<article class="wsd-doc markdown-body" data-path="${escapeHtml(p.path)}"${p.dir === 'rtl' ? ' dir="rtl"' : ''}${p.lang ? ` lang="${escapeHtml(p.lang)}"` : ''}>${p.hasH1 ? '' : `<h1>${escapeHtml(p.title)}</h1>`}${p.html}${nav}</article>`;
}

function drawingHtml(vault, rel, title) {
  const stem = rel.replace(/\.md$/i, '');
  const exp = vault.resolveFile(stem + '.svg', rel) || vault.resolveFile(stem + '.png', rel);
  return viewerHtml({ vault, drawing: rel, exportRel: exp, title, page: true })
    .replace('class="excalidraw-view excalidraw-page"', `class="excalidraw-view excalidraw-page" data-page="${vault.noteUrl(rel)}"`);
}

const fileKind = ext => (/^\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i.test(ext) ? 'image' : /^\.(mp4|webm|mov|m4v)$/i.test(ext) ? 'video' : /^\.(mp3|m4a|ogg|oga|wav|flac)$/i.test(ext) ? 'audio' : 'document');

function install(r, { config, siteFor, getRendered, stampOf, etagFor, sendConditional, log }) {
  // The label (ETag) is made from the answer itself: it changes when the answer does, and only then. It includes
  // the reader's view, so a signed-in reader's label never matches once they are signed out.
  // `make` gives the answer. With `keep` (a name), a large one is made once and sent until something changes.
  const kept = new Map();   // view + name -> { now, etag, body, zipped }
  async function sendJson(req, res, vault, make, keep = '') {
    const key = keep && vault.cacheKey + ' ' + keep, now = vault.listHash + vault.metaHash;
    let a = key ? kept.get(key) : null;
    if (!a || a.now !== now) {
      const body = JSON.stringify(make());
      a = { now, body, etag: `W/"${crypto.createHash('sha1').update(vault.cacheKey + '\n' + body).digest('base64url')}"`, zipped: null };
      if (key && body.length >= KEEP_FROM) { kept.delete(key); kept.set(key, a); while (kept.size > KEEP) kept.delete(kept.keys().next().value); }
    }
    res.vary('Accept-Encoding');
    if (sendConditional(req, res, a.etag)) return;
    res.type('json');
    if (a.body.length < 1400 || !/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/i.test(String(req.headers['accept-encoding'] || ''))) return res.send(a.body);
    if (!a.zipped) a.zipped = gzip(a.body, { level: a.body.length >= KEEP_FROM ? 6 : 1 });
    const zipped = await a.zipped;
    res.set('Content-Encoding', 'gzip'); res.set('Content-Length', String(zipped.length));
    res.end(zipped);
  }

  const originOf = req => (config.publicUrl ? new URL(String(config.publicUrl)).origin : `${req.protocol}://${req.get('host')}`);
  const siteCfg = slug => (config.sites || []).find(s => s.slug === slug);

  // Settings per request: null = no embed API here (404, as if the route did not exist).
  const settings = vault => {
    const s = settingsFor(siteCfg(vault.slug), config);
    if (!s) return null;
    if (vault.untrusted && !s.explicit) return null;
    return s;
  };

  function cors(vault, s, req, res) {
    const origin = req.headers.origin;
    if (!origin) return;
    let origins = s.origins;
    if (origins === undefined) origins = vault.auth ? [] : ['*'];
    if (typeof origins === 'string') origins = [origins];
    if (!Array.isArray(origins)) origins = [];
    res.vary('Origin');
    if (vault.auth) {
      if (origins.includes(origin)) { res.set('Access-Control-Allow-Origin', origin); res.set('Access-Control-Allow-Credentials', 'true'); }
    } else if (origins.includes('*')) res.set('Access-Control-Allow-Origin', '*');
    else if (origins.includes(origin)) res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Expose-Headers', 'ETag');
  }

  // Search is shared with the public site; it gets the same CORS answer so <websidian-search> works too.
  r.use('/:site/_search', (req, res, next) => {
    const vault = siteFor(req); if (!vault) return next();
    const s = settings(vault); if (s) cors(vault, s, req, res);
    next();
  });

  r.get('/:site/_embed/site.json', async (req, res, next) => {
    const vault = siteFor(req); if (!vault) return next();
    const s = settings(vault); if (!s) return next();
    cors(vault, s, req, res);
    const partial = req.query.tree === 'auto' && vault.visibleCount > SMALL_TREE;
    const homeRel = vault.homeRel();
    const home = homeRel ? vault.note(homeRel) : null;
    await sendJson(req, res, vault, () => ({
      v: EMBED_VERSION,
      site: vault.slug,
      title: vault.title,
      url: vault.siteUrl(),
      brand: { name: vault.brand.name || vault.title, color: vault.brand.color || null, logo: vault.brand.logo || null },
      home: home ? { title: home.title, rel: homeRel, path: '', data: pickData(vault, homeRel, home.data, s.fields) } : null,
      notes: vault.visibleCount,
      ...(partial ? { partial: true } : {}),
      tree: partial ? folderJson(vault, vault.getTree(), s.fields) : treeJson(vault, vault.getTree(), s.fields),
    }), 'site ' + partial);
  });

  r.get('/:site/_embed/folder', async (req, res, next) => {
    const vault = siteFor(req); if (!vault) return next();
    const s = settings(vault); if (!s) return next();
    cors(vault, s, req, res);
    const path = String(req.query.path == null ? '' : req.query.path).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const node = vault.folderNode(path);
    if (!node) return res.status(404).json({ error: `No folder at “${path}”.` });
    await sendJson(req, res, vault, () => ({ v: EMBED_VERSION, folder: folderJson(vault, node, s.fields) }), 'folder ' + path);
  });

  // One page of the vault, as the page endpoint and the prerender endpoint both need it.
  // Returns { out } or { status, error }.
  async function resolvePage(req, vault, s, raw) {
    let p = String(raw == null ? '' : raw).replace(/\\/g, '/').replace(/^\/+/, '').split('#')[0];
    if (p.length > 1000 || p.split('/').includes('..')) return { status: 400, error: 'Bad path' };
    const isFolderPath = p.endsWith('/');
    p = p.replace(/\/+$/, '').replace(/\.md$/i, '');

    // A .base file: rendered table/cards, refreshed when any note changes.
    const file = p ? vault.file(p) : null;
    if (file && file.ext === '.base') {
      let text; try { text = await fsp.readFile(file.abs, 'utf8'); } catch { return { status: 404, error: 'Base not readable' }; }
      return { out: { v: EMBED_VERSION, kind: 'base', path: pathOf(vault, vault.fileUrl(file.rel)), rel: file.rel, title: file.base, url: vault.fileUrl(file.rel),
        html: renderBase(vault, text, { baseName: file.base }), hasH1: false, headings: [], data: {}, crumbs: crumbsOf(vault, file.rel), prev: null, next: null, backlinks: [], translations: [], section: null } };
    }

    // A folder: its folder note, or a generated section page.
    const folder = p ? vault.folderNode(p) : null;
    let noteRel = null;
    if (folder && (isFolderPath || !vault.note(p + '.md'))) {
      if (!folder.rel) {
        return { out: { v: EMBED_VERSION, kind: 'section', path: folder.path + '/', rel: null, title: folder.title, url: vault.folderUrl(folder.path),
          html: sectionPage(vault, folder), hasH1: true, headings: [], data: {}, crumbs: crumbsOf(vault, '', folder.path).slice(0, -1),
          prev: null, next: null, backlinks: [], translations: [], section: { title: folder.title, items: sectionItems(vault, folder, s.fields) } } };
      }
      noteRel = folder.rel;
    }
    if (!noteRel) noteRel = p === '' ? vault.homeRel() : (vault.note(p + '.md') ? p + '.md' : vault.note(p) ? p : vault.resolveNote(p, ''));
    // A bare name resolves like a wikilink; a path must not. "Company B/Services" is never Company A's note.
    if (noteRel && p.includes('/') && !folder && !noteRel.toLowerCase().endsWith((p + '.md').toLowerCase())) noteRel = null;
    const note = noteRel ? vault.note(noteRel) : null;
    if (!note || (note.hidden && !note.drawing)) return { status: 404, error: `No page at “${p}”.` };

    const stamp = await stampOf(vault, noteRel);
    if (stamp === 'missing') return { status: 404, error: 'This note was just removed.' };
    const ownFolder = vault.folderOfNote(noteRel);
    let entry;
    try { entry = await getRendered(vault, noteRel); }
    catch (e) {
      if (e.status === 404) return { status: 404, error: `No page at “${p}”.` };
      log('error', { path: req.originalUrl, message: e.message }); return { status: 500, error: 'Render error' };
    }
    const { prev, next: nextNote } = vault.neighbours(noteRel);
    const out = {
      v: EMBED_VERSION,
      kind: note.drawing ? 'drawing' : 'note',
      path: notePath(vault, noteRel),
      rel: noteRel,
      title: note.drawing ? note.title.replace(/\.excalidraw$/i, '') : note.title,
      url: vault.noteUrl(noteRel),
      // A drawing's own page is the viewer box (the client frames the public site's viewer), not its raw file.
      html: note.drawing ? drawingHtml(vault, noteRel, note.title) : entry.html,
      hasH1: note.drawing ? true : /<h1\b/i.test(entry.html),   // a drawing's frame shows its own title
      headings: note.drawing ? [] : entry.headings,
      data: pickData(vault, noteRel, entry.data, s.fields),
      dir: entry.dir || null,
      lang: entry.lang || (entry.data && entry.data.lang ? String(entry.data.lang) : null),
      modified: new Date(note.mtimeMs).toISOString(),
      crumbs: ownFolder !== null ? crumbsOf(vault, '', ownFolder).slice(0, -1) : crumbsOf(vault, noteRel),
      prev: brief(vault, prev),
      next: brief(vault, nextNote),
      backlinks: vault.backlinksOf(noteRel).map(n => ({ title: n.title, path: notePath(vault, n.rel), folder: n.folder ? n.folder.split('/').map(x => folderTitle(x, vault.folderNames)).join(' / ') : '' })),
      translations: vault.translationsOf(noteRel).map(t => ({ lang: t.lang, title: t.title, path: notePath(vault, t.rel) })),
      section: ownFolder !== null ? { title: note.title, items: sectionItems(vault, vault.folderNode(ownFolder), s.fields) } : null,
    };
    // Not part of the JSON: only the prerender endpoint reads it.
    // A note this reader sees but the public does not must not be indexed, whoever asked for it.
    const restricted = !!vault.access && !viewFor(baseOf(vault)).note(noteRel);
    Object.defineProperty(out, 'noindex', { value: restricted || !!(entry.data && entry.data.noindex), enumerable: false });
    return { out };
  }

  r.get('/:site/_embed/page', async (req, res, next) => {
    const vault = siteFor(req); if (!vault) return next();
    const s = settings(vault); if (!s) return next();
    cors(vault, s, req, res);
    const asHtml = req.query.format === 'html';
    const got = await resolvePage(req, vault, s, req.query.path);
    if (got.error) return asHtml ? res.status(got.status).type('html').send(`<p class="wsd-error">${escapeHtml(got.error)}</p>`) : res.status(got.status).json({ error: got.error });
    const out = got.out;
    if (!asHtml) return sendJson(req, res, vault, () => out);
    const site = vault.siteUrl();
    const html = fragment({ ...out, prevUrl: out.prev ? site + out.prev.path : '', nextUrl: out.next ? site + out.next.path : '' });
    if (sendConditional(req, res, etagFor(['eh', vault.cacheKey, crypto.createHash('sha1').update(html).digest('base64url')]))) return;
    res.type('html').send(html);
  });

  // The attachments of one folder (not its sub-folders), for <websidian-files>: photos, videos, documents.
  r.get('/:site/_embed/files', async (req, res, next) => {
    const vault = siteFor(req); if (!vault) return next();
    const s = settings(vault); if (!s || !s.files) return next();
    cors(vault, s, req, res);
    const folder = String(req.query.folder == null ? '' : req.query.folder).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const origin = originOf(req);
    const items = vault.filesOf(folder).filter(f => isServableAttachment(f.ext)).sort((a, b) => collator.compare(a.name, b.name))
      .map(f => ({ name: f.name, title: f.base.replace(/^\d+[-_. ]+/, '').replace(/_+/g, ' ').trim() || f.base, ext: f.ext.slice(1), kind: fileKind(f.ext), size: f.size, url: vault.fileUrl(f.rel) }));
    await sendJson(req, res, vault, () => ({ v: EMBED_VERSION, folder: folder ? folder + '/' : '', origin, siteUrl: vault.siteUrl(), items }));
  });

  // Server-side rendering for search engines: the page as the host site shows it at its own URL
  // (`embed.publicBase` + path), with links rewritten to the host's URLs, SEO tags for its <head>, and the
  // page JSON for the kit to pick up without fetching it again. Used by integrations/ssr/websidian-ssr.cjs.
  r.get('/:site/_embed/prerender', async (req, res, next) => {
    const vault = siteFor(req); if (!vault) return next();
    const s = settings(vault); if (!s) return next();
    cors(vault, s, req, res);
    if (!s.publicBase) return res.status(404).json({ error: 'Set embed.publicBase for this site: the host page URL the vault lives under, e.g. https://www.example.com/guides/' });
    const raw = String(req.query.path == null ? '' : req.query.path);
    const opts = { hideTitle: req.query.hideTitle === '1', addTitle: req.query.addTitle !== '0', section: req.query.section !== '0' };
    const origin = originOf(req);
    const key = raw.replace(/^\/+/, '').split('#')[0];
    const got = await resolvePage(req, vault, s, raw);
    if (got.error) {
      if (got.status >= 500) return res.status(got.status).json({ error: got.error });
      const page = { error: got.error };
      return res.json({ v: EMBED_VERSION, status: got.status, path: key, kind: null, title: 'Page not found', description: '', url: null, lang: null, dir: null,
        head: '<meta name="robots" content="noindex">',
        body: `<article class="wsd-doc markdown-body" data-wsd-ssr><div class="wsd-error"><strong>Page not found</strong><p>${escapeHtml(got.error)}</p><p><a href="${escapeHtml(s.publicBase)}">Back to the start</a></p></div></article>`
          + `<script type="application/json" data-wsd-page data-wsd-key="${escapeHtml(key)}" data-wsd-status="${got.status}">${safeJson(page)}</script>`,
        crumbs: [], cards: [], translations: [] });
    }
    await sendJson(req, res, vault, () => ({ v: EMBED_VERSION, status: 200, origin, siteUrl: vault.siteUrl(), ...prerenderPage(vault, s, got.out, { ...opts, origin, key }) }));
  });
}

// JSON inside <script type="application/json">: no "<", so the data can never close the script element.
const safeJson = v => JSON.stringify(v).replace(/</g, '\\u003c');
const ATTACHMENT = /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico|pdf|mp4|webm|mov|mp3|ogg|wav|m4a|zip|csv|txt|json|canvas|excalidraw)$/i;
const encPath = p => String(p).split('/').map(encodeURIComponent).join('/');

// A Websidian URL inside the page, as the host page links it: notes and folders go to the host's own URL
// (publicBase + path), everything else (attachments, the drawing viewer, search) to the Websidian server.
function rewriteUrls(vault, html, base, origin) {
  const site = vault.siteUrl();
  return String(html).replace(/\b(href|src|poster)="([^"]*)"/g, (m, attr, url) => {
    if (url.charAt(0) !== '/' || url.charAt(1) === '/') return m;
    if (attr === 'href' && url.startsWith(site)) {
      const i = url.indexOf('#');
      const rest = (i >= 0 ? url.slice(0, i) : url).slice(site.length);
      if (!/^_/.test(rest) && !ATTACHMENT.test(rest)) return `${attr}="${base}${rest}${i >= 0 ? url.slice(i) : ''}"`;
    }
    return `${attr}="${origin}${url}"`;
  });
}

function prerenderPage(vault, s, out, { hideTitle, addTitle = true, section, origin, key }) {
  const seo = require('./seo');
  const esc = escapeHtml;
  const base = s.publicBase;
  const hostUrl = p => base + encPath(p || '');
  const url = hostUrl(out.path);
  const plain = cleanHtml(out.html);
  const desc = String(out.data.description || out.data.summary || seo.firstParagraph(plain) || out.title).slice(0, 300);
  let img = out.data.image || out.data.cover || out.data.banner || seo.firstImage(plain);
  if (typeof img !== 'string') img = null;
  if (img && !/^https?:/i.test(img)) img = img.charAt(0) === '/' && img.charAt(1) !== '/' ? origin + img : null;
  const crumbs = (out.crumbs || []).map(c => ({ title: c.title, path: c.path, url: hostUrl(c.path) }));
  const translations = (out.translations || []).map(t => ({ ...t, url: hostUrl(t.path) }));
  const alternates = translations.length && out.lang ? [{ lang: out.lang, url }, ...translations.map(t => ({ lang: t.lang, url: t.url }))] : [];
  const head = seo.tagsFor({
    url, title: out.title, desc, img, lang: out.lang, siteName: vault.brand.name || vault.title,
    noindex: !!(vault.auth || out.noindex), alternates, modified: out.kind === 'section' ? null : out.modified,
    crumbs: [...crumbs, ...(out.path ? [{ title: out.title, url }] : [])], article: out.kind === 'note', schema: out.data.schema, data: out.data, origin,
  });

  let inner = rewriteUrls(vault, plain, base, origin);   // it lands in the host's page without the kit's own cleaning
  if (hideTitle) inner = inner.replace(/^\s*<h1\b[^>]*>[\s\S]*?<\/h1>/i, '');   // the kit drops it too
  else if (!out.hasH1 && addTitle) inner = `<h1>${esc(out.title)}</h1>` + inner;
  if (section && out.section && out.kind === 'note') {
    inner += `<section class="wsd-section"><h2 class="wsd-section-title">In this section</h2><ul class="wsd-section-list">${out.section.items.map(it => {
      const d = it.data || {};
      return `<li><a href="${esc(hostUrl(it.path))}">${it.kind === 'folder' ? '▸ ' : ''}${esc(it.title)}</a>${d.description || d.summary ? `<span>${esc(d.description || d.summary)}</span>` : ''}</li>`;
    }).join('')}</ul></section>`;
  }
  const body = `<article class="wsd-doc markdown-body" data-wsd-ssr data-path="${esc(out.path)}" data-kind="${esc(out.kind)}"${out.dir === 'rtl' ? ' dir="rtl"' : ''}${out.lang ? ` lang="${esc(out.lang)}"` : ''}>${inner}</article>`
    + `<script type="application/json" data-wsd-page data-wsd-key="${esc(key.replace(/\.md$/i, ''))}">${safeJson(out)}</script>`;

  // What a `follow` card grid shows on this page: a folder's contents, or a note's siblings.
  let items;
  if (out.section) items = out.section.items;
  else {
    const dir = crumbs.length ? crumbs[crumbs.length - 1].path.replace(/\/$/, '') : '';
    items = sectionItems(vault, dir ? vault.folderNode(dir) : vault.getTree(), s.fields);
  }
  const cards = items.filter(it => it.kind !== 'base' && it.path !== '').map(it => {
    const d = { ...(it.data || {}) };
    for (const k of [...IMAGE_FIELDS, ...LINK_FIELDS]) if (typeof d[k] === 'string' && d[k].charAt(0) === '/' && d[k].charAt(1) !== '/') d[k] = origin + d[k];
    return { kind: it.kind, title: it.title, path: it.path, url: hostUrl(it.path), count: it.count, data: d };
  });
  return { path: out.path, kind: out.kind, title: out.title, description: desc, url, lang: out.lang || null, dir: out.dir || null,
    site: vault.title, data: out.data, modified: out.modified || null, head, body, crumbs, cards, translations,
    headings: out.headings || [],
    backlinks: (out.backlinks || []).map(b => ({ ...b, url: hostUrl(b.path) })),
    prev: out.prev ? { ...out.prev, url: hostUrl(out.prev.path) } : null,
    next: out.next ? { ...out.next, url: hostUrl(out.next.path) } : null };
}

module.exports = { install, EMBED_VERSION, settingsFor, pickData, FIELDS, rewriteUrls, normalBase, prerenderPage };
