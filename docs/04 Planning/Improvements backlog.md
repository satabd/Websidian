---
title: Improvements backlog
tags: [websidian, planning]
aliases: [Suggestions, Backlog]
updated: 2026-12-07
order: 3
description: Suggestions ranked by value for effort
---
# Improvements backlog

Suggestions ranked by value for effort. **P1** = next, **P2** = soon, **P3** = later. Move an item to [[Work log]] and update [[Feature status]] when it ships.

## P1 — do next
| # | Improvement | Why | Effort |
|---|---|---|---|
| 1 | **A git worktree per Claude session** | The repo exists now, but parallel sessions still share one folder and overwrite each other ([[Known issues]]) | S |
| 3 | **Paste and drop images** into the editor → upload to the vault's attachment folder (`app.json` `attachmentFolderPath`) → insert `![[name.png]]` | Nobody writes real documentation without screenshots | M |
| 4 | **Live reload of the open note** when the file changes on disk (server-sent events), with a merge prompt if you have unsaved edits | Obsidian desktop, git pulls and agents write the same files; today you only find out at save time | M |
| 5 | **Rename / move with link rewriting** across the vault, plus `redirect_from` so old URLs keep working | Otherwise people avoid renaming and links rot | M |

## P2 — soon
| # | Improvement | Why |
|---|---|---|
| 6 | `![[note]]` rendered as content in Live Preview (transclusion) | Matches the site and Obsidian |
| 7 | Hover page preview on links (`Ctrl`+hover like Obsidian) | Fast reading without leaving the note |
| 8 | Right panel: **outline**, **backlinks with context**, outgoing links, local graph | Obsidian's core sidebars |
| 9 | **Draft / review workflow**: edit a copy, publish when approved; "unpublished changes" badge | Every save publishes today |
| 10 | **Roles**: viewer / editor / admin, later per folder | Team use |
| 11 | Templates (`Templates/`, `{{date}}`, `{{title}}`) and daily notes from `.obsidian` settings | Common Obsidian workflows |
| 12 | Tables inside callouts and lists as grids; richer cell rendering; column resize; row drag | Complete the table editor |
| 13 | Search operators (`tag:`, `path:`, `file:`, `[prop:value]`) in site search and quick switcher | Obsidian users expect them |
| 14 | Mobile toolbar (bold, link, list, checkbox, undo) above the keyboard | Editing from a phone |
| 14d | Stream the writing-help result into the editor instead of applying it at the end | A long rewrite currently looks like a pause ([[Writing help]]) |
| 14e | Show the writing-help result as a diff with accept/reject, rather than replacing and relying on `Ctrl+Z` | Safer on a long selection |
| 14f | **Embed kit: progress on the server** — an optional `_embed/progress` endpoint for signed-in readers, so a course follows the learner across devices | Training material is often started on a phone and finished on a desktop ([[Known issues]]) |
| 14g | **Embed kit: rendering for static hosts** — Websidian serves the host's own page template at the host's URLs (`embed.shell: "guides.html"`), so a site of plain HTML files gets indexable guides behind a reverse proxy, without a Node server of its own | Server-side rendering today needs the host to run the helper ([[Known issues]]) |
| 14k | **Embed SSR: the navigation tree and tabs on the server** — render `<websidian-nav>` from `site.json` in the helper, and keep the server's article instead of redrawing it | Crawlers get the full menu; no redraw of images and diagrams on load |
| 14l | **Embed SSR helpers for PHP and Python**, and a Next.js App Router example in `integrations/ssr/` | Most host sites are not Express |
| 14m | **Page security without Node** — signed, short-lived reader tokens, so PHP, Python or a static front end can say who is reading | Today it needs the Node gateway |
| 14n | **Drawings through the gateway** — pass on the Excalidraw viewer safely | They don't show on pages that use `connect()` |
| 14w | **Test the watchdog on real network drives (NFS, SMB) and Docker on macOS** | Local Linux and Windows folders in Docker were tested on 2026-12-01. The rest is recognised, but not tested |
| 14ab | **Report the Node 25.1.0 stop (0xC0000409) to Node**, and repeat the comparison with the official Node 24 and a newer 25.x. Reporting it publicly needs the owner's approval | It happens without Websidian, but the exact fault isn't known ([[Known issues#Development]]) |
| 14ac | **More search workers** — several copies of the index, or parts of it, each on its own CPU core | One worker keeps pages fast, but doesn't answer more searches. Each copy of the index needs more memory |
| 14p | **Company editing** — let a company edit only its own folder, with a review step before publishing. **Needs decisions first:** how companies sign in, who approves changes, and whether a change is visible before that. It adds a new place for outside people to write, so it must stay separate from the team editor | Profiles are copied in by staff today. `npm run check` finds mistakes before they go live |
| 14r | **The other browser tests in the project** — the 30 checks for starting, stopping and addresses, and the framework pages (`npm run browser` has the large-site and keyboard checks) | They were run from temporary files on 2026-11-29 |
| 14s | **Real Safari and a real screen reader** for the embed kit. The older style, theme and framework checks have also run only in Chrome | Firefox and Safari's engine (WebKit) passed the 22 large-site checks on 2026-12-01. Automatic checks can't tell how it sounds to a listener |
| 14t | **Next.js, Vue and WordPress examples**, and TypeScript types for the helper | The RumailaHub pilot needed its own small types file (`websidian-ssr.d.cts`) |
| 14ad | **Turn the RumailaHub pilot into a reviewed PR** — company members' own groups (`company:<folder>`), the Arabic note on the Arabic page, styles that match the profile, and an explicit folder field instead of the slug, which changes when a company is renamed. **Needs satabd's decision first** | The pilot works on a throwaway database. It isn't reviewed or tested with real companies |
| 14ae | **A host-side folder filter in the helper**: `connect({ allow: folder => … })` for pages, data, files and the sitemap | The RumailaHub pilot needed about 40 lines of its own code for this |
| 14u | **Theme colours in diagrams** — pass the theme to Mermaid and framed drawings | Diagrams are only light or dark |
| 14v | **A search index for each group set** on sites with access rules | Search order still depends a little on hidden notes |
| 14h | **Embed kit: versioned asset URLs** — print the kit's URL with a content hash (or serve `/_static/` without `immutable` for the kit) | Hosts forget `?v=`, and readers keep an old kit for a week |
| 14i | **Embed kit: more parts** — `<websidian-graph>` (local graph), `<websidian-tags>` (tag cloud → filtered cards), `<websidian-recent>` (latest `updated:` notes as a changelog), and quiz scoring for `[!question]` callouts | Wikis and courses ask for these next |
| 14c | **Package the Hermes plugin for `hermes plugins install`** — a standalone plugin repository, or a root manifest that points at the nested one | Today the only routes are `deploy/install-local.sh` / `.ps1`, the container script, or copying a subfolder by hand ([[Hermes plugin]]) |

## P3 — later
| # | Improvement |
|---|---|
| 15 | Obsidian themes on the public site (`.obsidian/themes`, `appearance.json`) — needs the reading view to emit Obsidian's DOM |
| 16 | Tag pages and a tag pane |
| 17 | Canvas (`.canvas`) as pan/zoom pages — the Excalidraw viewer's box, lazy loading and click-to-interact shield can be reused |
| 17b | Excalidraw: move to a current release once one ships a bundler-free browser build again (or vendor one built once and committed), for the newer fonts and elbow arrows ([[Known issues]]) |
| 17c | Excalidraw: LaTeX blocks (render with KaTeX to an image for the `files` map) and nested drawings without an export |
| 17d | Explore views from a **query** (`query: tag:onboarding`) next to the `focus` list, and the view chips on the classic Graph view and the local graph too ([[Graph and Explore#Views]]) |
| 17e | A rendered ```archify``` block for authored architecture diagrams inside notes — the tool's 775 KB viewer template is the cost; only worth it once someone writes them |
| 17d | Excalidraw: a static PNG per drawing rendered on the server for `og:image`, print and JavaScript-off pages when the plugin exported nothing |
| 18 | Dataview subset (`TABLE`, `LIST`, `TASK`, `FROM`, `WHERE`, `SORT`) |
| 19 | Split view of two notes (English / Arabic side by side) |
| 20 | **MCP server** so agents read, search and edit the vault with editor permissions |
| 21 | Plugin API (server markdown-it hooks + editor extensions) |
| 22 | Comments and review annotations for non-editors |
| 23 | Static export for CDN-only hosting |
| 24h | Hermes plugin: post one *Saving notes…* message with `ctx.post_message` and edit it as notes land, instead of only the reply footer — gateway only, Hermes after v0.22.2 ([[Hermes plugin]]) |
| 24i | Hermes plugin: `post_compaction` — re-add the vault list if Hermes is seen forgetting it in long chats |
| 24j | Hermes plugin: `on_session_delete` (now also on archive) — forget the agent panel's stored Hermes session for that id |

## For agent memory
See [[Agent memory and second brain]].

| # | Improvement |
|---|---|
| A1 | Mount Hermes `memories/`, `skills/` and its Obsidian vault to Windows folders; named volume for the rest of `~/.hermes` |
| A2 | ✅ 2026-09-23 — the Hermes tab's **Memory** view lists the `§` entries of `MEMORY.md` / `USER.md` with a meter against `memory.memory_char_limit` / `user_char_limit` ([[Hermes plugin#Dashboard tab]]) |
| A21 | Hermes tab: the **editor** in the tab still has its own light chrome and toolbar; give it shell mode (host theme and palette, no brand or site switch) so editing looks like reading |
| A22 | Hermes tab: search goes through each vault's `/_search`, and every request reaches Websidian from `127.0.0.1`, so all dashboard users share one search budget (60 a minute). Raise `rateLimit.search` in the generated config, or key the limiter on the proxied user |
| A23 | Hermes tab: a **skill's own files** (`references/`, `scripts/`) listed under the skill in the Skills view, not only through Browse |
| A3 | Git history of memory files, including the agent's own writes ("what did it learn this week") |
| A4 | One-click "revert this memory entry" |
| A5 | [[Hermes plugin]] in `hermes01` with the dashboard tab and real vaults ✅ — gateway restarted 2026-09-16 |
| A6 | ✅ 2026-09-16 — guard covers `memory` and `skill_manage` ([[Hermes plugin]]) |
| A7 | ✅ 2026-09-16 — deep links carry `note64=` so `& # + %` survive the login redirect |
| A8 | ✅ 2026-09-16 — protected save confirmed in the browser through the dashboard session, on a scratch note |
| A9 | 🟡 deployed 2026-09-17 ([[OpenClaw plugin]] in `clawat02`, workspace vault, pages on port 18794). `clawat02` has since moved to OpenClaw 2026.9.5 with the old plugin: **redeploy** (container installer, capability consent, `allowConversationAccess`, Custom plugin UI) to get the Memory page there. Still open: one real chat turn — the *Notes updated:* footer and the `SOUL.md` approval prompt are unit-tested contracts only; blocked by the OpenAI backend (`400` with the plugin enabled and disabled alike; weekly quota at 0 %, resets ~2026-09-19) |
| A10 | ✅ 2026-09-21 — the native **Memory** page, browser-tested against a real OpenClaw 2026.9.5 Gateway ([[OpenClaw plugin#The Memory page]]). It does better than framing `/plugins/websidian/`: a native page draws the dashboard, and only the note itself is a frame, in shell mode |
| A11 | OpenClaw plugin: check whether `message_sending` fires for the Control UI chat; if not, add `reply_payload_sending` or a `before_agent_finalize` path for the links footer |
| A12 | 🟡 2026-09-23: **published on ClawHub** as `websidian@0.2.0` and installed by name ([[OpenClaw plugin#Installing it for someone else]]). Still open: try the ClawHub install in Docker (`alpine/openclaw`) and on Linux/macOS; a CI job (GitHub OIDC trusted publisher, `clawhub package trusted-publisher`) so releases publish from a tag instead of a laptop |
| A13 | **Identify the supervised process without `/proc`** (Windows, macOS) so the PID-reuse guard works everywhere — `tasklist`/`wmic` or `ps -o command=`, or drop the PID file in favour of a lock the running process holds ([[Known issues]]) |
| A14 | **Tests for the supervisor's spawn/restart path, an end-to-end proxy request, and the sign-in lockout** — named as the three biggest gaps by the 2026-09-20 audit ([[Testing]]) |
| A15 | Decide the double-encoding question: read Websidian's own path handling and either tighten the proxy filter (decode until stable before checking) or record why it is safe ([[Known issues]]) |
| A16 | **Memory per agent**: one vault per OpenClaw agent, chosen from `host.agents.selectedId`. The page already shows the selected agent and `memoryVault()` already takes a slug, so this is a map from agent id to vault plus an agent picker in the header — [[OpenClaw plugin#Agents]] |
| A17 | Memory **Overview**: read the `§` entries inside `MEMORY.md` and list them with a character meter against the agent's limit, instead of one card for the whole file (the same idea as A2 for Hermes) |
| A18 | Memory **Timeline**: the model stops at the 40 most recent dated notes and the page at 10 on Overview; a long-lived workspace needs paging or a month picker |
| A20 | A shareable link to a note on the Memory page, once OpenClaw can match a sidebar entry by page id alone (today page parameters cost the highlight — [[Known issues]]) |
| A19 | Use OpenClaw's own components on the Memory page (`host.components.mountAgentPicker`, `mountSelectPicker`) so the controls are the host's, not ours |

## For the agent panel
See [[Agents in the editor]].

| # | Improvement |
|---|---|
| G1 | **Stream the agent's progress** — Claude Code `--output-format stream-json`, Codex `--json` events — so a long turn shows what it is reading and doing, not only a timer |
| G2 | **Keep the process open** between messages (Claude Code `--input-format stream-json`, Codex `app-server`, Hermes ACP) instead of resuming a session per message: no start-up cost |
| G4 | Try **OpenClaw** live against a Gateway (the CLI's `agent --session-id` path), including a vault mapped with `paths` |
| G5 | Apply one hunk of a diff rather than the whole file; "accept all / revert all" for a turn |
| G6 | Let a Review reply's fenced block be applied to the selection in one click (as Writing help does) |
| G7 | Hermes: pin a narrow toolset for Review (`toolsets`) by default once Hermes has a read-only one |

## Rejected or parked
- **Community plugin compatibility** — plugins are arbitrary Electron JavaScript; replaced by our own plugin API (#21).
- **Git commit per save / per agent turn, and automatic push-pull sync** (#2, G3) — rejected 2026-09-23: the team handles git itself ([[Decisions]]).
- **Static generation instead of the server** — rejected early; see [[Decisions]].
