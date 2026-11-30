---
title: Embedding in your website
tags: [websidian, guide, embed]
updated: 2026-11-29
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

> [!tip] Only part of a page, or content behind a login?
> [[Page parts and page security]]: company profiles from folders, lists in your own markup, photo galleries, and parts that follow your site's sign-in.

> [!tip] Themes, frameworks, security policies, or a problem?
> [[Fitting into any site]]: follow the main site's theme, set it up on each kind of site, and fix common problems.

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

### Worked example: an existing site (RumailaHub)

`demo/embed/rumailahub.html` copies the chrome of [rumailahub.com](https://rumailahub.com) — a bilingual oil-and-gas community site built as a single-page app — and fills its *Guides* section from a sample vault, `demo/rumaila` (the text is illustrative, not the site's). It is a local mockup, not affiliated with the site.

| On the site today | Made of |
|---|---|
| Category chips (Oil fields, Careers, Doing business, Health & safety) | The vault's folders: `<websidian-nav mode="tabs">` styled as chips |
| Guide cards | `<websidian-cards follow>`: categories on *All*, guides inside a category |
| *Last checked* date on each guide | A `checked:` frontmatter key, sent because the site lists it in `embed.fields` |
| EN / ع switch | `translations:` in frontmatter; the host calls `Websidian.get('guides').go(t.path)` and flips `dir` |
| Search box, glossary button, "Join community" box | Search part; a link to `#/Glossary`; the host's own HTML |

![[embed-rumailahub-home.jpg]]
![[embed-rumailahub-guide.jpg]]
![[embed-rumailahub-arabic.jpg]]

In the real app (Vite + React) it would be three steps:

1. **Serve the vault** next to the site — e.g. `docs.rumailahub.com`, or `/kb` on the same server with `basePath` — with `"embed": { "origins": ["https://rumailahub.com"], "fields": ["checked"] }`.
2. **Load the kit** in the app's `index.html` (the two lines at the top of this note).
3. **Render it in the route** that owns `/guides/*`, so guide URLs stay real paths:

```jsx
export default function GuidesPage() {
  const ref = useRef(null);
  useEffect(() => {
    const onNav = e => setTitle(e.detail.title);          // keep the app's own hero in sync
    ref.current.addEventListener('websidian:navigate', onNav);
    return () => ref.current?.removeEventListener('websidian:navigate', onNav);
  }, []);
  return (<>
    <GuidesHero title={title} />                             {/* the app's own header, hero, chips */}
    <websidian-nav for="guides" mode="tabs" home-label="All" />
    <websidian-vault ref={ref} id="guides" src="https://docs.rumailahub.com/guides/"
      routing="path" route-base="/guides/" hide-title="" set-title="{title} · RumailaHub" />
  </>);
}
```

With `routing="path"` the app's router must send every `/guides/...` URL to this component (a `/guides/*` route). Editors then publish a guide by saving a Markdown file; no deploy of the app.

> [!tip] Boxes around parts
> A part with nothing to show (no headings, no backlinks) hides itself. Hide the box you wrapped it in too: `.box:has(> websidian-toc[hidden]) { display: none }`.

### The parts

Every part takes `for="<id of the vault>"`, or uses the only vault on the page. A host can change the attributes at any time (a new `src` or `home` restarts the vault) (`nav.setAttribute('root', 'Guide/')`) and it redraws.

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
| `websidian-list`, `websidian-files` | A folder's notes in your own markup; a folder's photos and documents | [[Page parts and page security#Page parts]] |
| `websidian-theme` | A theme picker for visitors | [[Fitting into any site#Themes]] |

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

The kit inherits the host's font and text colour and draws lines and panels as tints of that colour, so it fits a light or a dark page as it is. Its rules are a little stronger than rules for plain elements, so a CSS reset does not undo them, and any ordinary rule with a class wins (Tailwind 4 utilities need `!`: [[Fitting into any site#Your CSS and the kit's]]). To follow your site's whole theme, use `data-wsd-theme="host"` ([[Fitting into any site#Themes]]). Tune it with custom properties on any ancestor:

| Property | For |
|---|---|
| `--wsd-accent` | Links, current item, progress (default: your link colour for links in text, else the site's `brand.color`, else blue) |
| `--wsd-fg`, `--wsd-muted`, `--wsd-line`, `--wsd-surface`, `--wsd-code-bg`, `--wsd-mark` | Colours |
| `--wsd-link`, `--wsd-on-accent`, `--wsd-heading`, `--wsd-h1`, `--wsd-h2`, `--wsd-h3` | Text links, text on the accent colour, heading colour and sizes |
| `--wsd-bg` | Panels that must be opaque (search results); default `Canvas` |
| `--wsd-font`, `--wsd-mono`, `--wsd-radius`, `--wsd-measure` (line length) | Type and shape |
| `--wsd-sticky-top`, `--wsd-scroll-offset` | Room for a sticky host header |
| `--wsd-card-min`, `--wsd-card-bg`, `--wsd-ring-size` | Cards and the progress ring |

Mermaid diagrams and code colours follow the page's light or dark look. A theme switch through an attribute on `<html>` or `<body>` (`class`, `style`, `data-theme`…) or the system setting is picked up by itself; after any other kind of switch, call `Websidian.refresh()`. Text inside links the kit draws (cards, tree items) keeps the host's text colour even when the host colours every `<a>`: the script records it as `--wsd-ink`.

### Events and the script API

```js
const vault = document.getElementById('kb');
vault.addEventListener('websidian:navigate', e => analytics.page(e.detail.path, e.detail.title));
vault.addEventListener('websidian:progress', e => console.log(e.detail.path, e.detail.done));
Websidian.get('kb').go('Guide/Install');   // also: .path, .page, .site, .href(path), .order(), .isDone(path)
```

After signing in or out without reloading the page, call `Websidian.reset()` ([[Fitting into any site#React, Vue and other frameworks]]).

`websidian:ready` fires once the vault index has loaded (on a large site, only its first level); `websidian:tree` fires each time more of it arrives; `websidian:load` on each `<websidian-note>`.

### Large sites

Above 500 notes, the kit loads only the first level of the menu and loads each folder when it is needed. You don't need to change anything. Folders a reader opened stay open.

| | On a large site |
|---|---|
| Menus, tabs, cards, lists, inherited fields | Load only the folders they need |
| `numbered`, `sequence="tree"`, `websidian-progress`, `advance`, module progress on cards, `order()` | Load the whole list once. They need every note in order |
| `open-depth` | Opens a level only if it has 20 folders or fewer |
| `Websidian.get('kb').site.tree` in your own scripts | May hold only part of the tree (`site.partial` is `true`). `order()` is empty at first. Call it once, then call it again after `websidian:tree`, when `site.partial` is `false` |

**Keep the first level small.** If you have thousands of companies, group them into folders (A–Z or by sector). This changes their addresses and any access rules that name the path, so decide before you go live.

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
| `"embed": { "publicBase": "https://www.example.com/guides/" }` | Where the vault lives on the host site. Search engines are sent there: canonical links, the sitemap and `_embed/prerender` use these URLs — [[#Search engines (server-side rendering)]] |
| `"embed": { "files": true }` | Lets `<websidian-files>` list a folder's media and PDFs |
| `"embed": false` | No embed API for this site |

The data behind it is JSON endpoints — `_embed/site.json`, `_embed/page?path=…` and `_embed/prerender?path=…` — ETagged like every page — [[URLs and endpoints]].

### Search engines (server-side rendering)

The kit draws notes in the browser. A reader never notices, but a search engine reading the first HTML finds an empty box where the guide should be. Server-side rendering puts the guide into that first HTML, so Google indexes the host page with its text, title and description.

![[embed-ssr-nojs.jpg]]
*The RumailaHub mockup with JavaScript turned off: the guide, its breadcrumbs, table of contents and related guides are all in the HTML.*

**1. Tell Websidian where the vault lives on the host site** (per site):

```json
{ "slug": "guides", "root": "…", "embed": { "origins": ["https://www.example.com"], "publicBase": "https://www.example.com/guides/" } }
```

From then on, everything search engines see names the host's URLs, not Websidian's:

| What | Effect |
|---|---|
| `/<site>/sitemap.xml` | Lists `https://www.example.com/guides/…`; notes with `noindex: true` are left out |
| Websidian's own page for a note | Its canonical link points at the host page, so the two copies don't compete |
| `/<site>/_embed/prerender?path=…` | The page as the host shows it: article with host links, `<head>` tags, data for the kit |

**2. Give the vault real URLs on the host:** `routing="path" route-base="/guides/"`. Search engines ignore everything after `#`, so hash routing can't be indexed.

**3. Render on the host's server** with the helper in `integrations/ssr/websidian-ssr.cjs`: one file, no dependencies, Node 18+.

```js
const { middleware } = require('./websidian-ssr.cjs');
app.use(middleware({
  src: 'https://docs.example.com/guides/',   // the vault on Websidian
  base: '/guides/',                          // where it lives on this site
  template: 'views/guides.html',             // your page, with <websidian-vault routing="path" route-base="/guides/">
}));
```

For each URL under `/guides/`, the helper fills your page:

| Part of your page | Filled with |
|---|---|
| `<websidian-vault>` | The article; links point at your URLs, images at Websidian |
| `<head>` | Canonical, description, Open Graph, `hreflang` for translations, JSON-LD (`Article` + `BreadcrumbList`), `noindex` where needed |
| `<title>` | From the vault's `set-title` |
| `<html lang dir>` | The page's language (an Arabic guide turns the page right-to-left) |
| Breadcrumbs, TOC, backlinks, pager, `follow` cards, text fields | The same markup the script draws; an empty part is `hidden` |
| `/guides/sitemap.xml` | The vault's sitemap |
| A missing page | Status 404 with `noindex` |

Then add the sitemap to your `robots.txt`:

```text
Sitemap: https://www.example.com/guides/sitemap.xml
```

When the script loads, the kit **keeps the server's article and takes its data**, so the first page costs no second request. From there it navigates in the browser as usual.

> [!tip] Your own hero and layout
> `transform: (html, page, req) => html` lets the host fill its own parts from `page` (title, description, kind, language), the same way its script does after `websidian:navigate`. The demo uses it for RumailaHub's hero title and its card or article layout: `demo/embed/serve.js`.

Other servers (PHP, Python, Next.js) can call `_embed/prerender` directly. The JSON has `head`, `body` (article plus a `<script type="application/json" data-wsd-page>` for the kit), `title`, `description`, `lang`, `dir`, `crumbs`, `cards`, `headings`, `backlinks`, `prev`, `next` and `translations`, all with host URLs. In Next.js (not tested), fetch it in the page's server code. `generateMetadata` takes an object, not HTML, so build it from `title`, `description`, `url` and `translations`. If `head` contains `noindex`, set that too; the image and JSON-LD are only in `head`. Answers carry an ETag; the helper keeps each answer 15 s, revalidates it, and keeps serving the last good one if Websidian stops answering. After a failed connection or a timeout, it waits 5 s before asking again, so visitors don't all wait for it. "Not found" and refused answers are never kept.

Try it: `npm run demo:embed`, then open `http://127.0.0.1:8094/guides/` and view the page source.

> [!warning] What the kit does not do
> - Without server-side rendering, notes are drawn in the browser, so a search engine that does not run scripts sees an empty content area.
> - One vault per page owns the URL; give the others `routing="none"`.
> - An Excalidraw drawing is shown in a small frame of the public site's viewer, which needs React.
> - Raw HTML in notes is kept, minus scripts, `on…` attributes, `srcdoc` and `javascript:` links. Server-rendered HTML is stricter: only known tags and attributes, with no frames or SVG until the kit runs.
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
