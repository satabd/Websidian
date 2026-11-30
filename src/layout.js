'use strict';
// HTML shell around a rendered note: header, sidebar navigation, breadcrumbs,
// frontmatter metadata, table of contents, footer with backlinks and
// previous/next. The note body is dropped in as-is.
//
// Three modes:
//   full  — the standalone documentation site (default)
//   embed — article only, for an <iframe> or server-side include in another
//           website (?embed=1). Same body, no chrome, links keep embed mode.
//   shell — the reading experience inside a host application's own shell
//           (?shell=1, used by the OpenClaw Memory page). Keeps the sidebar,
//           search, breadcrumbs, table of contents, backlinks and the local
//           graph; drops the brand, the site switch, print and the theme
//           toggle, which the host already provides. `?theme=dark|light` lets
//           the host hand its theme down.

const { escapeHtml } = require('./render');
const { folderTitle } = require('./vault');
const { pageTags } = require('./seo');
const { nonceAttr, withNonce } = require('./untrusted');

const LAYOUT_VERSION = 30;   // 30: the menu of a large vault is loaded folder by folder; 29: no arrow on a folder that holds only its folder note; 28: shell mode takes a host palette (websidian:palette), can flow with the host page (&flow=1) and leaves the site choice to the host; the note tree centres the current note without scrolling the page; 24: graph and explore pages take the host theme and survive a missing theme button; 23: shell chrome levels (&chrome=tree|none) and their CSS; 22: dates in `title:`/`updated:` print as days, not Date strings; 21: shell mode (?shell=1) for a host application's own chrome; 20: Explore reach + named views (explore.js, app.css); 19: dir="auto" on sidebar, table of contents and backlink titles; detected page direction

// JSON inside <script>: a note path containing "</script>" must not close the tag.
const scriptJson = v => JSON.stringify(v).replace(/</g, '\\u003c');
// Flag for public/app.js and public/editor.js: mermaid in strict mode on untrusted sites.
const untrustedAttr = vault => vault.untrusted ? ' data-untrusted="1"' : '';

const LANG_NAMES = { en: 'English', ar: 'العربية', fr: 'Français', de: 'Deutsch', es: 'Español', tr: 'Türkçe', fa: 'فارسی', ur: 'اردو', he: 'עברית', ku: 'Kurdî', zh: '中文', hi: 'हिन्दी', ru: 'Русский', it: 'Italiano', pt: 'Português', nl: 'Nederlands', bilingual: 'EN + AR' };
const langName = l => LANG_NAMES[String(l).toLowerCase()] || String(l).toUpperCase();

// The query string that keeps the current chrome mode on an internal link — and, in shell mode, the theme
// the host handed down, so one click inside the frame does not drop back to the browser's own theme.
// `&amp;` because this is concatenated straight into an href. public/app.js does the same for links
// inside the note body and for search results, which are built in the browser.
function modeQuery(mode, theme = '', chrome = '') {
  if (mode === 'embed') return '?embed=1';
  if (mode !== 'shell') return '';
  return '?shell=1' + (theme === 'dark' || theme === 'light' ? '&amp;theme=' + theme : '')
    + (chrome === 'tree' || chrome === 'none' ? '&amp;chrome=' + chrome : '');
}

// The same query appended to a URL that may already carry one (the graph pages' own links).
function withShell(url, shell, theme) {
  if (!shell) return url;
  return url + (url.includes('?') ? '&amp;' : '?') + modeQuery('shell', theme).slice(1);
}

// A host application (OpenClaw) can hand its own theme down; anything else is left to the browser.
function themeAttr(theme) {
  return theme === 'dark' || theme === 'light' ? ` data-theme="${theme}"` : '';
}

// The menu. A large vault gets only the folders on the way to the current note; the others are loaded when the
// reader opens them (`_nav`, public/app.js), and a long list shows its first part. Without scripts, each closed
// folder still links to its own page.
const SMALL_MENU = 500, MENU_PART = 200;
function menu(vault, rel, q) { return navTree(vault.getTree(), rel, 0, q, vault.visibleCount > SMALL_MENU ? vault : null); }
// One folder's entries, as `_nav` sends them.
function menuPart(vault, folder, q) { const node = vault.folderNode(folder); return node ? navTree(node, '', 1, q, vault, true) : null; }

function navTree(node, currentRel, depth = 0, q = '', lazy = null, whole = false) {
  let out = '', left = 0;
  const part = list => { if (!lazy || whole || list.length <= MENU_PART) return list; const some = list.filter((x, i) => i < MENU_PART || x.rel === currentRel || folderContains(x, currentRel)); left += list.length - some.length; return some; };
  for (const f of part(node.folders)) {
    const contains = folderContains(f, currentRel);
    const closed = lazy && !contains;
    // A folder with a folder note is a page of its own, so its label is a link.
    const current = f.rel && f.rel === currentRel;
    const label = f.url
      ? `<a class="nav-folder-note${current ? ' is-current' : ''}" href="${f.url}${q}"${current ? ' aria-current="page"' : ''}>${escapeHtml(f.title)}</a>`
      : escapeHtml(f.title);
    const inside = !closed ? navTree(f, currentRel, depth + 1, q, lazy) : f.notes.length || f.folders.length ? `<a class="nav-note nav-wait" href="${lazy.folderUrl(f.path)}${q}">…</a>` : '';
    out += `<details class="nav-folder"${contains || (depth === 0 && !lazy) ? ' open' : ''}${closed && inside ? ` data-nav="${escapeHtml(f.path)}"` : ''}><summary>${label}</summary><div class="nav-children">${inside}</div></details>`;
  }
  for (const n of part(node.notes)) {
    out += `<a class="nav-note${n.rel === currentRel ? ' is-current' : ''}${n.isBase ? ' nav-base' : ''}" href="${n.url}${q}" dir="auto"${n.lang ? ` lang="${escapeHtml(n.lang)}"` : ''}${n.rel === currentRel ? ' aria-current="page"' : ''}>${n.isBase ? '▦ ' : ''}${escapeHtml(n.title)}</a>`;
  }
  if (left) out += `<button type="button" class="nav-more" data-nav="${escapeHtml(node.path)}">Show ${left} more…</button>`;
  return out;
}
function folderContains(node, rel) {
  return !!rel && (node.rel === rel || (typeof node.path === 'string' && rel.startsWith(node.path + '/')));
}

function breadcrumbs(vault, rel, q = '') {
  const parts = rel.replace(/\.(md|base)$/i, '').split('/');
  let out = `<a href="${vault.siteUrl()}${q}">${escapeHtml(vault.title)}</a>`;
  for (let i = 0; i < parts.length - 1; i++) out += ` <span class="sep">/</span> <span>${escapeHtml(folderTitle(parts[i], vault.folderNames))}</span>`;
  return out;
}

function toc(headings) {
  const items = headings.filter(h => h.level >= 2 && h.level <= 3);
  if (items.length < 2) return '';
  return `<nav class="toc" aria-label="On this page"><div class="toc-title">On this page</div>${items.map(h => `<a class="toc-h${h.level}" href="#${h.id}" dir="auto">${escapeHtml(h.text)}</a>`).join('')}</nav>`;
}

// "2026-09-21" from a Date, from an ISO stamp at midnight, or from whatever the author wrote.
function dayOf(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(s) ? s.slice(0, 10) : s;
}

function metaRow(data) {
  const chips = [];
  const list = v => Array.isArray(v) ? v : (v == null ? [] : [v]);
  if (data.status) chips.push(`<span class="chip chip-status" data-status="${escapeHtml(data.status)}">${escapeHtml(data.status)}</span>`);
  for (const t of list(data.tags)) chips.push(`<span class="chip chip-tag">#${escapeHtml(t)}</span>`);
  for (const a of list(data.audience)) chips.push(`<span class="chip">${escapeHtml(a)}</span>`);
  if (data.persona) chips.push(`<span class="chip">${escapeHtml(data.persona)}</span>`);
  if (data.duration) chips.push(`<span class="chip">${escapeHtml(data.duration)}</span>`);
  // YAML gives a Date for an unquoted `updated: 2026-09-21`; the render cache is JSON, so the same value
  // comes back from cache as "2026-09-21T00:00:00.000Z". Both are the day the author wrote.
  const upd = data.updated || data.date;
  if (upd) chips.push(`<span class="chip chip-date">updated ${escapeHtml(dayOf(upd))}</span>`);
  return chips.length ? `<div class="note-meta">${chips.join('')}</div>` : '';
}

// Language switch: other editions of this note. `q` is the query string that keeps the current mode
// ('', '?embed=1' or '?shell=1'); see modeQuery().
function langSwitch(vault, rel, data, q) {
  if (!rel || !vault.notes.has(rel)) return '';
  const others = vault.translationsOf(rel);
  if (!others.length) return '';
  const mine = data.lang ? `<span class="lang-current" lang="${escapeHtml(data.lang)}">${escapeHtml(langName(data.lang))}</span>` : '';
  return `<nav class="lang-switch" aria-label="Other languages">${mine}${others.map(t => `<a href="${t.url}${q}" lang="${escapeHtml(t.lang)}" hreflang="${escapeHtml(t.lang)}" title="${escapeHtml(t.title)}">${escapeHtml(langName(t.lang))}</a>`).join('')}</nav>`;
}

// Footer: previous/next within the folder, then "linked from" notes.
function footer(vault, rel, q) {
  if (!rel || !vault.notes.has(rel)) return '';
  const { prev, next } = vault.neighbours(rel);
  let out = '';
  if (prev || next) {
    out += `<nav class="pager" aria-label="Previous and next">`;
    out += prev ? `<a class="pager-prev" href="${vault.noteUrl(prev.rel)}${q}"><span class="pager-label">Previous</span><span class="pager-title">${escapeHtml(prev.title)}</span></a>` : '<span></span>';
    out += next ? `<a class="pager-next" href="${vault.noteUrl(next.rel)}${q}"><span class="pager-label">Next</span><span class="pager-title">${escapeHtml(next.title)}</span></a>` : '<span></span>';
    out += `</nav>`;
  }
  const back = vault.backlinksOf(rel);
  if (back.length) {
    out += `<section class="backlinks"><h2 class="backlinks-title">Linked from</h2><ul>${back.map(n => `<li><a href="${vault.noteUrl(n.rel)}${q}" dir="auto"${n.data.lang ? ` lang="${escapeHtml(n.data.lang)}"` : ''}>${escapeHtml(n.title)}</a><span class="muted"> · ${escapeHtml(n.folder ? n.folder.split('/').map(p => folderTitle(p, vault.folderNames)).join(' / ') : vault.title)}</span></li>`).join('')}</ul></section>`;
  }
  return out ? `<footer class="note-footer">${out}</footer>` : '';
}

// Without a <link rel="icon"> every browser asks for /favicon.ico and logs a
// 404 on the first page load. A site that sets brand.favicon gets that; every
// other site gets a generated mark in its own accent colour, inline so it costs
// no request and works offline.
function faviconTag(vault) {
  if (vault.brand.favicon) return `<link rel="icon" href="${escapeHtml(vault.brand.favicon)}">`;
  const colour = /^#[0-9a-f]{3,8}$/i.test(String(vault.brand.color || '')) ? vault.brand.color : '#7c3aed';
  const letter = [...String(vault.brand.name || vault.title || 'W')][0] || 'W';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">`
    + `<rect width="32" height="32" rx="7" fill="${colour}"/>`
    + `<text x="16" y="23" font-family="system-ui,sans-serif" font-size="20" font-weight="700" fill="#fff" text-anchor="middle">${escapeHtml(letter)}</text>`
    + `</svg>`;
  return `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(svg)}">`;
}

// Per-site branding from config: { name, logo, color, font, favicon, homeUrl, backLink: {label, url}, footer, headHtml, css }
function brandVars(brand) {
  const vars = [];
  if (brand.color) vars.push(`--accent:${brand.color}`);
  if (brand.font) vars.push(`--font:${brand.font}`);
  return vars.length ? `<style>:root{${vars.join(';')}}</style>` : '';
}

function head({ vault, config, rel, title, data, body, assets, nonce }) {
  const brand = vault.brand;
  const seo = rel && vault.notes.has(rel) ? pageTags({ vault, config, rel, title, data, bodyHtml: body }) : `<meta name="description" content="${escapeHtml(String(data.description || title))}">`;
  const snippets = vault.snippets.map(s => `<link rel="stylesheet" href="${vault.siteUrl()}_snippets/${encodeURIComponent(s.name)}.css?v=${Math.floor(s.mtimeMs)}">`).join('\n');
  const math = /class="math /.test(body) ? `<link rel="stylesheet" href="${assets}/_vendor/katex/katex.min.css">` : '';
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · ${escapeHtml(brand.name || vault.title)}</title>
${seo}
<link rel="stylesheet" href="${assets}/_static/app.css?v=${LAYOUT_VERSION}">
<link rel="stylesheet" href="${assets}/_vendor/hljs/styles/github.min.css" media="(prefers-color-scheme: light)">
<link rel="stylesheet" href="${assets}/_vendor/hljs/styles/github-dark.min.css" media="(prefers-color-scheme: dark)">
${math}${snippets}
${brandVars(brand)}${brand.css ? `<style>${brand.css}</style>` : ''}${withNonce(brand.headHtml || '', nonce)}
${faviconTag(vault)}`;
}

// Local graph (this note and its neighbours) in the right column. Only for
// notes that have at least one link; the client fetches _graph.json?rel=…
function localGraph(vault, rel) {
  if (!rel || !vault.notes.has(rel)) return '';
  const links = (vault.backlinks.get(rel) || []).length + vault.note(rel).links.length;
  if (!links) return '';
  return `<section class="local-graph"><div class="toc-title">Graph <a class="local-graph-open" href="${vault.siteUrl()}_graph?focus=${encodeURIComponent(rel)}" title="Open graph view">⤢</a></div><canvas class="local-graph-canvas" data-graph="${vault.siteUrl()}_graph.json?rel=${encodeURIComponent(rel)}&depth=1" data-center="${escapeHtml(rel)}" aria-label="Local graph of linked notes"></canvas></section>`;
}

// Full-screen graph page: its own document (no article column). A floating
// panel holds Filters / Groups / Display / Forces like Obsidian's graph view.
function graphDocument({ vault, vaults, config = {}, focus = '', siteLang = 'en', nonce = '', shell = false, theme = '' }) {
  const assets = vault.basePath; const brand = vault.brand;
  const lang = String(siteLang || 'en'); const rtl = /^(ar|he|fa|ur)\b/i.test(lang);
  const focusNote = focus ? vault.notes.get(focus) : null;
  const title = focusNote ? `Graph · ${focusNote.title}` : 'Graph view';
  const slider = (id, label, min, max, step, val) => `<label class="gp-row"><span>${label}</span><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><output for="${id}">${val}</output></label>`;
  const toggle = (id, label, on) => `<label class="gp-row gp-toggle"><span>${label}</span><input type="checkbox" id="${id}"${on ? ' checked' : ''}><i></i></label>`;
  return `<!doctype html>
<html lang="${escapeHtml(lang)}" dir="${rtl ? 'rtl' : 'ltr'}" class="graph-doc${shell ? ' is-shell' : ''}"${themeAttr(theme)}${untrustedAttr(vault)}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · ${escapeHtml(brand.name || vault.title)}</title>
<meta name="robots" content="noindex">
<link rel="stylesheet" href="${assets}/_static/app.css?v=${LAYOUT_VERSION}">
${brandVars(brand)}${brand.css ? `<style>${brand.css}</style>` : ''}
${brand.favicon ? `<link rel="icon" href="${escapeHtml(brand.favicon)}">` : ''}
</head>
<body class="graph-body">
<header class="topbar graph-topbar">
  ${shell ? '' : `<a class="back-link" href="${focusNote ? vault.noteUrl(focus) : vault.siteUrl()}" title="Back">← ${escapeHtml(focusNote ? focusNote.title : (brand.name || vault.title))}</a>`}
  <span class="graph-title">${focusNote ? 'Local graph' : 'Graph view'}</span>
  <span class="graph-stats muted" id="graphStats"></span>
  <span class="topbar-spacer"></span>
  ${vaults.length > 1 ? `<select class="site-switch" data-suffix="_graph" aria-label="Site">${vaults.map(v => `<option value="${v.siteUrl()}"${v.slug === vault.slug ? ' selected' : ''}>${escapeHtml(v.title)}</option>`).join('')}</select>` : ''}
  <a class="theme-btn graph-nav-link" href="${withShell(vault.siteUrl() + '_explore' + (focus ? `?focus=${encodeURIComponent(focus)}` : ''), shell, theme)}" title="Explore view">Explore ◈</a>
  ${shell ? '' : `<button class="theme-btn" id="themeBtn" aria-label="Toggle theme">◐</button>`}
  <button class="theme-btn" id="gpToggle" aria-label="Show or hide settings" title="Settings">⚙</button>
</header>
<canvas id="graphCanvas" class="graph-canvas-full" data-graph="${vault.siteUrl()}_graph.json${focusNote ? `?rel=${encodeURIComponent(focus)}&depth=1` : ''}" data-focus="${escapeHtml(focus)}" data-site="${escapeHtml(vault.slug)}" aria-label="Graph of notes"></canvas>
<div class="graph-zoom"><button type="button" id="gzIn" title="Zoom in">+</button><button type="button" id="gzOut" title="Zoom out">−</button><button type="button" id="gzFit" title="Fit to view">⤢</button><button type="button" id="gzRelease" title="Release pinned nodes">⟲</button></div>
<div class="graph-hover muted" id="graphHover"></div>
<aside class="graph-panel" id="graphPanel" aria-label="Graph settings">
  <details class="gp-section" open><summary>Filters</summary>
    <input id="gpQuery" class="gp-input" type="search" placeholder="Search files… (path: tag: -exclude)" aria-label="Filter">
    ${toggle('gpTags', 'Tags', false)}
    ${toggle('gpOrphans', 'Orphans', true)}
    ${focusNote ? `${toggle('gpLocal', 'Local graph', true)}${slider('gpDepth', 'Depth', 1, 5, 1, 1)}` : ''}
  </details>
  <details class="gp-section" open><summary>Groups</summary>
    <div id="gpGroups" class="gp-groups"></div>
    <div class="gp-add"><input id="gpGroupQuery" class="gp-input" type="text" placeholder="path:folder or tag:#x"><input id="gpGroupColor" type="color" value="#ff7a45"><button type="button" id="gpGroupAdd">Add</button></div>
    <div class="gp-legend" id="gpLegend"></div>
  </details>
  <details class="gp-section"><summary>Display</summary>
    ${toggle('gpArrows', 'Arrows', false)}
    ${slider('gpTextFade', 'Text fade threshold', 0.3, 3, 0.1, 1)}
    ${slider('gpNodeSize', 'Node size', 0.4, 2.5, 0.1, 1)}
    ${slider('gpLineWidth', 'Link thickness', 0.3, 3, 0.1, 1)}
    ${toggle('gpAnimate', 'Animate', true)}
  </details>
  <details class="gp-section"><summary>Forces</summary>
    ${slider('gpCenter', 'Center force', 0, 3, 0.05, 1)}
    ${slider('gpRepel', 'Repel force', 0.1, 4, 0.05, 1)}
    ${slider('gpLink', 'Link force', 0.1, 3, 0.05, 1)}
    ${slider('gpLinkDistance', 'Link distance', 0.3, 3, 0.05, 1)}
  </details>
  <div class="gp-foot"><button type="button" id="gpReset">Reset to defaults</button><span class="muted">Drag a node to pin it · double-click to release · right-click to highlight · Ctrl+click opens in a new tab</span></div>
</aside>
<script${nonceAttr(nonce)}>window.WEBSIDIAN=window.MD2HTML={site:${scriptJson(vault.slug)},rel:${scriptJson(focus)},base:${scriptJson(vault.siteUrl())},embed:false,shell:${shell},graphPage:true};</script>${vaults.length > 1 ? `
<script src="${assets}/_static/site-switch.js?v=${LAYOUT_VERSION}" defer></script>` : ''}
<script src="${assets}/_static/graph.js?v=${LAYOUT_VERSION}" defer></script>
<script src="${assets}/_static/graph-page.js?v=${LAYOUT_VERSION}" defer></script>
</body>
</html>`;
}

// Explore view: a second, separate full-screen graph page (own canvas,
// own panel, own client script public/explore.js) that experiments with
// section bubbles, alternate layouts, colour/size modes and a path finder,
// without touching the existing graphDocument/graph-page.js pair above.
function exploreDocument({ vault, vaults, config = {}, focus = '', siteLang = 'en', nonce = '', shell = false, theme = '' }) {
  const assets = vault.basePath; const brand = vault.brand;
  const lang = String(siteLang || 'en'); const rtl = /^(ar|he|fa|ur)\b/i.test(lang);
  const focusNote = focus ? vault.notes.get(focus) : null;
  const title = focusNote ? `Explore · ${focusNote.title}` : 'Explore view';
  const slider = (id, label, min, max, step, val) => `<label class="gp-row"><span>${label}</span><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><output for="${id}">${val}</output></label>`;
  const toggle = (id, label, on) => `<label class="gp-row gp-toggle"><span>${label}</span><input type="checkbox" id="${id}"${on ? ' checked' : ''}><i></i></label>`;
  const select = (id, label, options, val) => `<label class="gp-row gp-select-row"><span>${label}</span><select id="${id}" class="gp-select">${options.map(o => `<option value="${o[0]}"${o[0] === val ? ' selected' : ''}>${o[1]}</option>`).join('')}</select></label>`;
  return `<!doctype html>
<html lang="${escapeHtml(lang)}" dir="${rtl ? 'rtl' : 'ltr'}" class="graph-doc${shell ? ' is-shell' : ''}"${themeAttr(theme)}${untrustedAttr(vault)}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · ${escapeHtml(brand.name || vault.title)}</title>
<meta name="robots" content="noindex">
<link rel="stylesheet" href="${assets}/_static/app.css?v=${LAYOUT_VERSION}">
${brandVars(brand)}${brand.css ? `<style>${brand.css}</style>` : ''}
${brand.favicon ? `<link rel="icon" href="${escapeHtml(brand.favicon)}">` : ''}
</head>
<body class="graph-body">
<header class="topbar graph-topbar">
  ${shell ? '' : `<a class="back-link" href="${focusNote ? vault.noteUrl(focus) : vault.siteUrl()}" title="Back">← ${escapeHtml(focusNote ? focusNote.title : (brand.name || vault.title))}</a>`}
  <span class="graph-title">${focusNote ? 'Explore · local' : 'Explore view'}</span>
  <span class="graph-stats muted" id="exploreStats"></span>
  <span class="topbar-spacer"></span>
  ${vaults.length > 1 ? `<select class="site-switch" data-suffix="_explore" aria-label="Site">${vaults.map(v => `<option value="${v.siteUrl()}"${v.slug === vault.slug ? ' selected' : ''}>${escapeHtml(v.title)}</option>`).join('')}</select>` : ''}
  <a class="theme-btn graph-nav-link" href="${withShell(vault.siteUrl() + '_graph' + (focus ? `?focus=${encodeURIComponent(focus)}` : ''), shell, theme)}" title="Classic graph view">Graph ◉</a>
  ${shell ? '' : `<button class="theme-btn" id="themeBtn" aria-label="Toggle theme">◐</button>`}
  <button class="theme-btn" id="exToggle" aria-label="Show or hide settings" title="Settings">⚙</button>
</header>
<canvas id="exploreCanvas" class="graph-canvas-full" data-focus="${escapeHtml(focus)}" data-site="${escapeHtml(vault.slug)}" aria-label="Explore graph of notes"></canvas>
<div class="graph-zoom"><button type="button" id="exzIn" title="Zoom in">+</button><button type="button" id="exzOut" title="Zoom out">−</button><button type="button" id="exzFit" title="Fit to view">⤢</button><button type="button" id="exzRelease" title="Release pinned nodes">⟲</button></div>
<div class="graph-hover muted" id="exploreHover"></div>
<div class="graph-caption" id="exCaption" hidden><div class="graph-caption-head"><strong id="exCaptionTitle"></strong><button type="button" id="exCaptionClose" aria-label="Clear highlight" title="Clear (Esc)">×</button></div><div class="muted" id="exCaptionNote"></div><div class="gp-path" id="exCaptionList"></div></div>
<aside class="graph-panel" id="explorePanel" aria-label="Explore settings">
  <details class="gp-section" open><summary>Filters</summary>
    <input id="exQuery" class="gp-input" type="search" placeholder="Search files… (path: tag: -exclude)" aria-label="Filter">
    ${toggle('exTags', 'Tags', false)}
    ${toggle('exOrphans', 'Orphans', true)}
    ${slider('exDepth', 'Radial depth', 1, 4, 1, 1)}
  </details>
  <details class="gp-section" open><summary>Colour &amp; size</summary>
    ${select('exColorBy', 'Colour by', [['folder', 'Folder'], ['lang', 'Language'], ['status', 'Status'], ['updated', 'Recency']], 'folder')}
    ${select('exSizeBy', 'Size by', [['links', 'Links'], ['in', 'Incoming'], ['out', 'Outgoing'], ['equal', 'Equal']], 'links')}
    <div class="gp-legend" id="exLegend"></div>
  </details>
  <details class="gp-section" open><summary>Layout &amp; sections</summary>
    ${select('exLayout', 'Layout', [['cluster', 'Cluster'], ['radial', 'Radial'], ['force', 'Force']], 'cluster')}
    ${toggle('exBubbles', 'Section bubbles', true)}
    <div class="gp-btnrow"><button type="button" id="exCollapseAll">Collapse all</button><button type="button" id="exExpandAll">Expand all</button></div>
  </details>
  <details class="gp-section"><summary>Display</summary>
    ${slider('exTextFade', 'Text fade threshold', 0.3, 3, 0.1, 1)}
    ${slider('exNodeSize', 'Node size', 0.4, 2.5, 0.1, 1)}
    ${slider('exLineWidth', 'Link thickness', 0.3, 3, 0.1, 1)}
    ${toggle('exAnimate', 'Animate', true)}
  </details>
  <details class="gp-section"><summary>Path finder</summary>
    <input id="exPathFrom" class="gp-input" type="text" list="exNoteList" placeholder="From note…">
    <input id="exPathTo" class="gp-input" type="text" list="exNoteList" placeholder="To note…">
    <datalist id="exNoteList"></datalist>
    <div class="gp-btnrow"><button type="button" id="exPathGo">Find path</button><button type="button" id="exPathClear">Clear</button></div>
    <div class="gp-path" id="exPathResult"></div>
  </details>
  <details class="gp-section"><summary>Reach</summary>
    <input id="exReachFrom" class="gp-input" type="text" list="exNoteList" placeholder="From note…">
    ${select('exReachDir', 'Direction', [['up', 'Upstream — what links here'], ['down', 'Downstream — what it links to'], ['both', 'Both']], 'up')}
    ${select('exReachDepth', 'Hops', [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['0', 'Any']], '0')}
    <div class="gp-btnrow"><button type="button" id="exReachGo">Show reach</button><button type="button" id="exReachClear">Clear</button></div>
    <div class="gp-path" id="exReachResult"></div>
  </details>
  <details class="gp-section" open><summary>Views</summary>
    <div class="gp-views" id="exViews"></div>
  </details>
  <div class="gp-foot"><button type="button" id="exReset">Reset to defaults</button><span class="muted">Drag to pin · double-click to release · right-click to highlight · Alt+click a node to set the radial centre · <kbd>R</kbd> over a node shows its reach · click a bubble to expand it</span></div>
</aside>
<script${nonceAttr(nonce)}>window.WEBSIDIAN=window.MD2HTML={site:${scriptJson(vault.slug)},rel:${scriptJson(focus)},base:${scriptJson(vault.siteUrl())},embed:false,shell:${shell},graphPage:true};</script>${vaults.length > 1 ? `
<script src="${assets}/_static/site-switch.js?v=${LAYOUT_VERSION}" defer></script>` : ''}
<script src="${assets}/_static/graph.js?v=${LAYOUT_VERSION}" defer></script>
<script src="${assets}/_static/explore.js?v=${LAYOUT_VERSION}" defer></script>
</body>
</html>`;
}

function scripts(vault, rel, mode, assets, body, nonce, siteSwitch) {
  const embed = mode === 'embed';
  const math = /class="math /.test(body) ? `<script src="${assets}/_vendor/katex/katex.min.js" defer></script>\n` : '';
  const graph = /data-graph=/.test(body) || (!embed && rel && vault.notes.has(rel)) ? `<script src="${assets}/_static/graph.js?v=${LAYOUT_VERSION}" defer></script>\n` : '';
  // The Excalidraw viewer loads its (large) library itself, and only on pages that have a drawing.
  const drawings = /class="excalidraw-view/.test(body) ? `<script src="${assets}/_static/excalidraw-view.js?v=${LAYOUT_VERSION}" defer></script>\n` : '';
  return `<script${nonceAttr(nonce)}>window.WEBSIDIAN=window.MD2HTML={site:${scriptJson(vault.slug)},rel:${scriptJson(rel)},base:${scriptJson(vault.siteUrl())},assets:${scriptJson(assets)},embed:${embed},shell:${mode === 'shell'}};</script>
${graph}${drawings}
<script src="${assets}/_vendor/mermaid/mermaid.min.js" defer></script>
<script src="${assets}/_vendor/hljs/highlight.min.js" defer></script>
${math}<script src="${assets}/_static/app.js?v=${LAYOUT_VERSION}" defer></script>${siteSwitch ? `
<script src="${assets}/_static/site-switch.js?v=${LAYOUT_VERSION}" defer></script>` : ''}`;
}

const cssClasses = data => (Array.isArray(data.cssclasses) ? data.cssclasses : String(data.cssclasses || data.cssclass || '').split(/\s+/)).filter(Boolean).map(c => escapeHtml(String(c))).join(' ');

// editUrl: set only for requests carrying a valid editor session (see editor.js); adds the Edit button.
// detected: { dir, lang } from the note's own letters (render.js detectDirection). It only ever turns a page
// right-to-left: a `lang:` in the frontmatter always wins, and a site whose `lang` is already RTL stays so.
function page({ vault, vaults, config = {}, rel, title, body, data = {}, headings = [], siteLang = 'en', detected = null, status = 200, embed = false, shell = false, theme = '', chrome = '', editUrl = '', nonce = '' }) {
  const mode = embed ? 'embed' : shell ? 'shell' : 'full';
  const q = modeQuery(mode, theme, chrome);
  const autoRtl = !data.lang && !!detected && detected.dir === 'rtl';
  const lang = String(data.lang || (autoRtl ? detected.lang : '') || siteLang || 'en');
  const rtl = autoRtl || /^(ar|he|fa|ur)\b/i.test(lang);
  const assets = vault.basePath;
  const brand = vault.brand;
  const bodyHasH1 = /<h1\b/i.test(body);
  const extra = cssClasses(data);
  const article = `<article class="note markdown-body${extra ? ' ' + extra : ''}" data-status="${status}">
      ${bodyHasH1 ? '' : `<h1>${escapeHtml(title)}</h1>`}
      ${metaRow(data)}
      ${body}
    </article>
    ${footer(vault, rel, q)}`;

  if (embed) {
    return `<!doctype html>
<html lang="${escapeHtml(lang)}" dir="${rtl ? 'rtl' : 'ltr'}" class="is-embed${extra ? ' ' + extra : ''}"${untrustedAttr(vault)}>
<head>
${head({ vault, config, rel, title, data, body, assets, nonce })}
</head>
<body class="embed">
<main class="main embed-main">
${langSwitch(vault, rel, data, q)}
${article}
</main>
${scripts(vault, rel, 'embed', assets, body, nonce, false)}
</body>
</html>`;
  }

  // shell: the host application draws the application chrome (its own sidebar, theme and title bar);
  // Websidian keeps only what is about *this vault* — the note tree, search, the reading view, the
  // table of contents, backlinks and the local graph.
  // `chrome` lets a host that has its own search and title bar drop Websidian's topbar ('tree'), or the
  // note tree as well ('none', a reading pane); the table of contents, backlinks and local graph stay.
  if (shell) {
    const bar = chrome !== 'tree' && chrome !== 'none';
    const tree = chrome !== 'none';
    const lang2 = bar ? '' : langSwitch(vault, rel, data, q);
    return `<!doctype html>
<html lang="${escapeHtml(lang)}" dir="${rtl ? 'rtl' : 'ltr'}" class="is-shell${bar ? '' : ' shell-no-bar'}${tree ? '' : ' shell-no-tree'}${extra ? ' ' + extra : ''}"${themeAttr(theme)}${untrustedAttr(vault)}>
<head>
${head({ vault, config, rel, title, data, body, assets, nonce })}
</head>
<body class="shell-host">
${bar ? `<header class="topbar shell-topbar">
  <button class="menu-btn" id="menuBtn" aria-label="Menu">☰</button>
  <div class="crumbs shell-crumbs">${breadcrumbs(vault, rel, q)}</div>
  <div class="search" id="search"><input id="searchInput" type="search" placeholder="Search…" autocomplete="off" aria-label="Search"><div class="search-results" id="searchResults" hidden></div></div>
  ${langSwitch(vault, rel, data, q)}
  <a class="graph-btn" href="${withShell(vault.siteUrl() + '_graph' + (rel && vault.notes.has(rel) ? '?focus=' + encodeURIComponent(rel) : ''), true, theme)}" aria-label="Graph view" title="Graph view">◉</a>
</header>` : ''}
<div class="shell">
  ${tree ? `<aside class="sidebar" id="sidebar"><nav class="nav" aria-label="Documents">${menu(vault, rel, q)}</nav></aside>` : ''}
  <main class="main">
    ${lang2}
    ${article}
  </main>
  <aside class="tocbar">${toc(headings)}${localGraph(vault, rel)}</aside>
</div>
${scripts(vault, rel, 'shell', assets, body, nonce, false)}
</body>
</html>`;
  }

  const siteSwitch = vaults.length > 1
    ? `<select class="site-switch" aria-label="Site">${vaults.map(v => `<option value="${v.siteUrl()}"${v.slug === vault.slug ? ' selected' : ''}>${escapeHtml(v.title)}</option>`).join('')}</select>`
    : '';
  const logo = brand.logo ? `<img class="brand-logo" src="${escapeHtml(brand.logo)}" alt="">` : '';
  const backLink = brand.backLink && brand.backLink.url ? `<a class="back-link" href="${escapeHtml(brand.backLink.url)}">${escapeHtml(brand.backLink.label || '← Back')}</a>` : '';
  return `<!doctype html>
<html lang="${escapeHtml(lang)}" dir="${rtl ? 'rtl' : 'ltr'}"${extra ? ` class="${extra}"` : ''}${untrustedAttr(vault)}>
<head>
${head({ vault, config, rel, title, data, body, assets, nonce })}
</head>
<body>
<header class="topbar">
  <button class="menu-btn" id="menuBtn" aria-label="Menu">☰</button>
  <a class="brand" href="${brand.homeUrl ? escapeHtml(brand.homeUrl) : vault.siteUrl()}">${logo}${escapeHtml(brand.name || vault.title)}</a>
  ${backLink}
  ${siteSwitch}
  <div class="search" id="search"><input id="searchInput" type="search" placeholder="Search…" autocomplete="off" aria-label="Search"><div class="search-results" id="searchResults" hidden></div></div>
  ${langSwitch(vault, rel, data, q)}
  ${editUrl ? `<a class="edit-btn" href="${escapeHtml(editUrl)}" title="Edit this note">✎ Edit</a>` : ''}
  <a class="graph-btn" href="${vault.siteUrl()}_graph${rel && vault.notes.has(rel) ? '?focus=' + encodeURIComponent(rel) : ''}" aria-label="Graph view" title="Graph view">◉</a>
  <button class="print-btn" id="printBtn" aria-label="Print or save as PDF" title="Print / PDF">⎙</button>
  ${shell ? '' : `<button class="theme-btn" id="themeBtn" aria-label="Toggle theme">◐</button>`}
</header>
<div class="shell">
  <aside class="sidebar" id="sidebar"><nav class="nav" aria-label="Documents">${menu(vault, rel, q)}</nav></aside>
  <main class="main">
    <div class="crumbs">${breadcrumbs(vault, rel, q)}</div>
    ${article}
    ${brand.footer ? `<div class="site-footer">${brand.footer}</div>` : ''}
  </main>
  <aside class="tocbar">${toc(headings)}${localGraph(vault, rel)}</aside>
</div>
${scripts(vault, rel, 'full', assets, body, nonce, vaults.length > 1)}
</body>
</html>`;
}

function sitesIndex(vaults, basePath = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Documentation</title><link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#7c3aed"/><text x="16" y="23" font-family="system-ui,sans-serif" font-size="20" font-weight="700" fill="#fff" text-anchor="middle">W</text></svg>')}"><link rel="stylesheet" href="${basePath}/_static/app.css?v=${LAYOUT_VERSION}"></head>
<body><main class="main sites"><h1>Documentation</h1><ul class="site-list">${vaults.map(v => `<li><a href="${v.siteUrl()}">${escapeHtml(v.title)}</a><span class="muted">${require('./access').viewFor(v).visibleNotesSorted().length} pages${v.auth ? ' · restricted' : ''}</span></li>`).join('')}</ul></main></body></html>`;
}

module.exports = { menuPart, modeQuery, faviconTag, page, sitesIndex, graphDocument, exploreDocument, LAYOUT_VERSION, langName };
