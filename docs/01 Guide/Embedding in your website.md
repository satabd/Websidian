---
title: Embedding in your website
tags: [websidian, guide, embed]
updated: 2026-11-18
order: 11
description: A vault as the content of any web page — your header, hero, columns and footer around it — or a note in an iframe
---
# Embedding in your website

Three ways to put a vault into another website, from most to least control for the host page:

| Way | The host page gets | Use it for |
|---|---|---|
| **[[#The embed kit (inline)\|Embed kit]]** — `<websidian-vault>` and its parts | The content *inside its own page*: its header, hero, toolbar, columns and footer around it; no frame | Wikis, product docs, help centres, training courses, landing pages fed from notes |
| **[[#Inside another application shell mode\|Shell mode]]** — `?shell=1` in an iframe | Websidian's whole reader without its branding | An application that draws its own chrome (OpenClaw, Hermes) |
| **[[#One note in an iframe\|Embed mode]]** — `?embed=1` in an iframe | One article | A single note on a page you cannot add scripts to |

## The embed kit (inline)

> [!success] Status: done, 2026-11-18
> Tested in a browser on three real vaults (this one, the Barista Academy course, the small demo vault) in six host pages served from another origin, desktop and phone width — [[Feature status]].

Two files and one tag. Everything else on the page is yours.

```html
<!-- 1. The kit, from your Websidian server (add ?v=… and change it when you update Websidian) -->
<link rel="stylesheet" href="https://docs.example.com/_static/websidian-embed.css?v=1">
<script src="https://docs.example.com/_static/websidian-embed.js?v=1" defer></script>

<!-- 2. The content area -->
<websidian-vault id="kb" src="https://docs.example.com/handbook/"></websidian-vault>

<!-- 3. Optional parts, wherever your layout wants them -->
<websidian-nav for="kb"></websidian-nav>
<websidian-toc for="kb"></websidian-toc>
<websidian-search for="kb"></websidian-search>
```

`src` is the site's public URL (`/<slug>/`). The vault reads the page from the host page's URL (`#/Guide/Install` by default), so every page has a link you can share, the back button works, and a deep link opens the right note. Links inside notes, search results and the parts all move through the vault without reloading the host page.

### Six scenarios

`npm run demo:embed` serves them at <http://127.0.0.1:8094/> (Websidian itself on 8093, a different origin on purpose). The pages are in `demo/embed/`; copy one as a starting point.

| Page | Vault | What it shows |
|---|---|---|
| `docs.html` — product docs | this vault | Marketing header with the vault's sections as **tabs**, a **hero that follows the page** (title, description, reading time, date), three sticky columns, pager, footer |
| `wiki.html` — team wiki | this vault | An intranet app: app rail, toolbar (breadcrumbs, search, copy link, print, theme), page info from frontmatter, *Recently viewed* built by the host from `websidian:navigate` events; dark and light |
| `academy.html` — training course | `demo/academy` | Modules from folders, **numbered lessons**, **progress** bar and ring, **Mark complete & continue**, module cards with covers, the hero image inherited from the module |
| `help.html` — help centre | this vault | Search-first hero, category **cards** on the home view, an article view with *Was this helpful?*, *More in this section* and related articles |
| `landing.html` — landing page | `demo/academy` | No reader at all: **single sections of notes** (a Mermaid diagram, glossary terms, a recipe table) inside a marketing page |
| `reader.html` — handbook | this vault | A book: chapter drawer, reading-progress bar, type size, paper / sepia / night; `?chapter=` URLs instead of `#/` |
| `index.html` | `demo/vault` | The gallery, with `<websidian-vault layout="full">`: one tag, its own navigation, search and table of contents (Arabic and a drawing to try) |

![[embed-docs.jpg]]
![[embed-academy.jpg]]
![[embed-help.jpg]]
![[embed-wiki.jpg]]
![[embed-reader.jpg]]
![[embed-one-tag.jpg]]
![[embed-landing.jpg|600]]

### The parts

Every part takes `for="<id of the vault>"`, or uses the only vault on the page. A host can change a part's attributes at any time (`nav.setAttribute('root', 'Guide/')`) and it redraws.

| Element | Shows | Attributes |
|---|---|---|
| `websidian-vault` | The page | `src` · `routing`=`hash` (default) \| `query` \| `path` \| `none` · `param` (query name, default `doc`) · `route-base` (for `path`) · `home` · `layout="full"` · `hide-title` (the host shows it in a hero) · `hide-section` · `set-title="{title} · Docs"` · `track-progress` · `progress-key` · `credentials` (send cookies to a private site) · `no-scroll` |
| `websidian-nav` | The note tree | `mode`=`tree` \| `tabs` (top-level sections, for a header) \| `list` · `root="Guide/"` · `open-depth` · `depth` · `counts` · `numbered` · `heading` · `no-home` |
| `websidian-search` | Search box and results; `/` or Ctrl+K focuses it | `placeholder` · `variant="hero"` · `limit` · `no-hotkey` |
| `websidian-toc` | *On this page*, with scroll spy | `levels="2-3"` · `heading` · `min` |
| `websidian-breadcrumbs` | Where the page is | `separator` · `home-label` · `no-current` |
| `websidian-pager` | Previous and next | `sequence="tree"` (runs across folders, for courses and books) · `labels="Previous lesson\|Next lesson"` |
| `websidian-backlinks` | *Linked from* | `heading` |
| `websidian-cards` | A folder as a grid of cards: title, description, icon, cover, page count | `folder="Guide/"` · `show`=`all` \| `folders` \| `notes` · `follow` (the current page's folder) · `limit` · `sort="updated"` |
| `websidian-field` | One value of the current page | `name`=`title` \| `description` \| `minutes` \| `words` \| `modified` \| `folder` \| `site` \| any frontmatter key · `as`=`text` \| `tags` \| `img` \| `background` (sets `--wsd-cover` on the closest `[data-wsd-cover]`) · `fallback` · `inherit` (take it from the folder note, then the home note) |
| `websidian-progress` | How many notes the reader marked complete | `mode`=`bar` \| `ring` · `folder` · `unit` |
| `websidian-complete` | The *Mark as complete* button | `label` · `done-label` · `advance` (go on to the next note) |
| `websidian-note` | One note, or one section of it, with no routing | `src` · `path` · `section="Heading"` · `shallow` (stop at the next heading of any level) · `hide-title` · `for` (route its links through a vault on the page) |

Progress is kept in the reader's browser (`localStorage`), per site and `progress-key`. Folder notes are a module's introduction and do not count as lessons.

### Frontmatter the host can use

The kit sends these keys of each note: `title`, `description`, `summary`, `tags`, `status`, `duration`, `level`, `difficulty`, `cover`, `image`, `banner`, `icon`, `updated`, `date`, `created`, `author`, `authors`, `lang`, `order`, `aliases`, `category`, `audience`, `persona`, `type`, `kicker`, `cta`. Any other key stays out unless the site lists it in `embed.fields`. `cover: "[[hero.png]]"` becomes the attachment's URL.

```yaml
---
title: Steaming milk
description: Stretch, roll and polish — milk that is sweet, glossy and ready for latte art.
duration: 25 min
level: Intermediate
cover: "[[cover-espresso.svg]]"   # usually on the folder note; lessons inherit it
icon: ☕
---
```

### Styling

The kit inherits the host's font and text colour and draws lines and panels as tints of that colour, so it fits a light or a dark page as it is. Every rule has zero specificity (`:where(…)`): any rule of the host page wins. Tune it with custom properties on any ancestor:

| Property | For |
|---|---|
| `--wsd-accent` | Links, current item, progress (default: the site's `brand.color`, else blue) |
| `--wsd-fg`, `--wsd-muted`, `--wsd-line`, `--wsd-surface`, `--wsd-code-bg`, `--wsd-mark` | Colours |
| `--wsd-bg` | Panels that must be opaque (search results); default `Canvas` |
| `--wsd-font`, `--wsd-mono`, `--wsd-radius`, `--wsd-measure` (line length) | Type and shape |
| `--wsd-sticky-top`, `--wsd-scroll-offset` | Room for a sticky host header |
| `--wsd-card-min`, `--wsd-card-bg`, `--wsd-ring-size` | Cards and the progress ring |

Mermaid diagrams and code colours follow the page's light or dark look. After the host switches its own theme, call `Websidian.refresh()`.

### Events and the script API

```js
const vault = document.getElementById('kb');
vault.addEventListener('websidian:navigate', e => analytics.page(e.detail.path, e.detail.title));
vault.addEventListener('websidian:progress', e => console.log(e.detail.path, e.detail.done));
Websidian.get('kb').go('Guide/Install');   // also: .path, .page, .site, .href(path), .order(), .isDone(path)
```

`websidian:ready` fires once the vault index has loaded; `websidian:load` on each `<websidian-note>`.

### Server settings

```json
{ "embed": { "origins": ["https://www.example.com"] } }
```

`embed` goes at the top level or on a site — [[Configuration]].

| Setting | Effect |
|---|---|
| *(unset)* | Any web page may read a public site; nobody may read a site with `auth`; the API is off for an `untrusted` site |
| `"embed": { "origins": [...] }` | Only these pages may read it from a browser. A site with `auth` answers them with cookies allowed (`credentials` on the vault) |
| `"embed": { "fields": ["price"] }` | More frontmatter keys for the host |
| `"embed": false` | No embed API for this site |

The data behind it is two JSON endpoints, `_embed/site.json` and `_embed/page?path=…`, ETagged like every page — [[URLs and endpoints]]. For search engines, fetch `_embed/page?path=…&format=html` on your server and print the `<article>` into the page; the kit then takes over in the browser.

> [!warning] What the kit does not do
> - Notes are drawn in the browser, so a search engine that does not run scripts sees an empty content area unless you include the HTML fragment above.
> - One vault per page owns the URL; give the others `routing="none"`.
> - An Excalidraw drawing is shown in a small frame of the public site's viewer, which needs React.
> - Raw HTML in notes is kept, minus scripts, `on…` attributes and `javascript:` links.
>
> More in [[Known issues]].

## One note in an iframe

Add `?embed=1` to any note URL to get the article without header or sidebar. Links inside stay in embed mode.

```html
<iframe id="doc" src="https://docs.example.com/notes/guide/What%20It%20Does?embed=1"
        style="width:100%;border:0" title="What the System Does"></iframe>
<script>
  addEventListener('message', e => {
    if (e.data && e.data.type === 'websidian:height') document.getElementById('doc').style.height = e.data.height + 'px';
  });
</script>
```

The embedded page posts its height so the iframe grows with the content. Match your site's look with `brand.color`, `brand.font` or `brand.css` ([[Configuration]]). Or fetch the URL server-side and insert the `<article>`.

> [!note] Both message names are sent
> The page posts its height as `websidian:height` **and** `md2html:height`. The
> second is the name this project used before the rename, and pages already
> embedded in the wild listen for it — so it keeps being sent. New code should
> use `websidian:height`.

## Inside another application: shell mode

`?embed=1` gives you an article for a page of your own. **`?shell=1`** gives you the whole reading
experience — sidebar, search, breadcrumbs, table of contents, backlinks, local graph — with Websidian's own
header, branding, print and theme controls removed, for an application that draws its own chrome around it.

```
https://docs.example.com/notes/guide/What%20It%20Does?shell=1&theme=dark
```

| | `?embed=1` | `?shell=1` |
|---|---|---|
| Article | ✅ | ✅ |
| Sidebar, search, table of contents, backlinks, local graph | — | ✅ |
| Brand, site switch, print, theme toggle | — | — |
| Posts its height to the parent | ✅ | with `&flow=1` (otherwise it fills the frame) |
| Posts `websidian:navigate` when the reader opens a note | — | ✅ |
| Accepts `websidian:theme` and `websidian:palette` from the parent | — | ✅ |

**How much of Websidian's own navigation** is the host's choice, with `&chrome=`:

| `chrome` | Topbar (breadcrumbs, search, graph button) | Note tree | For |
|---|---|---|---|
| *(absent)* | ✅ | ✅ | A host that has nothing of its own |
| `tree` | — | ✅ | A host with its own search and title bar (OpenClaw's *Browse* tab) |
| `none` | — | — | A reading pane: the note, its table of contents, backlinks and local graph (OpenClaw's reader) |

`&theme=dark` or `&theme=light` hands your theme down; without it the reader's browser decides. The mode, the
theme and the chrome ride along on every internal link — the ones the server renders, the ones inside the note body, the
search results built in the browser, and a click on a node in the graph — so the reader cannot fall out of the
frame into the full site.

This is what OpenClaw's [[OpenClaw plugin|Memory page]] and the [[Hermes plugin#Dashboard tab|Hermes tab]] use.

> [!tip] A parent can change the theme without a reload
> `frame.contentWindow.postMessage({ type: 'websidian:theme', theme: 'dark' }, '*')`.

**Your colours, not Websidian's.** A parent can hand down its palette so the note sits in the same colours as
the page around it:

```js
frame.contentWindow.postMessage({ type: 'websidian:palette', palette: {
  bg: '#041c1c', bg2: '#112625', fg: '#ffe6cb', muted: '#afa593', line: '#2c3c38',
  accent: '#ffcf7a', accentBg: '#273529', codeBg: '#162a28', mark: '#545025' } }, location.origin);
```

Only `#rrggbb` values are taken and only from the frame's own parent; a key left out falls back to the theme.
Send it again after every load of the frame (notes, the graph and Explore all accept it).

**Scroll with the host page: `&flow=1`.** By default a shell page fills its frame and scrolls inside it. With
`&flow=1` the page is as tall as its content and posts `{ type: 'websidian:height', height }` whenever that
changes, so the parent sets the frame's height and its own page does the scrolling — no box inside a box. The
note tree then scrolls on its own, as tall as the parent says a reader sees at once:
`postMessage({ type: 'websidian:viewport', height: 700 })`. `flow` rides along on links like the other options.
The [[Hermes plugin#Dashboard tab|Hermes tab]] uses it for notes and *Browse*; the graph and the editor keep a
fixed-height frame.

In shell mode the site switch is hidden on every page: the host chooses the vault.
