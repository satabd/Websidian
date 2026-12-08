---
title: Deploying
tags: [websidian, guide, ops]
updated: 2026-12-08
order: 12
description: A real host, HTTPS, and the git webhook
---
# Deploying

## Plain Node
```bash
npm ci --omit=dev
WEBSIDIAN_CONFIG=/etc/websidian/websidian.config.json PORT=8080 node src/server.js
```
Put nginx or Caddy in front for HTTPS (`reverse_proxy localhost:8080`) and set `trustProxy: true`.

> [!warning] Choose the Node version
> Don't use Node 25.1.0 on Windows ARM64: it sometimes stops by itself, even without Websidian ([[Known issues#Development]]). All tests passed on Node 24.22.1 (Windows ARM64, OpenAI's copy), and on Node 22 and 20 (Linux ARM64). Other versions and processors weren't tested. Use something that starts Websidian again if it stops.

## Docker
> [!tip] Windows folders in Docker
> Docker doesn't report edits made in a mounted Windows folder, so they appear within about a minute. Keep the vault on the Linux side (a Docker volume, or a folder inside WSL) if changes must appear at once.


Two services, in `docker-compose.yml`:

```bash
docker compose up docs        # this project's own documentation, on :8081
docker compose up websidian   # your vault, using ./config/websidian.config.json, on :8080
```

The `docs` service needs nothing configured. It mounts `./docs` read-only and runs it with `deploy/docs-site.config.json` — a public, read-only site with no `edit` block, so the editor does not exist at all. It is worth running once: **Websidian's own site is Websidian**, and it is the shortest honest demo of the whole idea.

For your own vault, mount it **read-write** if you use the editor; read-only is right for a view-only site. Either way the cache lives in a named volume, and the image has a `HEALTHCHECK` on `/_health`.

`docker stop` (or Ctrl+C) lets requests in progress finish for up to 8 s, then Websidian exits. While it stops, `/_health` answers 503, so a load balancer stops sending visitors. `/_stats` and the full `/_health` are only for `adminToken` or a direct request on the same computer. A reverse proxy on the same computer must add `X-Forwarded-For` (nginx: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`), or its visitors count as local.

## A public, read-only site

`deploy/docs-site.config.json` is the pattern for any site that should be readable and not editable:

- **No `edit` block at all.** `/<site>/_edit/` and `/<site>/_api/` return `404` — not "forbidden", they are simply not routed.
- **`publicUrl`** so the sitemap, canonical links and OpenGraph tags carry absolute URLs. Set it to the real hostname before going live; the shipped value is an example.
- **`trustProxy: true`** because something terminates TLS in front.
- **`warm: true`** to render every note at start, so the first visitor is not the one who pays for it.
- **`log: "json"`** for a log shipper.

> [!tip] Link previews come for free
> `og:image` is taken from the first image in the note, so a page that opens with a screenshot gets a large preview card when the link is shared. Every page also carries an icon generated from `brand.color`, so nothing 404s on `/favicon.ico`.

## Keeping the server's vault current
- **Git webhook**: set `webhook: { "secret": "…", "command": "git pull --ff-only" }` on the site. On GitHub: Settings → Webhooks → payload URL `https://docs.example.com/_hooks/git/notes`, content type JSON, same secret, push events. Other systems: `POST …/_hooks/git/notes?token=<secret>`.
- Or a cron `git pull`, Dropbox, Obsidian Sync or `rsync` — the folder is watched and re-indexed within half a second.

## Checklist
- [ ] `edit.secret` set (sessions survive restarts)
- [ ] strong editor passwords, `allowFrom` if the team is on one network
- [ ] HTTPS in front (the session cookie becomes `Secure`)
- [ ] config file outside the vault and out of git
- [ ] vault writable by the server user if editing
- [ ] `publicUrl` set to the real hostname (sitemap, canonical, OpenGraph)
- [ ] `warm: true` so the first visitor does not pay for the first render

> [!warning] Websidian never commits or pushes
> Browser and agent edits are plain file writes. If the vault is a git checkout, commit and push them yourself, or the webhook's `git pull --ff-only` will refuse once the server has uncommitted changes. This is by design ([[Decisions]]).
