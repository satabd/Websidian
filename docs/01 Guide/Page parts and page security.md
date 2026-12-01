---
title: Page parts and page security
tags: [websidian, guide, embed, security]
updated: 2026-12-01
order: 12
description: Fill parts of any web page from a vault (a company profile is one folder), and let them follow that site's own sign-in
---
# Page parts and page security

[[Embedding in your website]] covers a whole reader inside your page. This note covers two more things:

- **Page parts:** a page you already have takes *some* of its content from a vault: a project list, a photo gallery, a documents box, one paragraph of a guide.
- **Page security:** those parts show each visitor only what *your site* lets them see. Websidian asks for no second login.

> [!success] Status: done, 2026-11-29
> Tested on sample companies (`demo/companies`), as five different users, with JavaScript on and off, on desktop and phone width. It has not been installed on a live site.

## Example: company profiles

Run `npm run demo:embed` and open <http://127.0.0.1:8094/companies/>. The bar at the top switches between five users. The companies are invented. The code is in `demo/embed/hub/`.

![[embed-hub-directory.jpg]]

A company is **one folder**. Copy a folder in and it gets a profile page, a card in the directory, its details for search engines, and a place in the sitemap:

```text
companies/
  palm-lifting/
    palm-lifting.md      name, logo, phone, certifications (frontmatter) and the "About" text
    Services.md          the Services section
    Projects/*.md        one note per project
    Fleet/*.md           one note per crane or truck
    Photos/*             the gallery: just files
    Members/*            signed-in visitors only
    Private/*            this company and site staff only
```

A company without `Services.md` or `Projects/` has no such section. There are no empty boxes:

![[embed-hub-profile-owner.jpg|520]]
*Palm Lifting, seen by the company itself: the members list and its private documents are on the right.*

![[embed-hub-profile-short.jpg|520]]
*Delta Inspection, seen by a visitor: a short folder makes a short profile.*

### Who sees what

Checked in the demo on 2026-11-29:

| | Visitor | Member | Palm Lifting | Delta Inspection | Staff |
|---|---|---|---|---|---|
| Palm's profile, projects, photos | ✅ | ✅ | ✅ | ✅ | ✅ |
| Palm's `Members/` | — | ✅ | ✅ | ✅ | ✅ |
| Palm's `Private/` (notes, PDFs, search results) | — | — | ✅ | — | ✅ |
| Delta's `Private/` | — | — | — | ✅ | ✅ |
| A company's workspace page | — | — | its own | its own | — |
| Any private file, from Websidian's own address | — | — | — | — | — |

## Page parts

| Element | Shows | Attributes |
|---|---|---|
| `websidian-list` | A folder's notes in **your own markup** (a `<template>`) | `folder` · `sort="-year"` (`-` = descending) · `where="sector=Lifting"` · `limit` · `show`=`notes` (default) \| `folders` \| `all` · `empty="Nothing yet"` |
| `websidian-files` | The files copied into a folder: photos and videos as a gallery, the rest as downloads | `folder` · `show`=`all` \| `media` \| `documents` · `captions` · `limit` · `empty` |
| `websidian-note` | One note, or one section of it | as before, plus `optional`: no such note, no part |
| `websidian-field` | One value | as before, plus `as="link"`: a phone number, e-mail or web address becomes a link |
| `websidian-vault headless` | Nothing itself. It holds the data for the parts of a page that is not a reader | `home="palm-lifting/"` (whose page it is) · `route-base="/companies/"` (where links go) |

**`./` means "in the folder of the page being shown"**, so one template serves every company. A relative path never falls back to a note of the same name in another folder.

```html
<websidian-vault id="co" src="/_vault/profiles/" headless home="palm-lifting/" route-base="/companies/"></websidian-vault>

<h1><websidian-field for="co" name="title"></websidian-field></h1>
<section class="card">
  <h2>Recent projects</h2>
  <websidian-list class="fill" for="co" folder="./Projects/" sort="-year">
    <template>
      <h3>{year}: <a href="{url}">{title}</a></h3>
      <p data-wsd-if="client">For {client}</p>
    </template>
  </websidian-list>
</section>
<websidian-files for="co" folder="./Photos/" show="media" captions></websidian-files>
```

- `{title}`, `{url}`, `{path}`, `{count}` and any frontmatter key the site sends (`embed.fields`) can be used. `logo`, `photo` and `file` accept `"[[scan.pdf]]"` and become the file's address.
- `data-wsd-if="client"` drops that element when the note has no `client`. Do not put another element of the same type inside it.
- Values are **text, never HTML**, and are used only in text and attribute values. They are ignored in tag and attribute names, `style`, `srcdoc` and event handlers. A link that would become `javascript:` or `data:` is left empty.
- Custom elements in your `<template>` work. Event handlers and scripts in it are removed, so use `addEventListener` on the list instead.
- To hide the box around an empty part: `.card:has(> .fill[hidden]) { display: none }`.
- `websidian-files` needs `"files": true` in the site's `embed` settings. It is off by default because it lists files that no note links to.

## Check a folder before it goes live
```powershell
npm run check -- --site profiles --require title,description,sector,logo
```

Add `--folder palm-lifting` for one company, and `--config <file>` for another configuration. The command **only reads**. It follows links by the site's own rules, and reports:

| | |
|---|---|
| **Errors** | No profile note. A missing property from `--require` (default: `title,description`). Properties that can't be read. A `[[link]]` or picture that leads nowhere, or to an unpublished page. A date in `--dates` (default: `valid,expires`) that has passed |
| **Warnings** | A link to something private that some readers of the page can't open. A short link that leads to another company's folder. A private or unpublished profile. A date within `--soon` days (default 30), or one that isn't written like `2027-03-31` |

A date counts until the end of that day (UTC). Standard Markdown links (`[text](file.md)`), headings after `#`, web addresses and Excalidraw drawings aren't checked. Every top-level folder that contains notes is treated as a company. The exit code is 0 with no errors, 1 with errors, and 2 if it couldn't run, so a script can stop before publishing.

## Page security

```mermaid
flowchart LR
  B[Visitor] -->|your site's cookie| H[Your site]
  H -->|who this is + a secret| W[Websidian]
  W -->|only what the rules allow| H
  H --> B
```

Your site already knows who is signed in. Its server tells Websidian, and proves it is your site with a secret. Websidian then works from a **view** of the vault that holds only the files this visitor may see. Search, links, backlinks, embedded notes, the graph, tables, file lists and attachments all read that view, so a restricted note does not exist there.

### 1. Rules, on the Websidian site

```json
{
  "slug": "profiles", "root": "companies", "home": "Companies", "untrusted": true,
  "access": {
    "secret": "a long random text, 32 characters or more",
    "rules": [
      { "path": "{company}/Members", "allow": ["signed-in"] },
      { "path": "{company}/Private", "allow": ["company:{company}", "staff"] }
    ]
  },
  "embed": { "publicBase": "https://www.example.com/companies/", "files": true, "fields": ["logo", "phone", "year", "client"] }
}
```

| In a rule | Meaning |
|---|---|
| `path` | A folder or note, with everything below it, **including attachments**. `*` is one folder, `**` any number, and `{company}` is one folder whose name can be used in `allow` |
| `allow` | Who may read it: `public`, `signed-in`, or any group your site sends. `[]` means nobody |
| Several rules cover a path | **All** of them must allow the reader |
| No rule covers a path | Public, or whoever passes the site's `auth` |
| Upper and lower case | Ignored, so a folder copied in as `private` is still covered |
| A mistake in the rules | Websidian does not start, rather than open a folder by accident |

A note can be **narrowed** with `access:` in its frontmatter (`access: staff`, or a list). It can never open what a rule closes. If the value makes no sense, the key appears twice, or the frontmatter can't be read, nobody can read the note. This covers the note only: **keep private files in a folder covered by a rule.**

> [!warning] Keep Websidian itself private
> The secret is what Websidian trusts. Listen on `127.0.0.1` or a private network, and use HTTPS if the two servers are on different machines. `access.allowFrom` lists the addresses your site's server may connect from (default: the same machine). Keep the secret out of the vault, the browser and version control. Use `untrusted: true` when companies or other people write the notes.

### 2. The connection, on your site's server

`integrations/ssr/websidian-ssr.cjs` is one file with no dependencies, for Node 18+:

```js
const { connect } = require('./websidian-ssr.cjs');
const profiles = connect({
  server: 'http://127.0.0.1:8080/', site: 'profiles', base: '/companies/',
  secret: process.env.WEBSIDIAN_VIEWER_SECRET,
  viewer: req => req.user ? { user: req.user.id, groups: ['company:' + req.user.companyFolder] } : null,
});
app.use(profiles.gateway);                                           // must come after your session middleware
app.use(profiles.pages({ template: 'views/company.html' }));         // whole pages under /companies/
app.get('/tender/:id', async (req, res) => {                         // or: parts of a page you already render
  res.set('Cache-Control', 'private, no-cache');
  res.send(await profiles.enrich(await renderTender(req), { req }));
});
```

`viewer` is the **only** place where your users become groups:

| `viewer` returns | Result |
|---|---|
| `{ user, groups }` | A signed-in reader |
| `null` | An anonymous reader, who sees public content |
| `false`, or it throws an error | The request is refused (401) |

Take the groups from your own database, never from something the visitor sends. Use a fixed folder name per company: renaming a folder changes who may read it.

| Method | For |
|---|---|
| `gateway` | The kit's own requests, under `/_vault/`: page data, file lists, search, media and PDFs, and the kit's files. **Read only.** It refuses the editor, other sites and HTML files. SVG files can't run scripts. Websidian needs no public address, and there is no cross-origin setup |
| `pages({ template })` | Whole pages with everything filled in on the server, plus `sitemap.xml` (public pages only). `template` is a file or `(req, page) => html`, so a directory, a profile and an article can look different |
| `enrich(html, { req, id })` | The parts of a page you already render. Your `<head>` is left alone. For two vaults on one page, call it once for each, with that vault's `id` |

If your site protects a page, **check that before** you call `enrich` or send the page. The connection protects the vault's content, not your page. `/workspace` in the demo shows this.

### What protects what

| Risk | What stops it |
|---|---|
| A visitor sends their own identity headers | The gateway drops them, and Websidian ignores an identity without the secret |
| One visitor's page is shown to another | The helper keeps answers per group set. Pages are sent as `private, no-cache` with `Vary: Cookie`, and a saved copy from a signed-in visit is not accepted after sign-out |
| A visitor signs out with the page open | Every new request checks the session again: lists come back empty and files give 404. Pages already loaded stay in that tab's memory **until a reload or `Websidian.reset()`**, so single-page apps must call it ([[Fitting into any site#React, Vue and other frameworks]]) |
| A note becomes restricted | Its text is checked each time it is read from disk. Titles, lists and attachments change when the watchdog processes the file, usually within a second. If it misses the change, the safety check finds it, which **can take up to 5 minutes** (1 minute for shared folders recognised on Linux and in Docker; set `rescanSeconds` for less: [[Configuration]]). A page the helper already fetched can be shown for up to 15 s, or longer while Websidian is unreachable |
| A reader gets editor rights | A reader is never an editor. Reading-view agents are off on a site with `access` |
| Someone tests whether a hidden note exists | Links and embeds to hidden and missing notes look the same. Markdown links, headings, tables, search results and page counts leave hidden names out. `?raw` and search scores are off on these sites |
| A strange note or request stops the server | Route errors are caught, and text patterns, HTML cleaning and embeds have limits. `test/robust.test.js` repeats the review's attacks |
| A note contains a script | Server-rendered notes are rewritten from a list of allowed tags, and the kit cleans them again in the browser |
| A restricted page reaches a search engine | Anonymous visitors get a 404, it is left out of the sitemap, and the signed-in page says `noindex` |

## Search engines

![[embed-hub-nojs.jpg|520]]
*With JavaScript turned off, the profile still has its projects, fleet and photos. The private sections aren't in the page.*

`pages()` gives each page its title, description, canonical link, `hreflang` and sitemap entry: [[Embedding in your website#Search engines (server-side rendering)]]. A profile is also described to search engines **as a company**:

```yaml
schema: Organization      # or LocalBusiness, Person, Course
```

It uses the note's title and description, plus `logo`, `phone`, `email`, `address`, `founded` and `website` (`role` for a person, `provider` for a course). Only keys listed in `embed.fields` are used. For `hreflang`, both language versions must name each other in `translations:`. Add `noindex: true` to small notes that only feed a list, such as one crane. `enrich()` adds text to your page but leaves your SEO tags to you.

## Where it could help on rumailahub.com

Looked at on 2026-11-29, read only and signed in as the site's owner. Nothing was changed. It is a single-page app behind nginx. A company page arrived with its title and company data for search engines, but only about 8 words of text.

| Page | Today | With a vault | Fit |
|---|---|---|---|
| **Company profile** | Nine sections filled from dashboard forms. On the newest company, projects, fleet and documents are empty | One folder per company: the demo above | ★★★ Start here |
| **Guides and glossary** | Text pages | The reader from the earlier mockup, with each term usable on any page | ★★★ |
| **Tender page** | The notice and its requirements | Keep the tender itself. Add *documents to prepare*, the meaning of terms, and matching companies (demo: `/tender`) | ★★★ |
| **HSE learning and training** | Slides and course listings | Course notes, lesson order, checklists ([[Embedding in your website#Six scenarios]]) | ★★ |
| **Company workspace** | Dashboard | Private notes and documents for that company (demo: `/workspace`) | ★★ |
| **Equipment page** | Registry entries with certificates | Add manuals, photos and inspection guidance. Keep certificate status in the database | ★★ |
| **People, communities** | Profiles | Community guides and rules | ★ |
| **Verified badge, quote requests, certificate status, tender dates** | Database | **Keep in the database.** The site has to vouch for these facts, and a company must not be able to edit them in a file | — |

> [!important] What companies write is not what the site has checked
> A folder is content the company provides. Don't show a *Verified* badge, a certificate's status or "reviewed by" from frontmatter. Take those from the site's own records.

To use it there, the site needs a small Node service for `/companies/*` and `/_vault/*` that can read its sign-in. Its current backend was not inspected, so how that service would read a session is still an open question.

## Limits

See [[Known issues#Embed kit]]. Next steps are in [[Improvements backlog]].
