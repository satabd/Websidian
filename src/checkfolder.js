'use strict';
// Checks company folders (or any top-level folders) before they go live. It only reads:
//
//   npm run check -- --site profiles [--folder palm-lifting] [--require sector,logo] [--dates valid,expires] [--soon 30]
//
// The configuration is found as the server finds it (WEBSIDIAN_CONFIG, or websidian.config.json); --config
// names another one. Links are followed by the site's own rules, so a link that is fine here works there.
// Exit code: 0 when nothing is wrong (there may be warnings), 1 when something is, 2 when it could not run.

const fs = require('fs');
const path = require('path');
const { Vault, parseFrontmatter } = require('./vault');

const DAY = 864e5;
const DEFAULTS = { require: ['title', 'description'], dates: ['valid', 'expires'], soon: 30 };

// Links and embeds of a text: [[Note#Heading|words]], ![[picture.png|300]]. Not in code or comments.
function linksOf(text) {
  const clean = String(text).replace(/(^|\n)[ \t]*(```|~~~)[\s\S]*?\n[ \t]*\2/g, '\n').replace(/`[^`\n]*`/g, '').replace(/%%[\s\S]*?%%/g, '');
  return [...clean.matchAll(/\[\[([^\[\]\n]+?)\]\]/g)].map(m => m[1].split('|')[0].split('#')[0].replace(/\\$/, '').trim()).filter(Boolean);
}
const strings = v => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' && !(v instanceof Date) ? Object.values(v).flatMap(strings) : []);

// The last moment of a day such as 2027-03-31, or null when it is not one.
function dayEnd(v) {
  const s = v instanceof Date ? (isNaN(v) ? '' : v.toISOString().slice(0, 10)) : String(v).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(s); if (!m) return null;
  const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
  return d.getUTCMonth() === m[2] - 1 && d.getUTCDate() === +m[3] ? { day: s.slice(0, 10), end: +d + DAY - 1 } : null;
}

// [{ level: 'error' | 'warning', folder, rel, text }]
function checkFolders(vault, opts = {}) {
  const o = { ...DEFAULTS, ...opts }, now = o.now || Date.now(), out = [];
  const top = rel => (rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '');
  const all = [...new Set([...vault.notes.keys()].map(top))].filter(Boolean).sort();
  if (o.folder && !all.includes(o.folder)) throw new Error(`there is no folder "${o.folder}" with notes in it`);
  const groups = n => JSON.stringify(n.needs || null);

  for (const folder of o.folder ? [o.folder] : all) {
    const say = (level, rel, text) => out.push({ level, folder, rel, text });
    const notes = [...vault.notes.values()].filter(n => top(n.rel) === folder).sort((a, b) => (a.rel < b.rel ? -1 : 1));
    const main = [`${folder}/${folder}.md`, `${folder}/index.md`, `${folder}/README.md`].map(r => vault.notes.get(r)).find(Boolean);
    if (!main) say('error', folder + '/', `no profile note (${folder}.md)`);
    else {
      for (const key of o.require) { const v = main.data[key]; if (v === undefined || v === null || String(v).trim() === '' || (Array.isArray(v) && !v.length)) say('error', main.rel, `"${key}" is missing`); }
      if (main.hidden) say('warning', main.rel, 'the profile is not published');
      else if (main.needs) say('warning', main.rel, 'the profile is private: visitors who are not signed in cannot see it');
    }
    for (const n of notes) {
      let body, text;
      try { text = fs.readFileSync(n.abs, 'utf8'); body = parseFrontmatter(text).body; } catch (e) { say('error', n.rel, `cannot be read (${e.code || e.message})`); continue; }
      const block = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(text);
      if (block && !Object.keys(n.data).length && block[1].split('\n').some(l => l.trim() && !l.trim().startsWith('#'))) say('error', n.rel, 'the properties at the top cannot be read');
      if (n.hidden) continue;   // it is on no page
      for (const target of new Set([...linksOf(body), ...strings(n.data).flatMap(linksOf)])) {
        const hit = vault.resolve(target, n.rel), rel = hit && hit.rel, to = rel && (vault.notes.get(rel) || vault.files.get(rel));
        if (!to) { say('error', n.rel, `[[${target}]] leads nowhere`); continue; }
        if (to.hidden && !to.drawing) say('error', n.rel, `[[${target}]] leads to a page that is not published (${rel})`);
        if (top(rel) && top(rel) !== folder && !target.includes('/')) say('warning', n.rel, `[[${target}]] leads to another folder (${rel}); write the folder's name if that is meant`);
        else if (to.needs && groups(to) !== groups(n)) say('warning', n.rel, `[[${target}]] is private (${rel}): some who can see this page cannot open it`);
      }
      for (const key of o.dates) {
        const v = n.data[key]; if (v === undefined || v === null || v === '' || typeof v === 'boolean') continue;
        const d = dayEnd(v);
        if (!d) say('warning', n.rel, `"${key}: ${v}" is not a date such as 2027-03-31`);
        else if (d.end < now) say('error', n.rel, `"${key}" ran out on ${d.day}`);
        else if (d.end < now + o.soon * DAY) say('warning', n.rel, `"${key}" runs out on ${d.day}`);
      }
    }
  }
  return { folders: o.folder ? [o.folder] : all, found: out };
}

async function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(config|site|folder|require|dates|soon)(?:=(.*))?$/.exec(argv[i]);
    if (!m) throw new Error(`unknown option ${argv[i]}; known: --config --site --folder --require --dates --soon`);
    const v = m[2] !== undefined ? m[2] : argv[++i]; if (v === undefined) throw new Error(`--${m[1]} needs a value`);
    opt[m[1]] = v;
  }
  const root = path.join(__dirname, '..'), env = process.env.WEBSIDIAN_CONFIG || process.env.MD2HTML_CONFIG;
  const file = path.resolve(opt.config || env || (fs.existsSync(path.join(root, 'websidian.config.json')) ? path.join(root, 'websidian.config.json') : path.join(root, 'md2html.config.json')));
  const config = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')), sites = config.sites || [];
  const site = opt.site ? sites.find(s => s.slug === opt.site) : sites.length === 1 ? sites[0] : null;
  if (!site) throw new Error(`choose a site with --site: ${sites.map(s => s.slug).join(', ')}`);
  const dir = path.resolve(path.dirname(file), site.root);
  if (!fs.existsSync(dir)) throw new Error(`the folder of the site is not there: ${dir}`);
  const vault = new Vault({ ...site, root: dir }); await vault.scan();
  const list = s => String(s).split(',').map(x => x.trim()).filter(Boolean), over = {};
  if (opt.folder) over.folder = opt.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (opt.require !== undefined) over.require = list(opt.require);
  if (opt.dates !== undefined) over.dates = list(opt.dates);
  if (opt.soon !== undefined) { over.soon = Number(opt.soon); if (!(over.soon >= 0)) throw new Error('--soon is a number of days'); }
  const { folders, found } = checkFolders(vault, over);
  for (const f of folders) {
    const here = found.filter(x => x.folder === f); console.log(`${f}: ${here.length ? '' : 'nothing found'}`);
    for (const x of here) console.log(`  ${x.level === 'error' ? 'ERROR  ' : 'warning'} ${x.rel}: ${x.text}`);
  }
  const errors = found.filter(x => x.level === 'error').length;
  console.log(`\n${folders.length} folder(s): ${errors} error(s), ${found.length - errors} warning(s)`);
  return errors ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then(c => { process.exitCode = c; }, e => { console.error('check: ' + e.message); process.exitCode = 2; });

module.exports = { checkFolders, linksOf, dayEnd };
