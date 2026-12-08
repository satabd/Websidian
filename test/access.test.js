'use strict';
// Per-reader access (src/access.js), the host's gateway and server-filled parts (integrations/ssr), and the
// cleaning of server-rendered HTML (src/htmlsafe.js). The scenario is a company directory: two companies,
// each with public, members-only and private folders.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { makeVault } = require('./helpers');
const { resolveAccess, pathAllowed, noteAccess, ANON, SECRET_HEADER, VIEWER_HEADER } = require('../src/access');
const { cleanHtml } = require('../src/htmlsafe');
const ssr = require('../integrations/ssr/websidian-ssr.cjs');

const PORT = 26400 + Math.floor(Math.random() * 600);
const HOST_PORT = PORT + 600;
const SECRET = 'test-viewer-secret-0123456789-abcdefgh';
const up = p => `http://127.0.0.1:${PORT}${p}`;
const PUB = `http://127.0.0.1:${HOST_PORT}`;

const FILES = {
  'Companies.md': '# Companies\n\nSee [[Acme]] and [[Beta]]. ![[Bids]]\n',
  'Acme/Acme.md': '---\nschema: Organization\ntags: [iso, "a<b"]\ndescription: Acme builds $& things\nphone: "+964 770 000 0001"\nwebsite: https://acme.example\nlogo: "[[logo.svg]]"\nbrochure: x\n---\nAcme profile. ![[logo.svg]] [[Bids|our offers]]\n',
  'Acme/Services.md': '# Services\n\nACMESERVICES\n\n## Lifting\nCranes here\n\n## Other\nrest\n',
  'Acme/Projects/Alpha.md': '---\nyear: 2021\nclient: "<img src=x onerror=alert(1)>"\nwebsite: "java\\tscript:alert(1)"\n---\nAlpha text\n',
  'Acme/Projects/Gamma.md': '---\nyear: 2024\n---\nGamma text\n',
  'Acme/Photos/01 Site work.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  'Acme/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'Acme/Members/Rates.md': 'MEMBERRATES links to [[Acme]]\n',
  'Acme/Private/Bids.md': '---\ntags: [secretbid]\n---\nACMEBIDSECRET links to [[Acme]]\n',
  'Acme/Private/contract.pdf': '%PDF-1.4 contract',
  'Acme/notes.html': '<script>alert(1)</script>',
  'Acme/Staff note.md': '---\naccess: staff\n---\nSTAFFONLYTEXT\n',
  'Acme/Broken.md': '---\naccess: staff\n  bad: [yaml\n---\nBROKENYAMLTEXT\n',
  'Beta/Beta.md': 'Beta profile\n',
  'Beta/private/Plan.md': 'BETAPLANSECRET\n',       // lower-case folder: the rule must still hold
  'All.base': 'views:\n  - type: table\n    name: All\n    order: [file.name]\n',
};

let tmp, proc, host, wsd;
const USERS = { acme: { user: 'a1', groups: ['company:acme'] }, beta: { user: 'b1', groups: ['company:beta'] }, staff: { user: 's1', groups: ['staff'] }, plain: { user: 'p1', groups: [] } };
const ident = (u, secret = SECRET) => ({ [SECRET_HEADER]: secret, [VIEWER_HEADER]: Buffer.from(JSON.stringify(u)).toString('base64url') });

const TEMPLATE = `<!doctype html><html><head><title>Host</title></head><body>
<websidian-vault id="co" src="/_vault/profiles/" routing="path" route-base="/companies/" set-title="{title} · Host"></websidian-vault>
<websidian-field for="co" name="phone" as="link"></websidian-field>
<websidian-field id="logo" for="co" name="logo" as="img"></websidian-field>
<websidian-field id="tags" for="co" name="tags" as="tags"></websidian-field>
<websidian-note id="svc" for="co" path="./Services" optional hide-title></websidian-note>
<websidian-note id="lift" for="co" path="./Services" section="Lifting"></websidian-note>
<websidian-list id="projects" for="co" folder="./Projects/" sort="-year" limit="5"><template><h3>{title}</h3><p data-wsd-if="client">{client}</p><a href={website} style="x:{title}" onclick="go('{title}')">{year}</a></template></websidian-list>
<websidian-files id="photos" for="co" folder="./Photos/" captions></websidian-files>
<websidian-files id="docs" for="co" folder="./Private/" empty="Nothing to show"></websidian-files>
</body></html>`;

before(async () => {
  tmp = makeVault(FILES);
  const cfg = path.join(tmp.root, '.cfg.json');
  const rules = [
    { path: '{company}/Members', allow: ['signed-in'] },
    { path: '{company}/Private', allow: ['company:{company}', 'staff'] },
  ];
  fs.writeFileSync(cfg, JSON.stringify({
    port: PORT, host: '127.0.0.1', cacheDir: './.cache', warm: true, log: false, rateLimit: { search: 1000 },
    edit: { users: { ed: 'pw' }, allowFrom: ['127.0.0.1', '::1'] },
    sites: [
      { slug: 'profiles', root: '.', home: 'Companies', untrusted: true, access: { secret: SECRET, rules },
        embed: { publicBase: PUB + '/companies/', files: true, fields: ['phone', 'website', 'logo', 'year', 'client'] } },
      { slug: 'locked', root: '.', home: 'Companies', auth: { users: { me: 'pw' } }, access: { secret: SECRET, rules }, embed: {} },
      { slug: 'raw', root: '.', home: 'Companies', embed: { publicBase: 'https://h.example/raw/' } },
    ],
  }));
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, WEBSIDIAN_CONFIG: cfg }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', d => { out += d; if (out.includes('listening')) resolve(); });
    proc.stderr.on('data', d => { out += d; });
    proc.on('exit', code => reject(new Error('server exited ' + code + '\n' + out)));
    setTimeout(() => reject(new Error('server did not start\n' + out)), 10000);
  });
  // The host site: its own sign-in is a cookie, like any web application.
  const viewer = req => {
    const m = /(?:^|;\s*)me=(\w+)/.exec(req.headers.cookie || '');
    if (!m) return null;
    if (m[1] === 'banned') return false;
    if (m[1] === 'crash') throw new Error('session store down');
    return USERS[m[1]] || null;
  };
  wsd = ssr.connect({ server: up('/'), site: 'profiles', secret: SECRET, base: '/companies/', viewer, ttl: 60000 });
  const pages = wsd.pages({ template: TEMPLATE });
  host = http.createServer((req, res) => wsd.gateway(req, res, () => pages(req, res, () => { res.statusCode = 404; res.end('host 404'); })));
  await new Promise(r => host.listen(HOST_PORT, '127.0.0.1', r));
});
after(() => { if (proc) proc.kill(); if (host) host.close(); if (tmp) tmp.rm(); });

const get = (p, user, opts = {}) => fetch(PUB + p, { redirect: 'manual', ...opts, headers: { ...(user ? { cookie: 'me=' + user } : {}), ...(opts.headers || {}) } });
const SECRETS = /ACMEBIDSECRET|BETAPLANSECRET|STAFFONLYTEXT|BROKENYAMLTEXT|MEMBERRATES|Private\/|private\/|Bids|contract\.pdf/;

test('rules: captures, wildcards, case, several rules at once, notes named without .md', () => {
  const a = resolveAccess({ rules: [{ path: '{c}/Private', allow: ['company:{c}'] }, { path: '**/Deep', allow: ['x'] }, { path: 'Team/Plan', allow: [] }, { path: 'A/*/Z', allow: ['z'] }, { path: '**/Draft/Deep', allow: ['y'] }] });
  const v = (...groups) => ({ user: 'u', groups });
  assert.equal(pathAllowed(a, 'acme/Private/x.md', v('company:acme')), true);
  assert.equal(pathAllowed(a, 'ACME/PRIVATE/sub/x.png', v('company:acme')), true);
  assert.equal(pathAllowed(a, 'ACME/private/x.md', v('company:beta')), false);
  assert.equal(pathAllowed(a, 'acme/private', ANON), false);
  assert.equal(pathAllowed(a, 'acme/Private notes/x.md', ANON), true, 'a longer name is another folder');
  assert.equal(pathAllowed(a, 'p/q/deep/x.md', v('y')), false);
  assert.equal(pathAllowed(a, 'p/draft/deep/x.md', v('x')), false, 'every rule that covers a path must hold');
  assert.equal(pathAllowed(a, 'p/draft/deep/x.md', v('x', 'y')), true);
  assert.equal(pathAllowed(a, 'Team/Plan.md', v('x')), false);
  assert.equal(pathAllowed(a, 'A/b/Z/n.md', ANON), false);
  assert.equal(pathAllowed(a, 'A/b/n.md', ANON), true);
});

test('rules: names like "constructor" capture, folder names are not built-in groups, Greek and combined letters fold', () => {
  for (const name of ['constructor', '__proto__', 'tostring']) {
    const r = resolveAccess({ rules: [{ path: `{${name}}/Private`, allow: [`company:{${name}}`] }] });
    assert.equal(pathAllowed(r, 'acme/Private/x.md', ANON), false, name);
    assert.equal(pathAllowed(r, 'acme/Private/x.md', { user: 'u', groups: ['company:acme'] }), true, name);
    assert.equal(pathAllowed(r, 'acme/Private/x.md', { user: 'u', groups: ['company:beta'] }), false, name);
  }
  const g = resolveAccess({ rules: [{ path: '{g}', allow: ['{g}'] }] });
  assert.equal(pathAllowed(g, 'Public/x.md', ANON), false);
  assert.equal(pathAllowed(g, 'Signed-In/x.md', { user: 'u', groups: [] }), false);
  for (const [rule, folder] of [['ΟΔΟΣ', 'οδοσ'], ['οδος', 'ΟΔΟΣ'], ['ǰ', 'J\u030C'], ['É', 'e\u0301']]) assert.equal(pathAllowed(resolveAccess({ rules: [{ path: rule, allow: [] }] }), folder + '/x.md', ANON), false, rule + ' / ' + folder);
});

test('frontmatter that cannot be read hides the note, however the access line is written', () => {
  const { parseFrontmatter } = require('../src/vault');
  const of = t => noteAccess(parseFrontmatter(t).data, t);
  for (const t of ['---\ntitle: x\n access: staff\n---\nx', '---\ntitle: Plan: phase 2\n\taccess: staff\n---\nx', '---\n' + '# c\n'.repeat(1500) + 'a: b: c\naccess: staff\n---\nx', '---\n{title: a: b, access: staff}\n---\nx',
    '---\n- access: staff\n---\nx', '--- \n access: staff\n---\nx', '---\naccess: public\nAccess: staff\n---\nx', '---\r\na: b: c\r\naccess: staff\r\n---\r\nx', '---\n  - access : staff\nno end']) assert.deepEqual(of(t), [], JSON.stringify(t.slice(0, 60)));
  for (const t of ['---\n---\nx', '---\n# only a comment\n---\nx', '# Title\n\n---\n\naccess: x\n\n---\n', '---\ntitle: x\n---\naccess: staff', 'text']) assert.equal(of(t), null, JSON.stringify(t));
});

test('a view holds nothing of the vault behind it: graph memo, a rescan, and changes after a scan', async () => {
  const { Vault } = require('../src/vault');
  const { viewFor } = require('../src/access');
  const { buildGraph } = require('../src/graph');
  const t = makeVault(FILES);
  try {
    const vault = new Vault({ slug: 's', root: t.root, access: { rules: [{ path: '{company}/Private', allow: ['company:{company}'] }, { path: '{company}/Members', allow: ['signed-in'] }] } });
    await vault.scan();
    vault.getTree(); buildGraph(vault);               // fill everything the vault remembers
    const view = viewFor(vault);
    assert.doesNotMatch(JSON.stringify(buildGraph(view)), /Bids|Plan|Rates/);
    assert.doesNotMatch(JSON.stringify(view.getTree()), /Bids|Plan|Rates/);
    await view.scan();                                 // the server rescans when a note has just gone
    assert.equal(view.notes.has('Acme/Private/Bids.md'), false);
    assert.equal(view.files.has('Acme/Private/contract.pdf'), false);
    assert.equal(vault.notes.has('Acme/Private/Bids.md'), true);
    const acme = viewFor(vault, { user: 'a', groups: ['company:acme'] });
    assert.equal(acme.notes.has('Acme/Private/Bids.md'), true);
    assert.equal(acme, viewFor(vault, { user: 'someone else', groups: ['company:acme'] }), 'one view per set of groups');
    fs.mkdirSync(path.join(t.root, 'Gamma', 'PRIVATE'), { recursive: true });
    fs.writeFileSync(path.join(t.root, 'Gamma', 'PRIVATE', 'New.md'), 'x');
    await vault.scan();
    assert.equal(viewFor(vault).notes.has('Gamma/PRIVATE/New.md'), false, 'a copied folder is covered as soon as it is seen');
    assert.equal(viewFor(vault, { user: 'g', groups: ['company:gamma'] }).notes.has('Gamma/PRIVATE/New.md'), true);
    const { MAX_VIEWS } = require('../src/access');
    for (let i = 0; i < MAX_VIEWS + 50; i++) viewFor(vault, { user: 'u', groups: ['g' + i] });
    assert.equal(vault._accessViews.size, MAX_VIEWS, 'views are capped');
  } finally { t.rm(); }
});

test('rules: anything malformed stops the server instead of opening a folder', () => {
  for (const bad of [[], 'x', {}, { rules: {} }, { rules: [{}] }, { rules: [{ path: 'a' }] }, { rules: [{ path: 'a', allow: 'staff' }] }, { rules: [{ path: '', allow: [] }] },
    { rules: [{ path: 'Priv*', allow: [] }] }, { rules: [{ path: '../x', allow: [] }] }, { rules: [{ path: 'a', allow: ['c:{x}'] }] }, { rules: [], secret: 'short' },
    { rules: [], rule: [] }, { rules: [{ path: 'a', allow: [], deny: [] }] }, { rules: [], allowFrom: [] }]) assert.throws(() => resolveAccess(bad), /access:/, JSON.stringify(bad));
  assert.equal(resolveAccess(undefined), null);
});

test('frontmatter access: only understood values count, everything else allows nobody', () => {
  assert.equal(noteAccess({ title: 'x' }, '---\ntitle: x\n---\naccess: staff'), null);
  assert.deepEqual(noteAccess({ access: 'Staff, editors' }), ['staff', 'editors']);
  assert.deepEqual(noteAccess({ Access: ['a'] }), ['a']);
  for (const v of [null, true, 7, { a: 1 }, ['a', 3]]) assert.deepEqual(noteAccess({ access: v }), [], JSON.stringify(v));
  assert.deepEqual(noteAccess({}, '﻿---\naccess: staff\n  bad: [\n---\nx'), []);
  assert.deepEqual(noteAccess({}, '---\naccess: staff\nno end'), []);
  assert.equal(noteAccess({}, '---\n\nA rule, then text about access: nothing'), null);
});

test('anonymous: nothing restricted anywhere on Websidian itself', async () => {
  const paths = ['/profiles/', '/profiles/Acme/', '/profiles/Acme/Services', '/profiles/sitemap.xml', '/profiles/_graph.json?tags=1', '/profiles/_explore', '/profiles/_embed/site.json',
    '/profiles/_embed/page?path=Acme/', '/profiles/_embed/page?path=', '/profiles/_embed/prerender?path=Acme/', '/profiles/All.base', '/profiles/_embed/page?path=All.base',
    '/profiles/_embed/files?folder=Acme/Private', '/profiles/_search?q=secret', '/profiles/_search?q=ACMEBIDSECRET', '/profiles/_search?q=contract', '/profiles/_embed/page?path=&format=html'];
  for (const p of paths) {
    const r = await fetch(up(p)); const t = await r.text();
    assert.equal(r.status, 200, p);
    assert.doesNotMatch(t, /Missing:|No note called/, p + ' announces a restricted note');
    if (p.includes('/files?')) assert.deepEqual(JSON.parse(t).items, [], p);   // the answer repeats the folder asked for
    const leak = t.replace('"folder":"Acme/Private/"', '').match(SECRETS);
    assert.equal(leak, null, `${p} leaks ${leak && leak[0]}`);
    assert.match(r.headers.get('cache-control'), /private/, p);
  }
  for (const p of ['/profiles/Acme/Private/Bids', '/profiles/Acme/Private/Bids?raw', '/profiles/Bids', '/profiles/Acme/Private/', '/profiles/Acme/Private/contract.pdf', '/profiles/acme/private/contract.pdf',
    '/profiles/Acme/Members/Rates', '/profiles/Acme/Staff%20note', '/profiles/Acme/Staff%20note?raw', '/profiles/Acme/Broken', '/profiles/Beta/private/Plan', '/profiles/_embed/page?path=Bids',
    '/profiles/_embed/page?path=Acme/Private/Bids.md', '/profiles/Acme%2FPrivate%2Fcontract.pdf', '/profiles/Acme/Private/Bids?embed=1']) {
    const r = await fetch(up(p)); const t = await r.text();
    assert.equal(r.status, 404, p);
    assert.doesNotMatch(t, /ACMEBIDSECRET|BETAPLANSECRET|STAFFONLYTEXT|BROKENYAMLTEXT|MEMBERRATES|%PDF/, p);
  }
});

test('identity: each reader gets their own view; a wrong secret or odd payload is anonymous', async () => {
  const status = async (p, u, secret) => (await fetch(up(p), { headers: u ? ident(u, secret) : {} })).status;
  const bids = '/profiles/Acme/Private/Bids', plan = '/profiles/Beta/private/Plan', pdf = '/profiles/Acme/Private/contract.pdf', rates = '/profiles/Acme/Members/Rates', staff = '/profiles/Acme/Staff%20note';
  const table = { acme: [200, 404, 200, 200, 404], beta: [404, 200, 404, 200, 404], staff: [200, 200, 200, 200, 200], plain: [404, 404, 404, 200, 404] };
  // Twice, and interleaved, so one reader's cached answer would show up for another.
  for (let round = 0; round < 2; round++) for (const [who, want] of Object.entries(table)) {
    assert.deepEqual(await Promise.all([bids, plan, pdf, rates, staff].map(p => status(p, USERS[who]))), want, who);
  }
  assert.equal(await status('/profiles/Acme/Broken', USERS.staff), 404, 'frontmatter that does not parse allows nobody');
  assert.equal(await status(bids, USERS.acme, 'x'.repeat(SECRET.length)), 404);
  assert.equal(await status(bids, { user: null, groups: ['staff'] }), 404, 'groups without a user');
  assert.equal(await status(bids, { user: ' ', groups: ['staff'] }), 404);
  assert.equal(await status(rates, { user: '', groups: ['signed-in'] }), 404, 'built-in groups cannot be claimed');
  assert.equal(await status(bids, { user: 'x', groups: 'staff' }), 404);
  assert.equal((await fetch(up(bids), { headers: { [SECRET_HEADER]: SECRET, [VIEWER_HEADER]: '%%%' } })).status, 404);
  assert.equal((await fetch(up(bids), { headers: { [VIEWER_HEADER]: ident(USERS.staff)[VIEWER_HEADER] } })).status, 404, 'identity without the secret');
});

test('identity: graph, search, backlinks, embeds and ETags never cross between readers', async () => {
  const j = async (p, u) => (await fetch(up(p), { headers: u ? ident(u) : {} })).json();
  const ids = g => JSON.stringify(g);
  // The privileged reader first, then the others: a shared memo would leak in this order.
  assert.match(ids(await j('/profiles/_graph.json', USERS.staff)), /Private\/Bids/);
  assert.doesNotMatch(ids(await j('/profiles/_graph.json')), /Bids|Plan|Rates/);
  assert.doesNotMatch(ids(await j('/profiles/_graph.json', USERS.beta)), /Bids/);
  assert.equal((await j('/profiles/_search?q=ACMEBIDSECRET', USERS.acme)).length, 1);
  assert.equal((await j('/profiles/_search?q=ACMEBIDSECRET', USERS.beta)).length, 0);
  const back = async u => (await j('/profiles/_embed/page?path=Acme/', u)).backlinks.map(b => b.title).sort();
  assert.deepEqual(await back(USERS.acme), ['Bids', 'Companies', 'Rates']);
  assert.deepEqual(await back(), ['Companies']);
  const home = async u => (await j('/profiles/_embed/page?path=', u)).html;
  assert.match(await home(USERS.acme), /ACMEBIDSECRET/, 'the embedded note, for a reader who may see it');
  assert.doesNotMatch(await home(USERS.beta), /ACMEBIDSECRET/);
  assert.doesNotMatch(await home(), /ACMEBIDSECRET/);
  for (const p of ['/profiles/', '/profiles/_embed/site.json', '/profiles/_embed/page?path=', '/profiles/_embed/prerender?path=']) {
    const tag = (await fetch(up(p), { headers: ident(USERS.staff) })).headers.get('etag');
    assert.equal((await fetch(up(p), { headers: { 'if-none-match': tag } })).status, 200, p + ': a signed-in ETag must not match once signed out');
  }
  const pre = async (p, u) => (await j('/profiles/_embed/prerender?path=' + p, u)).head;
  assert.match(await pre('Bids', USERS.acme), /noindex/, 'a restricted note is never indexable');
  assert.doesNotMatch(await pre('Acme/Services', USERS.acme), /noindex/);
  // Restricted text stays out of the disk cache, except where the editor's own full index renders it for search.
  const dirs = fs.readdirSync(path.join(tmp.root, '.cache'));
  assert.ok(dirs.every(d => !d.includes('~')), dirs.join());
});

test('identity: a reader is not an editor, and passes only a site that trusts the same host', async () => {
  for (const p of ['/profiles/_edit/', '/profiles/_api/notes', '/profiles/_edit/Acme/Private/Bids']) {
    const r = await fetch(up(p), { headers: ident(USERS.staff), redirect: 'manual' });
    assert.ok(r.status === 302 || r.status === 401 || r.status === 403, `${p}: ${r.status}`);
    assert.doesNotMatch(await r.text(), /ACMEBIDSECRET/);
  }
  assert.equal((await fetch(up('/locked/Acme/Services'))).status, 401);
  assert.equal((await fetch(up('/locked/Acme/Services'), { headers: ident({ user: null, groups: [] }) })).status, 401, 'an anonymous reader from the host does not pass the login');
  assert.equal((await fetch(up('/locked/Acme/Services'), { headers: ident(USERS.plain) })).status, 200);
  assert.equal((await fetch(up('/locked/Acme/Private/Bids'), { headers: ident(USERS.plain) })).status, 404);
});

test('a changed rule in frontmatter holds at once, before the next scan', async () => {
  const f = path.join(tmp.root, 'Acme', 'Services.md'), was = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, '---\naccess: staff\n---\nNOWSECRET\n');
  for (const p of ['/profiles/Acme/Services', '/profiles/Acme/Services?raw', '/profiles/_embed/page?path=Acme/Services']) {
    const r = await fetch(up(p)); assert.doesNotMatch(await r.text(), /NOWSECRET/, p); assert.equal(r.status, 404, p);
  }
  fs.writeFileSync(f, was);
  for (let i = 0; i < 40; i++) { if ((await fetch(up('/profiles/Acme/Services'))).status === 200) return; await new Promise(r => setTimeout(r, 100)); }
  assert.fail('the note did not come back');
});

test('gateway: follows the host\'s sign-in, rewrites URLs, and refuses when the host says no', async () => {
  const site = await (await get('/_vault/profiles/_embed/site.json', 'acme')).text();
  assert.match(site, /Private\/Bids/);
  assert.match(site, /"url":"\/_vault\/profiles\/"/);
  assert.doesNotMatch(await (await get('/_vault/profiles/_embed/site.json')).text(), /Bids|Plan/);
  const page = await (await get('/_vault/profiles/_embed/page?path=Acme/')).json();
  assert.match(page.html, /src="\/_vault\/profiles\/Acme\/logo\.svg"/);
  assert.equal(page.data.logo, '/_vault/profiles/Acme/logo.svg');
  for (const who of ['banned', 'crash']) {
    const r = await get('/_vault/profiles/_embed/site.json', who);
    assert.equal(r.status, 401, who);
    assert.match(r.headers.get('cache-control'), /no-store/);
    assert.equal((await get('/companies/Acme/', who)).status, 401, who);
  }
  assert.equal((await get('/_vault/profiles/Acme/Private/contract.pdf', 'acme')).status, 200);
  assert.equal((await get('/_vault/profiles/Acme/Private/contract.pdf', 'beta')).status, 404);
  assert.equal((await get('/_vault/profiles/Acme/Private/contract.pdf')).status, 404);
  // A visitor cannot bring their own identity.
  assert.equal((await get('/_vault/profiles/Acme/Private/contract.pdf', null, { headers: ident(USERS.staff) })).status, 404);
  const part = await get('/_vault/profiles/Acme/Private/contract.pdf', 'acme', { headers: { range: 'bytes=0-3' } });
  assert.equal(part.status, 206); assert.equal(await part.text(), '%PDF');
});

test('gateway: read only, only this site, only data and media; SVG cannot run scripts', async () => {
  assert.equal((await get('/_vault/profiles/_embed/site.json', 'acme', { method: 'POST' })).status, 405);
  for (const p of ['locked/_embed/site.json', 'raw/_embed/site.json', 'profiles/_edit/', 'profiles/_edit/x.png', 'profiles/_api/notes', 'profiles/_api/x.png', 'profiles/_graph.json', 'profiles/_embed/prerender',
    'profiles/Acme/notes.html', '_health', '_stats', '_purge', '', 'profiles/Acme/Services.md']) {
    const r = await get('/_vault/' + p, 'staff');
    assert.equal(r.status, 404, p);
  }
  // Sent as typed (fetch would tidy these up first).
  const rawStatus = p => new Promise((ok, no) => http.get({ host: '127.0.0.1', port: HOST_PORT, path: p, headers: { cookie: 'me=staff' } }, r => { r.resume(); ok(r.statusCode); }).on('error', no));
  for (const p of ['/_vault/profiles/%2e%2e/locked/_embed/site.json', '/_vault/profiles/..%2flocked%2f_embed%2fsite.json', '/_vault/profiles/..%5clocked', '/_vault/_static/%2e%2e%2f%2e%2e%2fpackage.json', '/_vault/profiles/%00.png', '/_vault/%E0%A4%A']) {
    assert.ok([400, 404].includes(await rawStatus(p)), p);
  }
  const r = await get('/_vault/profiles/Acme/Photos/' + encodeURIComponent('01 Site work.svg'));
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /sandbox/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.match(r.headers.get('cache-control'), /private/);
  assert.equal((await get('/_vault/_static/websidian-embed.js?v=1')).status, 200);
  // A note's address opens the host's page for it, and never another site.
  assert.equal((await get('/_vault/profiles/Acme/Services')).headers.get('location'), '/companies/Acme/Services');
  assert.match((await get('/_vault/profiles///evil.example/x')).headers.get('location'), /^\/companies\/evil/);
});

const slice = (html, id) => { const i = html.indexOf(`id="${id}"`); return html.slice(html.lastIndexOf('<websidian', i), html.indexOf('</websidian', i)); };

test('pages: every part arrives in the HTML, for this reader only', async () => {
  const r = await get('/companies/Acme/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /private/); assert.match(r.headers.get('vary'), /Cookie/);
  const html = await r.text();
  assert.match(html, /Acme profile\./);
  assert.match(html, /content="Acme builds \$&amp; things"/, 'a "$&" in the text is not a replacement pattern');
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'][0];
  assert.equal(ld['@type'], 'Organization');
  assert.equal(ld.telephone, '+964 770 000 0001');
  assert.equal(ld.sameAs, 'https://acme.example');
  assert.equal(ld.logo, `${PUB}/_vault/profiles/Acme/logo.svg`, 'search engines get the address they can reach');
  assert.match(html, /<a href="tel:\+9647700000001"><bdi>\+964 770 000 0001<\/bdi><\/a>/);
  assert.match(slice(html, 'logo'), /<img src="\/_vault\/profiles\/Acme\/logo\.svg" alt="">/);
  assert.match(slice(html, 'tags'), /<span class="wsd-chip">iso<\/span><span class="wsd-chip">a&lt;b<\/span>/);
  assert.match(slice(html, 'svc'), /ACMESERVICES/);
  assert.match(slice(html, 'lift'), /Cranes here/); assert.doesNotMatch(slice(html, 'lift'), /rest/);
  const list = slice(html, 'projects').split('data-wsd-ssr')[1];
  assert.ok(list.indexOf('Gamma') < list.indexOf('Alpha'), 'sorted by year, newest first');
  assert.match(list, /&lt;img src=x onerror=alert\(1\)&gt;/); assert.doesNotMatch(list, /<img/);
  assert.equal((list.match(/<p>/g) || []).length, 1, 'data-wsd-if drops the line without a client');
  assert.doesNotMatch(list, /script:/); assert.match(list, /style="x:" onclick="go\(''\)"/, 'no values in style or event handlers');
  assert.match(slice(html, 'photos'), /<img src="\/_vault\/profiles\/Acme\/Photos\/01%20Site%20work\.svg" alt="Site work"/);
  assert.match(slice(html, 'docs'), /Nothing to show/);
  assert.doesNotMatch(html, /127\.0\.0\.1:\d+\/profiles|http:\/\/x\/|"\/profiles\//, 'no trace of Websidian\'s own address');
  assert.doesNotMatch(html, /contract/);
  assert.match(await (await get('/companies/Acme/', 'acme')).text(), /contract\.pdf/);
  assert.doesNotMatch(await (await get('/companies/Acme/', 'beta')).text(), /contract/, 'the owner\'s page is not reused for somebody else');
  assert.doesNotMatch(await (await get('/companies/Acme/')).text(), /contract/);
});

test('pages: a company without a note never shows another company\'s; one address per page', async () => {
  const html = await (await get('/companies/Beta/')).text();
  assert.doesNotMatch(html, /ACMESERVICES|Cranes|Gamma/);
  assert.match(slice(html, 'svc'), / hidden>/); assert.match(slice(html, 'projects'), / hidden>/);
  assert.equal((await fetch(up('/profiles/_embed/page?path=Beta/Services'))).status, 404);
  assert.equal((await get('/companies/Beta/Services')).status, 404);
  assert.equal((await get('/companies/Acme?x=1')).headers.get('location'), '/companies/Acme/?x=1');
  assert.equal((await get('/companies/Services')).headers.get('location'), '/companies/Acme/Services');
  assert.equal((await get('/companies/Acme/Private/Bids')).status, 404);
  assert.equal((await get('/companies/Acme/Private/Bids', 'acme')).status, 200);
  assert.doesNotMatch(await (await get('/companies/sitemap.xml', 'staff')).text(), /Bids|Plan|Rates|Staff/);
});

test('a folder with only its folder note is still in the tree, for every reader', async () => {
  const tree = async user => (await (await get('/_vault/profiles/_embed/site.json', user)).json()).tree.folders.map(f => f.path);
  assert.deepEqual(await tree(), ['Acme/', 'Beta/'], 'Beta has nothing public but its own note');
  assert.deepEqual(await tree('beta'), ['Acme/', 'Beta/']);
});

test('enrich: fills parts of a page the host renders itself and leaves its head alone', async () => {
  const page = '<html lang="ar"><head><title>Mine</title><meta name="description" content="mine"></head><body><websidian-vault id="v" src="/_vault/profiles/" headless home="Acme/"></websidian-vault>'
    + '<b id="t"><websidian-field for="v" name="title"></websidian-field></b><websidian-files id="d" for="v" folder="./Private/"></websidian-files></body></html>';
  const req = who => ({ headers: { cookie: 'me=' + who }, socket: {} });
  const out = await wsd.enrich(page, { req: req('acme') });
  assert.match(out, /<title>Mine<\/title><meta name="description" content="mine">/); assert.match(out, /<html lang="ar">/);
  assert.doesNotMatch(out, /<article|canonical/);
  assert.match(out, /class="wsd wsd-part">Acme<\/websidian-field>/);
  assert.match(out, /contract\.pdf/);
  assert.doesNotMatch(await wsd.enrich(page, { req: req('beta') }), /contract/);
  assert.equal(await wsd.enrich(page, { req: req('banned') }), page);
  await assert.rejects(wsd.enrich(page, {}), /needs \{ req \}/);
});

test('helper: refuses unsafe settings, and forgets what it may no longer show', async () => {
  assert.throws(() => ssr.connect({ server: up('/'), site: 'profiles', viewer: () => null }), /needs `secret`/);
  assert.throws(() => ssr.connect({ server: up('/'), site: 'profiles', viewer: () => null, secret: 'short' }), /32/);
  assert.throws(() => ssr.connect({ server: up('/'), site: '../x' }), /slug/);
  assert.throws(() => ssr.connect({ server: up('/'), site: 'profiles', mount: '/' }), /mount/);
  const opts = { src: up('/profiles/'), path: 'Acme/Services', ttl: 0, ident: 'forget' };
  await ssr.prerender(opts);
  const answer = status => async () => ({ ok: false, status, headers: new Map(), text: async () => '{}' });
  assert.match((await ssr.prerender({ ...opts, fetch: answer(503) })).body, /ACMESERVICES/, 'a failing server: the last good answer');
  await assert.rejects(ssr.prerender({ ...opts, fetch: answer(401) }), /401/);
  await assert.rejects(ssr.prerender({ ...opts, fetch: answer(503) }), /503/, 'refused once: not shown again');
});

test('helper: "not found" is not kept, and drops the copy kept before', async () => {
  const json = o => async () => ({ ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ body: 'x', ...o }) });
  const o = { src: 'http://w.example/s/', path: 'New', ident: 'nf' };
  assert.equal((await ssr.prerender({ ...o, fetch: json({ status: 404 }) })).status, 404);
  assert.equal((await ssr.prerender({ ...o, fetch: json({ status: 200 }) })).status, 200, 'shown as soon as it exists');
  assert.equal((await ssr.prerender({ ...o, ttl: 0, fetch: json({ status: 404 }) })).status, 404);
  await assert.rejects(ssr.prerender({ ...o, ttl: 0, fetch: async () => { throw new Error('down'); } }), /down/, 'a removed page does not come back while Websidian is down');
});

test('the kit and the helper fill templates, lists and galleries with the same code', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n').replace(/^ +/gm, '');
  const kit = read('public/websidian-embed.js'), helper = read('integrations/ssr/websidian-ssr.cjs');
  for (const name of ['badUrl', 'fillTemplate', 'sizeText', 'pickItems', 'filesHtml']) {
    const body = src => { const i = src.indexOf(`function ${name}(`); assert.ok(i > 0, name); return src.slice(i).split(/\n(?:function |\/\/ |const |defineVaultPart)/)[0].trim(); };
    assert.equal(body(helper), body(kit), name);
  }
  const t = ssr._fillTemplate;
  assert.equal(t('<a href="/p?x={title} y">{title}</a>', { title: '"><b>' }), '<a href="/p?x=&quot;&gt;&lt;b&gt; y">&quot;&gt;&lt;b&gt;</a>');
  assert.equal(t('<a title={title}>x</a>', { title: 'a onclick=b' }), '<a title="a onclick=b">x</a>');
  for (const bad of ['javascript:1', ' JaVaScript:1', 'java\nscript:1', '\u0001javascript:1', 'data:text/html,x', 'vbscript:x']) assert.equal(t('<a href="{u}">', { u: bad }), '<a href="">', JSON.stringify(bad));
  assert.equal(t('<script>{a}</script><i>{a}</i>', { a: 1 }), '<i>1</i>');
});

test('server-rendered HTML is cleaned, also on a trusted site with raw HTML', async () => {
  fs.writeFileSync(path.join(tmp.root, 'Raw.md'), '# Raw\n\n<script>alert(1)</script>\n\n<img src="x" onerror="alert(2)">\n\n</div></article></body>\n\nA **bold** text\n');
  let j;
  for (let i = 0; i < 40; i++) { j = await (await fetch(up('/raw/_embed/prerender?path=Raw'))).json(); if (j.status === 200) break; await new Promise(r => setTimeout(r, 100)); }
  const article = j.body.slice(0, j.body.lastIndexOf('<script type="application/json"'));
  assert.match(article, /<strong>bold<\/strong>/);
  assert.doesNotMatch(article, /<script|onerror|alert/);
  assert.equal((article.match(/<\/article>/g) || []).length, 1);
  const cases = {
    '<scr<script></script>ipt>alert(1)</script>': null, '<script>alert(1)': '', '<a href="java&#9;script:alert(1)">a</a>': '<a>a</a>', '<a href=javascript&colon;alert(1)>a</a>': '<a>a</a>',
    '<iframe srcdoc="<script>1</script>"></iframe>z': 'z', '<img/onerror=alert(1)/src=x>': null, '<img name="currentScript" src="x">': '<img src="x">', '<p style="transform:scale(9)">x</p>': '<p>x</p>', '<p style="width:99999px">x</p>': '<p>x</p>', '<p style="background-image:image(1)">x</p>': '<p>x</p>', '<td style="text-align:right">x</td>': '<td style="text-align:right">x</td>', '</div></article>out': 'out', '<input name=password>': '', '<p style="position:fixed">x</p>': '<p>x</p>',
    '<p title="a>b">t</p>': '<p title="a&gt;b">t</p>', '<b>open': '<b>open</b>', 'x<!-- y': 'x', 'x <b<!-- y': 'x &lt;b', 'a < b': 'a &lt; b', '<math><mtext><style><img src=x onerror=1>': '', '<form action=x><button>k</button></form>': 'k',
    '<a href="https://x.example/?a=1&amp;b=2">k</a>': '<a href="https://x.example/?a=1&amp;b=2">k</a>', '<img src="data:image/svg+xml,<svg onload=1>">': null, '<img src="data:text/html,x">': '<img>',
  };
  for (const [html, want] of Object.entries(cases)) {
    const out = cleanHtml(html);
    if (want !== null) assert.equal(out, want, html);
    assert.doesNotMatch(out, /<script|<[^>]*\son\w+=|javascript:|srcdoc/i, html);
  }
});
