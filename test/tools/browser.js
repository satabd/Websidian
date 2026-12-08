'use strict';
// A large site (1,400 notes) in a real browser: the kit loads folders when needed, and so does Websidian's own
// menu. Also: the keyboard, and what assistive technology is told (not a test with a real screen reader).
// Not part of `npm test`, and Playwright is not a dependency of this project:
//
//   npm run browser -- [chrome|firefox|webkit]
//
// It uses playwright-core from this project, or from the folder in WEBSIDIAN_PLAYWRIGHT, with the browsers that
// version knows (`npx playwright install firefox webkit`). "chrome" is the Chrome that is installed. WebKit is
// Safari's engine, but not Safari itself.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const BROWSER = process.argv[2] || 'chrome';
if (!['chrome', 'firefox', 'webkit'].includes(BROWSER)) { console.error('choose chrome, firefox or webkit'); process.exit(2); }
let playwright;
try { playwright = require(process.env.WEBSIDIAN_PLAYWRIGHT || 'playwright-core'); } catch { console.error('playwright-core is not there: install it somewhere, and set WEBSIDIAN_PLAYWRIGHT to its folder'); process.exit(2); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wsd-browser-')), P1 = 31300 + Math.floor(Math.random() * 180), P2 = P1 + 200;
const REPO = path.join(__dirname, '..', '..'), { connect } = require(REPO + '/integrations/ssr/websidian-ssr.cjs');
const H = `http://127.0.0.1:${P2}`, W = `http://127.0.0.1:${P1}`, SECRET = 'big-check-secret-0123456789-abcdefgh';
const root = path.join(dir, 'vault');
const w = (f, t) => { const p = path.join(root, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
const p2 = n => String(n).padStart(2, '0'), p3 = n => String(n).padStart(3, '0');
w('Home.md', '---\ntitle: Start\ncover: "[[home.svg]]"\n---\n# Start\n\n[[Module 03/Lesson 05|a lesson]]');
w('home.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9"/></svg>');
w('Module 04/badge.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><circle r="4"/></svg>');
for (let m = 1; m <= 30; m++) {
  w(`Module ${p2(m)}/Module ${p2(m)}.md`, `---\ntitle: Module ${m}\nlevel: L${m}\n---\nIntro ${m}`);
  for (let l = 1; l <= 30; l++) w(`Module ${p2(m)}/Lesson ${p2(l)}.md`, `---\ntitle: M${m} L${l}\nyear: ${2000 + l}\n---\nLesson ${l} of module ${m}.`);
}
w('Module 03/Deep/Inner/Bottom.md', 'Bottom text'); w('Module 03/Deep/Beside.md', 'Beside');
for (let i = 1; i <= 450; i++) w(`Zoo/Animal ${p3(i)}.md`, `Animal ${i}`);
w('Module 05/Members/Secret plan.md', 'Only for members.');
const cfg = path.join(dir, 'config.json');
fs.writeFileSync(cfg, JSON.stringify({ port: P1, host: '127.0.0.1', cacheDir: false, warm: false, log: false, sites: [{ slug: 'docs', root, home: 'Home', access: { secret: SECRET, rules: [{ path: '*/Members', allow: ['member'] }] }, embed: { publicBase: H + '/docs/', files: true, fields: ['level', 'year'] } }] }));
const ws = spawn(process.execPath, [REPO + '/src/server.js'], { env: { ...process.env, WEBSIDIAN_CONFIG: cfg }, stdio: ['ignore', 'ignore', 'inherit'] });
let b = null, failed = 1;
const end = async () => {
  if (b) await b.close().catch(() => {});
  if (ws.exitCode === null && ws.signalCode === null) { const gone = new Promise(r => ws.once('exit', r)); ws.kill(); await gone; }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  process.exit(failed ? 1 : 0);
};
process.on('SIGINT', end);
let who = null, body = '', deny = false;
const g = connect({ server: W + '/', site: 'docs', base: '/docs/', secret: SECRET, viewer: () => who });
http.createServer((req, res) => {
  if (deny && req.url.includes('/_embed/')) { res.statusCode = 401; res.setHeader('Content-Type', 'application/json'); return res.end('{"error":"sign in"}'); }
  g.gateway(req, res, () => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(`<!doctype html><html><head><title>Host</title><link rel="stylesheet" href="/_vault/_static/websidian-embed.css"><script src="/_vault/_static/websidian-embed.js" defer></script></head><body>${body}</body></html>`); });
}).listen(P2, '127.0.0.1');

(async () => {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(W + '/_health')).ok) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
  b = await (BROWSER === 'chrome' ? playwright.chromium.launch({ channel: 'chrome' }) : playwright[BROWSER].launch());
  console.log(`${BROWSER} ${b.version()}`);
  const ctx = await b.newContext({ viewport: { width: 1100, height: 850 } });
  const page = await ctx.newPage(), errs = []; page.on('pageerror', e => errs.push(e.message));
  let calls = []; page.on('request', r => { if (/_embed|_nav/.test(r.url())) calls.push(decodeURIComponent(r.url().replace(/^http:\/\/[^/]+/, ''))); });
  let bad = 0;
  const check = async (name, f) => { let r; try { r = await f(); } catch (e) { r = 'ERR ' + e.message.slice(0, 250); } if (r !== true) bad++; console.log((r === true ? '✔ ' : '✘ ') + name + (r === true ? '' : '  ' + JSON.stringify(r))); };
  const sleep = ms => page.waitForTimeout(ms), ev = (f, a) => page.evaluate(f, a), all = s => page.locator(s).count();
  const V = (x = '') => `<websidian-vault id="v" src="/_vault/docs/" ${x}></websidian-vault>`;
  let n = 0;
  const open = async (html, hash = '') => { body = html; calls = []; await page.goto('about:blank'); await page.goto(`${H}/p${++n}${hash}`); await page.waitForSelector('.wsd-doc', { timeout: 6000 }).catch(() => {}); await sleep(500); };
  const asked = s => calls.filter(c => c.includes(s)).length, full = () => calls.filter(c => /site\.json$/.test(c)).length;
  const D = p => `details[data-wsd-folder="${p}"]`;

  await check('menu: one level first, a folder loads when opened, once', async () => {
    await open(V() + '<websidian-nav id="nav" for="v" counts></websidian-nav>');
    const first = [await ev(() => Websidian.get('v').site.partial), await all('#nav a[data-wsd-path^="Module 03/Lesson"]'), asked('/folder'), await page.locator(D('Module 03/') + ' .wsd-count').first().innerText()];
    await page.locator(D('Module 03/') + ' > summary').click({ position: { x: 3, y: 5 } }); await page.waitForTimeout(500);
    const second = [await all('#nav a[data-wsd-path^="Module 03/Lesson"]'), asked('folder?path=Module 03/'), await ev(d => document.querySelector(d).open, D('Module 03/'))];
    await page.locator(D('Module 03/') + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(200); await page.locator(D('Module 03/') + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(300);
    const third = [asked('folder?path=Module 03/'), full()];
    return first[0] === true && first[1] === 0 && first[2] === 0 && Number(first[3]) >= 32 && second.join() === '30,1,true' && third.join() === '1,0' || [first, second, third];
  });
  await check('menu: folders stay open or closed when the page changes', async () => {
    await page.locator(D('Module 03/Deep/') + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(400);
    await page.locator(D('Module 03/Deep/Inner/') + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(400);
    await page.click('#nav a[data-wsd-path="Module 03/Deep/Inner/Bottom"]'); await sleep(600);
    const a = [await page.locator('.wsd-doc').innerText(), await ev(d => d.map(x => document.querySelector(x).open), [D('Module 03/'), D('Module 03/Deep/'), D('Module 03/Deep/Inner/')]), await page.locator('#nav [aria-current]').getAttribute('data-wsd-path')];
    await page.locator(D('Module 04/') + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(400);
    await page.locator('#nav a[data-wsd-path="Module 04/Lesson 02"]').click(); await sleep(500);
    await page.locator(D('Module 03/') + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(200);
    await page.locator('#nav a[data-wsd-path="Module 04/Lesson 03"]').click(); await sleep(500);
    const c = await ev(d => d.map(x => document.querySelector(x).open), [D('Module 03/'), D('Module 04/')]);
    return /Bottom/.test(a[0]) && a[1].join() === 'true,true,true' && a[2] === 'Module 03/Deep/Inner/Bottom' && c.join() === 'false,true' || [a, c];
  });
  await check('a direct link deep in the site: its folders open and the page is marked', async () => {
    await open(V() + '<websidian-nav id="nav" for="v"></websidian-nav><websidian-breadcrumbs id="c" for="v"></websidian-breadcrumbs>', '#/Module%2003/Deep/Inner/Bottom'); await sleep(600);
    const r = [await page.locator('#nav [aria-current]').getAttribute('data-wsd-path'), await page.locator('#nav [aria-current]').isVisible(), await page.locator('#c').innerText(), full()];
    return r[0] === 'Module 03/Deep/Inner/Bottom' && r[1] && /Deep/.test(r[2]) && r[3] === 0 || r;
  });
  await check('open-depth opens nothing on a level with many folders; root= and mode=tabs work', async () => {
    await open(V() + '<websidian-nav id="a" for="v" open-depth="2"></websidian-nav><websidian-nav id="b" for="v" root="Module 03/"></websidian-nav><websidian-nav id="t" for="v" mode="tabs"></websidian-nav><websidian-nav id="l" for="v" mode="list" root="Zoo"></websidian-nav>'); await sleep(500);
    const r = [await ev(() => [...document.querySelectorAll('#a details[open]')].filter(d => d.getBoundingClientRect().height > 0 && d.checkVisibility()).map(d => d.dataset.wsdFolder).join()), await all('#b a[data-wsd-path^="Module 03/Lesson"]'), await all('#t a'), await all('#l a'), full()];
    return r[0] === '' && r[1] === 30 && r[2] >= 31 && r[3] === 450 && r[4] === 0 || r;
  });
  await check('cards, lists, files and fields (also inherited) on one page', async () => {
    await open(V() + '<websidian-cards id="c1" for="v" folder="Module 07/" show="notes" limit="5"></websidian-cards><websidian-cards id="c2" for="v" follow></websidian-cards><websidian-list id="l1" for="v" folder="./" sort="-year" limit="3"><template><i>{title}</i></template></websidian-list><websidian-files id="f1" for="v" folder="./"></websidian-files><websidian-field id="i1" for="v" name="level" inherit></websidian-field><websidian-cards id="c3" for="v" folder="No such folder/"></websidian-cards>', '#/Module%2004/Lesson%2002'); await sleep(800);
    const r = [await all('#c1 .wsd-card'), await all('#c2 .wsd-card'), await page.locator('#l1').innerText(), await page.locator('#f1').innerHTML(), await page.locator('#i1').innerText(), await all('#c3 .wsd-card'), full()];
    return r[0] === 5 && r[1] >= 30 && /M4 L30/.test(r[2]) && /badge/.test(r[3]) && r[4] === 'L4' && r[6] === 0 || r;
  });
  await check('numbered menu, reading-order pager, progress and "complete & next" load the whole list, once', async () => {
    await open(V('track-progress') + '<websidian-nav id="nav" for="v" numbered></websidian-nav><websidian-pager id="p" for="v" sequence="tree"></websidian-pager><websidian-progress id="g" for="v"></websidian-progress><websidian-complete id="k" for="v" advance></websidian-complete><websidian-cards id="c" for="v"></websidian-cards>', '#/Module%2003/Lesson%2030'); await sleep(1500);
    const r = [full(), asked('/folder'), await page.locator('#nav .wsd-num').count(), await page.locator('#p').innerText(), await page.locator('#g').innerText(), await page.locator('#c').innerText().then(t => /0\/\d+ done/.test(t)), await ev(() => Websidian.get('v').order().length)];
    await page.click('#k button'); await sleep(800);
    const s = [decodeURIComponent(page.url().split('#')[1]), await page.locator('#g').innerText(), await page.locator('#nav [aria-current]').isVisible()];
    return r[0] === 1 && r[2] > 1300 && /Next/i.test(r[3]) && /0 of 1\d\d\d/.test(r[4]) && r[5] && r[6] > 1300 && s[0] !== '/Module 03/Lesson 30' && /1 of/.test(s[1]) && s[2] || [r, s];
  });
  await check('the websidian:tree event, and order() fills later', async () => {
    await open('<script>window.T=0;addEventListener("websidian:tree",function(){T++})</script>' + V());
    const a = await ev(() => [T, Websidian.get('v').order().length]); await sleep(800); const c = await ev(() => [T, Websidian.get('v').order().length]);
    return a.join() === '0,0' && c[0] === 1 && c[1] > 1300 || [a, c];
  });
  await check('a folder that cannot be loaded: nothing breaks, and it works later', async () => {
    await open(V() + '<websidian-nav id="nav" for="v"></websidian-nav>');
    await page.route('**/_embed/folder*', r => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"busy"}' }));
    const s = page.locator(D('Module 09/') + ' > summary'); await s.click({ position: { x: 3, y: 5 } }); await sleep(400);
    const a = [await all('#nav a[data-wsd-path^="Module 09/Lesson"]'), await all('.wsd-doc')];
    await page.unroute('**/_embed/folder*'); await sleep(5200); await s.click({ position: { x: 3, y: 5 } }); await sleep(100); await s.click({ position: { x: 3, y: 5 } }); await sleep(500);
    const c = await all('#nav a[data-wsd-path^="Module 09/Lesson"]');
    return a.join() === '0,1' && c === 30 || [a, c];
  });
  await check('signed in: a private folder is in the menu; after reset it is gone', async () => {
    who = { user: 'sara', groups: ['member'] }; await open(V() + '<websidian-nav id="nav" for="v"></websidian-nav>');
    await page.locator(D('Module 05/') + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(500);
    await page.locator(D('Module 05/Members/') + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(500);
    const a = await page.locator('#nav').innerHTML().then(t => /Secret plan/.test(t));
    who = null; await ev(() => Websidian.reset()); await sleep(1200);
    const t = await page.content();
    const m = page.locator(D('Module 05/')); if (!await m.evaluate(d => d.open)) { await m.locator('> summary').click({ position: { x: 3, y: 5 } }); } await sleep(500);
    const c = [/Secret plan|Members/.test(t), /Secret plan|Members/.test(await page.content()), await all('#nav a[data-wsd-path^="Module 05/Lesson"]')];
    return a && !c[0] && !c[1] && c[2] === 30 || [a, c];
  });
  await check('a folder request is refused (session ended): private things are cleared', async () => {
    who = { user: 'sara', groups: ['member'] }; await open(V() + '<websidian-nav id="nav" for="v"></websidian-nav>');
    await page.locator(D('Module 05/') + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(500);
    const a = await page.content().then(t => /Members/.test(t));
    who = null; deny = true; await page.locator(D('Module 06/') + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(800);
    const r = [await ev(() => !!Websidian.get('v').site), await page.locator('body').innerText().then(t => t.slice(0, 200)), await page.locator('#nav').innerHTML().then(t => /Members/.test(t))];
    deny = false; return a && !r[0] && !r[2] || [a, r];
  });

  // Websidian's own site
  const O = 'details.nav-folder[data-nav="Module 09"]';
  await check("own site: folder opens its list, the page's folder is open, the page is marked", async () => {
    calls = []; await page.goto(W + '/docs/' + encodeURIComponent('Module 03') + '/' + encodeURIComponent('Lesson 05')); await sleep(400);
    const html = (await (await fetch(page.url())).text()).length;
    const a = [await page.locator('.nav-note.is-current').innerText(), await page.locator('.nav-note.is-current').isVisible(), await all(O + ' a.nav-note:not(.nav-wait)')];
    await page.locator(O + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(500);
    const c = [await all('details.nav-folder[open] a.nav-note[href*="Module%2009/Lesson"]'), calls.length];
    console.log(`    (that page is ${(html / 1024).toFixed(0)} KB)`);
    await page.locator('details.nav-folder[open] a.nav-note[href*="Module%2009/Lesson"]').nth(3).click(); await sleep(500);
    const d = [decodeURIComponent(page.url()), await page.locator('.nav-note.is-current').isVisible()];
    return a[0] === 'M3 L5' && a[1] && a[2] === 0 && c.join() === '30,1' && /Module 09\/Lesson 04/.test(d[0]) && d[1] || [a, c, d];
  });
  await check('own site: a long list shows 200 and the page itself, then the rest; the mark stays', async () => {
    await page.goto(W + '/docs/Zoo/' + encodeURIComponent('Animal 433')); await sleep(400);
    const z = 'a.nav-note[href*="/Zoo/"]', a = [await all(z), await page.locator('button.nav-more').innerText(), await page.locator('.nav-note.is-current').innerText()];
    await page.locator('button.nav-more').click(); await sleep(600);
    const c = [await all(z), await all('button.nav-more'), await page.locator('.nav-note.is-current').innerText(), await page.locator('.nav-note.is-current').getAttribute('aria-current')];
    return a[0] === 201 && /249/.test(a[1]) && a[2] === 'Animal 433' && c.join() === '450,0,Animal 433,page' || [a, c];
  });
  await check('own site in shell mode: loaded links keep the mode and theme; nothing private is listed', async () => {
    await page.goto(W + '/docs/?shell=1&theme=dark&chrome=tree'); await sleep(400);
    await page.locator(O + ' > summary').click({ position: { x: 3, y: 5 } }); await sleep(500);
    const l = page.locator('a.nav-note[href*="Module%2009/Lesson"]').first(), href = await l.getAttribute('href');
    const priv = [await (await fetch(W + '/docs/_nav?path=Module%2005')).text(), (await fetch(W + '/docs/_nav?path=Module%2005/Members')).status];
    return /shell=1/.test(href) && /theme=dark/.test(href) && /chrome=tree/.test(href) && !/Members|Secret/.test(priv[0]) && priv[1] === 404 || [href, /Members|Secret/.test(priv[0]), priv[1]];
  });
  await check('own site without scripts: a closed folder still has a link to its page', async () => {
    const c2 = await b.newContext({ javaScriptEnabled: false }), p = await c2.newPage(); await p.goto(W + '/docs/');
    const href = await p.locator(O + ' a').first().getAttribute('href'); const r = await p.goto(new URL(href, W).href); await c2.close();
    return r.status() === 200 || [href, r.status()];
  });
  await check('a new note appears after a reload, with one file looked at', async () => {
    const st = async () => (await (await fetch(W + '/_stats')).json()).sites[0].work, s0 = await st();
    w('Module 09/Lesson 99.md', 'New lesson'); await sleep(1300); const s1 = await st();
    await page.goto(W + '/docs/' + encodeURIComponent('Module 09') + '/' + encodeURIComponent('Lesson 99')); await sleep(300);
    const r = [await page.locator('.nav-note.is-current').innerText(), s1.checked - s0.checked, s1.scans - s0.scans];
    return r[0] === 'Lesson 99' && r[1] >= 1 && r[1] <= 3 && r[2] === 0 || r;
  });

  // The keyboard, and what assistive technology is told.
  const focus = () => ev(() => { const e = document.activeElement; return e ? e.tagName + ' ' + (e.textContent || '').trim().slice(0, 30) : ''; });
  await check('kit: a folder opens with the keyboard, loads, keeps the focus, and its links can be followed', async () => {
    await open(V() + '<websidian-nav id="nav" for="v"></websidian-nav>');
    await page.locator(D('Module 03/') + ' > summary').focus(); const a = await focus();
    await page.keyboard.press('Enter'); await sleep(700);
    const c = [await ev(d => document.querySelector(d).open, D('Module 03/')), await focus(), await all('#nav a[data-wsd-path^="Module 03/Lesson"]')];
    await page.locator('#nav a[data-wsd-path="Module 03/Lesson 04"]').focus(); await page.keyboard.press('Enter'); await sleep(700);
    const d = await page.locator('.wsd-doc').innerText();
    return c[0] && c[1] === a && /^SUMMARY/.test(a) && c[2] === 30 && /Lesson 4 of module 3/.test(d) || [a, c, d.slice(0, 80)];
  });
  await check('kit: "complete" and menu links keep the focus when they are drawn again, and nothing takes it from elsewhere', async () => {
    await open(V('track-progress') + '<websidian-nav id="nav" for="v"></websidian-nav><websidian-complete id="k" for="v"></websidian-complete><input id="mine">', '#/Module%2003/Lesson%2004');
    await page.locator('#k button').focus(); await page.keyboard.press('Enter'); await sleep(400);
    const a = [await focus(), await page.locator('#k button').getAttribute('aria-pressed')];
    await page.locator('#nav a[data-wsd-path="Module 03/Lesson 06"]').focus(); await page.keyboard.press('Enter'); await sleep(700);
    const c = await focus();
    await page.locator('#mine').focus(); await ev(d => { document.querySelector(d).open = true; }, D('Module 08/')); await sleep(700);
    const d = await ev(() => document.activeElement.id);
    return /^BUTTON/.test(a[0]) && a[1] === 'true' && !/^BODY/.test(c) && d === 'mine' || [a, c, d];
  });
  await check('own site: the same with the keyboard', async () => {
    await page.goto(W + '/docs/'); await sleep(300);
    const s1 = page.locator(O + ' > summary'); await s1.focus(); await page.keyboard.press('Enter'); await sleep(700);
    const a = [await ev(o => document.querySelector(o).open, O), await focus()];
    await page.locator('details.nav-folder[open] a.nav-note[href*="Module%2009/Lesson"]').first().focus(); await page.keyboard.press('Enter'); await sleep(700);
    return a[0] && /^SUMMARY/.test(a[1]) && /Module 09\/Lesson/.test(decodeURIComponent(page.url())) || [a, page.url()];
  });
  await check('"Show more" keeps the focus in the list', async () => {
    await page.goto(W + '/docs/Zoo/' + encodeURIComponent('Animal 433')); await sleep(400);
    await page.locator('button.nav-more').focus(); await page.keyboard.press('Enter'); await sleep(800);
    const at = await ev(() => { const e = document.activeElement; return e.tagName + ' ' + (e.getAttribute('href') || ''); });
    return /^A .*\/Zoo\//.test(at) || at;
  });
  // Every link, button and field has a name, pictures have alt, ids are used once, the menu and the text are landmarks.
  const a11y = () => ev(() => {
    const out = [], seen = new Set(), vis = e => e.checkVisibility ? e.checkVisibility() : e.offsetParent !== null;
    const name = e => (e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') || '').split(' ').map(i => (document.getElementById(i) || {}).textContent || '').join('') || (e.labels && e.labels[0] && e.labels[0].textContent) || e.textContent || e.getAttribute('title') || e.getAttribute('placeholder') || [...e.querySelectorAll('img[alt]')].map(i => i.alt).join('') || '').trim();
    for (const e of document.querySelectorAll('a[href],button,summary,input:not([type=hidden]),select,textarea')) if (vis(e) && !name(e)) out.push('no name: ' + e.outerHTML.slice(0, 120));
    for (const e of document.querySelectorAll('img:not([alt])')) out.push('no alt: ' + e.outerHTML.slice(0, 120));
    for (const e of document.querySelectorAll('[id]')) { if (seen.has(e.id)) out.push('id used twice: ' + e.id); seen.add(e.id); }
    if (!document.querySelector('nav,[role=navigation]')) out.push('no navigation landmark');
    if (document.querySelectorAll('[aria-current=page]').length < 1) out.push('the current page is not marked');
    if (!document.documentElement.lang) out.push('no language');
    return out;
  });
  await check('kit: names, landmarks, the current page, and ids', async () => {
    await open(V() + '<websidian-nav for="v" label="Docs"></websidian-nav><websidian-search for="v"></websidian-search><websidian-pager for="v"></websidian-pager><websidian-breadcrumbs for="v"></websidian-breadcrumbs><websidian-toc for="v"></websidian-toc>', '#/Module%2003/Lesson%2004'); await sleep(500);
    const r = (await a11y()).filter(x => x !== 'no language');   // the host page's own
    return !r.length || r;
  });
  await check('own site: names, landmarks, the current page, and ids', async () => {
    await page.goto(W + '/docs/' + encodeURIComponent('Module 03') + '/' + encodeURIComponent('Lesson 05')); await sleep(400);
    const r = await a11y(); if (!await all('main')) r.push('no main landmark');
    return !r.length || r;
  });
  await check('no page errors', async () => !errs.length || errs);
  failed = bad; console.log(bad ? `${bad} check(s) failed` : 'all checks passed');
})().catch(e => console.error(e)).finally(end);
