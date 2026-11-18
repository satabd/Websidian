/*! Websidian embed — an Obsidian vault as the content of any web page.
 *
 *   <link rel="stylesheet" href="https://docs.example.com/_static/websidian-embed.css">
 *   <script src="https://docs.example.com/_static/websidian-embed.js" defer></script>
 *
 *   <websidian-vault id="kb" src="https://docs.example.com/guide/"></websidian-vault>
 *
 * The vault element shows the page; the other elements are parts of the same reader that the host page
 * places wherever its own layout wants them — a hero, a toolbar, a sidebar column, a footer:
 *
 *   <websidian-nav for="kb">          the note tree (mode="tree" | "tabs" | "list", root="Guide/")
 *   <websidian-toc for="kb">          "On this page", with scroll spy
 *   <websidian-search for="kb">       search with keyboard navigation ("/" or Ctrl+K)
 *   <websidian-breadcrumbs for="kb">  where the page sits
 *   <websidian-pager for="kb">        previous / next (sequence="tree" runs across folders, for courses)
 *   <websidian-backlinks for="kb">    "Linked from"
 *   <websidian-cards for="kb">        a folder as a grid of cards (help centres, course syllabi)
 *   <websidian-field for="kb" name="description">   one value of the page (title, description, any frontmatter key)
 *   <websidian-progress for="kb">, <websidian-complete for="kb">   lesson progress, kept in the browser
 *   <websidian-note src="…" path="Glossary" section="API">           one note (or one section of it), no routing
 *
 * No framework, no build. Everything is styled through --wsd-* custom properties and inherits the host's
 * font and colours by default. See docs/01 Guide/Embedding in your website.md.
 */
(function () {
  'use strict';
  if (window.Websidian && window.Websidian.version) return;
  var VERSION = '1.0.0';
  var CURRENT = document.currentScript;

  // ---------------------------------------------------------------- helpers
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function encPath(p) { return String(p).split('/').map(encodeURIComponent).join('/'); }
  function decPath(p) { try { return decodeURIComponent(p); } catch (e) { return p; } }
  function slug(text) { return String(text).trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-'); }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function attrBool(node, name) { var v = node.getAttribute(name); return v !== null && v !== 'false' && v !== '0'; }
  var loaded = {};
  function loadScript(url) {
    if (!loaded[url]) loaded[url] = new Promise(function (resolve, reject) {
      var s = document.createElement('script'); s.src = url; s.async = true;
      s.onload = resolve; s.onerror = function () { reject(new Error('could not load ' + url)); };
      document.head.appendChild(s);
    });
    return loaded[url];
  }
  function loadCss(url) {
    if (loaded[url]) return; loaded[url] = true;
    var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = url; document.head.appendChild(l);
  }
  // Light text on the element = a dark background around it. Decides Mermaid's theme and the code colours.
  function isDarkAt(node) {
    var c = getComputedStyle(node).color.match(/\d+(\.\d+)?/g);
    if (!c) return false;
    var lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
    return lum > 0.6;
  }
  function wordsIn(html) { var t = html.replace(/<[^>]+>/g, ' '); var m = t.match(/[\p{L}\p{N}]+/gu); return m ? m.length : 0; }

  // Notes come from the vault owner, but they land in someone else's page: no scripts, no inline handlers,
  // no javascript: URLs. Parsed in an inert <template>, so nothing runs or loads while it is cleaned.
  function sanitize(html) {
    var t = document.createElement('template');
    t.innerHTML = html;
    t.content.querySelectorAll('script, object, embed, base, meta, link[rel="import"]').forEach(function (n) { n.remove(); });
    var walker = document.createTreeWalker(t.content, NodeFilter.SHOW_ELEMENT);
    var n;
    while ((n = walker.nextNode())) {
      for (var i = n.attributes.length - 1; i >= 0; i--) {
        var a = n.attributes[i], name = a.name.toLowerCase();
        if (name.indexOf('on') === 0) n.removeAttribute(a.name);
        else if ((name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action' || name === 'formaction') && /^\s*(javascript|vbscript|data:text\/html)/i.test(a.value)) n.removeAttribute(a.name);
      }
    }
    return t.content;
  }

  // ---------------------------------------------------------------- the controller (one per vault)
  // Holds the site index and the current page, owns the URL (hash, query, path or nothing) and tells every
  // part on the page when something changes.
  var PAGE_CACHES = new Map();   // site URL -> Map(path -> Promise<page>)
  function Controller(host) {
    this.host = host;
    this.parts = new Set();
    this.cache = null;   // set below, shared by every element that reads the same site
    this.site = null;
    this.page = null;
    this.path = null;
    this.error = null;
    this.loading = false;
    this.seq = 0;
    var src = host.getAttribute('src') || (CURRENT ? new URL('../', CURRENT.src).href : location.href);
    if (!/\/$/.test(src)) src += '/';
    this.src = new URL(src, location.href).href;           // https://docs.example.com/guide/
    this.cache = PAGE_CACHES.get(this.src) || new Map(); PAGE_CACHES.set(this.src, this.cache);
    this.origin = new URL(this.src).origin;
    this.routing = host.getAttribute('routing') || 'hash';  // hash | query | path | none
    this.param = host.getAttribute('param') || 'doc';
    this.routeBase = host.getAttribute('route-base') || location.pathname.replace(/[^/]*$/, '');
    this.credentials = attrBool(host, 'credentials') ? 'include' : 'same-origin';
    this.progressKey = 'wsd-progress:' + this.src + ':' + (host.getAttribute('progress-key') || '');
  }
  Controller.prototype.api = function (p) { return this.src + p; };
  Controller.prototype.vendor = function (p) {
    // The site URL is <base>/<slug>/; the vendor files live at <base>/_vendor/.
    var u = new URL(this.src); var parts = u.pathname.replace(/\/$/, '').split('/'); parts.pop();
    return u.origin + parts.join('/') + '/_vendor/' + p;
  };
  Controller.prototype.fetchJson = function (url) {
    return fetch(url, { credentials: this.credentials }).then(function (r) {
      return r.json().catch(function () { return { error: 'HTTP ' + r.status }; }).then(function (j) { j.__status = r.status; return j; });
    });
  };
  Controller.prototype.loadSite = function () {
    var self = this;
    if (!this.sitePromise) this.sitePromise = this.fetchJson(this.api('_embed/site.json')).then(function (j) {
      if (j.error || j.__status >= 400) throw new Error(j.error || ('HTTP ' + j.__status));
      self.site = j; self.order = flatten(j.tree); self.emit('site'); return j;
    });
    return this.sitePromise;
  };
  Controller.prototype.getPage = function (path) {
    var key = path || '';
    if (!this.cache.has(key)) {
      var self = this;
      var pr = this.fetchJson(this.api('_embed/page?path=' + encodeURIComponent(key))).then(function (j) {
        if (j.__status >= 400 && j.__status !== 404) self.cache.delete(key);
        return j;
      }, function (e) { self.cache.delete(key); throw e; });
      this.cache.set(key, pr);
    }
    return this.cache.get(key);
  };
  Controller.prototype.prefetch = function (path) { if (path != null && !this.cache.has(path)) this.getPage(path).catch(function () {}); };

  // Where a route lives in the host page's URL, so links can be opened in a new tab and copied.
  Controller.prototype.href = function (path, anchor) {
    path = path || ''; var a = anchor ? '#' + anchor : '';
    if (this.routing === 'hash') return '#/' + encPath(path) + (anchor ? '#' + encodeURIComponent(anchor) : '');
    if (this.routing === 'query') {
      var u = new URL(location.href); if (path) u.searchParams.set(this.param, path); else u.searchParams.delete(this.param);
      return u.pathname + u.search + a;
    }
    if (this.routing === 'path') return this.routeBase.replace(/\/?$/, '/') + encPath(path) + a;
    return this.src + encPath(path) + a;     // none: a real link to the public site for "open in new tab"
  };
  Controller.prototype.fromLocation = function () {
    if (this.routing === 'hash') {
      var h = location.hash;
      if (h.indexOf('#/') !== 0) return null;
      var rest = h.slice(2), i = rest.indexOf('#');
      return { path: decPath(i >= 0 ? rest.slice(0, i) : rest), anchor: i >= 0 ? decPath(rest.slice(i + 1)) : '' };
    }
    if (this.routing === 'query') {
      var q = new URL(location.href).searchParams.get(this.param);
      return q == null ? null : { path: q, anchor: decPath(location.hash.slice(1)) };
    }
    if (this.routing === 'path') {
      var base = this.routeBase.replace(/\/?$/, '/');
      if (location.pathname.indexOf(base) !== 0) return null;
      return { path: decPath(location.pathname.slice(base.length)), anchor: decPath(location.hash.slice(1)) };
    }
    return null;
  };
  Controller.prototype.start = function () {
    var self = this;
    if (this.routing !== 'none') {
      window.addEventListener(this.routing === 'hash' ? 'hashchange' : 'popstate', function () {
        var r = self.fromLocation();
        if (r && r.path === self.path) { if (r.anchor) self.scrollTo(r.anchor); return; }
        if (r || self.routing !== 'hash') self.go(r ? r.path : self.homePath(), { anchor: r && r.anchor, fromHistory: true });
      });
    }
    this.loadSite().then(function () {
      var r = self.fromLocation();
      self.go(r ? r.path : self.homePath(), { anchor: r && r.anchor, replace: true, initial: true });
    }, function (e) { self.error = e; self.emit('error'); });
  };
  Controller.prototype.homePath = function () { var h = this.host.getAttribute('home'); return h == null ? '' : h; };

  Controller.prototype.go = function (path, opts) {
    opts = opts || {};
    var self = this, my = ++this.seq;
    path = path == null ? '' : String(path);
    this.loading = true; this.emit('loading');
    return this.getPage(path).then(function (page) {
      if (my !== self.seq) return;
      self.loading = false;
      if (page.error) { self.error = new Error(page.error); self.error.status = page.__status; self.page = null; self.path = path; self.emit('error'); return; }
      self.error = null;
      if (page.path !== path) self.cache.set(page.path, Promise.resolve(page));   // a bare name resolved to the canonical path
      self.page = page; self.path = page.path;
      if (!opts.fromHistory && self.routing !== 'none') {
        var url = self.href(page.path, opts.anchor);
        var same = self.routing === 'hash' ? location.hash === url : (location.pathname + location.search + location.hash) === url;
        if (!same) {
          if (self.routing === 'hash' && !opts.replace) location.hash = url.slice(1);
          else history[opts.replace ? 'replaceState' : 'pushState'](history.state, '', self.routing === 'hash' ? location.pathname + location.search + url : url);
        }
      }
      var tpl = self.host.getAttribute('set-title');
      if (tpl) document.title = tpl.replace('{title}', page.title).replace('{site}', self.site ? self.site.title : '');
      self.emit('page', opts);
      self.host.dispatchEvent(new CustomEvent('websidian:navigate', { bubbles: true, detail: { path: page.path, title: page.title, data: page.data, page: page, initial: !!opts.initial } }));
    }, function (e) {
      if (my !== self.seq) return;
      self.loading = false; self.error = e; self.emit('error');
    });
  };
  Controller.prototype.emit = function (what, opts) {
    var self = this;
    this.parts.forEach(function (p) { try { p.update(what, self, opts || {}); } catch (e) { console.error('websidian:', e); } });
  };
  Controller.prototype.scrollTo = function (anchor, settle) {
    var doc = this.host.querySelector('.wsd-doc'); if (!doc || !anchor) return;
    var target = null;
    try { target = doc.querySelector('#' + CSS.escape(anchor)) || doc.querySelector('[id="' + CSS.escape(anchor) + '"]'); } catch (e) {}
    if (!target) { var s = slug(anchor); doc.querySelectorAll('[id]').forEach(function (h) { if (!target && h.id === s) target = h; }); }
    if (!target) return;
    target.scrollIntoView({ behavior: settle ? 'auto' : 'smooth', block: 'start' });
    target.classList.add('wsd-target'); setTimeout(function () { target.classList.remove('wsd-target'); }, 1600);
    // A page that has just loaded keeps growing above the heading (diagrams, math and images render
    // after it): keep the heading in place until that settles, or the reader stops it by scrolling.
    if (settle && window.ResizeObserver) {
      var stop = function () { ro.disconnect(); removeEventListener('wheel', stop); removeEventListener('touchmove', stop); removeEventListener('keydown', stop); };
      var ro = new ResizeObserver(function () { target.scrollIntoView({ block: 'start' }); });
      ro.observe(doc);
      addEventListener('wheel', stop, { passive: true }); addEventListener('touchmove', stop, { passive: true }); addEventListener('keydown', stop);
      setTimeout(stop, 2500);
    }
  };
  // Every URL inside the page: links into the vault become routes, everything else is made absolute.
  Controller.prototype.pathOfUrl = function (abs) {
    var site = new URL(this.src);
    var u; try { u = new URL(abs, this.src); } catch (e) { return null; }
    if (u.origin !== site.origin || u.pathname.indexOf(site.pathname) !== 0) return null;
    var rest = u.pathname.slice(site.pathname.length);
    if (/^_/.test(rest) || /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico|pdf|mp4|webm|mov|mp3|ogg|wav|m4a|zip|csv|txt|json|canvas|excalidraw)$/i.test(rest)) return null;
    return { path: decPath(rest), anchor: decPath(u.hash.slice(1)) };
  };
  Controller.prototype.isDone = function (path) { try { return !!JSON.parse(localStorage.getItem(this.progressKey) || '{}')[path]; } catch (e) { return false; } };
  Controller.prototype.setDone = function (path, done) {
    var m = {}; try { m = JSON.parse(localStorage.getItem(this.progressKey) || '{}'); } catch (e) {}
    if (done) m[path] = Date.now(); else delete m[path];
    try { localStorage.setItem(this.progressKey, JSON.stringify(m)); } catch (e) {}
    this.emit('progress');
    this.host.dispatchEvent(new CustomEvent('websidian:progress', { bubbles: true, detail: { path: path, done: done } }));
  };

  // Notes in reading order: a folder's own note first, then its notes, then its sub-folders — the order a
  // course is taken in. Used by sequence="tree" pagers, the progress bar and the cards.
  function flatten(tree) {
    var out = [];
    (function walk(node, depth) {
      if (node.rel) out.push({ title: node.title, path: node.path, depth: depth, folder: true, data: node.data || {} });
      node.notes.forEach(function (n) { if (n.kind === 'note') out.push({ title: n.title, path: n.path, depth: depth, data: n.data || {} }); });
      node.folders.forEach(function (f) { walk(f, depth + 1); });
    })(tree, 0);
    return out;
  }
  function findFolder(tree, path) {
    if (!path) return tree;
    path = path.replace(/\/?$/, '/');
    var hit = null;
    (function walk(n) { if (hit) return; if (n.path === path) { hit = n; return; } n.folders.forEach(walk); })(tree);
    return hit;
  }
  function folderContains(node, path) {
    if (node.path === path) return true;
    return node.notes.some(function (n) { return n.path === path; }) || node.folders.some(function (f) { return folderContains(f, path); });
  }

  // ---------------------------------------------------------------- rich content (loaded only when a page needs it)
  function enhance(ctrl, root) {
    var dark = isDarkAt(root);
    root.classList.toggle('wsd-is-dark', dark);
    var maths = root.querySelectorAll('.math');
    if (maths.length) {
      loadCss(ctrl.vendor('katex/katex.min.css'));
      (window.katex ? Promise.resolve() : loadScript(ctrl.vendor('katex/katex.min.js'))).then(function () {
        maths.forEach(function (m) { try { window.katex.render(m.textContent, m, { displayMode: m.classList.contains('math-block'), throwOnError: false }); } catch (e) {} });
      }, function () {});
    }
    var codes = root.querySelectorAll('pre code.hljs');
    if (codes.length) (window.hljs ? Promise.resolve() : loadScript(ctrl.vendor('hljs/highlight.min.js'))).then(function () {
      codes.forEach(function (c) { if (!c.dataset.highlighted) try { window.hljs.highlightElement(c); } catch (e) {} });
    }, function () {});
    var diagrams = root.querySelectorAll('pre.mermaid');
    if (diagrams.length) {
      diagrams.forEach(function (d) { if (!d.dataset.wsdSource) d.dataset.wsdSource = d.textContent; });
      (window.mermaid ? Promise.resolve() : loadScript(ctrl.vendor('mermaid/mermaid.min.js'))).then(function () {
        window.mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'default', securityLevel: 'strict' });
        window.mermaid.run({ nodes: diagrams }).catch(function (e) { console.warn('websidian mermaid', e); });
      }, function () {});
    }
    root.querySelectorAll('.base').forEach(function (base) {
      base.querySelectorAll('.base-tab').forEach(function (tab) {
        tab.addEventListener('click', function () {
          base.querySelectorAll('.base-tab').forEach(function (t) { t.classList.toggle('is-active', t === tab); });
          base.querySelectorAll('.base-view').forEach(function (v) { v.hidden = v.getAttribute('data-view') !== tab.getAttribute('data-tab'); });
        });
      });
    });
  }

  // The page HTML, cleaned, with every URL fixed for the host page. `route`: links into the vault go
  // through the controller; otherwise they open the public site.
  function buildBody(ctrl, page, opts) {
    var frag = sanitize(page.html);
    // Excalidraw: the interactive viewer needs React, so it stays on the Websidian site and is shown here in a
    // frame of the public drawing page (?embed=1). Without a page URL the exported picture, if any, remains.
    frag.querySelectorAll('.excalidraw-view[data-page]').forEach(function (v) {
      var f = document.createElement('iframe');
      f.className = 'wsd-drawing-frame'; f.loading = 'lazy'; f.title = v.getAttribute('data-title') || 'Drawing';
      f.src = new URL(v.getAttribute('data-page'), ctrl.src).href + '?embed=1';
      if (v.style.height) f.style.height = v.style.height;
      v.replaceWith(f);
    });
    frag.querySelectorAll('[src],[href],[poster],[data-drawing],[data-page]').forEach(function (n) {
      ['src', 'poster'].forEach(function (k) { var v = n.getAttribute(k); if (v && v.charAt(0) === '/' && v.charAt(1) !== '/') n.setAttribute(k, ctrl.origin + v); });
      if (n.hasAttribute('data-drawing')) { n.removeAttribute('data-drawing'); n.removeAttribute('data-page'); n.classList.add('wsd-drawing'); }
      if (n.tagName === 'A' && n.hasAttribute('href')) {
        var h = n.getAttribute('href');
        if (h.charAt(0) === '#') { n.setAttribute('data-wsd-anchor', decPath(h.slice(1))); if (opts.route && ctrl.routing === 'hash') n.setAttribute('href', ctrl.href(page.path, decPath(h.slice(1)))); return; }
        var abs; try { abs = new URL(h, ctrl.src).href; } catch (e) { return; }
        var r = ctrl.pathOfUrl(abs);
        if (r && opts.route) { n.setAttribute('href', ctrl.href(r.path, r.anchor)); n.setAttribute('data-wsd-path', r.path); if (r.anchor) n.setAttribute('data-wsd-anchor', r.anchor); }
        else { n.setAttribute('href', abs); if (r || /^https?:/i.test(h)) { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener'); } }
      }
    });
    frag.querySelectorAll('img').forEach(function (i) { if (!i.hasAttribute('loading')) i.setAttribute('loading', 'lazy'); });
    return frag;
  }

  // Clicks and hovers inside anything that renders vault links.
  function wireLinks(ctrl, root) {
    root.addEventListener('click', function (ev) {
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      var a = ev.target.closest && ev.target.closest('a[data-wsd-path], a[data-wsd-anchor]');
      if (!a || !root.contains(a)) return;
      if (a.target === '_blank') return;
      ev.preventDefault();
      var path = a.getAttribute('data-wsd-path'), anchor = a.getAttribute('data-wsd-anchor') || '';
      if (path == null || path === ctrl.path) {
        ctrl.scrollTo(anchor);
        if (ctrl.routing !== 'none' && anchor) history.replaceState(history.state, '', ctrl.routing === 'hash' ? location.pathname + location.search + ctrl.href(ctrl.path, anchor) : ctrl.href(ctrl.path, anchor));
        return;
      }
      ctrl.go(path, { anchor: anchor, user: true });
    });
    var timer = null;
    root.addEventListener('pointerover', function (ev) {
      var a = ev.target.closest && ev.target.closest('a[data-wsd-path]');
      if (!a) return;
      clearTimeout(timer); timer = setTimeout(function () { ctrl.prefetch(a.getAttribute('data-wsd-path')); }, 80);
    });
  }

  // ---------------------------------------------------------------- base class for the parts
  var controllers = new Map();
  function controllerFor(part) {
    var id = part.getAttribute('for');
    var host = id ? document.getElementById(id) : (part.closest('websidian-vault') || document.querySelector('websidian-vault'));
    if (!host || host.tagName !== 'WEBSIDIAN-VAULT') return null;
    return host.ctrl || null;
  }
  function defineVaultPart(name, render) {
    if (customElements.get(name)) return;
    customElements.define(name, class extends HTMLElement {
      // A host can change what a part shows at any time (the folder of a card grid, the root of a tree…).
      static get observedAttributes() { return ['root', 'folder', 'show', 'limit', 'sort', 'mode', 'name', 'levels', 'sequence', 'labels', 'heading', 'fallback', 'depth', 'open-depth']; }
      attributeChangedCallback() {
        var c = this.ctrl; if (!c) return;
        if (name === 'websidian-cards') this.innerHTML = '';
        if (c.site) this.update('site', c, {});
        if (c.page) this.update('page', c, {});
      }
      connectedCallback() {
        this.classList.add('wsd', 'wsd-part');
        var self = this;
        var attach = function () {
          var c = controllerFor(self);
          if (!c) return false;
          self.ctrl = c; c.parts.add(self);
          if (!self.wired) { self.wired = true; wireLinks(c, self); }
          if (c.site) self.update('site', c, {});
          if (c.page) self.update('page', c, {});
          return true;
        };
        if (!attach()) {
          // The vault may be defined later in the document: try again once everything has parsed.
          var retry = function () { if (!self.ctrl) attach(); };
          if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', retry, { once: true }); else setTimeout(retry, 0);
        }
      }
      disconnectedCallback() { if (this.ctrl) this.ctrl.parts.delete(this); this.ctrl = null; }
      update(what, ctrl, opts) { render.call(this, what, ctrl, opts || {}); }
    });
  }

  // ---------------------------------------------------------------- <websidian-vault>
  if (!customElements.get('websidian-vault')) customElements.define('websidian-vault', class extends HTMLElement {
    connectedCallback() {
      if (this.ctrl) return;
      this.classList.add('wsd', 'wsd-vault');
      var ctrl = this.ctrl = new Controller(this);
      controllers.set(this.id || ctrl.src, ctrl);
      ctrl.parts.add(this);
      var layout = this.getAttribute('layout');
      if (layout === 'full') {
        this.classList.add('wsd-layout-full');
        this.innerHTML = '<div class="wsd-grid">'
          + '<aside class="wsd-col-nav"><button type="button" class="wsd-nav-toggle" aria-expanded="false">☰ Contents</button><div class="wsd-col-nav-inner"><websidian-search></websidian-search><websidian-nav></websidian-nav></div></aside>'
          + '<div class="wsd-col-main"><websidian-breadcrumbs></websidian-breadcrumbs><div class="wsd-slot-doc"></div><websidian-pager></websidian-pager><websidian-backlinks></websidian-backlinks></div>'
          + '<aside class="wsd-col-toc"><websidian-toc></websidian-toc></aside></div>';
        var btn = this.querySelector('.wsd-nav-toggle'), col = this.querySelector('.wsd-col-nav');
        btn.addEventListener('click', function () { var open = col.classList.toggle('is-open'); btn.setAttribute('aria-expanded', String(open)); });
        this.addEventListener('websidian:navigate', function () { col.classList.remove('is-open'); btn.setAttribute('aria-expanded', 'false'); });
      }
      this.docSlot = this.querySelector('.wsd-slot-doc') || this;
      if (this.docSlot === this) this.innerHTML = '';
      this.doc = el('article', 'wsd-doc markdown-body');
      this.doc.setAttribute('aria-live', 'polite');
      this.doc.innerHTML = '<div class="wsd-skeleton"><i></i><i></i><i></i><i></i></div>';
      this.docSlot.appendChild(this.doc);
      wireLinks(ctrl, this.doc);
      ctrl.start();
    }
    update(what, ctrl, opts) {
      if (what === 'loading') { this.setAttribute('aria-busy', 'true'); this.classList.add('is-loading'); return; }
      this.removeAttribute('aria-busy'); this.classList.remove('is-loading');
      if (what === 'site') {
        if (ctrl.site.brand && ctrl.site.brand.color && !this.style.getPropertyValue('--wsd-accent') && !attrBool(this, 'ignore-brand')) this.style.setProperty('--wsd-brand', ctrl.site.brand.color);
        this.dispatchEvent(new CustomEvent('websidian:ready', { bubbles: true, detail: { site: ctrl.site } }));
        return;
      }
      if (what === 'error') {
        var home = ctrl.href(ctrl.homePath());
        this.doc.innerHTML = '<div class="wsd-error"><strong>' + (ctrl.error && ctrl.error.status === 404 ? 'Page not found' : 'Could not load this page') + '</strong><p>' + esc(ctrl.error ? ctrl.error.message : '') + '</p><p><a href="' + esc(home) + '" data-wsd-path="' + esc(ctrl.homePath()) + '">Back to the start</a></p></div>';
        return;
      }
      if (what !== 'page') return;
      var page = ctrl.page;
      var body = buildBody(ctrl, page, { route: true });
      var doc = this.doc;
      doc.innerHTML = '';
      doc.setAttribute('data-path', page.path); doc.setAttribute('data-kind', page.kind);
      if (page.dir === 'rtl') doc.setAttribute('dir', 'rtl'); else doc.removeAttribute('dir');
      if (page.lang) doc.setAttribute('lang', page.lang); else doc.removeAttribute('lang');
      var hide = attrBool(this, 'hide-title');
      if (!page.hasH1 && !hide) doc.appendChild(el('h1', '', esc(page.title)));
      doc.appendChild(body);
      if (hide) { var h1 = doc.querySelector('h1'); if (h1 && h1 === doc.firstElementChild) h1.remove(); }
      if (page.section && page.kind === 'note' && !attrBool(this, 'hide-section')) doc.appendChild(sectionList(ctrl, page.section.items));
      enhance(ctrl, doc);
      if (opts.anchor) setTimeout(function () { ctrl.scrollTo(opts.anchor, true); }, 30);
      else if (!opts.initial && !attrBool(this, 'no-scroll')) {
        var top = this.getBoundingClientRect().top;
        if (top < 0 || top > innerHeight * 0.6) this.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    }
  });

  function sectionList(ctrl, items) {
    var wrap = el('section', 'wsd-section');
    wrap.innerHTML = '<h2 class="wsd-section-title">In this section</h2><ul class="wsd-section-list">' + items.map(function (it) {
      var d = it.data || {};
      return '<li><a href="' + esc(ctrl.href(it.path)) + '" data-wsd-path="' + esc(it.path) + '">' + (it.kind === 'folder' ? '▸ ' : '') + esc(it.title) + '</a>'
        + (d.description || d.summary ? '<span>' + esc(d.description || d.summary) + '</span>' : '') + '</li>';
    }).join('') + '</ul>';
    return wrap;
  }

  // ---------------------------------------------------------------- <websidian-nav>
  defineVaultPart('websidian-nav', function (what, ctrl) {
    if (what !== 'site' && what !== 'page' && what !== 'progress') return;
    if (!ctrl.site) return;
    var self = this;
    var mode = this.getAttribute('mode') || 'tree';
    var root = findFolder(ctrl.site.tree, this.getAttribute('root') || '') || ctrl.site.tree;
    var cur = ctrl.path;
    var track = attrBool(ctrl.host, 'track-progress');
    var mark = function (p) { return track && ctrl.isDone(p) ? ' is-done' : ''; };
    if (mode === 'tabs') {
      var items = [];
      if (!attrBool(this, 'no-home')) items.push({ title: this.getAttribute('home-label') || 'Overview', path: root.path, on: cur === root.path || (root.path === '' && cur === '') });
      root.folders.forEach(function (f) { items.push({ title: f.title, path: f.rel ? f.path : (firstNote(f) || f.path), on: cur != null && folderContains(f, cur) || cur === f.path }); });
      root.notes.forEach(function (n) { if (n.path !== '' ) items.push({ title: n.title, path: n.path, on: cur === n.path }); });
      this.innerHTML = '<nav class="wsd-tabs" aria-label="Sections">' + items.map(function (i) {
        return '<a href="' + esc(ctrl.href(i.path)) + '" data-wsd-path="' + esc(i.path) + '"' + (i.on ? ' class="is-current" aria-current="page"' : '') + '>' + esc(i.title) + '</a>';
      }).join('') + '</nav>';
      return;
    }
    var open = Number(this.getAttribute('open-depth') || 0);
    var maxDepth = Number(this.getAttribute('depth') || 99);
    var numbered = attrBool(this, 'numbered');
    var counter = 0;
    // Only lessons are numbered: not the home note, not a folder's own note, not a base (▦).
    var link = function (title, path, cls, kind) {
      var on = path === cur;
      var lead = kind === 'base' ? '<span class="wsd-num wsd-num-icon">▦</span>' : kind === 'home' ? '<span class="wsd-num wsd-num-icon">⌂</span>'
        : numbered && cls === 'wsd-nav-note' ? '<span class="wsd-num">' + (++counter) + '</span>' : '';
      return '<a class="' + cls + (kind === 'home' ? ' wsd-nav-home' : '') + (on ? ' is-current' : '') + mark(path) + '" href="' + esc(ctrl.href(path)) + '" data-wsd-path="' + esc(path) + '"' + (on ? ' aria-current="page"' : '') + ' dir="auto">'
        + lead + '<span class="wsd-nav-label">' + esc(title) + '</span></a>';
    };
    var noteLink = function (n) { return n.path === '' ? '' : link(n.title, n.path, 'wsd-nav-note', n.kind); };
    var html = function (node, depth) {
      var out = '';
      if (mode === 'list') {
        node.notes.forEach(function (n) { out += noteLink(n); });
        return out;
      }
      node.folders.forEach(function (f) {
        var contains = cur != null && folderContains(f, cur);
        var label = f.rel ? link(f.title, f.path, 'wsd-nav-folder-note') : '<span class="wsd-nav-label">' + esc(f.title) + '</span>';
        if (depth + 1 >= maxDepth) { out += '<div class="wsd-nav-flat">' + label + '</div>'; return; }
        out += '<details class="wsd-nav-folder"' + (contains || depth < open ? ' open' : '') + '><summary>' + label
          + (attrBool(self, 'counts') ? '<span class="wsd-count">' + f.count + '</span>' : '') + '</summary><div class="wsd-nav-children">' + html(f, depth + 1) + '</div></details>';
      });
      node.notes.forEach(function (n) { out += noteLink(n); });
      return out;
    };
    // The home note leads the tree (it is where a reader starts), unless the host says no-home.
    var homeNote = root === ctrl.site.tree && !attrBool(this, 'no-home') ? root.notes.filter(function (n) { return n.path === ''; })[0] : null;
    var title = this.getAttribute('heading');
    // Re-rendering the tree would close folders the reader opened: remember them across updates.
    var opened = {};
    this.querySelectorAll('details[open] > summary').forEach(function (s) { opened[s.textContent] = true; });
    this.innerHTML = (title ? '<div class="wsd-part-title">' + esc(title) + '</div>' : '') + '<nav class="wsd-nav" aria-label="' + esc(title || 'Contents') + '">' + (homeNote ? link(homeNote.title, '', 'wsd-nav-note', 'home') : '') + html(root, 0) + '</nav>';
    this.querySelectorAll('details > summary').forEach(function (s) { if (opened[s.textContent]) s.parentElement.open = true; });
    var curEl = this.querySelector('.is-current');
    if (curEl && what === 'page') {
      // Bring the current note into view inside a scrolling column, without moving the host page.
      var box = this.closest('[data-wsd-scroll]') || this;
      if (box.scrollHeight > box.clientHeight) box.scrollTop += curEl.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
    }
  });
  function firstNote(node) {
    if (node.rel) return node.path;
    if (node.notes.length) return node.notes[0].path;
    for (var i = 0; i < node.folders.length; i++) { var p = firstNote(node.folders[i]); if (p != null) return p; }
    return null;
  }

  // ---------------------------------------------------------------- <websidian-toc>
  defineVaultPart('websidian-toc', function (what, ctrl) {
    if (what !== 'page') return;
    var levels = (this.getAttribute('levels') || '2-3').split('-').map(Number);
    var min = levels[0] || 2, max = levels[1] || min;
    var hs = (ctrl.page.headings || []).filter(function (h) { return h.level >= min && h.level <= max; });
    if (this.io) this.io.disconnect();
    if (hs.length < Number(this.getAttribute('min') || 2)) { this.innerHTML = ''; this.hidden = true; return; }
    this.hidden = false;
    var title = this.getAttribute('heading') || 'On this page';
    this.innerHTML = '<div class="wsd-part-title">' + esc(title) + '</div><nav class="wsd-toc">' + hs.map(function (h) {
      return '<a class="wsd-toc-h' + (h.level - min + 1) + '" href="' + esc(ctrl.href(ctrl.path, h.id)) + '" data-wsd-anchor="' + esc(h.id) + '" dir="auto">' + esc(h.text) + '</a>';
    }).join('') + '</nav>';
    var links = {}; this.querySelectorAll('a').forEach(function (a) { links[a.getAttribute('data-wsd-anchor')] = a; });
    var doc = ctrl.host.querySelector('.wsd-doc');
    if (!doc || !('IntersectionObserver' in window)) return;
    var visible = new Set(), self = this;
    this.io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) visible.add(en.target.id); else visible.delete(en.target.id); });
      var first = null;
      doc.querySelectorAll('h1[id],h2[id],h3[id],h4[id]').forEach(function (h) { if (!first && visible.has(h.id) && links[h.id]) first = h.id; });
      if (first) self.querySelectorAll('a').forEach(function (a) { a.classList.toggle('is-active', a === links[first]); });
    }, { rootMargin: '-80px 0px -65% 0px' });
    setTimeout(function () { doc.querySelectorAll('h1[id],h2[id],h3[id],h4[id]').forEach(function (h) { self.io.observe(h); }); }, 0);
  });

  // ---------------------------------------------------------------- <websidian-breadcrumbs>
  defineVaultPart('websidian-breadcrumbs', function (what, ctrl) {
    if (what !== 'page') return;
    var p = ctrl.page, sep = this.getAttribute('separator') || '/';
    var crumbs = (p.crumbs || []).slice();
    if (this.getAttribute('home-label') && crumbs[0]) crumbs[0] = { title: this.getAttribute('home-label'), path: crumbs[0].path };
    var items = crumbs.map(function (c) { return '<a href="' + esc(ctrl.href(c.path)) + '" data-wsd-path="' + esc(c.path) + '">' + esc(c.title) + '</a>'; });
    if (!attrBool(this, 'no-current') && p.path !== '') items.push('<span aria-current="page">' + esc(p.title) + '</span>');
    this.innerHTML = '<nav class="wsd-crumbs" aria-label="Breadcrumbs">' + items.join('<span class="wsd-sep">' + esc(sep) + '</span>') + '</nav>';
  });

  // ---------------------------------------------------------------- <websidian-pager>
  defineVaultPart('websidian-pager', function (what, ctrl) {
    if (what !== 'page' || !ctrl.page) return;
    var prev = ctrl.page.prev, next = ctrl.page.next;
    if (this.getAttribute('sequence') === 'tree' && ctrl.order) {
      var i = -1; ctrl.order.forEach(function (o, k) { if (o.path === ctrl.path) i = k; });
      prev = i > 0 ? ctrl.order[i - 1] : null; next = i >= 0 && i < ctrl.order.length - 1 ? ctrl.order[i + 1] : null;
      if (i < 0 && ctrl.path === '' && ctrl.order.length) next = ctrl.order.filter(function (o) { return o.path !== ''; })[0];
    }
    var labels = (this.getAttribute('labels') || 'Previous|Next').split('|');
    var card = function (n, cls, label) {
      return n ? '<a class="' + cls + '" href="' + esc(ctrl.href(n.path)) + '" data-wsd-path="' + esc(n.path) + '"><span class="wsd-pager-label">' + esc(label) + '</span><span class="wsd-pager-title" dir="auto">' + esc(n.title) + '</span></a>' : '<span></span>';
    };
    this.hidden = !prev && !next;
    this.innerHTML = this.hidden ? '' : '<nav class="wsd-pager" aria-label="Previous and next">' + card(prev, 'wsd-prev', labels[0]) + card(next, 'wsd-next', labels[1] || 'Next') + '</nav>';
  });

  // ---------------------------------------------------------------- <websidian-backlinks>
  defineVaultPart('websidian-backlinks', function (what, ctrl) {
    if (what !== 'page') return;
    var b = ctrl.page.backlinks || [];
    this.hidden = !b.length;
    this.innerHTML = b.length ? '<div class="wsd-part-title">' + esc(this.getAttribute('heading') || 'Linked from') + '</div><ul class="wsd-backlinks">' + b.map(function (n) {
      return '<li><a href="' + esc(ctrl.href(n.path)) + '" data-wsd-path="' + esc(n.path) + '" dir="auto">' + esc(n.title) + '</a>' + (n.folder ? '<span>' + esc(n.folder) + '</span>' : '') + '</li>';
    }).join('') + '</ul>' : '';
  });

  // ---------------------------------------------------------------- <websidian-cards>
  defineVaultPart('websidian-cards', function (what, ctrl) {
    if (!ctrl.site || (what !== 'site' && what !== 'page' && what !== 'progress')) return;
    var follow = attrBool(this, 'follow');
    if (!follow && what === 'page' && this.innerHTML) return;
    var folderPath = this.getAttribute('folder') || '';
    if (follow && ctrl.page) folderPath = ctrl.page.kind === 'section' ? ctrl.page.path : (ctrl.page.crumbs && ctrl.page.crumbs.length ? ctrl.page.crumbs[ctrl.page.crumbs.length - 1].path : '');
    var node = findFolder(ctrl.site.tree, folderPath) || ctrl.site.tree;
    var show = this.getAttribute('show') || 'all';
    var items = [];
    if (show !== 'notes') node.folders.forEach(function (f) { items.push({ folder: true, title: f.title, path: f.rel ? f.path : (firstNote(f) || f.path), count: f.count, data: f.data || {}, node: f }); });
    if (show !== 'folders') node.notes.forEach(function (n) { if (n.kind === 'note' && n.path !== '') items.push({ title: n.title, path: n.path, data: n.data || {} }); });
    if (this.getAttribute('sort') === 'updated') items.sort(function (a, b) { return String(b.data.updated || b.data.date || '').localeCompare(String(a.data.updated || a.data.date || '')); });
    var limit = Number(this.getAttribute('limit') || 0); if (limit) items = items.slice(0, limit);
    var track = attrBool(ctrl.host, 'track-progress');
    var desc = function (d) { return d.description || d.summary || ''; };
    this.innerHTML = '<div class="wsd-cards">' + items.map(function (it, i) {
      var d = it.data, meta = [];
      if (it.folder) meta.push(it.count + (it.count === 1 ? ' page' : ' pages'));
      if (d.duration) meta.push(esc(d.duration));
      if (d.level) meta.push(esc(d.level));
      if (track && it.folder) {
        var all = flatten(it.node).filter(function (o) { return !o.folder; }), done = all.filter(function (o) { return ctrl.isDone(o.path); }).length;
        meta.push(done + '/' + all.length + ' done');
      } else if (track && ctrl.isDone(it.path)) meta.push('✓ done');
      var cover = d.cover || d.image || d.banner;
      return '<a class="wsd-card' + (it.folder ? ' is-folder' : '') + (it.path === ctrl.path ? ' is-current' : '') + '" href="' + esc(ctrl.href(it.path)) + '" data-wsd-path="' + esc(it.path) + '" style="--i:' + i + '">'
        + (cover ? '<span class="wsd-card-cover" style="background-image:url(&quot;' + esc(new URL(cover, ctrl.src).href) + '&quot;)"></span>' : '')
        + (d.icon ? '<span class="wsd-card-icon">' + esc(d.icon) + '</span>' : '')
        + '<span class="wsd-card-title" dir="auto">' + esc(it.title) + '</span>'
        + (desc(d) ? '<span class="wsd-card-desc" dir="auto">' + esc(desc(d)) + '</span>' : '')
        + (meta.length ? '<span class="wsd-card-meta">' + meta.join(' · ') + '</span>' : '') + '</a>';
    }).join('') + '</div>';
  });

  // ---------------------------------------------------------------- <websidian-field>
  // name: title | description | path | words | minutes | modified | site | any frontmatter key (duration, level…)
  // as: text (default) | tags | img | background (sets the cover as the background of the closest [data-wsd-cover]) | html-date
  defineVaultPart('websidian-field', function (what, ctrl) {
    if (what !== 'page' && what !== 'site') return;
    var name = this.getAttribute('name') || 'title', as = this.getAttribute('as') || 'text';
    var p = ctrl.page, v;
    if (name === 'site') v = ctrl.site && ctrl.site.title;
    else if (name === 'notes') v = ctrl.site && ctrl.site.notes;
    else if (!p) return;
    else if (name === 'title') v = p.title;
    else if (name === 'description') v = p.data.description || p.data.summary;
    else if (name === 'path') v = p.path;
    else if (name === 'words') v = wordsIn(p.html);
    else if (name === 'minutes') v = Math.max(1, Math.round(wordsIn(p.html) / 220)) + ' min read';
    else if (name === 'modified') v = p.modified ? new Date(p.modified).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
    else if (name === 'folder') v = p.crumbs && p.crumbs.length > 1 ? p.crumbs[p.crumbs.length - 1].title : (ctrl.site && ctrl.site.title);
    else v = p.data[name];
    var isEmpty = function (x) { return x == null || x === '' || (Array.isArray(x) && !x.length); };
    // inherit: a lesson without a cover takes its module's (the folder note's), then the home note's.
    if (isEmpty(v) && attrBool(this, 'inherit') && p && ctrl.site) {
      var trail = (p.crumbs || []).slice().reverse();
      for (var k = 0; k < trail.length && isEmpty(v); k++) {
        var f = trail[k].path === '' ? null : findFolder(ctrl.site.tree, trail[k].path);
        v = f ? f.data && f.data[name] : ctrl.site.home && ctrl.site.home.data[name];
      }
    }
    var empty = isEmpty(v);
    if (empty) v = this.getAttribute('fallback') || '';
    this.toggleAttribute('data-empty', !v);
    if (as === 'tags') this.innerHTML = (Array.isArray(v) ? v : v ? [v] : []).map(function (t) { return '<span class="wsd-chip">' + esc(t) + '</span>'; }).join('');
    else if (as === 'img') this.innerHTML = v ? '<img src="' + esc(new URL(v, ctrl.src).href) + '" alt="">' : '';
    else if (as === 'background') {
      var target = this.closest('[data-wsd-cover]') || this.parentElement;
      if (target) { if (v) target.style.setProperty('--wsd-cover', 'url("' + new URL(v, ctrl.src).href.replace(/"/g, '%22') + '")'); else target.style.removeProperty('--wsd-cover'); target.toggleAttribute('data-has-cover', !!v); }
      this.textContent = '';
    } else this.textContent = Array.isArray(v) ? v.join(', ') : String(v);
  });

  // ---------------------------------------------------------------- progress (training material)
  defineVaultPart('websidian-progress', function (what, ctrl) {
    if (!ctrl.site || (what !== 'site' && what !== 'page' && what !== 'progress')) return;
    var node = findFolder(ctrl.site.tree, this.getAttribute('folder') || '') || ctrl.site.tree;
    // Folder notes are a module's introduction, not a lesson: progress counts the notes inside.
    var all = flatten(node).filter(function (o) { return o.path !== '' && !o.folder; });
    var done = all.filter(function (o) { return ctrl.isDone(o.path); }).length;
    var pct = all.length ? Math.round(done / all.length * 100) : 0;
    var unit = this.getAttribute('unit') || 'lessons';
    this.style.setProperty('--wsd-pct', pct);
    if (this.getAttribute('mode') === 'ring') {
      this.innerHTML = '<div class="wsd-ring" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><span>' + pct + '%</span></div><div class="wsd-ring-label">' + done + ' of ' + all.length + ' ' + esc(unit) + '</div>';
    } else {
      this.innerHTML = '<div class="wsd-bar" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + pct + '%"></i></div><div class="wsd-bar-label">' + done + ' of ' + all.length + ' ' + esc(unit) + ' complete</div>';
    }
  });
  defineVaultPart('websidian-complete', function (what, ctrl) {
    if (what !== 'page' && what !== 'progress') return;
    var self = this, p = ctrl.path;
    if (p == null) return;
    var done = ctrl.isDone(p);
    this.innerHTML = '<button type="button" class="wsd-complete' + (done ? ' is-done' : '') + '" aria-pressed="' + done + '">' + (done ? '✓ ' + esc(this.getAttribute('done-label') || 'Completed') : esc(this.getAttribute('label') || 'Mark as complete')) + '</button>';
    this.firstChild.addEventListener('click', function () {
      var now = !ctrl.isDone(p);
      ctrl.setDone(p, now);
      if (now && attrBool(self, 'advance')) {
        var i = -1; ctrl.order.forEach(function (o, k) { if (o.path === p) i = k; });
        var nx = ctrl.order[i + 1]; if (nx) ctrl.go(nx.path, { user: true });
      }
    });
  });

  // ---------------------------------------------------------------- <websidian-search>
  defineVaultPart('websidian-search', function (what, ctrl) {
    if (this.built && what === 'page') { var open = this.querySelector('.wsd-results'); if (open) open.hidden = true; return; }
    if (this.built || (what !== 'site' && what !== 'page')) return;
    this.built = true;
    var self = this;
    var ph = this.getAttribute('placeholder') || 'Search…';
    this.innerHTML = '<div class="wsd-search" role="search"><span class="wsd-search-icon" aria-hidden="true">⌕</span><input type="search" autocomplete="off" spellcheck="false" aria-label="' + esc(ph) + '" placeholder="' + esc(ph) + '"><kbd class="wsd-kbd">/</kbd><div class="wsd-results" role="listbox" hidden></div></div>';
    var input = this.querySelector('input'), box = this.querySelector('.wsd-results'), timer = null, active = -1;
    var close = function () { box.hidden = true; active = -1; };
    var run = function () {
      var q = input.value.trim();
      if (q.length < 2) { box.innerHTML = ''; return close(); }
      fetch(ctrl.api('_search?q=' + encodeURIComponent(q) + '&limit=' + (self.getAttribute('limit') || 12)), { credentials: ctrl.credentials }).then(function (r) { return r.json(); }).then(function (hits) {
        if (input.value.trim() !== q) return;
        box.hidden = false; active = -1;
        if (!hits.length) { box.innerHTML = '<div class="wsd-r-empty">No results for “' + esc(q) + '”</div>'; return; }
        box.innerHTML = hits.map(function (h) {
          var r = ctrl.pathOfUrl(new URL(h.url, ctrl.src).href) || { path: '' };
          var snip = document.createElement('div'); snip.appendChild(sanitize(h.snippet || ''));
          return '<a role="option" href="' + esc(ctrl.href(r.path)) + '" data-wsd-path="' + esc(r.path) + '"><span class="wsd-r-title" dir="auto">' + esc(h.title) + '</span>' + (h.folder ? '<span class="wsd-r-folder">' + esc(h.folder) + '</span>' : '') + '<span class="wsd-r-snip" dir="auto">' + snip.innerHTML + '</span></a>';
        }).join('');
      }).catch(close);
    };
    input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(run, 140); });
    input.addEventListener('focus', function () { if (box.innerHTML) box.hidden = false; });
    input.addEventListener('keydown', function (e) {
      var items = box.querySelectorAll('a');
      if (e.key === 'Escape') { close(); input.blur(); }
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
        e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach(function (a, i) { a.classList.toggle('is-active', i === active); });
        items[active].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && items.length) { e.preventDefault(); items[Math.max(0, active)].click(); }
    });
    box.addEventListener('click', function (e) { if (e.target.closest('a')) { close(); input.value = ''; input.blur(); } });
    document.addEventListener('click', function (e) { if (!self.contains(e.target)) close(); });
    if (!attrBool(this, 'no-hotkey')) document.addEventListener('keydown', function (e) {
      var typing = /input|textarea|select/i.test(document.activeElement.tagName) || document.activeElement.isContentEditable;
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        // Only the first search on the page answers the hotkey.
        if (document.querySelector('websidian-search') !== self) return;
        e.preventDefault(); input.focus(); input.select();
      }
    });
  });

  // ---------------------------------------------------------------- <websidian-note> (standalone)
  // One note, or one section of it, anywhere on a page: <websidian-note src="…/site/" path="Glossary" section="Caching">.
  // Links open the public site, or route a vault on the same page when for="id" is set.
  if (!customElements.get('websidian-note')) customElements.define('websidian-note', class extends HTMLElement {
    static get observedAttributes() { return ['path', 'section']; }
    connectedCallback() { this.classList.add('wsd', 'wsd-note'); this.load(); }
    attributeChangedCallback() { if (this.isConnected && this.done) this.load(); }
    load() {
      var self = this;
      var target = this.getAttribute('for') && document.getElementById(this.getAttribute('for'));
      var routed = target && target.ctrl;
      var ctrl = routed || new Controller(this);
      if (!routed) ctrl.routing = 'none';
      this.done = true;
      this.innerHTML = '<div class="wsd-skeleton"><i></i><i></i></div>';
      ctrl.getPage(this.getAttribute('path') || '').then(function (page) {
        if (page.error) { self.innerHTML = '<div class="wsd-error">' + esc(page.error) + '</div>'; return; }
        var doc = el('div', 'wsd-doc markdown-body');
        if (page.dir === 'rtl') doc.setAttribute('dir', 'rtl');
        doc.appendChild(buildBody(ctrl, page, { route: !!routed }));
        var section = self.getAttribute('section');
        if (section) {
          var s = slug(section), h = null;
          doc.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(function (x) { if (!h && (x.id === section || x.id === s || x.textContent.trim().toLowerCase() === section.toLowerCase())) h = x; });
          if (h) {
            var lvl = Number(h.tagName[1]), keep = el('div', 'wsd-doc markdown-body'); keep.setAttribute('dir', doc.getAttribute('dir') || 'auto');
            if (!attrBool(self, 'hide-title')) keep.appendChild(h.cloneNode(true));
            var shallow = attrBool(self, 'shallow');   // stop at the next heading of any level, not only the next sibling section
            for (var n = h.nextElementSibling; n && !(/^H[1-6]$/.test(n.tagName) && (shallow || Number(n.tagName[1]) <= lvl)); n = n.nextElementSibling) keep.appendChild(n.cloneNode(true));
            doc = keep;
          }
        } else if (attrBool(self, 'hide-title')) { var h1 = doc.querySelector('h1'); if (h1 && h1 === doc.firstElementChild) h1.remove(); }
        self.innerHTML = ''; self.appendChild(doc);
        if (routed) wireLinks(ctrl, doc);
        enhance(ctrl, doc);
        self.dispatchEvent(new CustomEvent('websidian:load', { bubbles: true, detail: { path: page.path, title: page.title, data: page.data } }));
      }, function (e) { self.innerHTML = '<div class="wsd-error">' + esc(e.message) + '</div>'; });
    }
  });

  // ---------------------------------------------------------------- public API
  window.Websidian = {
    version: VERSION,
    get: function (id) { var h = document.getElementById(id); return h && h.ctrl ? api(h.ctrl) : null; },
    // Re-run the colour detection after the host switches its own theme (Mermaid and code follow it).
    refresh: function () {
      document.querySelectorAll('.wsd-doc').forEach(function (doc) {
        var dark = isDarkAt(doc);
        doc.classList.toggle('wsd-is-dark', dark);
        var diagrams = doc.querySelectorAll('pre.mermaid[data-wsd-source]');
        if (!diagrams.length || !window.mermaid) return;
        diagrams.forEach(function (d) { d.textContent = d.dataset.wsdSource; d.removeAttribute('data-processed'); });
        window.mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'default', securityLevel: 'strict' });
        window.mermaid.run({ nodes: diagrams }).catch(function () {});
      });
    },
  };
  function api(c) {
    return {
      go: function (path, anchor) { return c.go(path, { anchor: anchor, user: true }); },
      get path() { return c.path; }, get page() { return c.page; }, get site() { return c.site; },
      href: function (path) { return c.href(path); },
      isDone: function (p) { return c.isDone(p); }, setDone: function (p, d) { c.setDone(p, d); },
      order: function () { return (c.order || []).slice(); },
    };
  }
})();
