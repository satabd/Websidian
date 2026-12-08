---
title: Configuration
tags: [websidian, guide, reference]
updated: 2026-12-08
order: 9
description: Every key, with examples
---
# Configuration

The server reads `websidian.config.json` if it exists, else `md2html.config.json`, or the file named by the `WEBSIDIAN_CONFIG` / `MD2HTML_CONFIG` environment variable. Paths in it are relative to the config file.

`WEBSIDIAN_STOP_WAIT_MS` sets how long requests in progress may take to finish when the server is told to stop. The default is 8000, because Docker kills a container after 10 s.

`websidian.config.example.json` in the repo is a working starting point — it serves
this vault (`docs/`). Copy it to `websidian.config.json` and edit. Both config
names are in `.gitignore`: the real one holds passwords, tokens and webhook secrets.

## Minimal example
```json
{
  "port": 8080,
  "sites": [
    { "slug": "notes", "title": "My notes", "root": "/path/to/your/vault", "home": "guide/Start Here" }
  ],
  "edit": { "users": { "you": "a-long-password" }, "allowFrom": ["127.0.0.1", "::1"], "secret": "a-random-string" }
}
```

## Per site (`sites[]`)

| Key | Meaning |
|---|---|
| `slug` | URL prefix: `/notes/…` |
| `root` | Vault folder |
| `home` | Note shown at `/slug/`; falls back to `index`, `home`, `readme`, `start here`, then the first note |
| `exclude` | Folders (by path) or extensions (`*.xlsx`). Dot-folders (`.obsidian`, `.git`, `.trash`) are always ignored |
| `excludeStatus` | e.g. `["draft"]`: notes with that frontmatter `status` are not served — see [[Publishing and visibility]] |
| `onlyPublished` | `true`: only notes with `publish: true` are served |
| `folderNames` | Sidebar names for folders, e.g. `{ "ar": "العربية" }`. Beats a folder note's own title |
| `sectionIndex` | `false` turns generated folder pages and the "In this section" list off — [[Navigation and sections]] |
| `codeLinks` | Rewrites links that leave the vault to your repository |
| `auth` | Protect viewing: `{ "users": {…} }` (browser login) and/or `{ "token": "…" }` (share links) |
| `access` | Who may read which folders, for readers the embedding site vouches for: `{ "secret": "…", "allowFrom": […], "rules": [{ "path": "{company}/Private", "allow": ["company:{company}"] }] }`. A mistake here stops the server — [[Page parts and page security#Page security]] |
| `rescanSeconds` | A fixed number of seconds between safety checks of all files. Normally you don't need it: the watchdog processes changes in about a second, and the safety check runs after 1, 2 and 4 minutes, then every 5 minutes. On Linux and in Docker, shared file systems that Websidian recognises (such as NFS, SMB and Windows folders in Docker) are checked every minute by themselves. Use `60` for network drives on Windows and macOS, and for sites where you change `access:` in notes. If some folders can't be watched, the check also runs every minute — [[Architecture#Only what changed]] |
| `saveIndex` | Whether what was read from each note is saved in `cacheDir`, so the next start reads only changed notes. Default: on, but **off on a site with `access`**. `true` turns it on there too. The files then hold the titles, properties, links and tags of **private notes**, so only Websidian's own system user should be able to read `cacheDir` (Windows doesn't set that by itself), and backups of it are private too. `false` turns it off, but files saved earlier stay: delete that site's `index` folder in `cacheDir`. It needs `cacheDir` and `diskCache` — [[Architecture#The saved index]] |
| `snippets` | `.obsidian/snippets` CSS to include: `true` (the enabled ones; default), `"all"`, a list, or `false`. Default `false` on `untrusted` sites |
| `untrusted` | `true` for folders you did not write yourself (AI agents): no raw HTML, only images/PDF/audio/video attachments, strict Content-Security-Policy and mermaid, snippets off — [[Agent memory and second brain]] |
| `excalidraw` | `"image"` (or `false`) shows only the plugin's exported picture instead of the live viewer, and turns drawing pages off — [[Excalidraw drawings]]. Default: the viewer |
| `webhook` | `{ "secret", "command" }` enables the git webhook — see [[Deploying]] |
| `edit` | Editor settings for this site (overrides the top-level one); `false` turns editing off |
| `brand` | `name`, `logo`, `color`, `font`, `favicon`, `homeUrl`, `backLink`, `footer`, `headHtml`, `css` |
| `embed` | The embed kit for this site (overrides the top-level one): `{ "origins": [...], "fields": [...], "publicBase": "https://www.example.com/guides/", "files": true }`, or `false` to turn it off. `publicBase` (per site only) sends search engines to the host page: canonical links, sitemap and server-side rendering use it. Unset: any page may read a public site, none a site with `auth`; off on an `untrusted` site unless set — [[Embedding in your website#Server settings]] |

## Top level

| Key | Meaning |
|---|---|
| `port`, `host` | Also `PORT` / `HOST` env vars |
| `edit` | `{ users, allowFrom, token, sessionHours, secret, protect, memoryLimits }` — see [[Editing in the browser]] |
| `assist` | `{ backend, command, model, effort, timeoutMs, maxChars, languages, actions }` — optional writing help in the editor. `backend` is `claude-cli` (default), `hermes-cli` or `api`: the CLIs run on the sign-in you already have and need no key, `api` needs `apiKeyEnv`. Off unless the CLI answers `--version` at start, or the key is set ([[Writing help]]) |
| `edit.protect` | Glob patterns of agent instruction files whose save or delete needs confirmation, e.g. `["SKILL.md", "memories/*.md"]`. Default on `untrusted` sites: `SKILL.md`, `SOUL.md`, `AGENTS.md`, `MEMORY.md`, `USER.md`, `TOOLS.md`, `IDENTITY.md`, `HEARTBEAT.md`, `BOOTSTRAP.md`. A name without `/` matches in any folder; `**` crosses folders |
| `edit.memoryLimits` | Character limits that trigger a warning on save, default `{ "MEMORY.md": 2200, "USER.md": 1375 }` (Hermes), for files in a `memories/` folder of an `untrusted` site |
| `basePath` | Mount under a prefix, e.g. `/docs` |
| `publicUrl` | Absolute URLs for sitemap / OpenGraph |
| `adminToken` | Enables `POST /_purge`. With `Authorization: Bearer <adminToken>`, monitoring tools can read `/_stats` and the full `/_health` from another computer |
| `cacheDir`, `diskCache`, `cache.maxEntries` | Render cache — see [[Architecture]]. `maxEntries` is how many rendered pages stay in memory (default 2,000). Sites with `access` don't save pages to disk, so raise it for a large one |
| `searchWorker` | Sites with this many notes or more are searched in a worker thread, so searches don't slow down pages (default 1,000). `false` keeps all searches on the main thread, which needs less memory |
| `warm` | Pre-render every note at start |
| `agents` | `{ list: [{ id, backend, command, model, effort, modes, … }], skills, sessionScope, instructions, timeoutMs, stateFile }` — optional agent panel in the editor: Claude Code, Codex, Hermes Agent or OpenClaw, each configured on its own, one continuing session per note, the Obsidian skills (`npm run skills`), Review by default and Edit only where listed. An agent whose CLI does not answer `--version` is left out ([[Agents in the editor]]) |
| `rateLimit.search`, `rateLimit.login`, `rateLimit.assist`, `rateLimit.agents` | Per minute per IP: searches; failed sign-ins (editor login and site `auth.users`); [[Writing help]] requests, default 20 — each one spawns a CLI process or spends API tokens; agent turns, default 10 |
| `trustProxy` | `true` behind nginx/Caddy |
| `proxyAuth` | Sign-in through a trusted reverse proxy — see [[#Behind a trusted proxy]] |
| `log` | `"text"`, `"json"` or `false` |
| `embed` | Default for every site's embed kit: `{ origins, fields }` or `false` — [[Embedding in your website#The embed kit (inline)]] |

> [!tip] Always set `edit.secret`
> Without it, sessions are signed with a random key and everyone is logged out on every restart.

## Behind a trusted proxy
For running Websidian behind something that already has its own login, such as the Hermes dashboard ([[Hermes plugin#Dashboard tab]]).

```json
"proxyAuth": {
  "secret": "<random, 32 characters or more>",
  "secretHeader": "x-websidian-proxy-secret",
  "userHeader": "x-websidian-user",
  "allowFrom": ["127.0.0.1", "::1"]
}
```

- A request from an `allowFrom` address **and** with the right secret header counts as signed in, for the site `auth` gate and for the editor, as the user named in `userHeader` (letters, digits, space and `._@-`, up to 64 characters; default `proxy`).
- `edit` works without `users` or `token` when `proxyAuth` is valid. `edit.allowFrom`, the `X-Requested-With` header on writes and the confirmation for protected files still apply.
- On a proxy-only site, `/_edit/_login` shows a page saying sign-in happens through the proxy.
- Wrong secret or address: logged as `proxy-auth-denied` (without the secret), then normal auth applies.
- Missing or short secret: a warning at start and the feature stays off. A warning also appears if `host` is not loopback.

> [!warning] With `trustProxy: true` the address comes from `X-Forwarded-For`
> Then `proxyAuth.allowFrom` can be spoofed and the secret is the only real protection. Keep the secret long and the proxy stripping client-supplied `x-websidian-*` headers.

Works under a `basePath`: checked over HTTP with `/api/plugins/websidian/w` (pages, assets, editor, graph, search, embed, sitemap, redirects).

## Read from a note's own frontmatter

| Key | Does |
|---|---|
| `order` | Position in the sidebar and the Previous / Next pager — [[Navigation and sections]] |
| `description` | Shown beside the title in generated section lists, and as the page's meta description |
| `title`, `aliases` | Name and alternative names for wikilink resolution |
| `status`, `publish` | Visibility — [[Publishing and visibility]] |
| `tags`, `updated`, `lang`, `cssclasses` | Chips, dates, direction and per-note CSS. Without `lang`, a note whose letters are mostly Arabic or Hebrew is a right-to-left page anyway; set `lang` to override |

A note named after its folder (`Guide/Guide.md`, or `Guide/index.md`) becomes that folder's page.

## Read from the vault itself (no config needed)
- `.obsidian/app.json` — editor behaviour: tabs vs spaces, tab size, auto-pairing, Live Preview default, line numbers, readable line length, spellcheck, link format, new note location, properties display.
- `.obsidian/types.json` — property types for the [[Editing in the browser#Properties panel|Properties panel]].
- `.obsidian/appearance.json` — which CSS snippets are enabled.
