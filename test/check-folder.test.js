'use strict';
// `npm run check` (src/checkfolder.js): what is wrong in a company's folder is found, and what is fine is not reported.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeVault } = require('./helpers');
const { Vault } = require('../src/vault');
const { checkFolders, linksOf, dayEnd } = require('../src/checkfolder');

const NOW = Date.UTC(2026, 5, 15, 12);
const ACCESS = { rules: [{ path: '{company}/Private', allow: ['company:{company}'] }] };
async function check(files, opts = {}) {
  const t = makeVault(files), v = new Vault({ slug: 'x', root: t.root, access: ACCESS });
  try { await v.scan(); return checkFolders(v, { now: NOW, ...opts }).found.map(f => `${f.level} ${f.rel}: ${f.text}`); } finally { v.close(); t.rm(); }
}
const OK = '---\ntitle: T\ndescription: D\n---\n';

test('a good folder: nothing is reported', async () => {
  assert.deepEqual(await check({
    'Home.md': '[[nowhere]]',   // not part of a company's folder
    'co/co.md': `---\ntitle: T\ndescription: D\nlogo: "[[logo.svg]]"\nmore: { a: ["[[Plan|the plan]]"] }\n---\n![[logo.svg|200]] [[Plan#Part|x]] [[co/Plan]] [[#Here]]\n\n\`[[not a link]]\`\n\n\`\`\`\n[[nor this]]\n\`\`\`\n\n%%[[or this]]%%\n\n| a |\n|---|\n| [[Plan\\|table]] |\n`,
    'co/Plan.md': '---\nvalid: 2027-03-31\nexpires: "2026-08-01"\n---\n# Part', 'co/logo.svg': '<svg/>',
    'co/Private/Bid.md': '[[Plan]] [[Costs]]', 'co/Private/Costs.md': 'x',
    'co/Draft.md': '---\npublish: false\nvalid: 2001-01-01\n---\n[[nothing here]]',
  }), []);
});

test('missing properties, links that lead nowhere, dates, and properties that cannot be read', async () => {
  assert.deepEqual(await check({
    'co/co.md': '---\ntitle: T\ndescription: "  "\nsector: []\nlogo: "[[gone.svg]]"\n---\n[[Missing]] ![[lost.png]] [[Draft]]',
    'co/Draft.md': '---\npublish: false\n---\n',
    'co/Cert.md': '---\nvalid: 2026-06-14\nexpires: soon\n---\n', 'co/Today.md': '---\nvalid: 2026-06-15\n---\n', 'co/Broken.md': '---\ntitle: [oops\n---\ntext',
    'empty/Note.md': 'x',
  }, { require: ['title', 'description', 'sector'] }), [
    'error co/co.md: "description" is missing', 'error co/co.md: "sector" is missing',
    'error co/Broken.md: the properties at the top cannot be read',
    'error co/Cert.md: "valid" ran out on 2026-06-14', 'warning co/Cert.md: "expires: soon" is not a date such as 2027-03-31',
    'warning co/Today.md: "valid" runs out on 2026-06-15',
    'error co/co.md: [[Missing]] leads nowhere', 'error co/co.md: [[lost.png]] leads nowhere',
    'error co/co.md: [[Draft]] leads to a page that is not published (co/Draft.md)', 'error co/co.md: [[gone.svg]] leads nowhere',
    'error empty/: no profile note (empty.md)',
  ]);
});

test('private files and other companies: said where a visitor would notice', async () => {
  assert.deepEqual(await check({
    'co/co.md': OK + '[[Bid]] [[Services]] [[other/Services|theirs]]', 'co/Private/Bid.md': '[[price.pdf]]', 'co/Private/price.pdf': 'x',
    'other/other.md': OK, 'other/Services.md': 'x',
  }, { folder: 'co' }), [
    'warning co/co.md: [[Bid]] is private (co/Private/Bid.md): some who can see this page cannot open it',
    'warning co/co.md: [[Services]] leads to another folder (other/Services.md); write the folder\'s name if that is meant',
  ]);
  assert.deepEqual(await check({ 'co/co.md': '---\ntitle: T\ndescription: D\naccess: staff\n---\n' }), ['warning co/co.md: the profile is private: visitors who are not signed in cannot see it']);
  await assert.rejects(check({ 'co/co.md': OK }, { folder: 'nobody' }), /no folder "nobody"/);
});

test('small parts: links and dates', () => {
  assert.deepEqual(linksOf('[[A|b]] ![[B#c|d]] [[#only a heading]] [[ C ]]'), ['A', 'B', 'C']);
  assert.equal(dayEnd('2026-02-30'), null); assert.equal(dayEnd('31/12/2026'), null); assert.equal(dayEnd(2026), null);
  assert.equal(dayEnd(new Date('2026-03-01T00:00:00Z')).day, '2026-03-01');
  assert.equal(dayEnd('2026-03-01').end, Date.UTC(2026, 2, 2) - 1, 'valid until the end of that day');
});

test('the command: exit codes, a clear message for mistakes, and nothing is written', () => {
  const t = makeVault({ 'v/co/co.md': OK + '[[gone]]', 'v/good/good.md': OK, 'cfg.json': JSON.stringify({ sites: [{ slug: 's', root: 'v' }, { slug: 'missing', root: 'nope' }] }) });
  const run = (...a) => spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'checkfolder.js'), '--config', path.join(t.root, 'cfg.json'), ...a], { encoding: 'utf8' });
  const files = () => fs.readdirSync(t.root, { recursive: true }).map(f => [String(f), fs.statSync(path.join(t.root, String(f))).mtimeMs]).sort();
  try {
    const before = files();
    let r = run('--site', 's'); assert.equal(r.status, 1, r.stderr); assert.match(r.stdout, /ERROR +co\/co\.md: \[\[gone\]\] leads nowhere/); assert.match(r.stdout, /good: nothing found/); assert.match(r.stdout, /2 folder\(s\): 1 error\(s\), 0 warning\(s\)/);
    r = run('--site=s', '--folder', 'good/'); assert.equal(r.status, 0, r.stderr);
    for (const [args, said] of [[[], /choose a site with --site: s, missing/], [['--site', 'missing'], /not there/], [['--site', 's', '--folder', 'x'], /no folder "x"/], [['--fix'], /unknown option --fix/], [['--site', 's', '--soon', 'x'], /number of days/], [['--site'], /needs a value/]]) {
      r = run(...args); assert.equal(r.status, 2, args.join(' ')); assert.match(r.stderr, said);
    }
    assert.deepEqual(files(), before);
  } finally { t.rm(); }
});
