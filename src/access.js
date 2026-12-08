'use strict';
// Per-reader access inside one site (`access` on a site): the page that embeds the vault decides who the
// reader is, and Websidian shows that reader only what the rules allow.
//
//   "access": {
//     "secret": "<random, >= 32 chars>",            the host server proves itself with it
//     "allowFrom": ["127.0.0.1", "::1"],            where the host server connects from
//     "rules": [
//       { "path": "{company}/Members",  "allow": ["signed-in"] },
//       { "path": "{company}/Private",  "allow": ["company:{company}", "staff"] }
//     ]
//   }
//
// - A rule covers its folder (or file) and everything below it, attachments included. `*` is one path
//   segment, `**` any number, `{name}` one segment whose value can be used in `allow`.
// - A path covered by several rules must satisfy all of them. A path no rule covers is public.
// - Names are compared without case and Unicode-form differences, so `members/` cannot slip past `Members`.
// - `access:` in a note's frontmatter (a group or a list) can only narrow: the rules still apply.
// - `public` and `signed-in` are built in; every other group comes from the host.
//
// How it is enforced: every file's rules are worked out once, when the file is read, as the conditions a reader
// must meet (`entry.needs`; null = everybody). What has none forms the public view. Each distinct set of groups
// gets a view of its own: a layer over the public view with the few files this reader sees in addition, found
// by group, not by going through the vault. This works because more groups can only show more, never less.
// Everything that reads the vault (pages, links, embeds, search, graph, bases, sitemap) works on a view, so a
// file that is not allowed does not exist there. Identity never reaches the editor: a reader is not an editor.

const crypto = require('crypto');
const { safeEqual } = require('./auth');

const SECRET_HEADER = 'x-websidian-viewer-secret';
const VIEWER_HEADER = 'x-websidian-viewer';
const MIN_SECRET = 32;
const MAX_VIEWS = 1000;     // distinct group sets kept per site; each holds only what it adds to the public view
const SIGNED = '\u0000signed-in';   // the built-in group in `needs`, apart from a folder or host group of that name
const MAX_GROUPS = 100;
const RESERVED = new Set(['public', 'signed-in']);

// Normalised again after lower-casing (that can leave separate accents), and the two Greek small sigmas are one.
const norm = s => String(s).normalize('NFC').trim().toLowerCase().normalize('NFC').replace(/ς/g, 'σ');

// Validated settings. Throws on anything malformed: a typo in a rule must stop the server, not open a folder.
function resolveAccess(raw, slug = '') {
  if (raw === undefined || raw === null || raw === false) return null;
  const fail = msg => { throw new Error(`site "${slug}": access: ${msg}`); };
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('must be an object');
  for (const k of Object.keys(raw)) if (!['secret', 'allowFrom', 'rules'].includes(k)) fail(`unknown key "${k}"`);
  if (!Array.isArray(raw.rules)) fail('"rules" must be a list');
  if (raw.secret !== undefined && (typeof raw.secret !== 'string' || raw.secret.length < MIN_SECRET)) fail(`"secret" must be at least ${MIN_SECRET} characters`);
  if (raw.allowFrom !== undefined && (!Array.isArray(raw.allowFrom) || !raw.allowFrom.length)) fail('"allowFrom" must be a list of addresses');
  const rules = raw.rules.map((r, i) => {
    const where = `rule ${i + 1}`;
    if (!r || typeof r !== 'object' || typeof r.path !== 'string') fail(`${where}: "path" is required`);
    for (const k of Object.keys(r)) if (!['path', 'allow'].includes(k)) fail(`${where}: unknown key "${k}"`);
    if (!Array.isArray(r.allow) || r.allow.some(a => typeof a !== 'string' || !a.trim())) fail(`${where}: "allow" must be a list of groups (an empty list allows nobody)`);
    const segs = r.path.replace(/\\/g, '/').split('/').map(norm).filter(Boolean);
    if (!segs.length) fail(`${where}: "path" is empty (use "**" for the whole site)`);
    const names = new Set();
    for (const s of segs) {
      if (s === '..' || s === '.') fail(`${where}: "${s}" is not allowed in a path`);
      const cap = s.match(/^\{([a-z0-9_-]+)\}$/);
      if (cap) names.add(cap[1]);
      else if (s !== '*' && s !== '**' && /[*{}]/.test(s)) fail(`${where}: "*", "**" and "{name}" must be a whole path segment, not part of "${s}"`);
    }
    const allow = r.allow.map(norm);
    for (const a of allow) for (const m of a.matchAll(/\{([^}]*)\}/g)) if (!names.has(m[1])) fail(`${where}: "{${m[1]}}" is used in "allow" but not in "path"`);
    return { segs, allow };
  });
  return { secret: raw.secret || null, allowFrom: raw.allowFrom ? raw.allowFrom.map(String) : ['127.0.0.1', '::1'], rules };
}

// Every way a rule's path covers `parts` (the file itself or any folder above it): a list of captures.
function matches(segs, parts) {
  const out = [];
  (function walk(si, pi, caps) {
    if (si === segs.length) { out.push(caps); return; }       // the rest of the path is below the rule's folder
    const s = segs[si];
    if (s === '**') { for (let k = pi; k <= parts.length; k++) walk(si + 1, k, caps); return; }
    if (pi >= parts.length) return;
    const part = parts[pi];
    const cap = s.match(/^\{([a-z0-9_-]+)\}$/);
    if (cap) { if (caps[cap[1]] === undefined || caps[cap[1]] === part) walk(si + 1, pi + 1, Object.assign(Object.create(null), caps, { [cap[1]]: part })); return; }
    // A rule may name a note with or without its extension.
    if (s === '*' || s === part || (pi === parts.length - 1 && s === part.replace(/\.[^.]+$/, ''))) walk(si + 1, pi + 1, caps);
  })(0, 0, Object.create(null));   // no inherited names: "{constructor}" is a capture like any other
  return out;
}

const ANON = Object.freeze({ user: null, groups: Object.freeze([]), ip: null });

// The conditions for reading a file: a list of lists of groups, where each list needs one of its groups.
// Null: no condition. A list without groups: nobody.
function needsOf(access, rel, noteGroups = null) {
  const parts = rel.split('/').map(norm), needs = [];
  const want = groups => { if (groups && !needs.some(n => n.length === groups.length && n.every((g, i) => g === groups[i]))) needs.push(groups); };
  // `public` and `signed-in` are built in only as written in the rule: a folder called "Public" is just a name.
  const named = list => (list.includes('public') ? null : list.map(g => (g === 'signed-in' ? SIGNED : g)));
  for (const rule of access.rules) {
    if (rule.allow.includes('public')) continue;
    for (const caps of matches(rule.segs, parts)) {
      want(rule.allow.map(a => (a.includes('{') ? a.replace(/\{([^}]*)\}/g, (m, k) => caps[k]) : a === 'signed-in' ? SIGNED : a)));
    }
  }
  if (noteGroups) want(named(noteGroups));
  return needs.length ? needs : null;
}
function meets(needs, viewer) {
  return !needs || needs.every(groups => groups.some(g => (g === SIGNED ? viewer.user !== null : viewer.groups.includes(g))));
}
const pathAllowed = (access, rel, viewer) => meets(needsOf(access, rel), viewer);

// What a note's frontmatter asks for: null (nothing) or the list of groups. A value that cannot be understood,
// or an `access:` line in frontmatter that does not parse, allows nobody rather than everybody.
function noteAccess(data, text) {
  const keys = Object.keys(data || {}).filter(k => norm(k) === 'access');
  if (keys.length > 1) return [];                        // "access" and "Access": which one was meant?
  if (!keys.length) {
    if (Object.keys(data || {}).length) return null;     // frontmatter that was read, without the key
    const src = String(text || '').replace(/\r/g, '').trimStart();   // trimStart also drops a byte order mark
    const open = /^---[ \t]*\n/.exec(src);
    if (!open) return null;
    const rest = src.slice(open[0].length);
    const end = /^(?:---|\.\.\.)[ \t]*$/m.exec(rest);
    // Closed, not empty, and still nothing was read: broken YAML, or not a set of keys.
    if (end) return rest.slice(0, end.index).split('\n').some(l => l.trim() && !l.trim().startsWith('#')) ? [] : null;
    // Never closed: most likely a line drawn across the page, unless something in it looks like the key.
    return /^[ \t]*(?:[-{][ \t]*)?["']?access["']?[ \t]*:/im.test(rest) ? [] : null;
  }
  const v = data[keys[0]];
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : null;
  if (!list || list.some(x => typeof x !== 'string')) return [];
  return list.map(norm).filter(Boolean);
}

// The reader the host vouches for, or ANON. Express-style request in, never throws.
function viewerOf(access, req, { trustProxy = false, log = () => {} } = {}) {
  const secret = req.headers[SECRET_HEADER];
  if (secret === undefined) return ANON;
  const { ipAllowed } = require('./editor');
  const ip = trustProxy ? req.ip : (req.socket && req.socket.remoteAddress);
  const ipOk = ipAllowed(ip, access.allowFrom);
  if (!access.secret || !ipOk || typeof secret !== 'string' || !safeEqual(secret, access.secret)) {
    log('viewer-denied', { ip: ip || '?', reason: !access.secret ? 'no secret configured' : !ipOk ? 'address' : 'secret' });
    return ANON;
  }
  try {
    const j = JSON.parse(Buffer.from(String(req.headers[VIEWER_HEADER] || ''), 'base64url').toString('utf8'));
    const user = typeof j.user === 'string' && j.user.trim() ? j.user.trim().slice(0, 200) : null;
    // Groups without a user would be an anonymous reader with rights: refuse the combination.
    const groups = user && Array.isArray(j.groups)
      ? [...new Set(j.groups.filter(g => typeof g === 'string').map(norm).filter(g => g && !RESERVED.has(g)))].sort().slice(0, MAX_GROUPS) : [];
    return { user, groups, ip: typeof j.ip === 'string' ? j.ip.slice(0, 64) : null };
  } catch { return ANON; }
}

// A view is the vault with its own index. Everything derived from the index must be the view's own: a value
// found on the vault behind it would come from files this reader may not see.
function makeView(vault, viewer, key, under) {
  const view = Object.create(vault);
  view._startIndex(under);
  view.viewer = viewer;
  view.cacheKey = `${vault.slug}~${key}`;
  view._viewsCache = null;      // graph.js
  view._accessViews = null;
  view.restricted = null; view.dirs = null;
  // Keeping up to date belongs to the vault; on the view it would undo the filter.
  view.scan = async (...a) => { await vault.scan(...a); return view; };
  view.update = (...a) => vault.update(...a);
  view.watch = () => {};
  // Frontmatter may be newer than the last update: the renderer checks the text it just read.
  view.mayGroups = (rel, groups) => meets(needsOf(vault.access, rel, groups), viewer);
  view.mayRead = (rel, text, data) => view.mayGroups(rel, noteAccess(data, text));
  return view;
}
const keyOf = viewer => crypto.createHash('sha256').update(JSON.stringify([viewer.user !== null, viewer.groups])).digest('hex').slice(0, 24);

// What everybody may see. Made once; from then on the vault changes it together with itself (vault.js _commit).
function publicView(vault) {
  if (!vault._public) {
    const view = makeView(vault, ANON, keyOf(ANON), null);
    const all = [];
    for (const [rel, next] of vault.notes) if (!next.needs) all.push({ rel, isNote: true, next });
    for (const [rel, next] of vault.files) if (!next.needs) all.push({ rel, isNote: false, next });
    view._apply(all);
    vault._public = view;
  }
  return vault._public;
}

// The vault as this reader may see it. A reader's layer is made again after a change that other pages can
// show, which costs what it adds to the public view.
function viewFor(vault, viewer = ANON) {
  if (!vault.access) return vault;
  viewer = viewer || ANON;
  const shared = publicView(vault);
  if (viewer.user === null) return shared;
  const key = keyOf(viewer);
  const views = vault._accessViews || (vault._accessViews = new Map());
  const hit = views.get(key);
  if (hit && hit.builtFrom === vault.indexGen) { views.delete(key); views.set(key, hit); return hit; }

  const view = makeView(vault, viewer, key, shared);
  view.builtFrom = vault.indexGen;
  const more = new Map();
  for (const group of [SIGNED, ...viewer.groups]) {
    for (const [rel, isNote] of vault.restricted.get(group) || []) {
      const next = (isNote ? vault.notes : vault.files).get(rel);
      if (next && next.needs && !more.has(rel) && meets(next.needs, viewer)) more.set(rel, { rel, isNote, next });
    }
  }
  view._apply([...more.values()]);

  views.delete(key); views.set(key, view);
  while (views.size > MAX_VIEWS) views.delete(views.keys().next().value);
  return view;
}

// The vault behind a view (or the vault itself).
const baseOf = vault => (vault.viewer ? Object.getPrototypeOf(vault) : vault);

module.exports = { baseOf, needsOf, meets, publicView, MAX_VIEWS, resolveAccess, viewerOf, viewFor, noteAccess, pathAllowed, ANON, SECRET_HEADER, VIEWER_HEADER };
