---
title: Testing
tags: [websidian, internals]
updated: 2026-12-08
order: 4
description: Running and extending the suite
---
# Testing

```bash
npm test                        # or: npm test -- --test-reporter=tap
npm run check -- --site profiles   # company folders (only reads)
npm run load -- --companies 1000   # load test on an invented site, removed at the end
npm run browser -- firefox         # chrome, firefox or webkit; needs Playwright
```
`test/run.js` lists the test files, because Node 20 doesn't expand patterns. On 2026-12-01: 468 tests on Windows (1 skipped), and 467 on Linux without the Open WebUI test. All the others passed.

Node's built-in test runner: 370 tests on 2026-11-18 with the embed kit (`test/embed.test.js`: the `_embed` API, its CORS rules per site, the kit's files — on port range 24200–24799, which no other file uses), 361 on 2026-09-23 with the Open WebUI sync check (348 earlier that day with the agent panel, 330 before it, 323 on 2026-09-21, 221 on 2026-09-16, 156 on 2026-09-13, 123 on 2026-09-11).

Hermes plugin: `cd integrations/hermes/websidian` then `python -m unittest discover` — 98 tests on 2026-09-16 (71 before the version stamps and the second skill) ([[Hermes plugin]]).

OpenClaw plugin: part of `npm test` (`integrations/openclaw/websidian/test/*.test.js`, 98 tests on 2026-09-23): the guard, links/sites/tracker, runtime config + secrets + proxy rules, the sign-in route over a real HTTP server (`handler.test.js`), the Memory model and its Gateway-authenticated route (`memory.test.js`), the browser Control UI plugin and the manifest rules the Gateway applies to its files (`control-ui.test.js`), and `register()` against a fake plugin API ([[OpenClaw plugin]]).

> [!tip] A real Gateway finds what a fake API cannot
> The first version of the Memory route was `/plugins/websidian/memory`, nested under the stand-alone prefix. Every unit test passed; OpenClaw refused it outright — *"http route overlap rejected"* — and registered one route instead of two. The fake plugin API in `plugin.test.js` has no opinion about route overlap, so nothing short of `openclaw plugins inspect websidian --runtime` against a real 2026.9.5 could have caught it. Install the release from npm into a scratch directory, point `plugins.load.paths` at the checkout, and run the Gateway in the foreground (`openclaw gateway --allow-unconfigured`; `gateway start` refuses a non-default state dir). OpenClaw 2026.9.5 needs Node 24.16+ or 26.1+ — it exits on Node 25 because `node:sqlite` truncates text at an embedded NUL there.

> [!warning] Three paths have no test at all
> The supervisor's spawn/restart cycle (only its two early-return failures are covered), an end-to-end request through the proxy (the header helpers are unit-tested, the streaming path is not), and the sign-in lockout after ten failures. Named by the 2026-09-20 audit — [[Improvements backlog|A14]].

> [!tip] Guard the adapters, not only the detector
> The 2026-09-17 differential run compared `find_active_content` with `findActiveContent` and nothing else, and both bypasses found on 2026-09-20 sat in the code *around* it: the multi-edit simulation and path resolution for a file that does not exist yet. Any new tool adapter needs its own bypass test — write one that fails before the fix. To compare the guard with the Python reference again, feed both `find_active_content` and `findActiveContent` the same inputs — the 2026-09-17 run over 140 inputs is described in the [[Work log]]. Live checks need a container: `docker run` `alpine/openclaw` with a state dir bind-mounted, the plugin under `plugins.load.paths`, then `openclaw plugins inspect websidian --runtime` and the HTTP probes listed in [[OpenClaw plugin#Is it really installed?]].

| File | Covers |
|---|---|
| `test/render.test.js`, `features.test.js` | Every Obsidian construct on the site |
| `test/excalidraw.test.js` | Excalidraw: the plugin's file format, the safe scene, embed markup, drawing pages, the JSON route, `untrusted` and `excalidraw: "image"` sites, the editor preview |
| `test/bases.test.js` | Bases expressions and tables |
| `test/graph.test.js`, `graph-ui.test.js` | Graph data and layout |
| `test/vault.test.js` | Index and link resolution |
| `test/cache.test.js` | Both cache layers |
| `test/incremental.test.js` | Only changed files are processed — [[#Only changed files]] |
| `test/search-worker.test.js` | Search in a worker: the same answers as without one, notes that become private meanwhile, a worker that stops |
| `test/index-store.test.js` | The saved index (ports 31800–32199): the same result as reading every note, hidden changes, damaged files, nothing private left on disk |
| `test/check-folder.test.js` | `npm run check`: what it reports, what it doesn't, and that it writes nothing |
| `test/hardening.test.js` | Auth, rate limits, SEO, webhook signatures, search |
| `test/untrusted.test.js` | `untrusted` sites: no raw HTML, CSP, attachment allowlist, snippets default |
| `test/agents.test.js` | The agent panel: each backend's argv and parser against what the real CLIs print, per-agent config, skills, the context sent once, diffs, and the HTTP flow (session reuse, edit + revert, a write in Review, failures, safe rendering) against `test/fake-agent.js` — [[Agents in the editor]] |
| `test/editor-guards.test.js` | `edit.protect`, memory limits, sign-in 429, symlink/junction refusal |
| `test/proxy-auth.test.js` | `proxyAuth`: secret, address, user name cleaning, editor and site auth, denied fallback |
| `test/dotpath.test.js` | Install and vault under a dot-folder (`~/.hermes`): editor modules and attachments still served |
| `test/editor.test.js` | Editor login, gates, API, import map, module serving, settings |
| `test/cm-editor.test.js` | Editor modules in Node: syntax, link resolution, commands, suggestions, table and properties models |
| `test/server.test.js`, `server-ops.test.js` | The real server over HTTP, including who may read `/_stats` and the full `/_health` |
| `test/shutdown.test.js` | `SIGTERM`/`SIGINT`: a download in progress finishes, new connections are refused, a stuck one is cut after `WEBSIDIAN_STOP_WAIT_MS`, a second signal stops at once. Skipped on Windows, which can't send signals to another process. Run it in Linux: `docker run --rm -v "<repo>:/src:ro" node:22-bookworm sh -c "cp -r /src /w && cd /w && npm test"` |
| `test/hermes-install.test.js` | The *installed* layout (a copy, as `deploy/install-local.*` makes it): `/_health`, untrusted CSP + `nosniff`, every `/_static` and `/_vendor` asset resolving |
| `test/docs-links.test.js` | This vault: every `[[wikilink]]` and embed resolves, every note has `title`/`tags`/`updated` |

## Page security
`test/access.test.js` starts a real Websidian and a real host with its own cookie sign-in (ports 26400–27599). It tests two companies as several users, interleaved, and looks for leaks in pages, raw files, search, graph, backlinks, embedded notes, tables, sitemap, file lists, ETags and the helper's cache. It also covers forged identities, odd paths, the editor, hostile HTML and refused sessions.

> [!tip] After changing `src/access.js` or `src/vaultindex.js`, break it on purpose
> On 2026-11-29 five protections were removed one at a time: the graph reset, the rescan override, the check on fresh frontmatter, ignoring upper and lower case, and the per-reader cache. The first version of the tests **missed the graph reset**. A direct test was added, and now each of the five makes at least one test fail. A green run alone doesn't show that a protection is tested.

In the browser: `npm run demo:embed`, then <http://127.0.0.1:8094/companies/>. Switch users in the top bar, and compare with the table in [[Page parts and page security#Who sees what]]. Also try it with JavaScript off, after signing out with the page open, and after copying in a company folder.

**Ports:** every test file that starts a server has its own range, so files running at the same time can't clash. Give a new file a range that no other file uses (`grep -rn "Math.random() \*" test`).

## Only changed files
`test/incremental.test.js` (ports 29000–29399) asks two questions:

- **Is the result right?** It makes random changes (edits, moves, deletions, upper and lower case, access) and compares the index, the public view and the signed-in views with a separate calculation **from scratch**. A failure prints its seed. To repeat it in PowerShell:

```powershell
$env:SEED=123; node --test test/incremental.test.js; Remove-Item Env:SEED
```

- **Is it only the necessary work?** It counts files checked, full scans and pages rendered again. It also covers the watchdog, the safety check, search during constant changes, and large-site data over HTTP.

On 2026-11-29, the random changes found a real bug: Windows can report a path with different capital letters, and 21 of 25 sequences failed. After the fix, all 25 passed: 4,500 batches of changes, with the vault, the public view and four signed-in views compared each time. Then 16 protections were removed one at a time. **Two removals weren't caught at first**, so tests were added. Now all 16 are caught.

> [!tip] Compare with a different method
> Test data can hide bugs too. One test used made-up words so similar that typo-tolerant search matched the wrong ones. Measurements can also be misread: 1,208 pages looked like they were rendered because of one added file. They were the normal cost of visiting 5,000 pages when memory keeps 2,000. **Always run the same test with no change, then compare.**

**Test on Linux too.** Windows can't show how Linux reports changes: the first Linux run led to a serious bug. Without network access, with a Docker image that is already there, copy the project **without** Windows' mount for `node_modules` (reading packages through it was so slow that servers didn't start in time), and run `npm test` as a normal user. After an edit, also **replace** a file (write a new one and rename it over the old one), and then edit it again.

**Load test** (`test/tools/load.js`): it compares search with and without a worker, and starts with and without a saved index, on the same invented site. Don't run anything else meanwhile. It says so if the server stops by itself.

**Large-site browser check** (`test/tools/browser.js`). It needs `playwright-core` and matching browsers. Set `WEBSIDIAN_PLAYWRIGHT` to the folder of `playwright-core`. Each version works only with its own Firefox and WebKit. On 2026-12-01, 22 checks passed in each of Chrome 158, Firefox 146 and WebKit 26, with no page errors, on 1,400 notes:
- **Kit:** folders that load when opened, remembered open folders, direct links, parts that load everything, failed and refused requests, sign-out with private folders.
- **Websidian's own menu:** lists over 200 items, shell mode, no JavaScript, and a new note appearing.
- **Keyboard and assistive technology:** opening folders and following links with the keyboard, keeping the focus after a redraw, names of links and buttons, landmarks, the current page, and repeated ids. This isn't a test with a real screen reader, and WebKit isn't Safari itself.

## The run that stops without a reason
It's a stop in Node 25.1.0 that also happens without Websidian: see [[Known issues#Development]]. Use Node 24 to tell it from a real failure. To keep the full output if it happens again:

```powershell
node test/run.js --test-reporter=tap *> test-run.txt
```

> [!tip] Count runs, and check that they ran
> An empty test file never stopped, so it showed nothing. A small server stopped about once in 290 runs. Repeat the smallest program that fails on both versions, and count. Always read the number of tests too: exit code 0 can belong to a later command, such as `cat`.

Don't use `fetch` in tests for large answers that aren't read at once: in Node 24.22.1 it can stop the test process.

## Reviews and attacks
- `test/robust.test.js` (ports 28200–28799) repeats the attacks from the 2026-11-29 security review: crashing requests and notes, scans during requests, slow text (3 s limit for each input), huge embeds, and traces of hidden files.
- `test/embed-host.test.js` runs the host helper against a stand-in server that can fail or hang. It covers unusual HTML, several vaults, non-English addresses, wrong settings, outages and ES modules, including a server bundled as ES modules where `require` throws.
- **Not in `npm test`:** the framework checks in [[Fitting into any site#What was tested]]. They used temporary installs of the frameworks and Chrome, and aren't stored in the project ([[Improvements backlog]], 14r).

> [!tip] Read what your tests expect
> On 2026-11-29 a new test *expected* a note's value to become a `<script>` tag: its expected value was built in such a complicated way that nobody noticed. Write expected values out in full. Removing each new protection on purpose also found two that nothing tested.

## The embed kit in a browser
`npm run demo:embed` starts Websidian on 8093 and the six host pages on 8094 — a different origin, so CORS is exercised as on a real site. Bump the `?v=` on the kit's URLs in `demo/embed/*.html` after changing `public/websidian-embed.*`: `/_static/` is cached as immutable. Check each page at desktop and phone width (`document.documentElement.scrollWidth` must not exceed the window), a deep link with a `#heading`, search with `/` and Ctrl+K, and the console of a **fresh** browser profile (an old one may hold font responses cached before a CORS change) — [[Embedding in your website]].

Server-side rendering: open `http://127.0.0.1:8094/guides/…` once with JavaScript turned off (a Playwright context with `javaScriptEnabled: false`) — the guide, TOC, related guides and cards must be there — and once with it on, watching the network: the first load asks for `_embed/site.json` only, never `_embed/page` for the page already rendered. `test/embed-ssr.test.js` covers the endpoint, the sitemap and the helper.

## Manual checks in a browser
Unit tests do not cover clicking and typing in widgets. Before calling an editor change done, check on a **copy of a real vault** (not only the demo), with real mouse and keyboard input:
- [ ] long table with bold first column: click, type, `Tab`, `Esc`
- [ ] Properties: change text, add and remove a tag
- [ ] plain click on a link edits it; `Ctrl`+click follows
- [ ] an Arabic note: lines run right to left
- [ ] an Arabic note **without** `lang:` (as an agent writes it): the whole page is right to left, an English line inside it is not
- [ ] `[[` suggestions, `Ctrl+O`, `Ctrl+P`
- [ ] click the line just below a table or the properties (lands on that line)
- [ ] if it will be installed under a dot-folder (`~/.hermes`), test from such a path too

> [!tip] Lesson from 2026-09-11
> The first editor version passed its tests on a toy note and failed on a real client vault (raw tables, raw YAML, clicks following links). Always test with real content.
