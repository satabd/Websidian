---
title: Known issues
tags: [websidian, reference, issues]
updated: 2026-12-08
order: 3
description: Limits and gotchas, stated plainly
---
# Known issues

Limits and gotchas as they stand. When one is fixed, move it to the [[Work log]].

## Editor
- **Every save publishes.** No draft copy of a live note — [[Publishing and visibility]].
- **No history.** A bad save can only be undone through the vault's own git — Websidian does not commit for you yet ([[Decisions]]).
- **Tables inside callouts or lists** stay as Markdown source; only top-level tables become a grid.
- **Table cells render a simplified subset** of Markdown when not being edited (bold, italic, code, links, highlights, tags, images). Other syntax shows as typed.
- **`![[note]]` in Live Preview** is a chip with the title, not the note's content (the Split view and the site show the content).
- **Changes on disk while a note is open** are not shown live; they are caught when you save (conflict banner).
- **Typing with an input method (IME)** in table cells is handled but has not been tested with an Arabic IME.
- **Mermaid in Live Preview may not render** when the diagram is scrolled into view (seen on trusted and untrusted sites, 2026-09-13; unconfirmed). The Split view and the site render it.
- **Arabic `[[` suggestions** match titles and aliases, but fuzzy ranking is tuned for Latin text.

- **Page direction is a guess when a note has no `lang:`**: more Arabic or Hebrew letters than other letters makes the page right-to-left. A short Arabic note full of English terms can land left-to-right, and Persian or Urdu is labelled `lang="ar"` (the direction is right, the language tag is not). Set `lang:` in the frontmatter when it matters.

## Agents
Details: [[Agents in the editor]].
- **Hermes and OpenClaw cannot be locked to read-only.** Review is an instruction for them; a file they change anyway is shown under the reply as *"Changed in Review mode"* with Revert. Claude Code and Codex are enforced (tools and sandbox).
- **Codex on Windows**: its default (elevated) sandbox could not start a shell here — *"CreateProcessAsUserW failed: 5 (Access is denied.)"* — so it could not even read the note, and said so. `"windowsSandbox": "unelevated"` fixed it (2026-09-23). The Codex in `~/.codex/config.toml` also named a model this CLI version refuses (*"requires a newer version of Codex"*); set `model` per agent.
- **Revert only lasts until a restart.** The text of each file before a turn is kept in memory for the last 50 turns. After a restart, the vault's own git is the way back.
- **The snapshot has limits**: text files up to 2 MB each and 64 MB in all are kept for diffs and Revert; beyond that a change is listed without a diff and cannot be reverted. `.git`, `node_modules` and `.trash` are not watched.
- **A change is attributed to the turn it happened in.** Obsidian or another editor saving during a turn shows up as the agent's change. Two Edit turns in one vault are refused for this reason; a person's save is not.
- **No progress while an agent works** — the panel shows a timer until the turn ends (a few seconds to minutes). The reply is not streamed.
- **Each message starts the CLI again** (the session is resumed, not the process). The context is not re-sent, and prompt caching makes a resumed turn cheap, but there is a start-up cost of a few seconds per message.
- **OpenClaw is untested live**: no Gateway was available on 2026-09-23.

## Server and setup
- **Writing help through the `claude` CLI needs a signed-in CLI** on the server (`claude login`). A signed-out or expired CLI answers *Not logged in* / *OAuth session expired*; Websidian logs it and shows the generic failure line — it never pastes that into the note ([[Writing help]]).
- **`Ctrl+P` still prints when the editor is embedded and the outer page has focus** — inside the Hermes dashboard, for instance. The editor page cancels the browser shortcut only for its own document. Use `Ctrl+Shift+P` for the palette, or the **✦ Writing help ▾** button / `Alt+W` for the actions ([[Editor hotkeys and commands]]).
- **Hermes cannot run with no tools at all**, so the `hermes-cli` backend runs with whatever toolsets Hermes has enabled unless `assist.toolsets` narrows it; the prompt is a rewrite instruction and the cwd is the temp folder, but it is a wider surface than the Claude CLI's `--tools ""` ([[Writing help]]).
- **The rename signs everyone out once.** Cookies moved from `md2html_*` to `websidian_*` on 2026-09-16, so the first visit after upgrading needs a fresh sign-in. Share-token links still work — the token is in the link.
- **A reverse proxy on the same computer must add `X-Forwarded-For`** (or `Forwarded` / `X-Real-IP`). Without it, its visitors count as local and can read `/_stats` and the full `/_health`: site names and counters, no note text. Caddy and Traefik add it by default. nginx needs `proxy_set_header X-Forwarded-For`.
- **A stop waits at most 8 s for requests in progress.** A longer download or agent turn is cut. Set `WEBSIDIAN_STOP_WAIT_MS`, and give Docker a longer `stop_grace_period`.
- **Server changes need a restart** of `npm start`; browser changes a `Ctrl+Shift+R` — [[Quick start]].
- **Sessions end on restart** unless `edit.secret` is set.
- **`localhost` cookie clash** between two servers on different ports: use `127.0.0.1`.
- **Single editor role**: any signed-in user can edit and delete any note.
- **Sign-in lock-out**: after too many failed sign-ins, an IP gets `429` for up to a minute **even with the right password**. Deliberate (credentials are not checked while over the limit), but it can lock out a colleague on the same network or proxy.
- **`proxyAuth` with `trustProxy: true`**: the allowed-address check uses `X-Forwarded-For`, so only the secret protects it.
- **CSS snippets are off on `untrusted` sites** by default; set `snippets` explicitly if the agent's folder should be styled.

## Drawings
- **The viewer is Excalidraw 0.17.6**, the last release with a browser build that needs no bundler ([[Decisions]]). Drawings made with newer versions open, with approximations: the Excalifont, Nunito, Lilita One and Comic Shanns fonts are drawn as Virgil, Helvetica and Cascadia (layout kept, letterforms differ); elbow arrows are drawn as straight segments; `magicframe` elements are dropped — [[Excalidraw drawings]].
- **LaTeX in a drawing** is not shown (the plugin renders it to an image at draw time; that image is not in the file).
- **A drawing inside a drawing** shows only when the plugin exported the inner one to SVG/PNG.
- **Web embeds in drawings** (YouTube and other iframes) open only on trusted sites; `untrusted` sites strip them.
- **No thumbnail in search or the graph** for drawings: they are not notes, so they are not indexed.
- **The editor's Live Preview shows a drawing as a chip**; the split view and reading view show the viewer.

## Performance on large sites
Measured on 2026-11-29 before and after the watchdog work ([[Work log]]): 10 notes and 5 files per company, one site with access rules, Windows on a Snapdragon X Elite laptop, with the load test on the same machine. These are single short runs, so treat them as a guide.

| | 1,000 companies: before | now | 5,000 companies: before | now |
|---|---|---|---|---|
| Start-up | 6.4 s | 1.8 s | 33 s | 14.7 s |
| Websidian memory at the end of the test | 1,351 MB | 292 MB | 3,549 MB | 859 MB |
| Ordinary note, embed data (100 notes) | 590/s | 6,975/s | not run | 6,086/s |
| Ordinary note, Websidian's own site (100 notes) | 80/s, 811 KB | 1,160/s, 53 KB | not run | 889/s |
| The list the kit loads first | 1.3 MB | 374 KB (23 KB compressed) | 6.8 MB | 1.9 MB (114 KB compressed) |
| First search | 19 s | 1.5 s | 103 s | 7.3 s |
| First search after edits | 5 s | 0.03 s | not reliable | 0.14 s |
| First page for a new company sign-in | 123 ms | 6 ms | 632 ms | 7 ms |
| 300 companies signed in, taking turns | 11/s | 5,354/s | 2/s | 2,558/s |
| Slowest page during 4 edits | 152 ms | 10 ms | 742 ms | 11 ms |
| Through the host helper: 100 popular profiles | 2,356/s | 2,852/s | 752/s | 3,187/s |
| Through the host helper: every company in turn | 213/s | 703/s | 52/s | 670/s |

Timed on their own, outside the server:

| | 1,000 companies | 5,000 companies |
|---|---|---|
| One changed note | 2.7 ms | 2.9 ms |
| Edit one note and update search | 17 ms | 65 ms |
| A **new** search for two words that are in every note (the worst case) | 2.5 ms, worst 6 ms | 19 ms, worst 43 ms |
| Safety check when nothing changed | 0.75 s | 3.5 s |

**After the changes of 2026-12-01** (`npm run load`, Node 25.1.0, same laptop, nothing else running; single short runs, so compare only within this table):

| | 1,000 companies | 5,000 companies |
|---|---|---|
| Start, every note read | 2.4 s | 15.3 s |
| Start with a saved index (`saveIndex: true`) | 1.8 s | 6.9 s |
| Pages while 10 people ask new questions: search on the main thread | 412/s, typically 49 ms | 95/s, typically 212 ms |
| The same: search in a worker thread | 5,006/s, typically 4 ms | 5,054/s, typically 4 ms |
| New questions with no other visitors: main thread → worker | 679 → 769/s | 139 → 135/s |
| New questions while pages are read: main thread → worker | 621 → 650/s | 142 → 118/s |

**One file added:** 1 file was checked, there were 0 full scans, and 0 pages were rendered again, with 1,000 or 1,500 pages already in memory. Opening the same pages with nothing added gave the same result.

Limits that remain:
- **New searches run one at a time,** in one worker thread: about 120–135 different questions a second with 5,000 companies, and about 650–770 with 1,000. They no longer slow down pages, but they aren't faster. Websidian keeps up to 500 answers in memory until something changes. Sites with fewer than 1,000 notes are searched on the main thread. If the worker stops, its index is made again for the next search. After 3 stops in 10 minutes, searches fail until a minute has passed since the last stop. Pages keep working.
- **A start still looks at every file,** and reads every note unless the index is saved. That's on by default, but **off on sites with `access`**, because the saved index holds the titles and properties of private notes. The owner can turn it on with `saveIndex: true` ([[Configuration]]). The search index isn't saved, so the first search reads every note: about 11 s with 5,000 companies, with pages still served.
- **The safety check still looks at every file's date and size,** but reads only changed files. It mostly waits for the disk. With no visitors for 130 s, Websidian used 1.9 s of CPU time (1,000 companies) and 10.8 s (5,000). How much of that is the check wasn't measured.
- **Memory keeps 2,000 rendered pages** by default. If visitors go through more pages than that, each one is rendered again. On a site with `access`, **public pages aren't saved to disk either**, so a page that later becomes private can't be left there. Raise `cache.maxEntries` if you have the memory ([[Configuration]]).
- **The first-level list still grows** with the number of top-level folders: 114 KB compressed with 5,000. Grouping companies into folders (A–Z or by sector) keeps it small, but changes their addresses and any access rules that name the path.
- **Some kit features load the whole list on a large site:** numbered menus, `sequence="tree"`, progress, `advance`, module progress on cards, and `order()` ([[Embedding in your website#Large sites]]).
- **A bare note name with a dot, such as "Node.js",** can be taken for a file in the kit until the full list is loaded. Links inside notes aren't affected.
- **Where the watchdog was tested:** on Windows, and on Linux with Node 20 and 22, on local disks. **A Windows folder mounted in Docker reports no changes**, so Websidian finds them with a check every minute. It does the same for the NFS, SMB, FUSE and other shared file systems it recognises on Linux. Real NFS/SMB drives and Docker on macOS haven't been tested. Windows and macOS don't report the file system type, so set `rescanSeconds: 60` for a network drive there. Linux also limits how many folders can be watched (`fs.inotify.max_user_watches`). If it refuses some, Websidian says so and checks every minute. If the watchdog on a local disk misses a change, it can take up to 5 minutes to be found. Set `rescanSeconds: 60` on sites where you change `access:` in notes.
- **Not measured:** a database for comparison, speed on Linux, network drives, real visitors, or a separate load-test machine. Photo speed varied between runs (658/s once, then 6,100–6,600/s in later runs). Probably the first test was reading 5,000 different photos from disk for the first time.
- Pages are still served by one CPU core. Searches of large sites use a second one.

## Embed kit
- **Themes:** `data-wsd-theme="host"` can't read a background image, and it doesn't look outside a shadow root. Mermaid diagrams are light or dark, but don't take your colours. A theme chosen in the picker appears once the script runs, so the first view can change colour. Framed drawings don't follow the theme.
- **Sign-out in a single-page app needs `Websidian.reset()`.** Pages already seen stay in that tab's memory until then, or until a reload.
- **A server that removes trailing slashes** and the helper, which adds them to folders, redirect forever. Turn the removal off for these paths.
- **Search order on a site with access rules** still depends a little on hidden notes. Scores aren't sent, but a full fix needs a separate search index for each group set.
- **The kit can't see another router's `pushState`,** and other routers can't see the kit's. Call `Websidian.get(id).go(path)`.
- **Trusted Types** (`require-trusted-types-for 'script'`) aren't supported. If the page already uses Mermaid, the kit changes its settings.
- **Without a `secret`, all of a host's visitors share one search limit.** Visitors see "Search is busy".
- **Signing in to Websidian itself from another site:** the cookie is `SameSite=Lax`, so browsers don't send it to a different site, and a refusal has no CORS headers. Use the gateway.
- **On a site with access rules,** a note with frontmatter that can't be read is hidden. So is a note that starts with a `---` line and has another one later, with text between them.
- **An embed inside itself, or past 200 embeds or 3 MB in one page,** becomes a link.
- **Access rules live in the config file.** A new rule needs a restart. Copying in a folder that a rule already covers doesn't.
- **A restriction can take a moment to apply everywhere.** A note's text is checked each time it is read from disk. Its title, listings and attachments change when the watchdog processes the file, usually within a second. **If the watchdog misses the change, this can take up to 5 minutes**, when the next safety check runs (1 minute for shared folders, or when some folders can't be watched). Set `rescanSeconds` to shorten that. The host helper can show an answer it already has for up to 15 s, and for longer while Websidian is unreachable. Text on a visitor's screen stays until they reload.
- **`access:` in frontmatter protects the note, not its attachments.** Put private files in a folder covered by a rule.
- **A link to a restricted note keeps its text.** The link becomes plain text, so its wording stays visible. Don't put secrets in the link text.
- **Search covers the whole vault, then drops what the reader may not see.** Restricted text isn't returned, but it can slightly affect the order of results. The search index is kept in memory and isn't saved to disk. Older versions could save restricted pages in `cacheDir`. Since 2026-12-01, each start removes the pages and index saved there for a site with `access` (with `saveIndex: true`, the index stays). It does this only for the sites in the configuration, only in the current `cacheDir`, and only for site names made of English letters, digits, `_`, `-` and `.`. It says so if a file can't be removed. Delete old cache folders elsewhere, backups, and the folder of a site that was renamed yourself.
- **Signed-in visits need a Node server on the host.** Other stacks would have to write their own gateway. `connect()` doesn't pass on drawings (Excalidraw), so they don't show there.
- **`data-wsd-if` can't wrap another element of the same type** in a list template.
- **Server-rendered notes leave out frames, SVG and other raw HTML** that isn't on the allowed list. The kit shows what it allows once it runs. Mermaid shows as text until then.
- **The kit still allows ordinary raw HTML** such as frames and forms from a trusted vault. Use `untrusted: true` when other people write the notes.
- **Without server-side rendering, content is drawn in the browser.** A search engine that does not run scripts sees an empty content area. Set `embed.publicBase` and render on the host's server — [[Embedding in your website#Search engines (server-side rendering)]].
- **Pages rendered by the helper alone show diagrams as code.** A `pages()` template without the kit's script has no Mermaid, so a diagram is shown as its source. Load the kit on that page to draw diagrams.
- **A Websidian site serves every folder in it.** When the host decides which records are public, as a directory site decides which companies are listed, the host must let through only those folders, including their `sitemap.xml` entries. See [[Fitting into any site#A real app: a private pilot]].
- **Server-side rendering needs a server on the host.** The helper is for Node; other stacks call `_embed/prerender` themselves. A purely static host (plain HTML files on a CDN) can't render per URL.
- **Before the script runs, kit text in links takes the host's link colour.** The script is what reads the host's text colour (`--wsd-ink`), so server-rendered card titles show in the link colour until it loads. Set `--wsd-fg` on the host to avoid it.
- **Server-side rendering fills breadcrumbs, TOC, backlinks, the default pager, `follow` cards and text fields** — not the navigation tree or tabs, search, progress, `sequence="tree"` pagers or computed fields (`minutes`, `words`, `modified`). Those appear when the script runs; the sitemap covers discovery.
- **The rendered article is replaced once the script runs.** It is the same content, but images and diagrams are redrawn.
- **`/_static/` is cached for 7 days as immutable.** A host page that loads `websidian-embed.js` without `?v=…` keeps the old kit after an upgrade until the cache expires. Change the `?v=` when you update Websidian.
- **One vault per page owns the URL.** Two `<websidian-vault>` elements with routing would fight over `#/…`; give all but one `routing="none"`.
- **Progress is per browser** (`localStorage`): another device, a private window or cleared site data starts from zero.
- **Drawings are framed.** The Excalidraw viewer needs React, so a drawing in an embedded note is a small iframe of the public site's viewer (`?embed=1`), not part of the host page.
- **Raw HTML in notes reaches the host page**, minus `<script>`, `on…` attributes and `javascript:` links. Fine for your own vault; for agent-written folders the API is off unless you set `embed` (and they render without raw HTML anyway).
- **`routing="path"` needs the host's server** to answer every URL under `route-base` with the same page.

## Development
- **Node 25.1.0 on Windows ARM64 sometimes stops by itself (`0xC0000409`). Don't use it for a live site.** It was first seen as a test process that stopped before its tests (5 full runs on 2026-11-29; 2 of the last 13). On 2026-12-01 the same code appeared **without any Websidian code**: a small `node:http` script stopped silently 46 times in 13,176 runs on Node 25.1.0, and 0 times in 13,083 on Node 24.22.1. The six stopped runs whose output was kept had started to listen but hadn't finished their first 20 answers. A version that kept the server open longer had 0 stops in 890 runs, too few to say it's safe. A second fault is loud (`Assertion failed … async.c`): it appears when a program that used `fetch` ends with `process.exit`, 39 times in 1,250 runs on Node 25.1.0 and 0 in 1,111 on 24.22.1. The exact fault in Node isn't known, and other 25.x versions weren't tested. The Node 24 copy is the one OpenAI ships and signs, so an official copy from nodejs.org hasn't been tested. Run Websidian under something that restarts it.
- **Copies of the helper from before 2026-12-07 crash in a server bundled as ES modules** (esbuild, Vite SSR), with `Dynamic require of "fs" is not supported`. The current helper works there on Node 20.16, 22.3 and newer.
- **In Node 24.22.1, `fetch` can stop the whole process** (`assert(!this.paused)`) when the server closes the connection before the program has read everything. It also happens without Websidian code, and Node 25.1.0 passed the same tests. The host helper no longer uses `fetch`, so **copy the new `websidian-ssr.cjs` to your host sites**. The OpenClaw plugin's health check and the Anthropic library in writing help still use `fetch`. They weren't seen to fail. Other code on your host that uses `fetch` can have the same problem.
- **Parallel Claude sessions share one working folder** and can overwrite each other's files. The project is in git now (<https://github.com/satabd/Websidian>), so there is an undo; a worktree per session is still recommended — [[Improvements backlog]].
- **`git add -A` sweeps up the other session's work.** It happened on 2026-09-16: commit `9fc6734` carries a parallel session's Hermes installer without mentioning it. Stage explicitly, or use a worktree.
- **Tests run outside a dot-folder can miss path bugs**: under `~/.hermes`, Express's `dotfiles` check looked at the whole absolute path and refused editor modules and attachments (fixed 2026-09-13, `test/dotpath.test.js`). The in-container tests ran from `/tmp` and did not catch it.
- **The browser preview pane is shared** between sessions: another session can navigate or resize it mid-test.

## Agent setups
- **Chat replies do not carry dashboard links yet**: the Hermes gateway has not restarted since `link_style: dashboard` and the real vaults were configured.
- **`--restart-runtime` cannot identify the process on Git Bash**: MSYS `ps` has no `-o`, so the script declines to signal the PID rather than guess. Use `install-local.ps1 -RestartRuntime` on Windows, or stop the process yourself. It works normally on macOS and Linux.
- **A vault with `edit: true` is editable by everyone signed in to the dashboard.** The dashboard has one role, so there is no "only this person may edit the agent's memory". Protected files (`SKILL.md`, `MEMORY.md`…) ask for confirmation, but the confirmation is the only thing standing between any dashboard user and what the agent follows. This is why `vaults[].edit` defaults to `false`.
- **The Hermes plugin does not inspect `execute_code` or MCP tools** — a memory or skill written through those is not guarded. `memory` and `skill_manage` are covered since 2026-09-16 — [[Hermes plugin]].
- **`hermes plugins install <repo>` cannot install this plugin**: the manifest is nested at `integrations/hermes/websidian/plugin.yaml` while the repository root is the Websidian app. Use `deploy/install-local.sh` / `.ps1` (or the container script) instead — [[Hermes plugin]], [[Improvements backlog]].
- **A hand-copied runtime with `node_modules` in the wrong place looks installed**: the plugin is listed as enabled while the dashboard tab answers 502, because the supervisor runs `node <app_dir>/src/server.js`. Always `npm --prefix <app_dir> ci --omit=dev`; the installers do.
- **The Websidian tab needs an authenticated dashboard session, not just a healthy server.** A default local dashboard on `127.0.0.1:9119` renders `/websidian` without a login but answers **401** on `/api/plugins/websidian/*` (that mode wants an `X-Hermes-Session-Token` header, which an iframe cannot send). Gate the dashboard — basic auth on a LAN/VPN, OAuth if it faces the internet — and never weaken the gate to make the tab load ([[Decisions]], [[Hermes plugin]]).
- **Vaults are read-only in the browser unless you opt in** (`vaults[].edit` defaults to `false` since 2026-09-16). A vault with `edit: true` is editable by *every* signed-in dashboard user; replies carry no edit link for read-only vaults.
- **In the Hermes tab, a flowing note does not highlight the table of contents as you scroll**: the page scrolls the dashboard, not the frame, so the note never sees a scroll. Clicking a heading still works. The graph and the editor keep a fixed-height frame of their own ([[Hermes plugin#Dashboard tab]]).
- **The agent panel in the Hermes tab is Review only, and Hermes's Review is by instruction**: Hermes cannot be locked read-only from its command line, so a file it changes anyway is only flagged afterwards (with Revert) — on a read-only vault too. Editing with an agent stays in the editor ([[Hermes plugin#Asking an agent]]).
- **The Hermes tab's agents need signing in where the dashboard runs** — inside `hermes01` for the container, not on the Windows host. On 2026-09-23 both `claude` and `codex` there reported "logged in" but their OAuth tokens could not be refreshed (Claude: *OAuth access token has expired*; Codex: *could not be refreshed, sign in again*), and Hermes's own provider (the ChatGPT/Codex subscription) answered *HTTP 429: usage limit reached*. So no agent answered yet in `hermes01`; the panel says which and why — [[Hermes plugin#Asking an agent]].
- **Restarting the dashboard in `hermes01` leaves a zombie behind**: the container's PID 1 is `hermes gateway run`, which does not reap children the dashboard leaves. Harmless; cleared by a container restart.
- **The editor in the Hermes tab keeps its own light chrome** (brand, site switch, toolbar); reading uses the dashboard's colours ([[Improvements backlog]] A21).
- **Hermes tab search shares one budget** — 60 searches a minute across all dashboard users, and each keystroke pause searches every vault ([[Improvements backlog]] A22).
- **Hermes memories and skills were editable in the old `hermes01` config** (set before the default changed). Re-check `vaults[].edit` there after upgrading the plugin.
- **Hermes (`hermes01`) has no volumes**: its memory, skills and Obsidian vault exist only inside the container — [[Agent memory and second brain]].
- **One agents test is flaky.** *One session across turns* failed once in a full `npm test` (its first turn came back resumed) and passed on every rerun; some state is shared between test files — [[Agents in the editor]].
- **The OpenClaw plugin has not seen a real model turn.** Its hooks, tool and command were driven with a fake plugin API whose contracts were read from OpenClaw 2026.6.9 (and registration checked on 2026.9.5); the reply footer (`message_sending`) and the approval prompt (`before_tool_call` → `requireApproval`) still need one live chat to confirm. The attempt on 2026-09-17 in `clawat02` got *LLM request failed* (ChatGPT responses API `400`, no body) with the plugin enabled **and** disabled; the OpenAI subscription's weekly quota was at 0 % at the time — [[OpenClaw plugin]].
- **`clawat02` runs the 2026-09-17 plugin on OpenClaw 2026.9.5.** It loads and serves the stand-alone pages, but has no Memory page, and `inspect` reports *requires capability consent* and a blocked `before_prompt_build`. Re-run the container installer, then `openclaw plugins enable websidian --accept-capabilities`, `hooks.allowConversationAccess: true` and the Custom plugin UI lab, and restart — [[OpenClaw plugin#On OpenClaw 2026.9.5]].
- **The OpenClaw package needs `npm` and the npm registry on its first start.** It installs its bundled runtime with `npm ci` (the npm beside the Gateway's `node`, else `npm` on `PATH`). An offline Gateway, or one without npm, keeps showing *installing the Websidian runtime failed* on the status page; use the installers there, or set `ui.appDir` to a runtime installed by hand — [[OpenClaw plugin#Install]].
- **`openclaw plugins update websidian` does nothing for a tarball install.** An `npm-pack:` install has no registry to ask; install the newer tarball with `--force`, or install from ClawHub (`clawhub:websidian`), which updates normally.
- **Memory search previews show raw math**: a note with a `$$…$$` formula shows the LaTeX source in its search snippet (`$$	ext{hyd…`); the note itself renders correctly. Seen 2026-09-24.
- **The Memory page's note pane keeps a light scrollbar in dark mode**, and a note opened from **Search** leaves the previously active tab underlined. Cosmetic; seen 2026-09-24.
- **Memory search skips diagram text**: words that appear only inside a Mermaid block do not match.
- **The ClawHub CLI (0.23.3) cannot publish from Windows as it is**: it calls `spawnSync("npm", …)`, which fails with *ENOENT* because npm is `npm.cmd` there. The workaround (a `--require` shim) is in [[OpenClaw plugin#Releasing a new version]].
- **The stand-alone OpenClaw pages are a URL, not a tab.** `/plugins/websidian/` is opened by hand (`/brain` prints it) and has its own sign-in. The **Memory** page is the tab, and it needs *Settings → Labs → Custom plugin UI* — without that lab the sidebar entry does not appear, though the route and the descriptor are registered either way — [[OpenClaw plugin#The Memory page]].
- **`before_prompt_build` is refused on OpenClaw 2026.9.5** unless `plugins.entries.websidian.hooks.allowConversationAccess: true` is set: *"typed hook blocked because non-bundled plugins must set…"*. The *Websidian vaults* section then silently never reaches the system prompt. The other three hooks, the tool and `/brain` are unaffected. Seen in `plugins inspect --runtime` on 2026-09-21.
- **OpenClaw has a built-in page called "Memory" too** (`/settings/memory`). Ours is the sidebar destination with the brain icon; a text search for "Memory" in the Control UI can land on the other one. Rename it with `ui.memory.label` if that is confusing.
- **The Memory page's frame needs a secure context when the Gateway has auth.** OpenClaw mints its plugin-tab grant cookie only when `window.isSecureContext` is true, which `127.0.0.1` and HTTPS satisfy but a plain-HTTP LAN address does not. On such a host the Memory page cannot fetch its model.
- **The Memory page cannot be shared as a link to a note.** The view is kept per browser tab, not in the URL, because OpenClaw stops highlighting the sidebar entry when page parameters are present. A link that carries `p.view`/`p.note` still works; it just opens with **Memory** un-highlighted.
- **The framed fallback page names days in the Gateway's timezone** (UTC). The native page works them out in the browser; the fallback is only seen on a host with no native view.
- **The Memory model re-reads the workspace on every request.** No cache, by design — the workspace is the source of truth — but the walk is bounded at 5,000 entries, so a `memory/` folder larger than that is listed only in part.
- **`message_sending` may not cover every OpenClaw surface**: it fires on channel delivery (WhatsApp, Telegram, …). Whether the Control UI chat passes through it was not checked; `websidian_links` and `/brain` work regardless.
- **The OpenClaw guard resolves relative tool paths against the agent's workspace** (`agents.list[].workspace`, else `agents.defaults.workspace`), because the hook does not receive the tool's cwd. Sandboxed sessions (`agents.defaults.sandbox`) write under `~/.openclaw/sandboxes`, which the guard does not know about.
- **`exec` guarding is best-effort** on OpenClaw as on Hermes: a shell write it cannot recognise passes. `code_execution` and MCP tools are not inspected.
- **The OpenClaw supervisor cannot identify its process off Linux.** `pidIsWebsidian` reads `/proc/<pid>/cmdline`; without `/proc` (Windows, macOS) it degrades to "some process is alive at that PID", so after PID reuse the supervisor could adopt — or signal — an unrelated process. Found by two reviews on 2026-09-20; a platform-specific check is [[Improvements backlog|backlog]] work.
- **Double-encoded dot segments reach the Websidian upstream** (`%252e%252e`): the proxy's filter looks for the single-encoded forms. Inert unless Websidian itself percent-decodes twice, which was not established either way — [[OpenClaw plugin]].
- **The `Secure` cookie flag trusts `X-Forwarded-Proto`.** Behind a TLS terminator that does not normalise that header, and with the port also reachable in plaintext, a session cookie could be issued without `Secure`.
- **The OpenClaw guard's multi-edit simulation is approximate.** When an `oldText` is missing or consumed twice the whole-file simulation is abandoned, and the edits are scanned joined and glued instead — stricter than the real result, so it can refuse an edit that would have been harmless. The two bypasses this replaced (a decoy edit, a repeated `oldText`) are fixed and tested since 2026-09-20.
