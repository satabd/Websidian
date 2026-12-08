---
title: URLs and endpoints
tags: [websidian, reference]
updated: 2026-12-08
order: 10
description: Every page and JSON route
---
# URLs and endpoints

Examples use the site slug `notes`.

## Pages
| URL | Serves |
|---|---|
| `/notes/` | Home note |
| `/notes/reference/Glossary` | A note |
| `/notes/Glossary` | Redirects to the canonical path (bare names work like wikilinks) |
| `/notes/screenshots/x.png` | An attachment |
| `/notes/reference/Glossary?raw` | Markdown source |
| `/notes/reference/Glossary?embed=1` | Article only, for iframes — [[Embedding in your website]] |
| `/notes/Catalogue.base` | Obsidian Base as tables |
| `/notes/Drawings/Sketch.excalidraw` | An Excalidraw drawing in the viewer — [[Excalidraw drawings]] |
| `/notes/_graph?focus=<rel>` | Graph view — [[Graph and Explore]] |
| `/notes/_explore?focus=<rel>` | Explore view — [[Graph and Explore]] |
| `/notes/_explore?view=<id>` | Explore, opened on a named view — [[Graph and Explore#Views]] |
| `/notes/_explore?reach=<rel>&dir=up\|down\|both&hops=<n>` | Explore, with one note's reach lit — [[Graph and Explore#Reach]] |
| `/notes/_edit/<note>` | Editor — [[Editing in the browser]] |
| `/notes/_edit/_login` | Editor sign-in |

## JSON and operations
| URL | Serves |
|---|---|
| `/notes/_search?q=…` | Search results (with the embed kit's CORS answer) |
| `/notes/_embed/site.json` | The note tree, home, brand and each note's display frontmatter, for the embed kit — [[Embedding in your website#The embed kit (inline)]] |
| `/notes/_embed/site.json?tree=auto` | The same for the kit. Above 500 notes, it sends only the first level, with `"partial": true` |
| `/notes/_embed/folder?path=Guide/` | One folder: its notes and the folders directly inside it. 404 if this reader can't see it |
| `/notes/_nav?path=Guide` | One folder of Websidian's own menu, as HTML, for sites with more than 500 notes |
| `/notes/_embed/page?path=Guide/Install` | One rendered page with headings, breadcrumbs, previous/next, backlinks, translations and (for folders) the section list; `&format=html` gives an `<article>` fragment for a server-side include |
| `/notes/_embed/prerender?path=Guide/Install` | The page as the host site shows it at `embed.publicBase`: article with host links, `<head>` tags (canonical, hreflang, JSON-LD), and the page data for the kit. `&hideTitle=1`, `&section=0`. 404 until `publicBase` is set — [[Embedding in your website#Search engines (server-side rendering)]] |
| `/notes/_embed/files?folder=Photos` | The media and PDFs in one folder, for `<websidian-files>`. Only with `embed.files: true` |
| `/_static/websidian-embed.js`, `/_static/websidian-embed.css` | The embed kit; `/_static/` and `/_vendor/` answer any origin (`Access-Control-Allow-Origin: *`) |
| `/notes/_graph.json?rel=&depth=&tags=1` | Graph data, including the declared `views` — [[Graph and Explore#The data behind them]] |
| `/notes/_drawing/Drawings/Sketch.excalidraw.md` | A drawing's scene as JSON for the viewer (ETagged; 404 when the drawing is hidden or the site says `excalidraw: "image"`) |
| `/_vendor/excalidraw/`, `/_vendor/react/`, `/_vendor/react-dom/` | The Excalidraw viewer and its fonts, from `node_modules` |
| `/notes/_api/…` | Editor API — [[Editor API]] |
| `/notes/sitemap.xml`, `/robots.txt` | For search engines |
| `/_health` | Liveness: `{"ok":true}`, or 503 while the server is stopping. Site names, note counts, version and uptime are added only for `adminToken`, a site's `edit.token` (`Authorization: Bearer`), or a direct request on the same computer |
| `/_stats` | Only for `adminToken`, a site's `edit.token`, or a direct request on the same computer; 404 for everyone else. Cache, search and site counters. Each site's `work` shows `scans` (comparisons of all files), `checked` (files looked at), `read` (files read) and `missed` (changes the watchdog missed). If `missed` keeps growing, set `rescanSeconds` |
| `POST /_purge?site=x` | Clear caches (needs `adminToken`) |
| `POST /_hooks/git/notes` | Git webhook — [[Deploying]] |
| `/_vendor/esm/<pkg>@<version>.js` | CodeMirror modules for the editor |
