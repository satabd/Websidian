'use strict';
// Headless embedding: a vault as the content of somebody else's web page.
//
// The iframe modes (?embed=1, ?shell=1) hand a host a finished page. This module hands it data instead,
// so the host lays the vault out in its own hero, toolbar, columns and footer with the custom elements in
// public/websidian-embed.js:
//
//   GET /:site/_embed/site.json            the navigation tree, home, brand and per-note metadata
//   GET /:site/_embed/page?path=Guide/X    one rendered page with its breadcrumbs, prev/next, backlinks,
//                                          translations and (for folders) the section listing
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
const { folderTitle } = require('./vault');
const { renderBase } = require('./bases');
const { sectionPage } = require('./sections');
const { viewerHtml } = require('./excalidraw');
const fsp = require('fs/promises');

const EMBED_VERSION = 1;
// Listings carry other notes' titles and frontmatter: ETags follow every rescan (indexGen) of this process.
const BOOT = Date.now().toString(36);

// Frontmatter keys a host page can use for its hero, cards and lesson lists. Everything else in the
// frontmatter stays out unless the site lists it in `embed.fields`.
const FIELDS = ['title', 'description', 'summary', 'tags', 'status', 'duration', 'level', 'difficulty', 'cover', 'image', 'banner',
  'icon', 'updated', 'date', 'created', 'author', 'authors', 'lang', 'order', 'aliases', 'category', 'audience', 'persona', 'type', 'kicker', 'cta'];
const IMAGE_FIELDS = new Set(['cover', 'image', 'banner']);

function settingsFor(siteCfg, config) {
  const own = siteCfg ? siteCfg.embed : undefined;
  const top = config.embed;
  if (own === false || (own === undefined && top === false)) return null;
  const pick = (o, k) => (o && typeof o === 'object' && o[k] !== undefined ? o[k] : undefined);
  return {
    explicit: own !== undefined && own !== false,
    origins: pick(own, 'origins') !== undefined ? pick(own, 'origins') : pick(top, 'origins'),
    fields: [...new Set([...FIELDS, ...((pick(top, 'fields') || [])), ...((pick(own, 'fields') || []))].map(String))],
  };
}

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
    if (IMAGE_FIELDS.has(k) && typeof v === 'string') {
      // `cover: "[[hero.png]]"` or `cover: attachments/hero.png` → the attachment's URL; a full URL stays.
      const target = v.replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim();
      if (!/^(https?:)?\/\//i.test(target)) {
        const f = vault.resolveFile(target, rel);
        if (!f) continue;
        v = vault.fileUrl(f);
      }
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
    count: countNotes(node),
    data: node.rel ? pickData(vault, node.rel, vault.note(node.rel)?.data, fields) : {},
    folders: node.folders.map(f => treeJson(vault, f, fields)),
    notes: node.notes.map(n => n.isBase
      ? { kind: 'base', title: n.title, rel: n.rel, path: pathOf(vault, n.url), data: {} }
      : { kind: 'note', title: n.title, rel: n.rel, path: notePath(vault, n.rel), data: pickData(vault, n.rel, vault.note(n.rel)?.data, fields) }),
  };
}
function countNotes(node) { return node.notes.length + node.folders.reduce((s, f) => s + countNotes(f) + (f.rel ? 1 : 0), 0); }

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
  const items = node.folders.map(f => ({ kind: 'folder', title: f.title, path: f.path + '/', count: countNotes(f), data: f.rel ? pickData(vault, f.rel, vault.note(f.rel)?.data, fields) : {} }));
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

function install(r, { config, bySlug, getRendered, stampOf, etagFor, sendConditional, log }) {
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
    const vault = bySlug.get(req.params.site); if (!vault) return next();
    const s = settings(vault); if (s) cors(vault, s, req, res);
    next();
  });

  r.get('/:site/_embed/site.json', (req, res, next) => {
    const vault = bySlug.get(req.params.site); if (!vault) return next();
    const s = settings(vault); if (!s) return next();
    cors(vault, s, req, res);
    const etag = etagFor(['es', EMBED_VERSION, BOOT, vault.indexGen || 0, vault.listHash, vault.linkHash, s.fields.join(',')]);
    if (sendConditional(req, res, etag)) return;
    const homeRel = vault.homeRel();
    const home = homeRel ? vault.note(homeRel) : null;
    res.json({
      v: EMBED_VERSION,
      site: vault.slug,
      title: vault.title,
      url: vault.siteUrl(),
      brand: { name: vault.brand.name || vault.title, color: vault.brand.color || null, logo: vault.brand.logo || null },
      home: home ? { title: home.title, rel: homeRel, path: '', data: pickData(vault, homeRel, home.data, s.fields) } : null,
      notes: vault.visibleNotesSorted().length,
      tree: treeJson(vault, vault.getTree(), s.fields),
    });
  });

  r.get('/:site/_embed/page', async (req, res, next) => {
    const vault = bySlug.get(req.params.site); if (!vault) return next();
    const s = settings(vault); if (!s) return next();
    cors(vault, s, req, res);
    const asHtml = req.query.format === 'html';
    const fail = (status, msg) => (asHtml ? res.status(status).type('html').send(`<p class="wsd-error">${escapeHtml(msg)}</p>`) : res.status(status).json({ error: msg }));
    let p = String(req.query.path == null ? '' : req.query.path).replace(/\\/g, '/').replace(/^\/+/, '').split('#')[0];
    if (p.length > 1000 || p.split('/').includes('..')) return fail(400, 'Bad path');
    const isFolderPath = p.endsWith('/');
    p = p.replace(/\/+$/, '').replace(/\.md$/i, '');

    const send = (out, etagParts) => {
      if (sendConditional(req, res, etagFor(['ep', EMBED_VERSION, BOOT, vault.indexGen || 0, asHtml ? 'h' : 'j', vault.listHash, vault.linkHash, s.fields.join(','), ...etagParts]))) return;
      if (!asHtml) return res.json(out);
      const site = vault.siteUrl();
      res.type('html').send(fragment({ ...out, prevUrl: out.prev ? site + out.prev.path : '', nextUrl: out.next ? site + out.next.path : '' }));
    };

    // A .base file: rendered table/cards, refreshed when any note changes.
    const file = p ? vault.file(p) : null;
    if (file && file.ext === '.base') {
      let text; try { text = await fsp.readFile(file.abs, 'utf8'); } catch { return fail(404, 'Base not readable'); }
      const notesStamp = vault.visibleNotesSorted().map(n => `${n.mtimeMs}-${n.size}`).join(',');
      return send({ v: EMBED_VERSION, kind: 'base', path: pathOf(vault, vault.fileUrl(file.rel)), rel: file.rel, title: file.base, url: vault.fileUrl(file.rel),
        html: renderBase(vault, text, { baseName: file.base }), hasH1: false, headings: [], data: {}, crumbs: crumbsOf(vault, file.rel), prev: null, next: null, backlinks: [], translations: [], section: null },
      [await stampOf(vault, file.rel), require('crypto').createHash('sha1').update(notesStamp).digest('hex').slice(0, 12)]);
    }

    // A folder: its folder note, or a generated section page.
    const folder = p ? vault.folderNode(p) : null;
    let noteRel = null;
    if (folder && (isFolderPath || !vault.note(p + '.md'))) {
      if (!folder.rel) {
        return send({ v: EMBED_VERSION, kind: 'section', path: folder.path + '/', rel: null, title: folder.title, url: vault.folderUrl(folder.path),
          html: sectionPage(vault, folder), hasH1: true, headings: [], data: {}, crumbs: crumbsOf(vault, '', folder.path).slice(0, -1),
          prev: null, next: null, backlinks: [], translations: [], section: { title: folder.title, items: sectionItems(vault, folder, s.fields) } }, ['s', folder.path]);
      }
      noteRel = folder.rel;
    }
    if (!noteRel) noteRel = p === '' ? vault.homeRel() : (vault.note(p + '.md') ? p + '.md' : vault.note(p) ? p : vault.resolveNote(p, ''));
    const note = noteRel ? vault.note(noteRel) : null;
    if (!note || (note.hidden && !note.drawing)) return fail(404, `No page at “${p}”.`);

    const stamp = await stampOf(vault, noteRel);
    if (stamp === 'missing') return fail(404, 'This note was just removed.');
    const ownFolder = vault.folderOfNote(noteRel);
    let entry;
    try { entry = await getRendered(vault, noteRel); }
    catch (e) { log('error', { path: req.originalUrl, message: e.message }); return fail(500, 'Render error'); }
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
    send(out, [stamp, entry.stamp || '', noteRel]);
  });
}

module.exports = { install, EMBED_VERSION, settingsFor, pickData, FIELDS };
