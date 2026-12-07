---
title: Fitting into any site
tags: [websidian, guide, embed, themes]
updated: 2026-12-07
order: 13
description: Themes that follow the main site, and how to set up the embed kit on each kind of site, with the mistakes to avoid
---
# Fitting into any site

[[Embedding in your website]] explains the kit, and [[Page parts and page security]] explains page parts and sign-in. This note is about making them **look and behave like part of your site**, whatever it is built with.

## What was tested

> [!success] Tested on 2026-11-29
> Two independent reviews (security and integration), then these checks on the fixed code.

| Area | Tested with | Result |
|---|---|---|
| Servers | `node:http`, Express 4 (with helmet, compression, sessions, body parsers), Express 5, an Express router under `/portal`, Fastify 5 with middie, Koa 2, Hono | 15 checks on each, all pass |
| Page styles | No framework, a `* { margin: 0; padding: 0 }` reset, the real CSS of Tailwind 3 and 4 (base styles), Bootstrap 5, Pico 2 and the WordPress block library, each loaded before and after the kit | All 14 combinations keep headings, bullets, spacing, cards and links |
| Themes | Follow the host (light, dark, `oklch()` colours, shadcn/ui-style variables, switched while open) and five named themes | Text contrast was 4.5 or better everywhere. With no theme, the lowest link contrast was 3.8, on a very dark page |
| Browser behaviour (Chrome) | Removing, moving, replacing and restarting vaults; addresses; outages; sign-out; shadow DOM; hostile notes; repeated listeners | 30 checks, no page errors |
| React 18.3 | StrictMode, remounting, changed attributes | Works, no errors |
| Strict CSP | `script-src 'self'; style-src 'self'` through the gateway | The kit causes no messages. Mermaid's own inline styles are refused, but the test diagram still appeared |

The checks above ran in Chrome only. On 2026-12-01, the 22 large-site and keyboard checks also passed in Firefox 146 and WebKit 26, Safari's engine ([[Testing]]).

> [!warning] Replace an older copy of the helper
> In Node 24.22.1, copies of `websidian-ssr.cjs` from before 2026-12-01 can stop the host's whole process while a visitor downloads slowly ([[Known issues#Development]]).

> [!success] Bundled servers (2026-12-07)
> The helper now works in a server bundled as ES modules (esbuild, Vite SSR) on Node 20.16, 22.3 and newer. Older copies crash there.

## A real app: the RumailaHub pilot

On 2026-12-07 the kit's server side was added to RumailaHub's real code (React and Express, bundled by esbuild). It is a local branch, `pilot/websidian-company-profiles`, not reviewed and not deployed.

| What | How |
|---|---|
| Profile page | Its first HTML carries the company folder's main note, projects and photos (`enrich`). RumailaHub keeps its own title, canonical link and JSON-LD |
| React app | The same HTML from `GET /api/companies/:publicId/files` in a "From the company's files" section |
| One page per note | `/company-files/<slug>/<note>` (`pages()`), with title, description, canonical and Open Graph tags. Its company breadcrumb links to the profile |
| Sitemap | `/company-files/sitemap.xml`, named in `robots.txt` |
| Images and files | Through `/_vault/` (`gateway`), as the visitor. Websidian stays on the internal network |
| Which companies | Only folders of **listed** companies. Everything else returns 404, including the list of all folders and search across folders |

It took one copied file (the helper), about 200 lines of server code, and small edits to the profile page and the SEO hooks. Private and members-only notes answer exactly like missing notes.

**Not tested:** a signed-in company member, the Arabic page, real companies, or the real server.

**Not tested:** Safari itself, real screen readers, a real Next.js, Vue, Angular, Svelte, Turbo or htmx app, a live WordPress site, and any live site.

## Themes

Without a setting, the kit takes the page's font, text colour and link colour. For more, put `data-wsd-theme` on **the box around your Websidian elements**:

```html
<section data-wsd-theme="host">
  <websidian-nav for="kb"></websidian-nav>
  <websidian-vault id="kb" src="https://docs.example.com/guides/"></websidian-vault>
</section>
```

| Theme | What happens |
|---|---|
| *(none)* or `inherit` | Takes the page's font, text colour and link colour |
| **`host`** | **Follows the main site**: text, background, links, borders, soft panels, corner size and dark mode. It changes when the site changes its theme. The box itself is not painted |
| `light` `dark` `paper` `nord` `night` | A ready-made look. The box is painted too |
| *any other name* | Your own theme, set in your CSS |

![[embed-theme-host-dark.jpg|600]]
*`host`: the site went dark, and the reader followed, diagram included.*

![[embed-theme-host-warm.jpg|600]]
*The same reader on a warm site with a serif font and square corners.*

**With one tag:** `<websidian-vault theme="host" layout="full">`.

**Your own theme** needs only its main colours:

```css
[data-wsd-theme="brand"] { --wsd-bg: #10302b; --wsd-fg: #eefaf3; --wsd-accent: #ffcf5c; --wsd-line: #2c5a50; --wsd-surface: #173d36; color-scheme: dark; }
```

**Let visitors choose** (optional). Their choice is remembered in their browser:

```html
<websidian-theme for="reader" themes="host,light,dark,brand" labels="Match site|Light|Dark|Our brand" label="Theme"></websidian-theme>
```

`for` is the `id` of the themed box. Without it, the picker changes every box that has `data-wsd-theme`. `no-remember` turns the memory off. From a script, use `Websidian.setTheme('dark')` or `Websidian.setTheme('dark', '#reader')`. A `websidian:theme` event fires on `document` after each `setTheme`.

**How `host` finds your colours**
1. What the page really shows: its text colour, its nearest solid background, and the colour of a plain link.
2. If there is no readable link colour, the theme variables of Tailwind 4, shadcn/ui, Bootstrap, Material UI, Material 3, WordPress or Pico. Borders, soft text, panels and corners also come from these variables, or keep their defaults.
3. Anything you set yourself (`--wsd-accent` and the other properties in [[Embedding in your website#Styling]]) always wins.

A colour it finds is used only if it can be read: links need a contrast of 3 or more, and soft text needs 4.5. If your site changes theme without changing an attribute on `<html>` or `<body>`, or the system setting, call `Websidian.refresh()`. A background **image** can't be read, so set `--wsd-bg` and `--wsd-fg`.

Put the attribute on a box that holds only Websidian elements. A named theme can't fix a colour that your own CSS gives to other text in that box.

Try it: `npm run demo:embed`, then <http://127.0.0.1:8094/themes.html>.

## Set up by kind of site

The helper is one file, `integrations/ssr/websidian-ssr.cjs`. It works with `require` and with `import { connect } from './websidian-ssr.cjs'`, also in `"type": "module"` projects. It needs Node 18 or newer, or Node 20.16 or 22.3 in a server bundled as ES modules. It has no TypeScript types. Put your **session middleware before it**.

| Your site | What to add |
|---|---|
| **Plain HTML, WordPress, PHP, Shopify…** | The kit's two lines in the page, with `defer`. Content is drawn in the browser. For search engines or sign-in, see *Other servers* below |
| **Express 4 or 5, Connect** | `app.use(wsd.gateway); app.use(wsd.pages({ template }));` |
| **Express router under `/portal`** | `router.use(wsd.gateway)`, with the **full** addresses: `base: '/portal/companies/'`, `mount: '/portal/_vault/'` |
| **`node:http`** | `wsd.gateway(req, res, () => pages(req, res, () => yourHandler(req, res)))` |
| **Fastify** | `await app.register(require('@fastify/middie')); app.use(wsd.gateway); app.use(pages)`. `viewer` gets the raw request, so read your session from its cookie |
| **Koa** | The wrapper below |
| **Hono on Node** | Call it with `c.env.incoming` and `c.env.outgoing`, and return `RESPONSE_ALREADY_SENT` (from `@hono/node-server/utils/response`) when it answered |
| **Next.js and other frameworks with their own server** | Not tested. Run a small Node server for the gateway and pages, and send `/_vault/` and the `base` path to it from your proxy. Match the trailing-slash rule below |
| **Other servers** (PHP, Python…) | Public content: ask `_embed/prerender` yourself ([[Embedding in your website#Search engines (server-side rendering)]]). Sign-in: use the same small Node server, with access to your sessions |

```js
// Koa: pass the raw request and response, and stop Koa from answering as well.
const koa = mw => (ctx, next) => new Promise((resolve, reject) => {
  let passed = false;
  ctx.res.once('close', () => { if (!passed) { ctx.respond = false; resolve(); } });
  Promise.resolve(mw(ctx.req, ctx.res, e => { passed = true; e ? reject(e) : resolve(next()); })).catch(reject);
});
app.use(koa(wsd.gateway)); app.use(koa(pages));
```

### Rules for addresses

- `base`, `route-base` and `mount` are the addresses **the visitor sees**. Non-English ones work (`/أدلة/`). `base` is required in `middleware()` and `pages()`.
- If a proxy or router changes the address before your app gets it, tell the helper: `url: req => '/docs' + req.url`.
- **Folders end with a slash** (`/guides/Safety/`), and the helper redirects there. If your server *removes* the slash, the two redirect forever. Turn that off for these paths.
- Only `GET` and `HEAD` are answered under `base`. Your own forms and API calls there still reach your code.
- The kit doesn't change the address when it opens, so `?utm=…`, `#pricing` and sign-in answers after `#` stay. A note's short name in the address is replaced by its full path.

### React, Vue and other frameworks

- **Changing `src`, `home` or `routing` restarts the vault**, and its parts follow. Other vaults and separate notes are left alone.
- **Removing a vault** stops it completely, so a late answer can't change the address or title. Parts in a fixed layout, such as a menu in the header, join the next vault by themselves.
- If your router handles links into the vault, also call `Websidian.get('kb').go(path)`. The kit can't see a `pushState` made by other code, and your router can't see the kit's.
- If your server fills the elements, load the kit **after** the framework has started (hydrated), and don't let the framework manage what's inside them.

> [!important] Single-page apps with sign-in
> Call **`Websidian.reset()` after signing in or out** if the page isn't reloaded. It forgets every page seen so far, clears what is shown, and loads it again for the current visitor. A 401 or 403 also clears a vault's stored pages. But most visitors who sign out simply become anonymous, and then no such answer is sent.

### Content-Security-Policy

**Through the gateway** (everything has your site's address):

```text
script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; font-src 'self'; media-src 'self'
```

This was tested without `media-src`, which is for videos. Mermaid adds its own inline styles; if your diagrams need them, add `'unsafe-inline'` to `style-src`. KaTeX uses inline styles too and wasn't tested. Add any other sites your notes load pictures from to `img-src`.

**From another address** (not tested with a policy): add Websidian's address to `script-src`, `style-src`, `img-src`, `connect-src`, `font-src`, `media-src`, and `frame-src` for drawings.

`require-trusted-types-for 'script'` isn't supported: the vault stays empty.

### Your CSS and the kit's

- The kit's rules beat rules for plain elements (`h2 { … }`, `* { … }`), so resets don't break it. **Any ordinary rule with a class wins:** `.my-page .wsd-doc h2 { … }`.
- Sizes: `--wsd-h1`, `--wsd-h2`, `--wsd-h3`. Your own heading colour is kept.
- **Tailwind 4 utilities sit in a layer**, which is weaker than the kit. Put them on a wrapper, or add `!`: `class="hidden!"`.
- Hidden parts (`hidden`) stay hidden, whatever layout their class has.
- The whole set works inside one shadow root if you link the kit's CSS there. `data-wsd-theme="host"` doesn't look outside that shadow root.

## When something goes wrong

| What you see | Why |
|---|---|
| A problem in the server console that starts with `websidian-ssr:` | Wrong settings, template errors and outages are written there, at most once a minute each. Look here first |
| The page opens, but server-side rendering fails | `embed.publicBase` is probably missing. Pages go to your error handler (`next(e)`), or to `onError` if you set it. `enrich()` returns your page unfilled |
| Status 503 with your plain page | Websidian doesn't answer. A page it already has is still used; otherwise the kit tries again in the browser. Search engines come back later. With a **function** template there is no plain page, so your error handler gets the error |
| Endless redirects | Your server removes the slash the helper adds (see above) |
| Pages under `base` give your own 404 | A proxy changed the address: use `url` |
| "Search is busy" | Without a `secret`, all visitors share one search limit. Raise `rateLimit.search`, or use a `secret`, which sends each visitor's address. Behind a proxy, set `clientIp` too |
| A private page comes back after sign-out | Call `Websidian.reset()` |
| A vault stays empty | Check `embed.origins`, the Content-Security-Policy and the browser console |
| A part stays empty | Check its `for`. For `websidian-files`, also check `"files": true` |
