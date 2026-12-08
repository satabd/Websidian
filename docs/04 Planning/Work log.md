---
title: Work log
tags: [websidian, log]
aliases: [Changelog]
updated: 2026-12-08
order: 5
description: What changed each session, newest first
---
# Work log

Newest first. One entry per working session: what changed, what was learned, what is next.

## 2026-12-08 — no details of other projects before the repo goes public
The repo is public, so the PR was checked before merging.

- **Secrets:** no passwords, keys or tokens. The only values are test values and a demo secret labelled "not for real use".
- **Other projects:** the PR named a private app, its branch, file paths and test counts, and recorded what its live site showed when signed in as its owner. These are removed. The pilot is now "a private React and Express app", and its lessons stay.
- **The mockup is now an invented site:** the mockup page is `demo/embed/fieldhub.html` ("FieldHub", teal instead of amber), and its vault is `demo/fieldguides`. Its field note is the invented "North Ridge field". Five screenshots were taken again.
- **Learned:** the earlier commits of the branch were already pushed to the public repo. Removing text in a new commit doesn't remove it from those commits.

## 2026-12-08 — a clean stop, and private server counters
The two gaps from the health check below are fixed.

- **Clean stop.** On `SIGTERM` (`docker stop`, systemd, Kubernetes) or `SIGINT` (Ctrl+C), Websidian takes no new connections. It lets requests in progress finish for up to 8 s (`WEBSIDIAN_STOP_WAIT_MS`), and closes idle keep-alive connections at once. It also stops watchers and agent processes, saves the index and stops the search worker, then exits 0. A second signal stops it at once (exit 1). While stopping, `/_health` answers 503. `docker-compose.yml` now has `init: true`.
  - Measured in a container run like the Dockerfile (`node` as the first process, no `--init`): `docker stop` went from 10 s with exit code 137 to 1.4 s with exit 0. The server itself stopped in 29 ms.
- **Server counters are private.** `/_stats` and the full `/_health` (site names, note counts, version) answer only a request with `adminToken` or a site's `edit.token` (`Authorization: Bearer`), or a direct request on the same computer. Everyone else gets `{"ok":true}` from `/_health` and 404 from `/_stats`. A request with `X-Forwarded-For`, `Forwarded` or `X-Real-IP` doesn't count as local. So Docker's health check, the Hermes and OpenClaw supervisors and API clients that send a site's token keep working.
- **Tests:** a new `test/shutdown.test.js` (3 tests) and a new test in `server-ops.test.js`. On Windows, 469 passed, 0 failed and 4 skipped, because Windows can't send a signal to another process. On Linux with Node 22.23.4 in Docker, all 473 passed. With both fixes removed on purpose, all 4 new tests failed.
- **Learned:** a reverse proxy on the same computer that doesn't add `X-Forwarded-For` would let visitors read the counters. Caddy and Traefik add it by default. nginx needs `proxy_set_header X-Forwarded-For`.

## 2026-12-08 — a health check: is it ready for production, and is it fast?
No code changed. Checked on the code of commit `793fb78`.

- **Load test** (`npm run load -- --companies 1000`, Node 24.22.1, same laptop, one run): no server crash.
  - Start: 2.6 s, or 2.0 s with a saved index. The first start after a reboot took 7.7 s, because the disk cache was empty.
  - Profiles as data: 3,319/s. Photos: 3,696/s. Signed-in companies: 2,099/s. Edits: 4 files checked, no full comparison.
  - Pages while 10 people search: 278/s with search on the main thread, 3,251/s with the worker.
  - These are lower than the run of 2026-12-01 (Node 25.1.0). Single runs on a laptop vary, so this is not proof of a slowdown. Run both versions on one Node to compare.
- **Pilot pages in a private app** (development mode, 10 at once): note page 885/s, sitemap 553/s, files API 337/s, profile 116/s. A missing profile is just as slow (126/s), so the profile's time is the app's own page, not Websidian. Websidian adds about 3 ms to a profile.
- **Found:**
  - The Dockerfile runs `node` as the container's first process without a handler for `SIGTERM`. `docker stop` waits 10 s and then kills it (exit code 137). Requests in progress are cut.
  - `/_stats` and `/_health` are open to anyone who can reach Websidian. They show site names, note counts and cache counters, not note text.
- **Not checked:** `npm audit` (it needs the registry), Linux speed, a real server, memory over days.

## 2026-12-07 — a pilot in a real app
The ask: is Websidian ready for search engines, does it fit into real sites easily, and how would a real app's public pages use it?

- **The pilot** is in a private React and Express app, and isn't public. It is off unless a setting names the Websidian server. A listed company can have a folder in a Websidian site, named by its slug:
  - The profile page's first HTML carries the folder's main note, projects and photos. The app keeps its own title, canonical link and JSON-LD.
  - The React profile shows the same HTML in a "From the company's files" section.
  - Each note has its own server-rendered page. A sitemap lists these pages, and `robots.txt` names it.
  - Images and files go through the app's `/_vault/` gateway, so Websidian stays on the internal network.
- **Found in the pilot:** Websidian serves every folder in the site, but the app must decide which companies are public. The pilot lets through only folders of listed companies. Pending, rejected and hidden companies, the list of all folders, and search across folders return 404.
- **Fixed in Websidian:** the helper crashed in a server bundled as ES modules (esbuild, as the app's build does): `Dynamic require of "fs" is not supported`. It now loads Node's own modules with `process.getBuiltinModule` when that exists. There's a new test in `test/embed-host.test.js`. It failed with the old code.
- **Tested:**
  - 23 checks of what a crawler sees on a throwaway database with one invented company. When the company was unlisted, 4 more checks passed. Removing the folder guard made 3 checks fail.
  - The production build serves the same pages.
  - The app's own type check and tests passed.
  - The profile was checked in a browser, with photos loading and no console errors.
  - Websidian's full suite had 468 passes, 1 skip and 0 failures, on Windows with Node 25.1.0.
- **Not tested:** a signed-in member, the Arabic page, a real company, the real server, or the look against the app's design. Note pages served by the helper alone show Mermaid diagrams as code.

## 2026-12-01 — everything left open after the watchdog

- **Asked for:** "fix all": the open problems, missing tests and listed improvements. Nothing was downloaded, pushed or put on a live site. Everything used Node versions, Docker images and browsers that were already on the computer.
- **Bugs found and fixed:**
  - **Linux missed edits.** After a program replaced a file (as many editors, sync tools and git do), Node's recursive watcher never reported later edits to it. It could take 5 minutes to notice them. Now each folder has its own watch (`src/folderwatch.js`). The Docker image runs on Linux, so it had this bug too.
  - **Windows folders mounted in Docker report nothing.** All four test changes went unheard. Websidian now recognises 9p, network and other shared file systems, and checks every minute. It does the same while a watcher that has heard nothing misses changes, or when Linux refuses some watches.
  - **The host helper could stop the host's website.** In Node 24.22.1, `fetch` can stop the whole process when a connection closes during a slow download. The earlier helper crashed in 2 of 3 test runs. It now uses `node:http`/`https`.
  - **Start-up sorted same-name notes again for each note.** With 5,000 `Services.md` files, building the index took 3.8 s and the public view 3.6 s. They now take 0.8 s and 0.6 s.
  - **The keyboard lost its place** when the kit drew a menu or button again, and after "Show more" on Websidian's own site. Kit 1.2.1.
  - **New folders were read several times:** 30 files in nested folders meant 120 checks. Now it's 30.
  - **`npm test` didn't run on Node 20,** which is supported. `test/run.js` now lists the files.
- **Added:**
  - **Search in a worker thread** from 1,000 notes (`searchWorker`). Access is decided on the main thread and checked again just before the answer.
  - **A saved index** for quicker starts (`saveIndex`, `src/indexstore.js`). It's off on sites with `access` unless the owner turns it on. Pages that such a site saved earlier are now removed at start.
  - **`npm run check`** finds missing properties, broken links, private or wrong link targets, and dates that have run out. It only reads.
  - **`npm run load` and `npm run browser`** keep the load test and the large-site browser check in the project.
- **The test-process stop:** the same exit code (`0xC0000409`) happens **without any Websidian code**. A small `node:http` script stopped silently 46 times in 13,176 runs on Node 25.1.0, and 0 times in 13,083 on Node 24.22.1 (both native Windows ARM64). In the six runs whose output was kept, it stopped after the server began listening and before all answers were finished. So a running server can be affected. **Use Node 24 or another tested LTS version, not 25.1.0** ([[Known issues#Development]]).
- **Result, 5,000 companies:** pages while 10 people search went from 95 to 5,054 a second. A start with the saved index takes 6.9 s instead of 15.3 s. The number of searches a second didn't improve (142 → 118).
- **Checked:**
  - Full suite on the final code, one run each: Windows with Node 25.1.0 and 24.22.1 (467 pass, 1 skipped), and Linux with Node 22 and 20 (467 pass, without the Open WebUI test). None failed, and no test process stopped.
  - Before that, the committed code ran 34 times on Node 24.22.1 with no such stop. Each run had one failure: the `fetch` problem above, in a test. The test no longer uses `fetch`.
  - Browsers: 22 checks each in Chrome 158, Firefox 146 and WebKit 26 (Safari's engine), with no page errors. They include keyboard use, names, landmarks and ids.
  - Deliberate breaks: 35 in search, the saved index, sorting and the watchdog, plus the retry, the old `fetch` helper and the old Linux watcher. All are caught (the old helper in 2 of 3 runs). Two breaks in the saved index weren't caught at first: one had no effect and was replaced, and both cases got a test.
  - The demo: company profile and guides, with no console errors.
- **Learned:**
  - Testing on the system people really use matters: the first Linux run found things that Windows could not show.
  - An exit code of 0 can come from the last command, not the test. One "finished" run had never started.
  - Three guesses about one failing test were wrong. A trace of each connection found the mistake, which was in the test.
- **Not done:** editing by companies (14p) needs the owner's decisions first. Not tested: real Safari, a real screen reader, NFS/SMB drives, Docker on macOS, real Next.js, Vue or WordPress sites, real visitors, and a live site. The Node 24 used here is OpenAI's signed copy, not the one from nodejs.org.
- **Next:** 14p, 14s, 14t and 14w — [[Improvements backlog]].

## 2026-11-29 (watchdog) — only changed files are processed

- **Asked for:** "it is not logical to process whole site every time. We need dog watch on the vault and only updated files processed." This is now in [[Decisions]].
- **Before:** there was already a watcher, but any change compared all files. Then the sign-in views were rebuilt, search rebuilt its whole index, and browsers downloaded the content list again. Adding a file made every saved page out of date. Ordinary pages also sorted all notes to find previous/next, and every page on Websidian's own site contained the whole menu.
- **Changed:**
  - **Index and watchdog** (`src/vaultindex.js`, `src/vault.js`): only the reported files are checked, and only the affected parts of the index change. A safety check finds missed changes, and `rescanSeconds` is now documented.
  - **Sign-in views** (`src/access.js`): a shared public view, plus only the extra files each reader can see.
  - **Saved pages** (`src/render.js`): each page records what it asked the vault, and is rendered again only if an answer changes.
  - **Search** (`src/search.js`): only changed notes are read again. Searches share one update, and access is checked for every result.
  - **Large sites:** above 500 notes, the kit (1.2.0) and Websidian's own menu load folders when they're opened. Lists are compressed. New: `_embed/folder`, `site.json?tree=auto`, `_nav`, `websidian:tree`.
  - **The editor, agents and host helper** use the new updates. The design is in [[Architecture#Only what changed]].
- **Result:** one added file now means 1 file checked, 0 full scans and 0 pages rendered again (with 1,000 or 1,500 pages already in memory). With 1,000 companies, 300 signed-in companies went from 11 to 5,354 pages a second. The first search went from 19 s to 1.5 s, and memory from 1,351 to 292 MB. Full table and limits: [[Known issues#Performance on large sites]].
- **Bugs found while testing, all fixed:**
  - **Upper and lower case on Windows:** changes reported with different capital letters were missed. Random changes compared with a calculation from scratch found this.
  - **MiniSearch's automatic cleanup** crashed when notes were added during it. It's off now, and old words are removed at once.
  - **`agents.test.js`** sometimes failed because it reused an old temporary file.
- **Checked:**
  - **Full test suite:** 13 complete runs on the final code (6 with `npm test`, 7 with the TAP report). **11 passed**: 440 pass, 0 fail, 1 skipped. In the other 2, one test file's process stopped before its tests ran, and every other test passed. The cause is unknown ([[Known issues#Development]]).
  - 25 random sequences: 4,500 batches of changes, all correct. 16 protections were removed one at a time, and all 16 removals are now caught (two weren't at first).
  - Chrome: 15 new checks on a 1,400-note site, plus the existing checks for starting, stopping and addresses (30), page styles, themes, demos and strict CSP. There were no page errors where they were recorded. Bootstrap's 12 px sideways overflow on the test page was already in the previous run.
  - The host helper on all 7 server setups: 15 checks each.
- **Learned:** after one file was added with 5,000 companies, 1,208 pages were rendered, and it looked like a bug. Running the same visits with no change showed it wasn't: memory keeps 2,000 pages, and the test visited 5,000. Photos at 658/s didn't repeat (6,100–6,600/s in later runs). Fast search numbers often came from reused answers, so new searches were measured separately.
- **Not done:** Linux, Docker mounts and network drives; search in a worker thread; saving the index between starts. The cause of the test-process stops (exit code 0xC0000409) is still unknown ([[Known issues#Development]]). Nothing is on a live site.
- **Next:** 14ab, 14z, 14o, 14w and 14y — [[Improvements backlog]]. Before going live, test the watchdog on the real server.

## 2026-11-29 (load test) — do Markdown files slow a busy site down?

- **Asked for:** whether Markdown files become slow or use too many resources on a busy site with many companies and topics, such as a company directory.
- **Measured** 100, 1,000 and 5,000 companies from temporary files. No code was changed. These were the "before" numbers; the main 1,000 and 5,000 results are in [[Known issues#Performance on large sites]].
- **Learned:**
  - **Corrected later that day:** the load test opened only company main pages. Ordinary notes are much slower because of the previous/next links and, on Websidian's own site, the full menu ([[Known issues#Performance on large sites]]). Building the word index is only about 0.4 s of the first search; much of the rest is the disk copies. Lesson: test every kind of page, and time each step before naming a cause.
  - Reading the files isn't the main bottleneck: rendered pages are reused. With 1,000 companies, the helper served about 2,400 full pages a second for 100 popular profiles.
  - The slow parts work on the **whole site at once**: the kit's `site.json`, search, and a separate view for each signed-in company. ETags that change on every scan make it worse.
- **Not measured:** CPU use, a database for comparison, Linux, network drives, or real traffic. At 5,000 companies, the test may not have picked up the edits before its search, so the time to rebuild search after an edit isn't reliable and isn't listed.
- **Next:** fix ordinary pages, then the content list, search and sign-in views. All four were fixed later that day (entry above).

## 2026-11-29 (later) — double review, themes, and fitting into any site

- **Asked for:** a double review, smooth integration with any site, and (while working) optional themes that can be changed and can follow the main site.
- **How:** two independent reviewers, for security and integration, read the code without seeing our conclusions. At the same time, the helper and kit were connected to real frameworks. The security review said **not ready to ship**. No visitor had been given another reader's page, but the problems below were real.
- **Security fixes:**
  - **Crashes:** one odd request or note could stop the whole server, partly in older code. Now `src/asyncsafe.js`, plain query values and checks on note values prevent this. A scan during requests could also crash it.
  - **Scripts:** with raw HTML, a note could run code on the host page through a drawing's address or a custom element. A list template could also turn a value into code.
  - **Rules:** `{constructor}` protected nothing, a captured folder called "Public" counted as the built-in group, and some broken `access:` lines made a note public.
  - **Freezes:** several text patterns, the HTML cleaner and nested embeds could take seconds or minutes.
  - **Leaks:** hidden names or hints came through links, headings, tables, `?raw`, search and page counts. Search could also show newly hidden text before the next scan.
- **Kit:**
  - Vaults and parts now start, stop and restart cleanly, and follow changed attributes.
  - Opening a page doesn't change its address, and an outage doesn't remove server-built content.
  - `Websidian.reset()` is for sign-in and sign-out.
  - The kit's styles survive CSS resets. It reads `oklch()` colours, and has no inline styles in its HTML.
- **Helper:** now `websidian-ssr.cjs`, for both `require` and `import`. It reads host HTML with a small parser instead of patterns. It fills each part from its own vault, passes forms to the host, reports mistakes, and handles outages and non-English addresses. `middleware()` now requires `base`.
- **Themes:** `data-wsd-theme`, `<websidian-theme>` and `Websidian.setTheme()` ([[Fitting into any site#Themes]]). Demo: `themes.html`.
- **Checked:**
  - Full `npm test`: see the last line of this entry.
  - 7 server setups with 15 checks each; 14 CSS combinations; React 18 StrictMode; strict CSP; 30 browser checks.
  - Every demo again, the five-user table, and phone width.
  - Seven new protections removed one at a time. Two weren't tested at first; now they are.
- **Learned:**
  - The earlier "17 of 17 pass" didn't mean it was safe: the tests only covered what we had thought of.
  - Clearing a vault's parts also cleared separate notes. The React check caught it; our own browser checks hadn't.
  - Chrome may hold back requests from pages that a test tool supplies to local servers. Serve test pages from a real server.
- **Not done:** Firefox, Safari, screen readers, live sites, and real Next.js, Vue or WordPress apps. Nothing is committed.
- **Next:** 14r–14v in the [[Improvements backlog]].
- **Final test run:** the full suite passed three times in a row, each with 424 pass, 0 fail, 1 skipped. The first full run hit a port clash (14j), so each test file now has its own port range.

## 2026-11-29 — page parts and page security: company profiles from folders

- **Asked for:** vaults that can fill pages and parts of pages, with SEO, following the page's own security, with a company directory as the example.
- **Page security** (`src/access.js`): `access` rules per folder, a reader identity the host proves with a secret, and a filtered view of the vault for each group set. Identity gives reading rights only, never the editor. Bad rules stop the server. `access:` in frontmatter can only narrow.
- **Host side:** `connect()` in `integrations/ssr/websidian-ssr.cjs` adds `gateway`, `pages` and `enrich`. Cached answers are kept per group set, a refused answer isn't reused, and "not found" is never kept.
- **Page parts:** `websidian-list`, `websidian-files`, `headless`, `./` paths, `optional`, `as="link"`. All are filled on the server too. `schema: Organization` and similar add structured data.
- **Demo:** `demo/companies` (three invented companies) and `demo/embed/hub/` (directory, profiles, tender, workspace, five users).
- **Fixed along the way:**
  - Server-rendered pages skipped the kit's HTML cleaning, so a script in a trusted vault's raw HTML would have run on the host page (in the uncommitted 2026-11-18 work). Now `src/htmlsafe.js`.
  - The kit's cleaner missed `srcdoc` and `java<tab>script:` links. This was in the committed kit.
  - In `_embed`, a path such as `Company B/Services` could show another folder's `Services` note.
  - A folder holding only its folder note was missing from every menu tree. This affected ordinary sites too.
  - `$&` in a title or description changed the server-rendered page.
- **Checked:**
  - Full `npm test`: 395 pass, 0 fail, 1 skipped. `test/access.test.js` is new.
  - Five protections removed one at a time: each makes a test fail ([[Testing#Page security]]).
  - Playwright: the five users; sign-out with the page open (list empty, PDF 404); Arabic page right-to-left; phone width with no sideways scroll; JavaScript off; the older demos with no errors.
  - Copied in a company while it ran: profile, directory card and sitemap entry appeared, and its lowercase `private` folder was closed.
- **Learned:**
  - The raw HTML showed all the company cards, but the browser showed only one. Check both.
  - The first tests passed with the graph reset removed. Break a protection to see whether it is tested.
- **Not done:** nothing is installed on a live site. The speed and memory with many companies haven't been measured.
- **Next:** decide how a real site's sign-in reaches the gateway, then try one real company with its permission. Also 14m–14q in the [[Improvements backlog]].

## 2026-11-18 (evening) — search engines can read embedded vaults

- **Why:** the kit draws guides in the browser, so the host page's first HTML had an empty box. `src/seo.js` already did sitemap, canonical and Open Graph, but only for Websidian's own pages, and its canonical sent search engines to Websidian instead of the host.
- **`embed.publicBase`** (per site): the host URL the vault lives under. The sitemap and the canonical link on Websidian's own page now name host URLs; `noindex` notes leave the sitemap.
- **`_embed/prerender?path=…`**: the page as the host shows it, with article links rewritten to host URLs (attachments stay on Websidian), `<head>` tags (canonical, description, Open Graph, `hreflang`, JSON-LD `Article` + `BreadcrumbList`, `noindex`), the page JSON for the kit, and the crumbs, cards, headings, backlinks and prev/next.
- **`integrations/ssr/websidian-ssr.cjs`**: an Express/node:http middleware for the host. It fills the host's own template: article, head, `<title>` from `set-title`, `<html lang dir>`, breadcrumbs, TOC, backlinks, pager, `follow` cards and text fields. It also proxies `sitemap.xml`, returns a 404 with `noindex`, caches each answer for 15 s with ETag revalidation, and keeps serving the last good answer if Websidian goes down.
- **Kit:** `<websidian-vault>` adopts a server-rendered `<article data-wsd-ssr>` and its JSON, so the first page needs no request of its own.
- **Demo:** `http://127.0.0.1:8094/guides/…` is the FieldHub mockup rendered on the server, with path routing.
- **Checked:**
  - Playwright with JavaScript off: full guide, TOC, related guides, cards, Arabic page in RTL, 404.
  - With JavaScript on: only `site.json` is fetched on load; breadcrumbs, Back and EN ⇄ ع work.
  - `test/embed-ssr.test.js` passes (7 tests); full `npm test` 376 pass, 0 fail.
- **Learned:**
  - Hash routing (`#/…`) can never be indexed, so SEO needs `routing="path"`.
  - Before the script runs, kit text inside links takes the host's link colour.
- **Next:** rendering for static hosts (14g), the navigation tree on the server (14k), PHP, Python and Next.js helpers (14l) — [[Improvements backlog]].

## 2026-11-18 (later) — the embed kit on an existing site: FieldHub mockup

- Built a bilingual oil-and-gas community site as a single-page app with Guides, Glossary, HSE learning and Training (now `demo/embed/fieldhub.html`, an invented site), with a sample vault (now `demo/fieldguides`: four categories, an English/Arabic guide pair) — [[Embedding in your website#Worked example an existing site (FieldHub)]].
- **Kit fixes found on a real design:** a host's global `a { color }` turned card and tree text into link colour, so the script now records the host's text colour as `--wsd-ink` and the kit colours text inside its links itself; theme switches on `<html>`/`<body>` attributes or the system setting refresh the kit on their own (diagrams only redraw when light/dark actually flips); `<websidian-cards follow>` on a folder note now lists that folder; a card grid never exceeds its container (`min(card-min, 100%)`).
- Checked in a browser: categories, a guide with *Last checked* from `embed.fields`, EN ⇄ ع to the translated guide with the page right-to-left, wiki theme switch without `refresh()`, all eight demo pages at 390 px. `test/embed.test.js` and the docs link check pass.
- Not verified: a live site. The snippet for a React app is a proposal.

## 2026-11-18 — the embed kit: a vault as the content of any web page

- **New: headless embedding.** `src/embed.js` adds `/<site>/_embed/site.json` (tree, home, brand, whitelisted frontmatter) and `/<site>/_embed/page?path=…` (rendered page, headings, breadcrumbs, prev/next, backlinks, translations, section list; `&format=html` for a server-side include), with CORS per site (`embed.origins`; off for `untrusted` unless set). `public/websidian-embed.js` + `.css` (no dependencies) define `<websidian-vault>` and twelve parts a host places in its own hero, toolbar, columns and footer — [[Embedding in your website#The embed kit (inline)]].
- **Six scenarios** in `demo/embed/` (`npm run demo:embed`): product docs, team wiki, training course, help centre, landing-page snippets, handbook reader, plus a one-tag gallery. New rich sample vault `demo/academy` (Barista Academy: 3 modules, 9 lessons with quizzes, math, Mermaid flow and sequence diagrams, a Base, cover images).
- **Learned in the browser:** cross-origin fonts need CORS, so `/_static/` and `/_vendor/` now answer `Access-Control-Allow-Origin: *` (KaTeX's fonts were blocked); an anchor scroll has to wait for Mermaid and images above it (a `ResizeObserver` keeps the heading in place for 2.5 s); `/_static/` is immutable for 7 days, so host pages need `?v=`; a single-column `1fr` grid lets a wide table push the page sideways (`minmax(0, 1fr)`); the Excalidraw viewer is too heavy for a host page and is framed instead.
- **Tests:** `test/embed.test.js` (8). Full `npm test` 369 pass / 0 fail on the second run; the first runs hit start-up timeouts and port collisions between test files under load, not new code — each failing file passed alone — [[Known issues#Development]].
- **Next:** server-side progress, an SSR adopt mode, hashed asset URLs, more parts (graph, tags, recent) — [[Improvements backlog]].

## 2026-10-18 — chat-aware links from the Hermes plugin

- Read Hermes's `main` of the last day for what helps Websidian. Used now: plugin slash commands receive the calling session (`platform`, `session_id`, `source`, `session_key`) through one dispatcher, `hermes_cli/plugin_command_dispatch.py` (commit `0975937`, after v0.22.2). Noted for later: `ctx.post_message` (post and edit one status message), `post_compaction`, `on_session_delete` now firing on archive — [[Improvements backlog]].
- **`/brain` and the *Notes updated* footer give links that open where you are**: in a messaging chat, a `localhost` dashboard link moves onto the new `dashboard.chat_base`, or, without it, the note is named with a one-line fix instead of a link that fails on a phone. CLI, TUI, Desktop and older Hermes are unchanged. The footer hook already received `platform`; `/brain` now declares it — [[Hermes plugin#What it does]].
- Tested: 9 new plugin tests (117 pass), and the handler run through Hermes's real dispatcher fetched from GitHub (Telegram gets the `chat_base` link, the CLI the localhost one). Not yet seen in a real Telegram chat.
- Also from that day's Hermes: the gateway no longer blocks on a shell-hook consent prompt when started in the background (`ec2fe8c`) — a likely cause of the gateway that stopped on the Mac Studio, worth a Hermes update there.

## 2026-09-23 — `hermes01` redeployed; the agents signed in

- Redeployed `main` to `hermes01` after Docker came back: the stamp reads a clean revision (the installer fix for untracked files works), only the Websidian process was restarted, and `/_health` lists all three sites.
- With Claude Code and Codex signed in inside the container (their own OAuth logins, API keys dropped): Claude Code answers. Codex signs in but the account is at its usage limit, which Codex words as *You've hit your usage limit*. The panel did not recognise that wording and would have shown the generic "could not answer"; it now says the provider is out of quota. Test: `SPENT` in `test/fake-agent.js`.
- `codex-cli 0.128.0` in the container logs a models-list decode error (*unknown variant `max`*) on every run; it still works, but it is old.
- Seen once: *one session across turns* failed in a full `npm test` (the first turn came back resumed) and passed on every rerun — a race between test files, not yet found.
- Next: a live turn through the panel in the dashboard (it now needs a sign-in), Codex once its quota resets, update Codex in the container.

## 2026-09-23 — deployed to `hermes01`
The redesigned tab, the reading themes and the agent panel are live in `hermes01` (plugin and runtime stamped `c30922c-dirty`: the work is not committed yet). Config backup: `/root/.hermes/config.yaml.bak-websidian-agents-20260923-140134`; `agents: true` added to the plugin settings. Only the dashboard and the Websidian runtime were restarted — never the gateway.

- **Checked in the signed-in browser** on the real vaults: Overview with memory cards (Agent notes 87 % full, About you 97 % — nearly at Hermes's limit), 924 notes over three vaults, the Ask panel on a read-only memory note.
- **Found and fixed live**: the dashboard's `PATH` lacks `~/.local/bin`, so no agent CLI was found (the plugin now looks there and hands Websidian full paths); the Obsidian skills were not shipped (the installer now packs `agent-skills/`); provider quota and expired sign-ins were reported as "could not answer" (now said plainly).
- **The user asked for Claude Code and Codex on their OAuth sign-ins**: new per-agent `envUnset` in Websidian; the plugin drops `ANTHROPIC_*` keys for Claude Code and `OPENAI_*`/`CODEX_API_KEY` for Codex.
- **Not answering yet, and not ours to fix**: Hermes's provider is at its usage limit (HTTP 429); Claude Code's and Codex's OAuth tokens in the container have expired and cannot be refreshed — they need `claude` → `/login` and `codex login --device-auth` inside the container ([[Hermes plugin#Asking an agent]]).
- **A mistake of mine, 2 minutes of downtime**: a `pgrep -f "hermes dashboard"` also matched the shell running it, the `kill` took that shell down and the `&&` chain never started the new dashboard. Restarted by hand; since then stop and start run as separate commands with an explicit PID.
- `npm test` agents suite 22/22; plugin suite OK.
- **Redeployed from `main` (`fee4058`) once committed**, so the stamps name a real revision. The installers now ignore untracked files when they decide a checkout is `-dirty`: another session's worktree folder (`.claude/worktrees/`) made a clean `main` stamp itself dirty, and untracked files are never packed anyway.

## 2026-09-23 — the agent panel in the Hermes tab
The ask: use the agent panel in the Hermes tab. The user chose a panel **beside the note**, working on read-only vaults too, with **Hermes first** "to keep context updated" and Claude Code and Codex also offered ([[Decisions]]).

- **Websidian core**: a site can say `"agents": "readers"` — a second door, `<site>/_ask/`, with the editor panel's endpoints for whoever the trusted proxy signed in, **Review only** whatever is asked, editing on or off. Revert stays (it only undoes that person's agent turn). The agent's first message says the person is reading. `src/editor.js` registers the endpoints once for both doors — [[Agents in the editor#For readers, beside the note]].
- **The plugin**: `agents: true` (or a list) in the settings → the generated config gets `agents` (Hermes, Claude Code, Codex; `modes` forced to review; one conversation per vault; sessions in `plugin-data/websidian/`) and `"agents": "readers"` on each vault (`vaults[].agents: false` to leave one out).
- **The tab**: **Ask** in the reading bar opens a native panel beside the note (above it when narrow): agent picker, *Review* note (enforced or by instruction), starters, the conversation, a working indicator with Stop, changed files with Diff and Revert, ⟲ for a new conversation. Replies are Markdown turned into elements — wikilinks highlighted, only http(s) links — never HTML in the dashboard — [[Hermes plugin#Asking an agent]].
- **Checked in the browser** (throw-away dashboard, this vault and the sample memory): Claude Code answered about a note in 14 s; **Hermes** (the real signed-in Windows profile) answered about the read-only Memories vault in 24 s, changed no files, and a follow-up was answered from the same conversation; a failed turn gives the message back to send again; wide and 900 px layouts. Found and fixed: Hermes printing a provider `HTTP 401` on stdout was reported as "could not answer" — now "not signed in on the server"; the dashboard's CSS hid list bullets and coloured inline code in replies.
- **Tests**: 2 new server tests (the door: proxy-only, review-only even when Edit is asked, CSRF, no door without `"readers"`, no editor API when editing is off) and 1 plugin test (the `agents` setting). `npm test`: 350, 349 passing, 1 skipped; plugin suite 107 OK.
- **Next**: deploy to `hermes01` with `agents: true` and check that `hermes`, `claude` and `codex` are signed in inside the container; the panel in the tab never offers Edit — editing with an agent stays in the editor.

## 2026-09-23 — a reading theme for the Hermes tab
The user does not like reading notes in the Hermes theme. A palette button next to search picks the look of notes, the tree and the graph: *Match Hermes*, *Light*, *Dark*, *Paper*, *Nord*, *Night*, kept per browser; the tab keeps the dashboard theme. Presets travel as `websidian:theme` + `websidian:palette` (an empty palette clears the last one), so switching never reloads the note; a note in its own theme gets rounded edges on the page. Browser-checked in the throw-away dashboard: the choice survives a reload and a followed link, *Light* clears *Paper*'s colours, *Match Hermes* restores the teal; no console errors — [[Hermes plugin#What is in the tab]].

## 2026-09-23 — the Hermes tab, redesigned
The ask: improve the UX/UI of Websidian inside Hermes. The old tab was a site dropdown over the whole Websidian page in a box: two site pickers, two *Edit* buttons, two toolbars, and a white page inside the dark teal dashboard. Mid-way the user added: *too much space wasted on top; Websidian should scroll with the main page instead of being boxed.*

- **The tab draws its own views** in the dashboard's style (Mondwest labels, mono names, its colour variables): Overview (memory cards with a fullness meter, vault cards, recently changed notes), **Memory** (`MEMORY.md` / `USER.md` entry by entry, meter against the configured limits), **Skills** (by category, filter), Browse, Graph. One search box searches every vault (`/`, arrows, Enter, Esc). A note opens in a reading pane with Back, title, path, Edit, Graph, Open — [[Hermes plugin#What is in the tab]].
- **No box, one bar**: tabs, search and refresh share one row; a note and Browse flow with the dashboard page. New in Websidian's shell mode: `&flow=1` (the page is as tall as its content and posts `websidian:height`; the tree is bounded by `websidian:viewport`) and `websidian:palette` (the host's colours as `#rrggbb`), accepted by notes, the graph and Explore. The site switch is hidden in shell mode — [[Embedding in your website#Inside another application shell mode]].
- **Backend**: `GET /api/plugins/websidian/overview` (`dashboard/wsd_model.py`, standard library, bounded walks, reads the Hermes `memory.*_char_limit`); `vaults[].kind` to override the memory/skills detection. 8 new plugin tests (`tests/test_dashboard_model.py`).
- **Fixed on the way**: the note tree centred the current note with `scrollIntoView`, which scrolled the whole page too — every note low in the tree opened halfway down (all modes, not only shell). Memory files saved with Windows line endings kept a `\r` in each entry.
- **How it was tested**: the real Hermes SPA (copied from `hermes01`) and plugin loader in a throw-away dashboard on this machine, with a test-only middleware adding the loopback session header (the live dashboard is gated and the copy of personal memories was declined), on this vault, Hermes's bundled skills and made-up memory entries. Checked at 1280, 400 and 340 px wide; no console errors. `LAYOUT_VERSION` 28. `npm test`: 348 tests, 347 passing, 1 skipped; plugin suite 106 OK.
- **Next**: deploy to `hermes01` (re-run the installer, restart the dashboard — the user's call) and look at it on the real memories; the editor in the tab still has its own light chrome (backlog A21); shared search budget (A22).

## 2026-09-23 — Git stays with the team
The ask: is git wired up so edits can be pushed by a user and pulled on the server?

- **Found**: pull-only. The per-site webhook (`/_hooks/git/:site`, default `git pull --ff-only`) refreshes the server on a push; browser and agent saves are plain file writes, never committed or pushed.
- **Decided (user)**: no git automation in Websidian — commit per save, per agent turn and push-back are all dropped as too much complexity; the team handles git itself. Reverses the 2026-09-11 decision ([[Decisions]]). Backlog #2 and G3 moved to *Rejected*; [[Roadmap]], [[Scope and positioning]], [[Feature status]] and [[Deploying]] updated.
- **Next**: nothing on git. Paste-to-upload images is now the top editor gap ([[Improvements backlog]]).

## 2026-09-24 — OpenClaw plugin 0.2.3: a screenshot tour on ClawHub
The ask: enrich the ClawHub page with screenshots of the graph and of notes being read.

- **A demo memory** (fictional: an agent helping Maya run a bakery — people, projects, a decision log, ten daily notes, an Arabic note, a note with a formula and a table, one with a flowchart) in the lab Gateway, captured at 1360×860 inside OpenClaw's Control UI: overview, timeline (dark), search, the graph with one node hovered, the reading pane (light, dark with a diagram, Arabic RTL). Files `docs/attachments/openclaw-tour-*.png`; the plugin README (the ClawHub page) now has *A tour of your agent's second brain*, one view per heading.
- **Fixed, found while shooting**: *Recent* and the *Timeline* sorted by modification time alone, so notes with equal times (after a copy, a sync or a git checkout) came out oldest first. `newestFirst()` in `lib/memory.js` breaks ties by the date in the note's name, then the path; tested.
- **Found, not fixed** ([[Known issues]]): raw LaTeX in search snippets; a light scrollbar in the dark note pane; the old tab stays underlined for a note opened from search; diagram text is not searchable.

## 2026-09-23 — OpenClaw plugin: published on ClawHub
The ask: publish the plugin to ClawHub, linked to the (now public) repository, then update the docs and the READMEs.

- **Published** `websidian@0.2.0` under `@satabd` (`clawhub package publish`, family `code-plugin`, source-linked to `satabd/Websidian` at `81ce9e5`, `--source-path integrations/openclaw/websidian`). Package and release scans came back clean, not blocked.
- **Proved by name**: a fresh OpenClaw 2026.9.5 state, `openclaw plugins install clawhub:websidian --accept-capabilities`, the two `config set` lines, restart → runtime installed in 17 s, started, the Memory model `200`, a workspace note served through the proxy.
- **What ClawHub required**: `openclaw.build.openclawVersion`/`pluginSdkVersion` in `package.json` (added, 2026.9.5), and a `package.json` name equal to the listing name — the plugin package is now named `websidian` (it was `@websidian/openclaw-websidian`), which also silences OpenClaw's id/name warning. `clawhub package validate` passed with no findings.
- **Learned**: ClawHub CLI 0.23.3 cannot publish from Windows (`spawnSync("npm")` → *ENOENT*); worked around with a `--require` shim, written down in [[OpenClaw plugin#Releasing a new version]]. The first `clawhub login` the user ran did not store a token; a device-flow login (`--no-browser`, approved in the browser) did.
- **Docs**: the root `README.md` (the GitHub front page) now leads OpenClaw users to `clawhub:websidian` and has an *OpenClaw plugin (on ClawHub)* section; the plugin README and the guide put ClawHub first and add *Releasing a new version*.
- **0.2.1, the listing as a showcase**: the ClawHub page read like a spec (summary: *write guard, note links and the vaults served behind the Gateway*; README opening on hook names). The plugin README now opens with what it is for, two screenshots (from `raw.githubusercontent.com`, now that the repository is public), *What you get*, *Why it matters* and the four install lines, with the technical reference below; the package and manifest descriptions say what the user gets; the category is **Memory** instead of *Documents & files*.
- **0.2.2, a product page**: rewritten after a review (from ChatGPT, passed on by the user) that the page still read as developer documentation. It now sells one idea — *see what your AI remembers* — with a journey diagram (`openclaw-journey.png`: you chat → it learns → it writes Markdown memory → Websidian shows it), *One place for the agent's second brain*, *More than a viewer* (the guard), *Your files stay your files*, *Who is it for?*, and *Technical reference* below. Two claims kept honest: the graph shows how **notes link**, not people and projects by itself; Browse renders **images**, not every attachment.
- **Next**: the ClawHub install in Docker and on Linux; publishing from CI with a trusted publisher (A12); the live chat turn (A9).

## 2026-09-23 — OpenClaw plugin: self-deployable
The ask: make the plugin self-deployable on OpenClaw — no checkout, no installer script.

- **One tarball, one command.** `npm run pack:openclaw` (`deploy/pack.mjs`) packs the plugin with the Websidian runtime in `runtime/` (with `package.json` and the lock file). `openclaw plugins install npm-pack:<tgz> --accept-capabilities`, two `openclaw config set` lines (Custom plugin UI, `allowConversationAccess`) and a restart are the whole install — [[OpenClaw plugin#One command: the package]].
- **No config needed**: without `vaults` the plugin serves the default agent's workspace (`defaultVaults()` in `lib/sites.js`); an explicit `[]` still means none.
- **Learned: OpenClaw rewrites a plugin's dependencies.** Its managed npm project applies `managedOverrides` (`path-to-regexp` 8.4.2, `qs`, `proxy-addr`, …) and it loads plugins from a rebuilt copy under the temp folder. The first packed build, with Websidian's dependencies declared on the plugin, crashed at start: *pathRegexp is not a function* in Express 4. So the package now declares **no** dependencies, and the plugin **provisions** its runtime on first start: copy `runtime/` to `plugin-data/websidian/app.installing`, `npm ci --omit=dev --ignore-scripts` with the npm beside the Gateway's node, swap it in, stamp it; a newer package installs again (`provision()`/`needsProvision()` in `lib/supervisor.js`). The installers' route is unchanged (a plugin without `runtime/` never provisions).
- **Also fixed**: Websidian found its browser libraries (`/_vendor/…`, the CodeMirror import map) only in `<app>/node_modules`; it now searches the way Node does (`nodeModulesDirs`/`packageDir` in `src/esm.js`), so a hoisted install works.
- **Tested** in a fresh lab (OpenClaw 2026.9.5 from npm, portable Node 26, a new state dir): install, runtime provisioned in 13 s, `inspect` with 4 hooks / 2 routes and no diagnostics, `401`/`200` on the Memory model, a proxied note with CSP, vendor files `200`, and the Memory page with the reading pane in the browser. New tests: provisioning with a real `npm ci`, the default vault, the hoisted lookup (plugin suite 105 tests).
- **Fixed in passing**: the previous docs commit had dropped the guide's `## Configure` heading.
- **Next**: publish (npm or ClawHub — needs a go-ahead), then try the package in Docker and on Linux (A12).

## 2026-09-23 — OpenClaw plugin: the architecture and the hand-over, written down
The ask: what the OpenClaw integration is now, how to use it, and how someone else installs it — documented, plus a plain-English summary.

- [[OpenClaw plugin]] gained **In plain words** (the three jobs), **How it fits together** (a diagram of the plugin inside the Gateway, the supervised Websidian child, the two routes and the Control UI script; what happens at start, on a write, on a page view, on Memory; the files under `plugin-data/websidian/`) and **Installing it for someone else** (seven steps from clone to check, the minimal `openclaw.json`, and the ways to distribute it). [[Architecture]] links to it.
- **Learned: the repository is private**, so "clone and run the installer" works only for collaborators. Options are listed in the guide; nothing was changed on GitHub.
- **Fixed**: the plugin's `package.json` `files` left out `dist/`, so an npm pack would have shipped without the Memory page (checked with `npm pack --dry-run`); the manifest still described the Memory route as `/plugins/websidian/memory` instead of `/plugins/websidian-memory`.
- **Next**: decide distribution (collaborators, public repo, or a package — backlog A12); redeploy `clawat02`; the live chat turn (A9).

## 2026-09-23 — docs pass: what is true on 2026.9.5, and `clawat02` is not gone
A consistency pass after two sessions wrote to the vault on the same day (this one and the agent-panel one).

- **`clawat02` was never gone.** On 2026-09-21 `docker ps` listed nothing because Docker Desktop was not running; the 2026-09-21 entry said the container was gone, and that is corrected in place. It is up now, on OpenClaw 2026.9.5 (its `:latest` image moved on), still with the 2026-09-17 plugin — so no Memory page there yet.
- **2026.9.5 wants two things 2026.6.9 did not**, both read off `plugins inspect --runtime` in `clawat02`: capability consent (`openclaw plugins enable websidian --accept-capabilities`) and `hooks.allowConversationAccess` for the prompt hook. Now in the guide, with the Custom plugin UI lab, as [[OpenClaw plugin#On OpenClaw 2026.9.5]].
- The guide's status callout, config example (`ui.memory` keys), install checklist (a 2026.9.5 column, rows for the Memory route and page) and test count were still describing 2026.6.9; [[Feature status]], [[Known issues]], the backlog (A9) and [[Agent memory and second brain]] now say the same thing.
- **Next**: redeploy to `clawat02` (installer, consent, the two settings, restart), then the live chat turn (A9).

## 2026-09-23 — agents in the editor
The ask: with OpenClaw in, make Codex, Claude Code, Hermes (and OpenClaw) usable to edit or review the vault from Websidian, with the [Obsidian skills](https://github.com/kepano/obsidian-skills), each conversation kept open so the context is not injected again on every message — and every agent configurable. Shipped as an opt-in **agent panel** in the editor ([[Agents in the editor]]).

![[editor-agents.png]]

- **The session belongs to the CLI.** Tried each one first: Claude Code `--session-id` then `--resume` (the resumed turn read 222k cached tokens and cost a sixth of the first), `codex exec` then `codex exec resume <thread>`, Hermes `--resume <id>` (its id arrives on stderr as `session_id: …`), OpenClaw `agent --session-id`. So the first message carries the context — vault, note, mode, the skills with their `SKILL.md` paths — and later ones carry only what was typed, plus one line when the note or the mode changed. `src/agents.js`; ids and the panel's transcript in `.websidian/agent-sessions.json`.
- **Review is read-only where the CLI can enforce it** — Claude Code gets only `Read/Glob/Grep/Skill` in `dontAsk` mode with reads scoped to the vault and the skills; Codex the `read-only` sandbox. Edit is opt-in per agent (`modes`). Either way the vault is **snapshotted before and after** each turn, so every file touched comes back as a diff with **Revert** (refused if the file changed again; created files go to `.trash`). That is also how a Hermes or OpenClaw write in Review mode is caught: they cannot be locked from the command line.
- **Skills**: `npm run skills` clones kepano/obsidian-skills into `agent-skills/`. Claude Code loads it natively (`--plugin-dir`, the repository is a Claude plugin); every agent also gets the list with paths in its first message.
- **Every agent is configured on its own**: command (or an argv wrapper such as `docker exec`), model, effort, modes, sites, users, env, args, timeout, vault paths for a container, and per-backend keys (`tools`, `sandbox`, `windowsSandbox`, `toolsets`, `preloadSkills`, `agent`, `local`).
- **Agent replies render like notes but never with raw HTML** (`renderSource(…, { safe: true })`) — the agent may have read a note telling it to write some.
- **Checked in a browser on a copy of this vault, with the real CLIs**: Claude Code (review; a follow-up answered from memory for $0.016; *add a tag* in Edit mode — a one-line frontmatter diff, the open note reloaded, Revert restored it), Codex (review, follow-up, an edit), Hermes (review, follow-up; a `[[wikilink]]` in its reply resolved). 18 new tests, including an end-to-end run against `test/fake-agent.js`. OpenClaw is unit-tested only — no Gateway was up.
- **Found in the live run, fixed:**
  - Reloading the note after an agent's edit replaced the whole CodeMirror document, which dropped the cursor into the frontmatter and turned Properties into raw YAML. `set()` now replaces only the part that changed, so the cursor, scroll and widgets stay.
  - On a phone the top bar wraps onto two rows and covered the panel's header; the panel is placed under the bar's real height.
  - Codex exists on Windows only as a `.cmd` shim, which Node will not spawn without a shell; its script is now run with Node directly. Its elevated Windows sandbox then could not start a shell at all (*CreateProcessAsUserW failed: 5*) — `windowsSandbox: "unelevated"` ([[Known issues#Agents]]).
- **Next**: stream progress (G1), keep the process open (G2), a git commit per agent turn (G3), OpenClaw live (G4) — [[Improvements backlog#For the agent panel]].

## 2026-09-23 — the Memory page, redesigned
The user found the first Memory page's UX lacking. Looking at it plainly: a note opened inside three layers of navigation (OpenClaw's sidebar, our tabs, then Websidian's own toolbar, search box and tree), a *Search* tab that did not search, cards that said nothing about what was in the file, and every timestamp as `9/21/2026, 8:00:21 AM`. Redesigned and checked against a real OpenClaw 2026.9.5 Gateway ([[OpenClaw plugin#The Memory page]]).

![[openclaw-memory.png]]

- **The page draws its own chrome; Websidian only does the reading.** Search moved into the header on every tab and shows Websidian's hits natively. Cards and rows carry the note's first heading and a preview (`previewOf()` in the plugin: plain text, frontmatter, code, scripts, comments and `§` markers removed). Opening anything turns the content area into a reading pane: a native bar (back, title, path, *Graph*, *Open*) over the note with **`chrome=none`** — a new shell level in Websidian itself that drops its toolbar and tree ([[Embedding in your website]]). *Browse* uses `chrome=tree`: the tree without a second search box.
- **Underline tabs, relative times, loading skeletons, empty and error states with a way out**, `/` to search, arrow keys on the tabs, refresh when you come back to the tab. Colours are derived from the host's own text colour, so light and dark follow OpenClaw live.
- **Nothing an agent wrote is markup in the Control UI.** The page runs with the operator's authority, so search snippets are rebuilt from text (`markText`: only `<mark>` survives) and frames only point at same-origin paths from the plugin's own model.
- **Found in the live run, fixed with tests:**
  - "Today" was the *Gateway's* today, in UTC — at 01:24 local the 23rd showed as a date and the 22nd as *Today*. Days are grouped in the browser now.
  - Files dated ahead of the browser's clock read "in 6 hours"; they read "now".
  - Writing the view into the URL (`p.view=…`) made OpenClaw stop highlighting **Memory** in the sidebar after a reload — it matches page parameters exactly. The view is remembered per tab instead.
  - The reading pane came up as a 200-pixel column: new shell CSS behind an unchanged `LAYOUT_VERSION`, so browsers kept the old stylesheet. Bumped to 24.
  - Two bugs from 2026-09-21's shell mode: the graph page crashed on the theme button shell mode had removed (so nothing after that line ran), and the graph's link helper carried a literal backspace in its regex and sat above `'use strict'`, which switched strict mode off for the whole file.
- **Learned — a UI review needs the real host and real data.** Half of these only appeared with OpenClaw's own dreaming notes in the workspace, a browser in a timezone other than the Gateway's, and a reload.

## 2026-09-21 — Websidian Memory as a native page in OpenClaw
The ask: make Websidian Memory feel like part of OpenClaw — a **🧠 Memory** entry in its sidebar, opening inside the Control UI, not a link to another application. Shipped and browser-tested against a real OpenClaw 2026.9.5 Gateway ([[OpenClaw plugin#The Memory page]]).

![[openclaw-memory-note.png]]

- **Read the SDK, not the docs.** `docker ps` showed no containers and no images, so the release came from npm *(correction, 2026-09-23: Docker Desktop was not running; `clawat02` and its data were intact, and it has since come back up on 2026.9.5)* and `dist/plugin-sdk/control-ui.d.ts` settled the contracts: `defineControlUiPlugin` is the identity function (so the entry can just `export default { id, activate }` and import nothing), the Gateway serves a plugin's `.js`/`.css` files from the entry's directory exactly as they are (so **no build step** — `openclaw plugins build` is for bundling dependencies we do not have), the entry must live under `dist/<subdir>/`, and the browser loader checks `module.default.id === pluginId`.
- **Gateway auth is a bearer token, not a cookie** — so a frame or a `fetch` from a plugin page carries nothing, and OpenClaw mints a short-lived, path-scoped *plugin-tab grant* cookie instead, but only for a registered `surface: "tab"` descriptor. That one fact decided the architecture: the backend registers the descriptor (which is also what puts the entry in the sidebar), and the browser plugin registers a native page under **the same id**, which the Control UI then renders instead of framing the route.
- **One sign-in, not two.** The Memory route answers only requests OpenClaw has already authenticated, so it mints the plugin's *own* session cookie — the same signed, `HttpOnly`, path-scoped cookie the sign-in form mints. Notes then open through the existing proxy with no second login and no new kind of credential, and the stand-alone pages keep their sign-in untouched ([[Decisions]]).
- **Shell mode in Websidian itself** (`?shell=1&theme=dark`): the reading experience minus the chrome a host already draws — sidebar, search, breadcrumbs, table of contents, backlinks and local graph stay; brand, site switch, print and the theme toggle go. The mode *and* the theme ride on every internal link: the ones the server renders, the ones in the note body, the search results built in the browser, and a click on a graph node ([[Embedding in your website]]).
- **A real Gateway found what 92 unit tests could not.** The first version put the Memory route at `/plugins/websidian/memory`. Every test passed; `openclaw plugins inspect websidian --runtime` answered **"http route overlap rejected"** and registered one route instead of two — OpenClaw refuses plugin routes whose prefixes overlap, and the stand-alone prefix route claims everything below it. The surfaces are siblings now ([[Testing]]).
- **Two things the live run showed that no test would have.** The host theme was dropped after the first click inside the frame (the mode rode along, the theme did not). And an agent's daily note titled `2026-09-21` rendered as *"Sun Sep 21 2026 03:00:00 GMT+0300 (…)"* in the sidebar, the graph and the pager, because YAML parses an unquoted date as a `Date`; `updated:` had the same problem in reverse, arriving from the render cache as `2026-09-21T00:00:00.000Z`. Both fixed with tests, `LAYOUT_VERSION` 21 → 22.
- **Learned — "it renders" is not "it is installed".** The plugin loaded, the page drew and the tests were green while the Gateway was quietly registering half of what the plugin asked for. `plugins inspect --runtime` prints the diagnostics; read them before believing a registration. It also caught `before_prompt_build` being refused on 2026.9.5 without `hooks.allowConversationAccess` — a hook that has been silently dropped since the upgrade ([[Known issues]]).
- **Next**: per-agent memory vaults (A16), the `§` entry list inside `MEMORY.md` (A17), and the live chat turn that is still outstanding (A9).

## 2026-09-20 — five parallel reviews, two guard bypasses closed, the graph endpoint stops rescanning
The user asked for a fast review before a weekly usage reset, so five subagents read the codebase in parallel: plugin security, the guard port against its Python original, plugin lifecycle, the Explore commit, and tests plus docs. Two of them independently flagged the same Windows PID weakness, which is a good sign that the split was sound.

- **Guard bypass 1 — every new file escaped the guard** ([[OpenClaw plugin]]). `realpathSafe` fell back to the *unresolved* path whenever the target did not exist, because `fs.realpathSync` needs the whole path to exist, while Python's `os.path.realpath` resolves what it can. Since a created file never exists yet, a link into a protected folder or a vault was invisible: **verified with a junction on Windows — the write came back `null` (allowed)** where the Python reference approves it. Now it resolves the deepest existing ancestor and re-appends the rest. The pre-existing symlink test never caught this because it wrote to an *existing* path.
- **Guard bypass 2 — a payload split across two edits.** `checkEdit` only simulated the whole file when *every* `oldText` was present in the pristine original; one decoy edit dropped it to scanning each `newText` alone, where `<scr` and `ipt>evil()</script>` are each clean. The simulation now follows the text as it evolves (so an `oldText` consumed twice invalidates it rather than reporting clean), and when it cannot run the edits are scanned joined as well as apart. Both bypasses have tests; plugin suite 61 → 63.
- **Hardened from the same reviews**: the manifest parse no longer throws at import time (that runs before `register()`, so it would take the whole Gateway down); the pages registration is wrapped, so a bad `ui` setting costs the pages and not the guard; a config change no longer terminates a healthy Websidian that the restart budget would then refuse to restart (`canSpawn()` is checked first); and pending links are no longer drained when `appendLinks` is off.
- **`_graph.json` stopped rescanning the vault per request** (the Explore commit's regression, fixed with the user's go-ahead). The ETag folds in `viewsHash`, so every request — including the cheap 304s Explore triggers on each filter toggle — re-sorted the note index and re-read every note's frontmatter, twice on a miss. `viewsOf()` now memoises the visible list, the views and the hash on the vault, keyed on an `indexGen` counter bumped by every `Vault.scan()`. That still catches a frontmatter-only edit, which moves neither `listHash` nor `linkHash` — the whole reason the hash is in the tag. **Measured per request on a 3,000-note vault: 5.58 ms → under 0.001 ms** (docs vault: 0.073 ms → under 0.001 ms).
- **Learned — a differential test only covers what it compared.** The 140-input run on 2026-09-17 compared `find_active_content` only, so it gave false confidence about the *adapters* around it. Both bypasses sat in code the Python original never had to model (a multi-edit tool, and Node's stricter `realpath`). Port the tests, not just the function.
- **Learned — warm caches make cache tests lie.** The first version of the new `viewsOf` test counted zero index scans because earlier tests in the same file had already filled the cache; it now scans once up front to start from a known generation.
- **Not fixed, deliberately**: the PID-reuse guard still degrades to "something is alive at that PID" off Linux (no `/proc`), which needs a platform-specific check; double-encoded dot segments (`%252e`) reach the upstream, unproven as exploitable and dependent on Websidian's own decoding; and the `Secure` cookie flag trusts `X-Forwarded-Proto` — [[Known issues]], [[Improvements backlog]].
- **Test gaps named by the audit**: the supervisor's spawn/restart path, an end-to-end proxy request, and the sign-in lockout are all uncovered — [[Testing]].
- **Docs audit came back clean**: every config key, URL, installer flag and the test count in [[OpenClaw plugin]] and the plugin README matched the code.
- **Next**: the live chat turn in `clawat02` (the weekly quota should be back), then the supervisor and proxy tests.

## 2026-09-17 — Explore: reach and named views (after an archify review)
User asked how [tt-a1i/archify](https://github.com/tt-a1i/archify) draws architecture and whether it could represent the knowledge base. Answer: no — archify is an *authored*-diagram compiler (an agent writes JSON with a `pos` for every box and waypoints for every arrow; its grid helper says "Not auto-layout — fixed cell math only"), so it cannot be pointed at a vault, and Explore already does the auto-layout it refuses to. Two of its viewer ideas were worth taking; the user asked for both.

- **Reach** in Explore: upstream (transitive backlinks, blue), downstream (transitive outgoing links, green) or both, with a hop limit, arrows on the lit links, a caption listing notes by hop, and `R` over a node as the hotkey. Pure helper `reach()` in `public/graph.js` next to `shortestPath()`; Explore now keeps the directed edges instead of collapsing them to pairs.
- **Named views** from frontmatter `views:` (definition with ordered `focus`, or a note joining with a string), collected server-side in `src/graph.js` and shipped in `_graph.json`. In Explore: chips, numbered reading-order badges, framing, a caption. The active view or reach lives in the URL (`?view=`, `?reach=&dir=&hops=`), never in localStorage.
- **One highlight model** for path, reach and view (`hl`) replaced the path-only `pathIds`; `Esc` clears it before hiding the panel; ⤢ and `F` fit the lit notes.
- **Learned: static assets are `immutable`** and versioned by `LAYOUT_VERSION` — edits to `explore.js` or `app.css` are invisible until it is bumped (now 20). And a tab opened in the background measures the canvas at 0×0, so the first fit zoomed to nothing; Explore now fits on the first real size and frames a pending view once the layout has mostly settled (alpha ≤ 0.05) instead of at a full stop.
- **ETag**: the graph JSON's tag now includes a hash of the views, since the list and link hashes do not see a frontmatter-only edit.
- **Tests**: `test/graph-views.test.js` (collection rules, hash, reach helper, panel ids) — 287 in total. Browser: docs vault and demo, light and dark, panel and hotkey, URL round-trip, Escape.
- **Not done**: views on the classic Graph view or the local graph; views from a query — [[Improvements backlog]].
- **Next**: add a `views:` block to real hub notes, and see whether readers use the `?view=` links.

## 2026-09-17 — OpenClaw plugin, like the Hermes one
User asked whether the OpenClaw web UI supports plugins like the Hermes one, then to build it. Answer first: yes, and OpenClaw's plugin surface is wider than Hermes's (typed hooks, tools, commands, services, HTTP routes, native Control UI pages behind a lab flag since 2026.8.1).

- **Read the real SDK, not the docs alone.** The `alpine/openclaw:latest` image on this machine is 2026.6.9; its bundled runtime (`dist/`), the Workboard and Webhooks extensions and `docs/plugins/` gave the contracts: `before_tool_call` → `{block, blockReason}` or `{requireApproval: {title ≤ 80, description ≤ 256, severity, timeoutMs, timeoutBehavior}}`; `after_tool_call` event `{toolName, params, result, error}`; `message_sending` event `{content, to, …}` with `ctx.sessionKey`; `registerTool(factory, {name})`, `registerCommand({name, description, acceptsArgs, handler})`, `registerHttpRoute({path, match: "prefix", auth: "plugin" | "gateway"})`, `registerService({id, start, stop})`. Built-in tools: `write {path, content}`, `edit {path, edits: [{oldText, newText}]}`, `apply_patch {input}`, `exec {command, workdir}`.
- **Built** `integrations/openclaw/websidian/` — plain ESM JavaScript, no build step, no dependencies ([[OpenClaw plugin]]): the guard (a port of `guard.py`: protected instruction files → approval/block, active content → block, `exec` best-effort), links + per-session tracker + *Notes updated:* footer, `websidian_links`, `/brain`, a system-prompt section, the `websidian` skill, and the **pages behind the Gateway**: a supervised Websidian on loopback with `proxyAuth`, proxied at `/plugins/websidian/w/<slug>/` behind a sign-in with the Gateway token (HMAC session cookie scoped to the route). The entry exports the same shape as `definePluginEntry()` without importing the SDK, so it loads from `plugins.load.paths`, `--link` and a package alike.
- **The detector port is exact**: `find_active_content` (Python) and `findActiveContent` (JS) agree on 140 inputs — 44 real notes from this vault and the demo, 96 crafted attacks (entity-encoded `javascript:`, spliced tags, fences in lists, `$$` blocks, callout markers…). Zero differences.
- **Live in a throw-away container** (`alpine/openclaw:latest`, state dir bind-mounted, plugin via `plugins.load.paths`): `openclaw plugins inspect websidian --runtime` shows 4 typed hooks, the tool, `brain`, `websidian-runtime`, 1 HTTP route; the Gateway logged *9 plugins … websidian* and *ready*; the supervisor spawned Websidian (pid 210) within one 15 s tick of the runtime appearing; sign-in `302 → 401 wrong → 302 + cookie`; `status.json` `running: true`; a proxied note `200` with CSP + `nosniff` and no `Set-Cookie`; editor `200` on the `edit: true` vault, `404` on the read-only one; dot segments and tampered cookies refused. **Not** tested: a real model turn (no credentials in the test container), so the reply footer and the approval prompt are unit-tested contracts. No browser screenshot: the sign-in needs the token typed into a form, which is not something this session does with the browser tools.
- **Learned, from the installer failing twice**: `docker cp` writes as root (then `npm ci` as `node` fails with `EACCES`), and under Git Bash `docker cp "dir/."` copies the directory itself (`src/` landed in `app/app/`). The container installer now chowns and streams with `tar … | docker exec sh -c "tar -C '<path>' -xf -"` — the `sh -c` because Git Bash also rewrites `/home/node/…` into `C:/Program Files/Git/home/…`. The smoke test caught all three.
- **Learned about the Control UI**: 2026.6.9 registers plugin descriptors for `session`/`tool`/`run`/`settings` only and its bundle never renders them, so there is no plugin tab in this version; the pages are reached by URL (`/brain` prints it). Newer OpenClaw has `host.ui.registerPage` behind *Settings → Labs → Custom plugin UI* — [[Improvements backlog]].
- **Tests**: plugin suite 56 (guard, links/sites/tracker, runtime config + secrets + proxy rules, `register()` against a fake API); `npm test` runs it too — 278 in total.
- **Deployed to `clawat02`** the same session, on the user's go-ahead: `openclaw.json` backed up (`openclaw.json.bak.websidian-2026-09-17`), `docker start`, `install-into-container.sh openclaw-clawat02 --register` (its smoke test passed, `plugins install --link` wrote `plugins.entries.websidian`), one vault added by hand — the workspace, read-only, `ui.publicBase: http://127.0.0.1:18794` (the published port) — then `docker restart`. `plugins inspect --runtime` shows everything loaded; the supervisor started Websidian (pid 34) on its first tick; through port 18794: sign-in `302 → 401 → 302 + cookie`, `status.json` `running: true`, the workspace index and `AGENTS` note `200` with CSP + `nosniff`, editor `404` (read-only vault), Control UI root still `200`.
- **The live chat turn is blocked by the model backend, not by the plugin**: `openclaw agent --message …` on `openai/gpt-5.4` answered *LLM request failed* — the Gateway log shows the ChatGPT responses API returning **`400` with no body** on all three retries. Attributed properly: the plugin was disabled, the Gateway restarted, and a one-word turn failed the same way; then re-enabled. `openclaw models status` shows the OpenAI subscription's **week at 0 % (resets ~2026-09-19)**, the likely reason. No tool ran and no note was written. The Google profile is an API key, which the standing rule (no keys, subscriptions only) keeps off the table. Retry after the reset — [[Improvements backlog#For agent memory|A9]].
- **First real sign-in failed with *Cross-origin sign-in refused*** (the user, in their browser). Reproduced in the browser pane with a dummy secret; a diagnostic build showed `origin=null`, no referrer: the Gateway answers every response with `Referrer-Policy: no-referrer`, and browsers then send `Origin: null` on same-origin form posts, so an Origin-equals-Host check can never pass in a real browser (scripted posts set Origin explicitly, which is why the probes passed). Replaced by a **double-submit CSRF nonce** — a `SameSite=Lax` cookie `websidian_csrf` plus a hidden field on the sign-in and sign-out forms; an explicit foreign Origin is still refused, `null` or absent is decided by the nonce. `test/handler.test.js` drives the route over a real HTTP server (nonce required, foreign Origin refused, `Origin: null` accepted, sign-in, status page, sign-out). Plugin suite 61. Redeployed to `clawat02`; the browser now answers *That is not the token* to a wrong secret, i.e. the form reaches the credential check.
- **Next**: that chat turn (footer + `SOUL.md` approval prompt), and the native page for OpenClaw ≥ 2026.8.1 (A10).

## 2026-09-17 — right-to-left fix deployed to `hermes01`, tested on the real vaults
- **Deployed** `6749f1b` into `hermes01` with `install-into-container.sh` from a clean tree, then restarted **only** the Websidian process (PID checked against its command line first). The supervisor brought it back in 16 s; `/_health` reported `revision 6749f1b` and all three vaults (brain 211, memories 2, skills 1,037). Dashboard and gateway untouched — the change was runtime-only.
- **Tested on real content**, through the same loopback + proxy-secret path the dashboard uses: of 1,206 notes, **45 are clearly Arabic and not one has a `lang:` field** — the whole cause of the report. All 45 now come back `dir="rtl"`; 15 sampled English notes stay `ltr`. 60/60.
- **Asking Hermes itself failed**: `hermes chat` got *HTTP 429 — the usage limit has been reached* from its ChatGPT/Codex subscription on all three attempts, so the agent never ran and wrote nothing. Retry when the quota resets. Hermes also warned that an earlier `hermes update` did not restart the gateway (unrelated to this change; the gateway is PID 1, so that restart is `docker restart hermes01` — left to the user).
- **The durable way Hermes learns it**: the `websidian:websidian` skill now has an *Arabic and other right-to-left notes* section — do not add `lang: ar` for direction; add `lang:` only to override (short Arabic notes full of English terms, Persian `fa`, Urdu `ur`). Committed and installed into `hermes01` the same day.

## 2026-09-16 — Arabic notes without `lang:` are right-to-left pages
Reported from the Hermes dashboard tab: Arabic notes rendered as left-to-right pages, while the same kind of note in the demo turned the whole page right to left.

- **Cause**: page direction came only from a note's `lang:` frontmatter (or a top-level `lang` in the config). The demo's Arabic note has `lang: ar`; notes an agent writes almost never do. Nothing was specific to the plugin — the same note was LTR on any site.
- **`detectDirection`** (`src/render.js`): when Arabic or Hebrew letters outnumber all other letters, the page is `dir="rtl"` with `lang="ar"`/`"he"`. URLs and inline code are left out of the count (Latin whatever the note's language); fenced code already was. It only ever turns a page right-to-left: an explicit `lang:` always wins, and a site already RTL stays so. The result is stored with the cached render, so it costs nothing per request.
- **`dir="auto"` on top-level blocks** — paragraphs, headings, lists, quotes/callouts, tables — so an English line inside an Arabic note stays left to right and an Arabic quote inside an English note turns right to left. Sidebar, table-of-contents and backlink titles get it too. `RENDER_VERSION` 8, `LAYOUT_VERSION` 19.
- **Learned in the browser — only top-level blocks.** The first version also marked list items and the paragraphs inside quotes. `dir="auto"` skips descendants that carry their own `dir`, so the list or quote around them resolved to the page direction: an Arabic quote in an English note had right-aligned text with its bar still on the left. Nested blocks now inherit from their container, and the test asserts they carry no `dir`.
- **Learned — a stale page is not a wrong page.** After that fix the browser still showed the old markup: the page ETag includes `RENDER_VERSION`, which had not moved between two uncommitted iterations, so the server answered 304. Worth remembering whenever renderer output changes twice in a session.
- **Checked** on an untrusted site mounted at `/api/plugins/websidian/w` (the dashboard's path) with a vault written like an agent writes: Arabic note → `lang="ar" dir="rtl"`, list, callout (bar on the right) and table RTL, English line and code block LTR; English note with an Arabic quote → page LTR, quote RTL; no console errors. `test/direction.test.js`, 8 tests; 221 in total.
- **Limit**: it is a letter count, so a short Arabic note full of English terms can land LTR, and Persian/Urdu get `lang="ar"` — [[Known issues]].

## 2026-09-16 — writing help through CLIs, and the Hermes plugin finished (A5–A8)
User direction for this stage: no API keys (they cost tokens — use the `claude` / `hermes` CLIs on existing subscriptions), use Hermes itself for the plugin work, and delegate implementation to cheaper models. Two Opus agents did the code; this session directed, verified and deployed.

- **Writing help now runs through a CLI** ([[Writing help]]): `assist.backend` = `claude-cli` (default) | `hermes-cli` | `api`. The CLI backends need no key; the prompt still never comes from the browser. `hermes-cli` was verified end to end on the real subscription (a wikilink survived a rewrite; a translation came back in Arabic). `claude-cli` is tested with a fake process only — this machine's Claude CLI is signed out (*Not logged in · Please run /login*), and signing in is not something this session does.
- **`--bare` is off by default** for the Claude CLI: `claude --help` says under `--bare` auth is strictly an API key and OAuth is never read — the one thing the backend exists to use ([[Decisions]]). The agent had it on per the first brief; the correction came from its own report.
- **A6** — the guard covers `memory` and `skill_manage` (approve/block like `write_file`, active-content check, read-only actions pass). Tool names and argument shapes were taken from the Hermes source, not guessed. **A7** — deep links carry `note64=` (base64url) when a name needs escaping, because the dashboard decodes `next` once after login; one test round-trips `& # + %` through Hermes's real `_safe_next_target` / `_validate_post_login_target`. Plugin suite 72 → 98.
- **A8, in the browser**: through the dashboard's own signed-in session (your Chrome, no credentials handled here), a new note with a protected name showed the *Agent instruction file* banner, `Ctrl+S` raised *Save "…/MEMORY.md"?* with **Save anyway / Cancel**, and *Save anyway* wrote it (`edit … action=create` in the server log). On a scratch note under `_websidian-test/`, trashed afterwards. The iframe's DOM is invisible to the browser tooling, so the confirmation was driven on the *Open full page* view — same session, same routes.
- **Deployed to `hermes01`** from a `git archive` of the committed tree (not the working tree, which holds another session's unfinished Excalidraw work). Plugin suite 98 in the container on its own interpreter. `config.yaml` backed up, then `edit: true` on all three vaults (the user's choice), because the new default would have made the tab read-only everywhere.
- **A5** — the gateway is **PID 1** of the container, so "restart the gateway" is `docker restart hermes01` (dashboard, Open WebUI and the WhatsApp bridge come back with it; ~6 s to the dashboard answering). After it, a real `hermes chat -q … -t file` in the container wrote `_websidian-test/Links & Notes.md` and its reply ended with *Notes updated:* and a `note64=` dashboard link — view and edit; the link opened the note in the dashboard tab. Scratch notes trashed.
- **Learned**: `git archive` applies CRLF conversion, which exposed that `test/docs-links.test.js` only accepted LF frontmatter — fixed to `
?
` like `parseFrontmatter`. Committing from a three-session working tree: the Excalidraw session's hunks were filtered out of the index with `git apply --cached`; the Hermes-install session's co-edits in five files were committed alongside and named in the message.
- **Later the same day**: after `claude auth login` (run by the user), the `claude-cli` backend was exercised for real — a paragraph improved through the route in 7.3 s with its `[[wikilink]]` intact, and *Make it shorter* from the palette took the demo Glossary from 39 to 35 words, undone with `Ctrl+Z`, never saved. Found and fixed on the way: the editor and login pages had no favicon (`/favicon.ico` 404 on every visit).
- **Evening, UX pass** (user: `Ctrl+P` opens the print dialog in a browser; wanted a top menu or right-click). An Opus agent built it, this session verified and committed: a **✦ Writing help ▾** button in the top bar (only when `assist` is configured, with a *Whole note* / *Selection · N words* header and the backend name in the footer), a **right-click menu** with the same actions above Undo/Redo/Select all (native menu kept on form fields and with `Shift`), `Alt+W` for the menu, `Ctrl+Shift+P` as a second palette binding, and `Ctrl+P` handled in the **capture** phase so the browser never prints while the editor page has focus. Suggestions now open a dialog — *Use as title/description* (frontmatter, one undo; CodeMirror reuses the Properties panel serializer, the textarea a small YAML quoter), *Insert at cursor*, *Copy*. A running request disables the button; a second is refused. `LAYOUT_VERSION` 18.
- **Fixed on the way**: the `hermes-cli` backend failed in the UI with *Selection points outside of document* — Hermes on Windows prints **CRLF**, CodeMirror normalises on insert, so the post-insert selection overshot. `runCli` now normalises to LF (test added) and both editor adapters do the same. Verified: *Translate → French* through the new menu, wikilink and `^block-id` intact, one `Ctrl+Z` back.
- **Not done**: dashboard screenshots for this guide — the ones captured through Chrome show real memory and vault contents and are not committed; the Chrome tooling did not report where it saved its files. **Open**: `claude login` on the server for the default backend; the Hermes-install session was still editing the plugin (its `websidian-install` skill) when this closed.



## 2026-09-16 — Excalidraw viewer
`![[Sketch.excalidraw]]` now shows the drawing in the real Excalidraw, in view mode, instead of needing the plugin's exported picture ([[Excalidraw drawings]]).

- **`src/excalidraw.js`** reads the plugin's `.excalidraw.md` format: the `## Drawing` fence (```json or ```compressed-json — an LZ-String base64 decoder of 60 lines, checked against the reference library on 300 random strings), `## Embedded Files` (image ids → vault files), plus plain `.excalidraw` JSON. It hands the browser a *safe* scene: deleted elements gone, `link`s resolved like wikilinks (`[[Note]]` → the page URL, `javascript:` → nothing), text with `[[Note|alias]]` shown as the alias, `files` limited to `data:image/…`, and on `untrusted` sites no `embeddable`/`iframe` elements and no remote images.
- **Routes**: `/site/_drawing/<path>` (ETagged JSON), a drawing's own page at `/site/Folder/Sketch.excalidraw`, and `/_vendor/excalidraw`, `/_vendor/react`, `/_vendor/react-dom` from `node_modules`. `vault.js` now separates `drawing` from `unpublished`: a drawing stays out of navigation, search and graph, but has a page unless `publish: false` or the site's rules hide it. New site key `excalidraw: "image"` restores the old behaviour.
- **`public/excalidraw-view.js`** loads React 18 UMD + Excalidraw 0.17.6 UMD on demand (once per page, only when a drawing is in or near the viewport), fetches vault images as data URLs, mounts the component in view + zen mode, follows the theme button, and puts a click-to-interact shield over inline boxes so the wheel keeps scrolling the page. The exported `.svg`/`.png`, when present, stays inside the box as the no-script fallback, print version and `og:image`.
- **Why 0.17.6**: `@excalidraw/excalidraw` 0.18 ships ES modules with bare imports of `react`, `react/jsx-runtime`, `clsx`, `@radix-ui/*`, `jotai-scope`… — a bundler or a CDN, both against [[Decisions]]. 0.17.6 (early 2024) has a UMD build and `EXCALIDRAW_ASSET_PATH` for fonts. Newer fonts are mapped to the four it knows; layout survives because text elements carry their measured size.
- **Learned in the browser** (two real drawings from this machine, the demo one, an untrusted copy, a phone viewport, dark mode): (1) `initialData.scrollToContent` only *centres*, and it runs after the fonts load, so an early `scrollToContent({fitToViewport})` was overwritten and the full-page view opened on a corner. Zoom and scroll are now computed up front from the element bounds and passed in `appState`. (2) View + zen mode still renders an empty toolbar island and the hamburger menu; both hidden by CSS. (3) Excalidraw's root element has class `excalidraw`, the same as our exported-image class — `img.excalidraw` now, or its white background would have leaked into the viewer.
- **Tests**: `test/excalidraw.test.js`, 9 tests — format, sanitising, vault flags, embed markup, the JSON route, drawing pages, `excalidraw: "image"`, the untrusted CSP, the editor page and preview, every vendor asset answering 200. 212 in total.
- **Not covered**: LaTeX in drawings, a nested drawing without an export, elbow arrows (drawn straight) — all in [[Known issues]] and [[Improvements backlog]] 17b–17d.
- **Next**: [[Improvements backlog]] #1–#5 unchanged; Canvas (#17) can reuse the box, the shield and the lazy loader.

## 2026-09-16 — writing help in the editor
Optional Claude-backed rewriting in the editor ([[Writing help]]), and a merge check against the parallel Hermes session.

- **`src/assist.js`**: nine actions — improve, shorten, expand, summarise, headings, bullets, translate, suggest a title, suggest a description — plus operator-defined ones from `assist.actions`.
- **The browser sends an action id, never a prompt.** Every instruction and the system prompt live on the server, so the editor cannot be turned into a general-purpose proxy for the API key. The key itself comes from an environment variable named in the config, never from the config file.
- **Off unless configured *and* keyed**: no `assist` block, or an empty key variable, and the route does not exist (checked: 404 even when signed in). The SDK is `require`d lazily, so an unconfigured vault pays nothing at startup.
- Refuses before spending: unknown action, empty text, text over `maxChars`, or a "language" that is not one. Rate limited separately at `rateLimit.assist` (default 20/min), because each call costs money.
- The result is applied as **one undoable change** and nothing is written to disk — the note is still only saved by `Ctrl+S`.
- **Bug found by testing it in a browser**: the provider's raw error reached the page, including its JSON. The guard was `status >= 500`, but the SDK's authentication error carries `status: 401`, so it fell through to the "safe to show" branch. Errors this project raises are now marked `expose`, and nothing else is echoed — the full text goes to the server log instead. Regression test added.
- Model `claude-opus-5` at `effort: low` (rewriting a paragraph does not need more), with server-side refusal fallbacks enabled so a policy decline retries on another model inside the same call instead of dead-ending in the editor.
- **Not verified against a live API key** — there is none in this environment, so every test stubs the client. The wiring, the guards and both error paths are browser-checked; the first real completion is untested. [[Feature status]] says 🟡 for that reason.
- **Merge check with the "Websidian plugin installation lessons" session**: same branch, both pushed; node 197/197 and plugin 72/72 pass together; no stale `MD2HTML`/`odoohms` names in their work (their supervisor deliberately *strips* `MD2HTML_CONFIG` from the child environment, which works with the alias rather than against it). One contradiction reconciled in [[Known issues]] — a line still said Hermes memories "are editable in the browser (a deliberate choice)" after their change made `vaults[].edit` default to `false`.

## 2026-09-16 — a real installer for the Hermes plugin (from a macOS install report)
- **Why**: a Hermes agent installed the plugin on a native macOS profile (Hermes `v0.21.0`, Node `v22.23.1`) and reported back what the documented path did not cover. Everything it verified — 71 plugin tests, the site tests, `/_health` with 69 notes, CSP + `nosniff` on untrusted pages — held; the gaps were all in *how you get there*.
- **`deploy/install-local.sh` and `deploy/install-local.ps1`** install into a native Hermes profile: plugin → `<profile>/plugins/websidian`, runtime → `<profile>/plugin-data/websidian/app`, `npm --prefix <app_dir> ci --omit=dev --ignore-scripts`, a layout check, then a real boot of the installed server against a throw-away vault and a `GET /_health`. Both were run end to end here (Git Bash and PowerShell); both refuse to restart the dashboard or the gateway and never touch `config.yaml`.
- **The bug the report caught**: `npm ci` run from your checkout instead of `app_dir` succeeds and puts `node_modules` in the wrong place. The plugin then reports as installed while the dashboard tab 502s, because the supervisor runs `node <app_dir>/src/server.js`. `--prefix` is the whole fix; it is now in the scripts, the manual recipe and the test.
- **`test/hermes-install.test.js`** builds the installed layout in a temp folder (copy `src`, `public`, `package.json`, `package-lock.json`; link `node_modules`), boots it, and asserts `/_health`, the untrusted CSP + `nosniff`, and that **every** `/_static` and `/_vendor` asset the page references answers 200 — a missing `public/` or `node_modules/` in a copy now fails CI instead of a user's dashboard. The whole suite passes (180 tests at the end of the session; a parallel session was adding more).
- **`npm audit --omit=dev` is clean again**: `qs` moved to `~6.16.0` through `express`, closing [GHSA-x5fp-wj9c-mxmx](https://github.com/advisories/GHSA-x5fp-wj9c-mxmx) and [GHSA-4mjr-xmp4-gh2g](https://github.com/advisories/GHSA-4mjr-xmp4-gh2g). Lockfile-only change; the whole suite was re-run after it.
- **Plugin README rewritten around four install routes** (native script, PowerShell, container, by hand) with an 8-row acceptance checklist, "enable ≠ activate" (dashboard restart for the tab, gateway restart for chat links), and an explicit *decline `--allow-tool-override`* — the plugin only needs its three hooks and `websidian_links`.
- **Learned**: PowerShell strips the quotes when it passes an argument to a native `.exe`, so `node -p 'process.versions.node.split(".")[0]'` becomes a syntax error inside node. Parse `node -v` in PowerShell instead.
- **Learned**: in Git Bash, a config written with `/tmp/...` paths is read by a *Windows* node as `C:\tmp\...`. The smoke test converts with `cygpath -m` first, like `install-into-container.sh` already did for `docker cp`.
- **`vaults[].edit` now defaults to `false`** (user's call): a vault the agent writes to is a vault every signed-in dashboard user could rewrite, and the dashboard has one role. `untrusted` stays default-on. Replies no longer advertise an edit link for a read-only vault when the links are dashboard links — for an external `url` vault nothing changed, because that Websidian's own config decides. 72 plugin tests.
- **The authorization invariant is written down** ([[Decisions]], [[Known issues]], [[Hermes plugin]]): a healthy Node runtime is not a working tab. A default local dashboard on `127.0.0.1:9119` renders `/websidian` and still answers **401** on `/api/plugins/websidian/*`, because a plugin route in that mode wants an `X-Hermes-Session-Token` header no iframe can send. The fix is to gate the dashboard (basic auth on a LAN/VPN, OAuth if internet-facing), never to weaken the gate. The acceptance checklist is now 10 rows: plugin enabled, runtime healthy, session authenticated, **and** both `/api/plugins/websidian/status` and `/api/plugins/websidian/w/<slug>/` loading through that session — the last two checked by a human in a browser.
- **`hermes01` needs attention on upgrade**: its three vaults were editable under the old default and will come back read-only until the settings say `edit: true` per vault.
- **Updating is now a first-class path** ([[Hermes plugin#Updating]]): `git pull && install-local.sh --restart-runtime`. The installer already replaced files idempotently; what was missing was everything around it.
  - **Version stamps.** Both copies get a `websidian.version` (revision, install time, source, component). `/_health` returns it, the dashboard status adds `app_version`, `plugin_version` and `version_skew`, and the tab shows both with a warning banner when they differ. Half an upgrade had no symptom before except odd behaviour, because the plugin (Python) and the runtime (Node) are separate copies.
  - **`--restart-runtime` / `-RestartRuntime`.** Copying files updates nothing already running: the supervisor restarts Websidian only on a config change or a failed `/_health`, never because the code changed. The flag stops that one process (the supervisor brings it back in ~15 s) and never the dashboard or the gateway. It refuses to signal a PID whose command line it cannot read or that is not Websidian.
  - **A second skill, `websidian:websidian-install`** — the runbook written for an agent: install, update, restart matrix, the nine acceptance checks, and the things never to do (no restarting the dashboard or gateway by itself, no weakening the dashboard gate, no `untrusted: false`, no `edit: true` unless asked), plus a symptom → cause → fix table.
- **Learned**: a shell heredoc can collapse doubled backslashes before Python ever sees them, which silently changed the search string of a `-replace` edit and made a PowerShell patch a no-op. Backslash-heavy content goes through the file editor, not a shell heredoc — and every scripted replacement asserts its anchor matched.
- **Learned**: `PSParser::Tokenize` accepts `"$pidFile: text"`, which PowerShell then rejects at run time (`:` after a variable is a drive qualifier — `${pidFile}` fixes it). Parse PowerShell with `Parser::ParseFile` instead.
- **Learned**: MSYS `ps` has no `-o`, so the restart flag cannot verify a PID on Git Bash and declines by design ([[Known issues]]). The kill path was tested with a POSIX `ps` shim on a live server.
- **Still open**: `hermes plugins install <repo>` cannot take this repository — the manifest is nested at `integrations/hermes/websidian/plugin.yaml` ([[Improvements backlog]], [[Known issues]]).
- **Next**: navigation order and folder notes ([[Improvements backlog]] #1) is still the top item.

## 2026-09-16 — finished the rename, and took a client vault out of the examples
User feedback: *"you still use MD2HTML which we changed to Websidian and for paths you use odoohms which is related to a project we use as example, that will causes a confusion for the reader."* Both were right.

- **`odoohms` is gone from the docs** — 50 occurrences across the README and five guide notes, plus the folder names (`00-overview`, `10-presentation`) and note names (`Scenario 1 - Patient Registration`, `What the System Does`) that came with it. Examples use the slug `notes` and folders `guide/` and `reference/`, which read as placeholders. Two prose mentions of the OdooHMS repository are now generic. `test/naming.test.js` fails if any of those names come back.
- **Phase 0 of the rename is done** ([[Roadmap]]). Cookies are `websidian_<site>` and `websidian_edit_<site>`; the page globals are `window.WEBSIDIAN`, `WEBSIDIAN_EDIT` and `WEBSIDIAN_GRAPH`; `localStorage` keys are `websidian-*`.
- **Kept working on purpose**: `window.MD2HTML*` is assigned alongside each new global, the old `localStorage` keys are read as a fallback so nobody loses their theme, and the iframe height message is posted under **both** `websidian:height` and `md2html:height` — that one is a public contract, and pages already embedded listen for the old name ([[Embedding in your website]]).
- **Not kept**: cookie names. Renaming a cookie signs everyone out once; there is no way around it, so it is written down in [[Known issues]] instead.
- Browser-checked after the sweep: graph and explore render, search returns results through the new global, the editor loads CodeMirror, and an iframe receives both height messages. No console errors.
- `LAYOUT_VERSION` 14 → 15, because `public/*.js` is cached `immutable` for a week and changes are invisible until it moves.
- `npm test` 186/186.

## 2026-09-16 — Websidian's own public site
- **`docker compose up docs`** serves this vault on :8081 with `deploy/docs-site.config.json` — public, read-only, no `edit` block at all, so `/_edit/` and `/_api/` are simply not routed (checked: both 404). Websidian's own site is Websidian.
- **Generated favicon**: every page carries `<link rel="icon">` built from `brand.color` and the site's initial, inline as a `data:` URI (allowed by the untrusted CSP's `img-src 'self' data:`). The `/favicon.ico` 404 in [[Known issues]] is gone.
- **Link previews already worked** — `og:image` takes the first image in a note, so [[Start Here]] and [[Tour]] now share as large preview cards with a real screenshot. Confirmed: `https://…/docs/attachments/site-reading-view.png`.
- `docker-compose.yml` still hard-coded `D:/VibeProjects/OdooHMS/docs` — the last local path in the repo. Now `${WEBSIDIAN_VAULT:-./demo/vault}`.
- `Dockerfile`: `WEBSIDIAN_CONFIG` instead of the old `MD2HTML_CONFIG`, plus a `HEALTHCHECK` on `/_health`.
- [[Deploying]] gains the container recipe and a "public, read-only site" section.
- **Note on commit `9fc6734`**: a parallel Claude session was working in this same folder and its Hermes local installer (`deploy/install-local.{sh,ps1}`, `test/hermes-install.test.js`) plus an express 4.22.3 lock bump were swept into that commit by `git add -A`. The commit message describes only the navigation work. Nothing was lost, and the Hermes stage of this session was skipped to avoid editing files that session holds — [[Known issues]].

## 2026-09-16 — navigation order, folder notes, generated section pages
Phase 1 #6 in [[Roadmap]], and the reason the docs did not read in order.

- **`order:` in frontmatter** decides the sidebar and the Previous / Next pager. Notes with it come first ascending; notes without keep the old natural sort; a non-numeric value is ignored rather than guessed at (`compareOrder` in `src/vault.js`).
- **Folder notes**: `Guide/Guide.md` (or `Guide/index.md`) becomes the folder's page. It is served at the *folder's* URL, names and orders the folder in the sidebar, is not listed inside itself, and its own longer path `301`s to the folder URL — `noteUrl()` returns the folder URL for it, so links, backlinks and the sitemap all follow without special cases.
- **Generated section pages** (`src/sections.js`): a folder note gets an "In this section" list appended; a folder *without* one gets the whole page generated instead of a 404. Both list notes and subfolders in navigation order with each note's `description:` and `updated:`. `sectionIndex: false` turns it off per site.
- **These docs are the first user**: every note has `order:` and `description:`, and each of the four sections has a folder note. [[Quick start]] is now first in the Guide instead of [[Configuration]].
- New note [[Navigation and sections]]; `test/sections.test.js` adds 16 tests (`npm test` 179/179).
- **Fixed while testing**: a folder note offered "Previous: Feature status" from the section page that *contains* it — a folder note now has no pager, and folder notes are skipped when finding siblings.
- **Fixed while testing**: `updated: 2026-09-16` is parsed by js-yaml into a `Date`, so a `typeof v !== 'object'` guard silently dropped every date from the generated lists.
- **Learned**: `/_static` is cache-busted by `LAYOUT_VERSION`, so CSS changes are invisible until it is bumped. Bumped to 13.
- **Next**: [[Hermes plugin]] — close the open guard items and document it with screenshots.

## 2026-09-16 — documentation overhaul and the first screenshots
- **The vault had no images at all.** 11 screenshots now live in `docs/attachments/`, every one captured from `npm run demo` with Playwright at 1440×900 — reading view, syntax, RTL, search, graph, explore, editor login, Live Preview, properties, table grid, command palette.
- **New notes**: [[Tour]] (screenshot-led showcase, the answer to "what does it look like"), [[Your first site]] (point it at your own vault, end to end), [[Graph and Explore]] (two features that existed only as 400-word README table cells), [[Scope and positioning]] (what "full Obsidian" can honestly mean, the CMS half, why this over Obsidian Publish / MkDocs / Notion).
- **[[Start Here]] rewritten** as four reader paths — run it, write in it, connect an agent, work on the code — instead of one flat link list.
- **`ROADMAP.md` was 13 KB of thinking the website could not serve.** Moved into the vault ([[Roadmap]] + [[Scope and positioning]]); the root file is now a pointer. The target-architecture diagram went to [[Architecture]].
- **`test/docs-links.test.js`** enforces the `CLAUDE.md` rule automatically: every `[[wikilink]]` resolves, every embedded screenshot exists, every note has `title`/`tags`/`updated`. It strips code spans first, because notes about wikilink syntax write `[[Note]]` as an example.
- README: hero screenshot, editor screenshot, both graph views; the two giant graph cells replaced by pointers to [[Graph and Explore]].
- **Learned**: a note cannot embed a screenshot of itself — the first hero shot came out containing a picture of itself. [[Architecture]] is the hero now, and its mermaid diagram shows more anyway.
- **Learned**: CodeMirror only renders visible lines, so screenshotting a table widget means scrolling `.cm-scroller` first, not the window.
- **Found**: no `/favicon.ico` unless a site sets `brand.favicon` — a 404 in every console ([[Known issues]]).
- **Next**: navigation order and folder notes ([[Improvements backlog]] #1) — the sidebar is alphabetical, which is why these docs do not read in order. The docs are the first real user of that feature.

## 2026-09-16 — published to GitHub
- **The project is a git repository** and is published at <https://github.com/satabd/Websidian> (private). First commit is the whole tree as it stood, `npm test` 156/156.
- **The real config is no longer part of the project.** `websidian.config.json` and `md2html.config.json` are both in `.gitignore` — they hold vault paths, passwords, tokens and webhook secrets, and the local one named a client vault outside this repo.
- **`websidian.config.example.json` ships instead**, and it serves `docs/`: `npm install` → `cp websidian.config.example.json websidian.config.json` → `npm start` and a fresh clone reads this documentation through Websidian itself. Checked by booting it: 22 notes, `/websidian/` returns 200 — [[Quick start]], [[Configuration]].
- `__pycache__/` and `*.pyc` ignored too (the Hermes plugin's Python tests leave them).
- README's Quick start and config example are generic now; no local paths or client names left in it.
- **Learned**: relative `root` in a config resolves against the *config file's* folder, not the working directory — a copy of the example elsewhere cannot find `docs/`.
- **Next**: a worktree per Claude session now that there is a repo ([[Improvements backlog]]); git commit per save is still the top feature gap ([[Decisions]]).

## 2026-09-13
- **Created this docs vault** (`docs/`) as the living reference; served by `npm run demo` at `/websidian/`. Rule for future sessions in `CLAUDE.md`: update the docs with every change.
- **Agent integration** (session `md2html-fd`, browser-checked, `npm test` 142/142) — [[Agent memory and second brain]]:
  - `untrusted` site mode: no raw HTML, CSP with nonces, attachment allowlist, strict mermaid, CSS snippets off by default (`src/untrusted.js`, `test/untrusted.test.js`).
  - `edit.protect` confirmation for agent instruction files, `edit.memoryLimits` warnings, `429` on failed basic-auth sign-ins, refusal to write through symlinks/junctions leaving the vault (`test/editor-guards.test.js`).
  - Hermes plugin `integrations/hermes/websidian/` built: write guard (instruction-file approval, active HTML block), view/edit links, `/brain`, skill; 54 Python tests; not yet run in a real Hermes — [[Hermes plugin]]. Node suite 143/143.
  - Found: mermaid may not render in Live Preview when scrolled to (unconfirmed); sign-in lock-out tradeoff — [[Known issues]].
- **Hermes plugin installed in `hermes01`** (Hermes v0.20.6, config backed up): 54 plugin tests OK in the container, 18/18 integration tests through Hermes hooks, one real agent session — clean note written with links, active HTML and `SKILL.md` writes refused. Test vault only; gateway not restarted — [[Hermes plugin#Installation in hermes01]].
- **`proxyAuth`**: sign-in through a trusted reverse proxy, for the Hermes dashboard tab (in progress). `src/proxyauth.js`, 11 tests, `npm test` 154/154; checked over HTTP under basePath `/api/plugins/websidian/w`, where a latent bug in the editor's `/_` link check was fixed. Not browser-tested yet — [[Configuration#Behind a trusted proxy]].
- **Hermes dashboard tab deployed** in `hermes01`: Websidian inside the Hermes dashboard, signed in through `proxyAuth`; real vaults Second Brain (206), memories (2), skills (1,023) as untrusted, editable sites (the user's choice; the user set the config). Dashboard restarted, gateway not. Browser-tested in the user's Chrome: rendering, CSP, memory deep link into the editor with the protected banner, skills search and graph — [[Hermes plugin#Dashboard tab]].
- **Fix**: under a dot-folder (`~/.hermes`) Express refused the editor modules and attachments (`dotfiles: deny` checks the whole path), so the editor fell back to the plain text box. Now only the relative path is checked; `test/dotpath.test.js`; `npm test` 156/156. Lesson added to [[Testing]].
- Coordination: that session builds, this one owns `docs/`.

## 2026-09-11 — editor, second pass (after feedback)
Feedback: *"tables, properties, clicking on some link opening the links instead of editing it, you didn't do good work."* Also: RTL editing shown left to right.
- **Tables** as an editable grid (Tab/Enter navigation, toolbar, minimal edits).
- **Properties panel** for frontmatter (types, pills, add/rename/remove, YAML toggle, `types.json`).
- **Links**: plain click edits, `Ctrl`+click follows.
- **RTL**: direction per line, cell and field.
- Fixed: clicks below block widgets landed on the wrong line (margins vs height map); words broke mid-word in table cells; callout icon touched the title; cursor now starts below the frontmatter.
- 7 new tests; 123 passing. Tested on a copy of the real OdooHMS vault with real mouse and keyboard.
- **Lesson**: test on real content, not only a demo note — [[Testing]].

## 2026-09-11 — editor, first pass
- CodeMirror 6 editor with Obsidian Markdown parsing, Live Preview, Obsidian class names, hotkeys, suggestions, slash commands, quick switcher, command palette, status bar, `app.json` settings.
- CodeMirror served from `node_modules` through an import map (no build).
- New API routes: files, tags, properties, anchors.
- `npm run demo` practice vault.
- Confirmed decisions: Obsidian DOM, git per save, one process — [[Decisions]].
- Investigated Hermes and OpenClaw storage — [[Agent memory and second brain]].

## Before 2026-09-11
Viewer, caching, search, graph and Explore views, Bases, embed mode, git webhook, first textarea editor with login, IP gate and conflicts.
