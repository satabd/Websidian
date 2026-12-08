'use strict';
// A load test on an invented site, to compare one change with another. Not part of `npm test`.
//
//   npm run load -- [--companies 1000] [--seconds 5]
//
// Each company has 10 notes and 5 files; its Private folder is only for itself. Everything is made in a
// temporary folder and removed at the end. The load comes from this same computer, so compare runs on one
// computer with each other; these are not the numbers of a real server. Background: docs, "Known issues".

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const arg = (name, d) => { const i = process.argv.indexOf('--' + name); const v = i < 0 ? d : Number(process.argv[i + 1]); if (!(v >= 1)) { console.error(`--${name} is a number from 1`); process.exit(2); } return v; };
const N = Math.max(60, arg('companies', 1000)), SECONDS = arg('seconds', 5);
const PORT = 31500 + Math.floor(Math.random() * 250), SECRET = 'load-test-viewer-secret-0123456789-abcdefgh', ADMIN = 'load-test-admin';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wsd-load-')), root = path.join(dir, 'vault'), cfgFile = path.join(dir, 'config.json');
const WORDS = 'crane lifting inspection pipeline safety permit tender contract supplier welding pressure vessel drilling logistics customs transport engineer maintenance shutdown valve pump turbine scaffold training quality audit certificate equipment workshop project client schedule'.split(' ');
let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const para = n => Array.from({ length: n }, () => WORDS[rnd(WORDS.length)]).join(' ') + '.';
const id = i => 'co-' + String(i % N).padStart(4, '0');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function makeSite() {
  fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, 'Companies.md'), '# Companies\n');
  for (let i = 0; i < N; i++) {
    const d = path.join(root, id(i)), w = (f, t) => fs.writeFileSync(path.join(d, f), t);
    for (const s of ['Projects', 'Private', 'Photos']) fs.mkdirSync(path.join(d, s), { recursive: true });
    w(id(i) + '.md', `---\ntitle: Company ${i}\ndescription: ${para(12)}\nsector: ${WORDS[rnd(8)]}\nlogo: "[[logo-${i}.svg]]"\n---\n${para(150)}\n\n[[${id(i)}/Services|Services]] [[${id(rnd(N))}]]\n\n${para(100)}\n`);
    w('Services.md', `# Services\n\n## Lifting\n${para(200)}\n\n## Other\n${para(150)}\n`);
    for (let p = 0; p < 5; p++) w(`Projects/Project ${i}-${p}.md`, `---\nyear: ${2018 + p}\n---\n${para(200)}\n\n[[${id(i)}]]\n`);
    for (let p = 0; p < 3; p++) w(`Private/Bid ${i}-${p}.md`, `${para(200)} secret${i}x\n`);
    w(`logo-${i}.svg`, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"/>');
    for (let p = 0; p < 3; p++) w(`Photos/Photo ${i}-${p}.jpg`, Buffer.alloc(20000, p));
    w(`Private/Licence ${i}.pdf`, Buffer.alloc(20000, 1));
  }
}

let server = null;
async function start({ saveIndex = false, searchWorker } = {}) {
  fs.writeFileSync(cfgFile, JSON.stringify({ port: PORT, host: '127.0.0.1', cacheDir: 'cache', warm: false, log: false, adminToken: ADMIN, rateLimit: { search: 1e9 }, searchWorker,
    sites: [{ slug: 'p', root: 'vault', home: 'Companies', untrusted: true, saveIndex, access: { secret: SECRET, rules: [{ path: '{company}/Private', allow: ['company:{company}', 'staff'] }] }, embed: { publicBase: 'http://127.0.0.1/c/', files: true, fields: ['sector', 'logo', 'year'] } }] }));
  const t = Date.now();
  server = spawn(process.execPath, [path.join(__dirname, '..', '..', 'src', 'server.js')], { env: { ...process.env, WEBSIDIAN_CONFIG: cfgFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, no) => { let out = ''; server.stdout.on('data', d => { out += d; if (out.includes('listening')) ok(); }); server.once('exit', c => no(new Error(`the server stopped (${c})`))); });
  server.removeAllListeners('exit'); server.once('exit', (c, s) => { if (!server.expected) { console.error(`\nTHE SERVER STOPPED BY ITSELF (${c === null ? s : c > 255 ? '0x' + c.toString(16).toUpperCase() : c})`); process.exitCode = 1; } });
  return Date.now() - t;
}
async function stop() { const s = server; if (!s || s.exitCode !== null || s.signalCode !== null) return; s.expected = true; const gone = new Promise(r => s.once('exit', r)); s.kill(); await gone; }

const agent = new http.Agent({ keepAlive: true });
const one = (p, headers = {}) => new Promise((ok, no) => {
  const t = process.hrtime.bigint();
  http.get({ host: '127.0.0.1', port: PORT, path: p, agent, headers }, r => { const b = []; r.on('data', d => b.push(d)); r.on('error', no); r.on('end', () => ok({ ms: Number(process.hrtime.bigint() - t) / 1e6, status: r.statusCode, body: Buffer.concat(b) })); }).on('error', no);
});
const viewer = i => ({ 'x-websidian-viewer-secret': SECRET, 'x-websidian-viewer': Buffer.from(JSON.stringify({ user: 'u' + i, groups: ['company:' + id(i)] })).toString('base64url') });
const stats = async () => JSON.parse((await one('/_stats', { authorization: 'Bearer ' + ADMIN })).body);
const line = (name, value) => console.log(`  ${name.padEnd(62, '.')} ${value}`);
const at = (list, p) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))].toFixed(1);

async function run(make, { conc = 50, seconds = SECONDS } = {}) {
  const ms = [], bad = {}; let i = 0; const end = Date.now() + seconds * 1000, t0 = Date.now();
  await Promise.all(Array.from({ length: conc }, async () => {
    while (Date.now() < end) { const n = i++; try { const r = await one(...make(n)); ms.push(r.ms); if (r.status !== 200) bad[r.status] = (bad[r.status] || 0) + 1; } catch (e) { bad[e.code] = (bad[e.code] || 0) + 1; await sleep(20); } }
  }));
  return { ms, bad, perSecond: Math.round(ms.length / ((Date.now() - t0) / 1000)) };
}
async function load(name, make, o) {
  const r = await run(make, o);
  line(name, `${r.perSecond}/s, typical ${at(r.ms, .5)} ms, slowest 1% from ${at(r.ms, .99)} ms${Object.keys(r.bad).length ? ' NOT 200: ' + JSON.stringify(r.bad) : ''}`);
}

let asked = 0;   // never the same question twice, so no answer comes from memory
const page = i => `/p/_embed/page?path=${id(i)}/`;
const question = () => { const n = asked++; return '/p/_search?q=' + encodeURIComponent(`${WORDS[n % WORDS.length]} ${WORDS[(n * 7 + 3) % WORDS.length]}`) + `&limit=${1 + Math.floor(n / WORDS.length) % 50}`; };

(async () => {
  console.log(`${N} companies (${N * 10 + 1} notes, ${N * 5} files), Node ${process.version}, ${os.cpus()[0].model.trim()}, ${os.cpus().length} cores`);
  makeSite(); await sleep(2500);   // files read right after they were made are never kept

  console.log('\nStart');
  line('every note is read', `${await start()} ms`); await stop();
  line('the same again, nothing kept', `${await start()} ms`); await stop();
  await start({ saveIndex: true }); await sleep(6000); await stop();
  line('with a kept index (saveIndex: true)', `${await start({ saveIndex: true })} ms, notes read: ${(await stats()).sites[0].work.read}`);

  console.log('\nReading');
  for (let i = 0; i < 100; i++) await one(page(i));
  await load('100 profiles, as data', i => [page(i % 100)]);
  await load('100 notes, on Websidian\'s own site', i => [`/p/${id(i % 100)}/Services`]);
  await load('photos', i => [`/p/${id(i)}/Photos/Photo%20${i % N}-0.jpg`]);
  await load(`${Math.min(300, N)} companies signed in`, i => [page(i % Math.min(300, N)), viewer(i % Math.min(300, N))], { conc: 10 });
  const before = await stats(), lat = []; let done = false;
  const readers = Array.from({ length: 20 }, async (x, k) => { for (let i = k; !done; i++) { lat.push((await one(page(i % 100))).ms); await sleep(5); } });
  for (let e = 0; e < 4; e++) { fs.appendFileSync(path.join(root, id(e), 'Services.md'), '\nedit'); await sleep(1200); }
  done = true; await Promise.all(readers);
  const after = await stats();
  line('pages while 4 notes are edited', `slowest ${at(lat, 1)} ms; files checked ${after.sites[0].work.checked - before.sites[0].work.checked}, all files compared ${after.sites[0].work.scans - before.sites[0].work.scans} times`);
  await stop();

  for (const [name, searchWorker] of [['on the main thread', false], ['in a worker thread', 1]]) {
    console.log(`\nSearch ${name}`);
    await start({ searchWorker, saveIndex: true }); asked = 0;
    for (let i = 0; i < 100; i++) await one(page(i));
    let t = Date.now(), ready = false; const during = [];
    const first = one('/p/_search?q=crane').then(() => { ready = true; });
    while (!ready) { during.push((await one(page(3))).ms); await sleep(5); }
    await first; line('first search (makes the index)', `${Date.now() - t} ms; slowest page meanwhile ${at(during, 1)} ms`);
    await load('new questions only, 10 people searching', () => [question()], { conc: 10 });
    const searching = run(() => [question()], { conc: 10, seconds: SECONDS + 1 });
    await sleep(300);
    await load('pages while 10 people ask new questions', i => [page(i % 100)], { conc: 20 });
    const s = await searching; line('  (their searches)', `${s.perSecond}/s`);
    await stop();
  }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => {
  await stop(); agent.destroy(); await sleep(300);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
process.on('SIGINT', () => { if (server) { server.expected = true; server.kill(); } fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); process.exit(130); });
