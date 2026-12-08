---
title: Architecture
tags: [websidian, internals]
updated: 2026-12-01
order: 1
description: Request flow, caching, which file does what
---
# Architecture

One Node process, no database, no build step ([[Decisions]]).

```mermaid
flowchart LR
  O[Obsidian / git / sync] -->|writes .md| V[(Vault folder)]
  V -->|watchdog: changed files only<br>+ safety check| I[Vault index<br>links, backlinks, tags]
  I --> R[Renderer<br>markdown-it + Obsidian plugins]
  R --> C[(Cache<br>memory LRU + disk)]
  C --> P[Public pages, search, graph]
  E[Editor /_edit] -->|PUT /_api/note| V
```

## Request for a page
1. `stat()` the `.md` → stamp = mtime + size.
2. Browser's ETag matches → `304`, no body.
3. Memory cache, then disk cache, keyed on stamp + renderer version. The saved page also lists what it asked the vault (such as where `[[X]]` leads) and the answers. After a change, those questions are asked again, and the page is used only if the answers are the same.
4. Miss → render (2–15 ms), store, wrap in the layout.

A page is rendered again only when its file changes, a note it embeds changes, or the vault gives a different answer to something the page asked. Adding an unrelated note renders nothing again. At start, public notes are rendered in the background, up to `cache.maxEntries`. On sites with `access`, rendered pages stay in memory only.

## Only what changed
User decision, 2026-11-29 ([[Decisions]]). An edit takes these steps:

1. **The watchdog** reports a path. Windows and macOS watch the whole tree (`fs.watch`). Elsewhere, each folder has its own watch (`src/folderwatch.js`), because Node's recursive watch on Linux loses a file once it is replaced. Changes are collected for 0.3 s, and later changes don't restart that timer.
2. **`update(paths)`** checks only those paths, always reading the named files. If a note's frontmatter, links, tags and access are unchanged, only its date and size are updated. Every change goes through one queue.
3. **`_apply()`** changes only that entry, its name, its folder and the folders above it, and the notes that link to a name that appeared or disappeared. This happens in one step that a request can't interrupt. The public view changes in the same step.
4. **Views:** each signed-in view is a layer over the public view, holding only the extra files that reader can see. They are found by group.
5. **Search** replaces only the changed notes, the next time someone searches. If there are more than 200 changes, it answers from the old index while the new one is updated. Access is checked for every result.

A full comparison (`scan()`) runs only at start, as a safety check, after the git webhook or a purge, or when the system can't say what changed (including more than 1,000 paths at once). It compares dates and sizes, and reads only files that differ; a purge reads every file again. Safety checks run after 1, 2 and 4 minutes, then every 5 minutes. If one finds a change the watchdog missed, the wait goes back to 1 minute and the watcher is reopened. It stays at 1 minute on shared file systems (`sharedFolder()`), while some folders can't be watched, and after a missed change until the watcher has reported something. `/_stats` shows `work` for each site: `scans`, `checked`, `read` and `missed`.

| Value | Changes when |
|---|---|
| `listHash` | A file is added, removed or renamed |
| `linkHash` | Links between notes change |
| `metaHash` | Titles, frontmatter, tags or links change, or either of the above |
| `indexGen` | Something other pages can show changes. Use it for remembered results |
| `contentGen` | Any file changes, including text only (used by search) |

The three hashes don't depend on the order of changes and stay the same after a restart, so ETags still work.

### Search in a worker thread
`src/searchworker.js` keeps and searches the indexes of large sites (`searchWorker`). Notes are still read on the main thread. **Access is decided only there:** the worker returns the hits in order without their text, the main thread checks them in parts until it has enough, and only then asks for the words around the match. They come from the copy of the note whose access was checked. The main thread checks access **again when they arrive, in the same step as the answer**, because a note may have become private meanwhile. Don't put any waiting between that check and the answer. `test/search-worker.test.js` compares every answer with the search without a worker.

### The saved index
`src/indexstore.js` keeps what was read from each note in 256 parts, and writes only the parts that changed. At the first scan after a start, a note is used only if its date, size **and change time (ctime)** are all the same, and it had been unchanged for 2 s when it was read. Everything is read again after an update of Node, `vault.js`, `access.js` or `indexstore.js`, and when the site's folder changes or `access` is added or removed. **If another file starts to affect what is saved, add it to the list in `CODE`.** A purge and the watchdog always read the note itself. On a site with `access`, `cache.forgetSaved()` removes older saved pages at start, and the index too unless `saveIndex` is `true`.

> [!warning] Rules for changes
> - A view gets its own index from `makeView()`. A new value **remembered on the vault** must be reset there. A new value **in the index** must be handled in `_startIndex()` and `_apply()`, and in the comparison in `test/incremental.test.js`.
> - Views work because **more groups can only show more, never less**. A rule that hides something from a group would break this.
> - If a page uses a new kind of answer from the vault, record it in `listen()` (`src/render.js`). Otherwise, saved pages won't notice when it changes.
> - Never save a page from a site with `access` to disk.
> - Don't turn MiniSearch's automatic cleanup back on. It crashed when notes were added during the cleanup.

## Source files
| File | Does |
|---|---|
| `src/server.js` | Routing, HTTP caching, search, warm-up |
| `src/vault.js` | Reads the vault: the watchdog, update queue and safety check, wikilinks and tags |
| `src/vaultindex.js` | The index, changed a piece at a time: names, links, backlinks, folders and fingerprints. Also the layers that views use |
| `src/render.js` | markdown-it and Obsidian syntax. Records what each page asks the vault (`listen`, `sameAnswers`) |
| `src/layout.js` | Page shell: sidebar (one part at a time above 500 notes, loaded through `_nav`), breadcrumbs, TOC, chips |
| `src/folderwatch.js` | One watch per folder for Linux, and the shared file systems that may report nothing |
| `src/indexstore.js` | What was read from each note, saved between starts — [[#The saved index]] |
| `src/cache.js` | Memory + disk render cache. Views of a site with `access` stay in memory |
| `src/auth.js`, `src/ratelimit.js` | Site auth, rate limits |
| `src/access.js` | Per-reader access: rules, the reader a host vouches for, and the **views**. `needsOf` works out what a reader needs for each file when it is read. `publicView` is what everybody sees, and `viewFor` adds one reader's extra files on top. **Routes that show content use `siteFor(req)`, never `bySlug` directly.** See [[#Only what changed]] |
| `src/htmlsafe.js` | Rewrites note HTML from a list of allowed tags before it reaches another site's page (`_embed/prerender`) |
| `src/asyncsafe.js` | Sends errors from async route handlers to Express. Express 4 doesn't, and Node then exits. **Create every router with `asyncSafe(express.Router())`** |
| `src/search.js` | Search: updates only changed notes, checks access for every result, and remembers answers |
| `src/searchcore.js`, `src/searchworker.js` | What both threads share (the index settings and the words shown), and the worker for large sites — [[#Search in a worker thread]] |
| `src/checkfolder.js` | `npm run check`: checks company folders, only reads |
| `src/bases.js` | Obsidian Bases |
| `src/sections.js` | Folder pages and generated section lists |
| `src/graph.js` | Graph data |
| `src/seo.js` | Sitemap, robots, OpenGraph, hreflang, JSON-LD; host-page canonical URLs when a site sets `embed.publicBase` |
| `src/embed.js` | The embed kit's API: `_embed/site.json` (one level with `?tree=auto`), `_embed/folder`, `_embed/page`, `_embed/files`, `_embed/prerender` (server-side rendering for the host page). Answers can be compressed. CORS per site |
| `integrations/ssr/websidian-ssr.cjs` | Asks Websidian through `node:http`/`https`, **never `fetch`**, which can stop the host's process ([[Known issues#Development]]). Runs on the **host's** server: fills page templates and parts, and `connect()` adds the gateway that passes on the reader's identity. Shares five functions with the kit (`fillTemplate`, `pickItems`, `filesHtml`…); a test fails if they differ — [[Page parts and page security]] |
| `src/hooks.js` | Purge and git webhook |
| `src/proxyauth.js` | Sign-in through a trusted reverse proxy (`proxyAuth`) |
| `src/untrusted.js` | CSP, attachment allowlist for `untrusted` sites |
| `src/excalidraw.js` | Excalidraw: the plugin's file format (LZ-String, `## Drawing`, `## Embedded Files`), the safe scene JSON, the viewer markup |
| `public/excalidraw-view.js` | Loads Excalidraw + React from `/_vendor` on demand and mounts the viewer — [[Excalidraw drawings]] |
| `src/editor.js` | Editor login, sessions, IP gate, API, vault settings |
| `src/esm.js` | Serves CodeMirror modules and the import map |
| `public/editor.js`, `public/editor.css` | Editor page shell |
| `public/cm/` | The CodeMirror editor — [[Editor internals]] |
| `public/graph*.js`, `public/explore.js` | Graph views |
| `test/` | [[Testing]] |
| `demo/` | Practice vault and config for `npm run demo` |
| `docs/` | This vault |

## Agent integrations

The agent plugins run Websidian *next to* the agent rather than inside it: the [[OpenClaw plugin]] starts it as a child process of the OpenClaw Gateway on loopback and proxies it behind the Gateway's login (diagram in [[OpenClaw plugin#How it fits together]]); the [[Hermes plugin]] does the same job for Hermes.

## Where this is going

The same shape, with the pieces [[Roadmap]] adds — git as the history engine, an MCP endpoint for agents, per-site themes:

```
                 ┌──────────────── one Node process ─────────────────┐
  Obsidian ──sync──▶ vault/ (files) ──watch──▶ Vault index ──▶ Renderer ──▶ Cache ──▶ Public site  /site/...
  git / Dropbox      .obsidian/ settings        (links,        (markdown-it   (mem +      Embeds      ?embed=1
                     .git/ history              backlinks,      + Obsidian     disk)      Search      /_search
                                                tags, props)    plugins)                  Graph       /_graph
                                                    ▲                                     Sitemap
                                                    │ write + commit
                                     Editor  /site/_edit  ◀── login, roles, IP gate
                                     API     /site/_api   ◀── sessions / bearer token ◀── agents (MCP)
```

Nothing in it needs a database: every box is a file read, a file write or an in-memory index rebuilt from files — [[Scope and positioning#The CMS half]].
