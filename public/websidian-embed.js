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
 *   <websidian-list for="kb" folder="./Projects/">   a folder's notes through your own <template>
 *   <websidian-files for="kb" folder="./Photos/">    a folder's photos, videos and documents
 *   <websidian-note src="…" path="Glossary" section="API">           one note (or one section of it), no routing
 *
 * No framework, no build. Everything is styled through --wsd-* custom properties and inherits the host's
 * font and colours by default. See docs/01 Guide/Embedding in your website.md.
 */
(function () {
  'use strict';
  if (window.Websidian && window.Websidian.version) return;
  var VERSION = '1.2.1';
  var CURRENT = document.currentScript instanceof HTMLScriptElement ? document.currentScript : null;   // not an element named "currentScript"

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
  // How light a computed colour is: { y: relative luminance 0–1, a: opacity }, or null. Browsers give back
  // rgb(), but also oklch(), lab() and color() when that is what the page uses (Tailwind 4 does).
  function lightness(color) {
    var m = /^([a-z]+)\((.*)\)$/i.exec(String(color || '').trim()); if (!m) return null;
    var fn = m[1].toLowerCase(), space = '';
    var parts = m[2].replace(/^([a-z][a-z0-9-]*)\s+/i, function (x, s) { space = s.toLowerCase(); return ''; }).split(/[\s,\/]+/).filter(Boolean);
    var num = function (v, full) { return v === 'none' || v == null ? 0 : /%$/.test(v) ? parseFloat(v) / 100 * full : parseFloat(v); };
    var a = parts.length > 3 ? num(parts[3], 1) : 1;
    var lin = function (c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    var y;
    if (fn === 'rgb' || fn === 'rgba') y = 0.2126 * lin(num(parts[0], 255) / 255) + 0.7152 * lin(num(parts[1], 255) / 255) + 0.0722 * lin(num(parts[2], 255) / 255);
    else if (fn === 'oklch' || fn === 'oklab') y = Math.pow(num(parts[0], 1), 3);
    else if (fn === 'lch' || fn === 'lab') { var L = num(parts[0], 100); y = L > 8 ? Math.pow((L + 16) / 116, 3) : L / 903.3; }
    else if (fn === 'color' && space.indexOf('xyz') === 0) y = num(parts[1], 1);
    else if (fn === 'color') { var f = space === 'srgb-linear' ? function (c) { return c; } : lin; y = 0.2126 * f(num(parts[0], 1)) + 0.7152 * f(num(parts[1], 1)) + 0.0722 * f(num(parts[2], 1)); }
    else return null;
    return isNaN(y) || isNaN(a) ? null : { y: Math.max(0, Math.min(1, y)), a: a };
  }
  function contrast(a, b) {
    var x = lightness(a), z = lightness(b); if (!x || !z) return 0;
    return (Math.max(x.y, z.y) + 0.05) / (Math.min(x.y, z.y) + 0.05);
  }
  // Light text on the element = a dark background around it. Decides Mermaid's theme and the code colours.
  function isDarkAt(node) { var l = lightness(getComputedStyle(node).color); return !!l && l.y > 0.33; }
  // The host's text colour as a fixed value on each kit element (see --wsd-ink in the CSS).
  function syncInk(node) {
    node.style.removeProperty('--wsd-ink');
    node.style.setProperty('--wsd-ink', getComputedStyle(node).color);
    var link = hostLink();
    if (link) node.style.setProperty('--wsd-host-link', link); else node.style.removeProperty('--wsd-host-link');
  }
  // The colour the host gives a plain link at this place in the page, or '' when it gives none of its own:
  // the browser's default blue, or the text's colour (a reset such as Tailwind's), which would hide links.
  function probeLink(parent) {
    if (!parent) return '';
    var a = document.createElement('a'); a.href = '#'; a.tabIndex = -1; a.setAttribute('aria-hidden', 'true');
    a.style.setProperty('position', 'absolute'); a.style.setProperty('visibility', 'hidden'); a.style.setProperty('transition', 'none');
    parent.appendChild(a);
    var c = getComputedStyle(a).color, text = getComputedStyle(parent).color;
    a.remove();
    return c === text || c === 'rgb(0, 0, 238)' || c === 'rgb(158, 158, 255)' ? '' : c;
  }
  var pageLink = null;
  function hostLink() { if (pageLink === null && document.body) pageLink = probeLink(document.body); return pageLink || ''; }

  // ---------------------------------------------------------------- themes (see "themes" in the CSS)
  // data-wsd-theme="host": read the host's design. First what the page actually shows (text, background, link
  // colour), then the variables of common design systems: Tailwind 4 and shadcn/ui, Bootstrap, Material UI,
  // Material 3, WordPress, Pico. A value is used only when it is valid and can be read on the background.
  var TOKENS = {
    accent: ['--color-primary', '--bs-primary', '--primary', '--mui-palette-primary-main', '--md-sys-color-primary', '--wp--preset--color--primary', '--pico-primary', '--accent-color'],
    line: ['--color-border', '--bs-border-color', '--border', '--border-color', '--mui-palette-divider', '--md-sys-color-outline-variant', '--pico-muted-border-color'],
    muted: ['--color-muted-foreground', '--bs-secondary-color', '--muted-foreground', '--mui-palette-text-secondary', '--md-sys-color-on-surface-variant', '--pico-muted-color'],
    surface: ['--color-muted', '--bs-tertiary-bg', '--muted', '--md-sys-color-surface-container', '--pico-card-sectioning-background-color'],
    radius: ['--radius', '--bs-border-radius', '--mui-shape-borderRadius', '--pico-border-radius']
  };
  function readHost(area) {
    var cs = getComputedStyle(area), out = {}, parent = area.parentElement || document.body;
    var probe = document.createElement('span'); probe.style.setProperty('display', 'none'); area.appendChild(probe);
    var color = function (v) {
      // shadcn/ui keeps bare numbers ("222 47% 11%") to be wrapped in hsl().
      var tries = /^[\d.]+(deg)?[\s,]+[\d.]+%[\s,]+[\d.]+%$/.test(v) ? ['hsl(' + v + ')'] : /^\d+[\s,]+\d+[\s,]+\d+$/.test(v) ? ['rgb(' + v + ')'] : [v];
      if (!v || !CSS.supports('color', tries[0]) || /^(inherit|initial|unset|revert|revert-layer|currentcolor|transparent)$/i.test(v)) return '';
      probe.style.setProperty('color', tries[0]);
      var c = getComputedStyle(probe).color, l = lightness(c);
      return l && l.a > 0 ? c : '';
    };
    var first = function (key, ok) {
      for (var i = 0; i < TOKENS[key].length; i++) { var c = color(cs.getPropertyValue(TOKENS[key][i]).trim()); if (c && ok(c)) return c; }
      return '';
    };
    for (var n = area; n && n.nodeType === 1; n = n.parentElement) {
      var b = getComputedStyle(n).backgroundColor, l = lightness(b);
      if (l && l.a >= 0.95) { out.bg = b; break; }
    }
    out.fg = cs.color;
    var base = out.bg || (isDarkAt(area) ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)');
    var link = probeLink(parent);
    out.accent = link && contrast(link, base) >= 3 ? link : first('accent', function (c) { return contrast(c, base) >= 3 && c !== out.fg; });
    if (out.accent) out['on-accent'] = contrast(out.accent, 'rgb(255, 255, 255)') >= contrast(out.accent, 'rgb(17, 24, 39)') ? '#fff' : '#111827';
    out.line = first('line', function () { return true; });
    out.muted = first('muted', function (c) { return contrast(c, base) >= 4.5; });
    out.surface = first('surface', function (c) { var s = lightness(c); return s.a >= 0.95 && contrast(c, out.fg) >= 4.5; });
    for (var i = 0; i < TOKENS.radius.length && !out.radius; i++) {
      var r = cs.getPropertyValue(TOKENS.radius[i]).trim();
      if (/^[\d.]+$/.test(r) && r !== '0') r += 'px';
      if (r && /^[\d.]+(px|rem|em)$|^0$/.test(r)) out.radius = r;
    }
    probe.remove();
    return out;
  }
  var HOST_KEYS = ['bg', 'fg', 'accent', 'on-accent', 'line', 'muted', 'surface', 'radius'];
  function applyTheme(area) {
    var vals = area.getAttribute('data-wsd-theme') === 'host' ? readHost(area) : {};
    // Only real changes are written: the box may be <body>, whose attributes the kit watches.
    HOST_KEYS.forEach(function (k) {
      var p = '--wsd-t-' + k, v = vals[k] || '';
      if (area.style.getPropertyValue(p) === v) return;
      if (v) area.style.setProperty(p, v); else area.style.removeProperty(p);
    });
    area.wsdTheme = area.getAttribute('data-wsd-theme');
  }
  // The themed box around an element, set up once (and again when its theme changes).
  function themeFor(node) {
    var area = node.closest('[data-wsd-theme]');
    if (area && area.wsdTheme !== area.getAttribute('data-wsd-theme')) applyTheme(area);
  }
  var THEME_NAME = /^[a-z][\w-]{0,40}$/i;
  // Give a box (element or selector; every themed box when left out) a theme. Returns how many changed.
  function setTheme(name, target) {
    if (name != null && name !== '' && !THEME_NAME.test(name)) return 0;
    var list = !target ? document.querySelectorAll('[data-wsd-theme]') : typeof target === 'string' ? document.querySelectorAll(target) : [target];
    Array.prototype.forEach.call(list, function (area) { area.setAttribute('data-wsd-theme', name || 'inherit'); applyTheme(area); });
    window.Websidian.refresh();
    document.dispatchEvent(new CustomEvent('websidian:theme', { detail: { theme: name || 'inherit' } }));
    return list.length;
  }
  // Values of a note that are attachments: server paths on the Websidian site.
  var URL_KEYS = { cover: 1, image: 1, banner: 1, logo: 1, photo: 1, file: 1 };
  // "./Projects/" means: inside the folder of the page being shown.
  function isRelative(p) { return /^\.\//.test(p || ''); }
  function folderOf(page) {
    if (!page) return '';
    if (page.kind === 'section' || page.section) return page.path;
    var c = page.crumbs || []; return c.length ? c[c.length - 1].path : '';
  }
  // A path from an attribute, or null while a relative one has no page to be relative to.
  function resolvePath(ctrl, p) { return !isRelative(p) ? (p || '') : ctrl && ctrl.page ? folderOf(ctrl.page) + p.slice(2) : null; }
  // Browsers ignore spaces and control characters inside a scheme ("java<tab>script:"), so ignore them too.
  function badUrl(v) {
    var s = ''; for (var i = 0; i < v.length && s.length < 20; i++) if (v.charCodeAt(i) > 32 && v.charCodeAt(i) !== 127) s += v.charAt(i);
    return /^(javascript|vbscript|data):/i.test(s);
  }
  // The host's <template> with one item's values. Values are always text: escaped, never markup. They are
  // dropped from event handlers, style and srcdoc, and a javascript: or data: URL becomes empty.
  // integrations/ssr/websidian-ssr.cjs has the same function; keep them the same.
  function fillTemplate(tpl, item) {
    var val = function (k) {
      var v = item[k];
      if (v == null || v === false || v === '') return '';
      v = Array.isArray(v) ? v.join(', ') : String(v);
      return badUrl(v) ? '' : v;
    };
    var TOKEN = /\{([a-z][\w-]*)\}/gi;
    var put = function (s) { return s.replace(TOKEN, function (m, k) { return esc(val(k)); }); };
    // A tag is written again attribute by attribute: values go only inside quotes, never in names, handlers or styles.
    var tag = function (s) {
      var m = /^<\/?[a-z][^\s\/>{}]*/i.exec(s), out = m[0], rest = s.slice(m[0].length).replace(/\/?>$/, '');
      rest.replace(/([^\s"'<>\/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g, function (x, name, value) {
        if (/[{}]/.test(name)) return '';
        if (value === undefined) { out += ' ' + name; return ''; }
        var q = /^["']/.test(value) ? value.charAt(0) : '"', text = q === value.charAt(0) ? value.slice(1, -1) : value;
        if (/^(on.*|style|srcdoc)$/i.test(name)) text = text.replace(TOKEN, '');
        // The whole address counts, not each value: "{a}{b}" could spell a script together.
        else if (/^(href|src|action|formaction|poster|xlink:href|cite|data|ping|background)$/i.test(name) && badUrl(text.replace(TOKEN, function (y, k) { return val(k); }))) text = '';
        out += ' ' + name + '=' + q + put(text) + q;
        return '';
      });
      return out + (/\/>$/.test(s) ? '/>' : '>');
    };
    return tpl.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<([a-z][\w-]*)\b([^>]*?)\sdata-wsd-if="([\w-]+)"([^>]*)>([\s\S]*?)<\/\1>/gi, function (m, t, before, key, after, inner) { return val(key) ? '<' + t + before + after + '>' + inner + '</' + t + '>' : ''; })
      .replace(/<\/?[a-z](?:[^"'>]|"[^"]*"|'[^']*')*>|[^<]+|</gi, function (s) { return s === '<' ? '&lt;' : /^<\/?[a-z]/i.test(s) ? tag(s) : put(s); });   // a lone "<" must not start a tag with the value after it
  }
  function sizeText(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function wordsIn(html) { var t = html.replace(/<[^>]+>/g, ' '); var m = t.match(/[\p{L}\p{N}]+/gu); return m ? m.length : 0; }

  // Notes come from the vault owner, but they land in someone else's page: no scripts, no inline handlers,
  // no javascript: URLs. Parsed in an inert <template>, so nothing runs or loads while it is cleaned.
  // `host`: the markup is the host's own (a list's <template>), so its custom elements stay.
  function sanitize(html, host) {
    var t = document.createElement('template');
    t.innerHTML = html;
    t.content.querySelectorAll('*').forEach(function (n) {
      // A custom element (the kit's own too: it could load another site's notes) would come alive on the page.
      if ((!host && (n.localName.indexOf('-') >= 0 || n.hasAttribute('is'))) || /^(script|object|embed|base|meta|link|template|animate|set|animatetransform|animatemotion|foreignobject|frame|frameset|portal)$/i.test(n.localName)) n.remove();
    });
    var walker = document.createTreeWalker(t.content, NodeFilter.SHOW_ELEMENT);
    var n;
    while ((n = walker.nextNode())) {
      for (var i = n.attributes.length - 1; i >= 0; i--) {
        var a = n.attributes[i], name = a.name.toLowerCase();
        if (name.indexOf('on') === 0 || name === 'srcdoc' || name === 'name' && /^(IMG|FORM|IFRAME)$/.test(n.tagName)) n.removeAttribute(a.name);
        else if ((name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action' || name === 'formaction') && badUrl(a.value) && !(name === 'src' && n.tagName === 'IMG')) n.removeAttribute(a.name);   // a data: picture is fine
      }
    }
    return t.content;
  }

  // ---------------------------------------------------------------- the controller (one per vault)
  // Holds the site index and the current page, owns the URL (hash, query, path or nothing) and tells every
  // part on the page when something changes.
  // A base as it appears in the address bar: "/أدلة" is "/%D8%A3…/" there.
  function basePath(b) { try { return new URL(String(b).replace(/^(?![a-z]+:|\/)/i, '/'), location.origin).pathname.replace(/\/?$/, '/'); } catch (e) { return '/'; } }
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
    this.routeBase = basePath(host.getAttribute('route-base') || location.pathname.replace(/[^/]*$/, ''));
    this.credentials = attrBool(host, 'credentials') ? 'include' : 'same-origin';
    this.headless = host.tagName === 'WEBSIDIAN-VAULT' && attrBool(host, 'headless');   // data for the parts, no article
    if (this.headless) this.routing = 'none';
    this.disposed = false;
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
  function failed(j) { var e = new Error(j.error || ('HTTP ' + j.__status)); e.status = j.__status; e.denied = j.__status === 401 || j.__status === 403; return e; }
  // The host no longer lets this reader in: nothing seen before may be shown again, here or after "Back".
  Controller.prototype.forget = function () { this.cache.clear(); this.site = null; this.sitePromise = null; this.page = null; };
  Controller.prototype.loadSite = function () {
    var self = this;
    if (!this.sitePromise) this.sitePromise = this.fetchJson(this.api('_embed/site.json?tree=auto')).then(function (j) {
      if (j.error || j.__status >= 400) throw failed(j);
      if (self.disposed) return j;
      self.site = j; self.folders = {}; self.asking = {}; self.order = null; self.known = null;
      if (j.partial) self.addFolder(j.tree); else self.whole(j.tree);
      self.emit('site'); return j;
    }).catch(function (e) { self.sitePromise = null; if (e.denied) self.forget(); throw e; });   // try again next time
    return this.sitePromise;
  };
  Controller.prototype.whole = function (tree) {
    var self = this;
    this.site.tree = tree; this.site.partial = false; this.folders = {};
    this.order = flatten(tree);
    this.known = {}; this.order.forEach(function (o) { self.known[o.path] = true; });
  };
  // A folder has arrived: it takes its place in the part of the tree we have.
  Controller.prototype.addFolder = function (node) {
    var self = this;
    this.folders[node.path] = node;
    node.folders = node.folders.map(function (f) { return self.folders[f.path] || f; });
    var up = this.folders[node.path.replace(/[^\/]+\/$/, '')];
    if (up && up !== node) up.folders = up.folders.map(function (f) { return f.path === node.path ? node : f; });
  };
  // A folder of the tree with what is directly in it: null when there is none, undefined while it is loaded
  // (the parts are updated when it is here).
  Controller.prototype.folder = function (path) {
    var self = this, site = this.site;
    path = path ? path.replace(/\/?$/, '/') : '';
    if (!site.partial) return findFolder(site.tree, path);
    if (Object.prototype.hasOwnProperty.call(this.folders, path)) return this.folders[path];
    if (!this.asking[path]) {
      this.asking[path] = true;
      this.fetchJson(this.api('_embed/folder?path=' + encodeURIComponent(path))).then(function (j) {
        if (self.disposed || self.site !== site || !site.partial) return;
        if (j.__status === 404) self.folders[path] = null;
        else if (j.__status === 401 || j.__status === 403) { self.forget(); self.error = failed(j); self.emit('error'); return; }
        else if (j.__status >= 400 || !j.folder) { self.later(path); return; }
        else self.addFolder(j.folder);
        self.emit('tree');
      }, function () { self.later(path); });
    }
    return undefined;
  };
  // Websidian did not answer: may be asked again, but not at once.
  Controller.prototype.later = function (path) { var asking = this.asking; setTimeout(function () { delete asking[path]; }, 5000); };
  // For what needs every note (progress, numbered lessons, the order of a whole book): true once it is here.
  Controller.prototype.all = function () {
    var self = this, site = this.site;
    if (!site) return false;
    if (!site.partial) return true;
    if (!this.asking['*']) {
      this.asking['*'] = true;
      this.fetchJson(this.api('_embed/site.json')).then(function (j) {
        if (self.disposed || self.site !== site) return;
        if (j.__status === 401 || j.__status === 403) { self.forget(); self.error = failed(j); self.emit('error'); return; }
        if (j.__status >= 400 || !j.tree) { self.later('*'); return; }
        self.whole(j.tree); self.emit('tree');
      }, function () { self.later('*'); });
    }
    return false;
  };
  Controller.prototype.getPage = function (path) {
    var key = path || '';
    if (!this.cache.has(key)) {
      var self = this;
      var pr = this.fetchJson(this.api('_embed/page?path=' + encodeURIComponent(key))).then(function (j) {
        // Only pages are kept: what is missing or refused now may be there after signing in, and the other way round.
        if (j.__status >= 400 && self.cache.get(key) === pr) self.cache.delete(key);
        if (j.__status === 401 || j.__status === 403) self.forget();
        return j;
      }, function (e) { if (self.cache.get(key) === pr) self.cache.delete(key); throw e; });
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
    if (this.routing === 'path' || (this.headless && this.host.getAttribute('route-base'))) return this.routeBase + encPath(path) + a;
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
      var base = this.routeBase;
      if (location.pathname + '/' === base) return { path: '', anchor: decPath(location.hash.slice(1)) };
      if (location.pathname.indexOf(base) !== 0) return null;
      return { path: decPath(location.pathname.slice(base.length)), anchor: decPath(location.hash.slice(1)) };
    }
    return null;
  };
  Controller.prototype.start = function () {
    var self = this;
    if (this.routing !== 'none') {
      this.onHistory = function () {
        var r = self.fromLocation();
        // No route in the address: the vault's home, except where the address is not the vault's at all
        // (another page of the app, or one of the host's own anchors).
        if (!r) { if (self.routing === 'path' || (self.routing === 'hash' && location.hash.length > 1)) return; r = { path: self.homePath(), anchor: self.routing === 'query' ? decPath(location.hash.slice(1)) : '' }; }
        if (r.path === self.path || r.path === self.asked) { if (r.anchor) self.scrollTo(r.anchor); return; }
        self.go(r.path, { anchor: r.anchor, fromHistory: true });
      };
      window.addEventListener(this.routing === 'hash' ? 'hashchange' : 'popstate', this.onHistory);
    }
    // Asked for at the same time as the index, so the page does not wait for one and then the other.
    var at = this.fromLocation();
    this.prefetch(at ? at.path : this.homePath());
    // The page does not depend on the index: without it there is no tree, but the text is there.
    var begin = function () {
      if (self.disposed) return;
      var r = self.fromLocation();
      self.go(r ? r.path : self.homePath(), { anchor: r && r.anchor, replace: true, initial: true, route: r });
    };
    this.loadSite().then(begin, function (e) {
      if (self.disposed) return;
      if (e.denied) { self.error = e; self.emit('error'); } else begin();
    });
  };
  // The element left the page (another route of the app): no more listening, and no late answer may change
  // the address, the title or anything else.
  Controller.prototype.dispose = function () {
    this.disposed = true; this.seq++;
    if (this.onHistory) { window.removeEventListener('hashchange', this.onHistory); window.removeEventListener('popstate', this.onHistory); }
    this.parts.clear();
  };
  Controller.prototype.homePath = function () { var h = this.host.getAttribute('home'); return h == null ? '' : h; };

  Controller.prototype.go = function (path, opts) {
    opts = opts || {};
    if (this.disposed) return Promise.resolve();
    var self = this, my = ++this.seq;
    path = path == null ? '' : String(path);
    this.asked = path;
    // The index failed to load earlier: try once more, then let the parts that were waiting catch up.
    if (!this.site && !this.sitePromise) this.loadSite().then(function () { if (self.page) self.parts.forEach(function (p) { if (p !== self.host) p.update('page', self, {}); }); }, function () {});
    this.loading = true; this.emit('loading');
    return this.getPage(path).then(function (page) {
      if (my !== self.seq) return;
      self.loading = false;
      if (page.error) { self.error = failed(page); self.page = null; self.path = path; self.emit('error'); return; }
      self.error = null;
      if (page.path !== path) self.cache.set(page.path, Promise.resolve(page));   // a bare name resolved to the canonical path
      self.page = page; self.path = page.path;
      // Opening the page leaves its address alone (a campaign's ?utm, an anchor, a sign-in answer after "#"),
      // except to spell the address of a note in full.
      if (!opts.fromHistory && self.routing !== 'none' && !(opts.initial && (!opts.route || opts.route.path === page.path))) {
        var url = self.href(page.path, opts.anchor);
        if (opts.initial && self.routing === 'path') url = self.href(page.path) + location.search + (opts.anchor ? '#' + opts.anchor : '');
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
    if (what === 'tree') this.host.dispatchEvent(new CustomEvent('websidian:tree', { bubbles: true, detail: { site: this.site } }));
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
    var plain = decPath(rest);
    if (this.known && this.known[plain]) return { path: plain, anchor: decPath(u.hash.slice(1)) };   // a note called "Node.js" or in a folder "_Internal"
    if (/^_(edit|api|ask|embed|search|graph|explore|drawing|snippets)([\/.]|$)/i.test(rest) || /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico|pdf|mp4|webm|mov|mp3|ogg|wav|m4a|zip|csv|txt|json|canvas|excalidraw)$/i.test(rest)) return null;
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
    if (node.path && path.indexOf(node.path) === 0) return true;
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
      // The address comes from the note: only a page of this vault may be framed.
      var at = null; try { at = new URL(v.getAttribute('data-page'), ctrl.src); } catch (e) {}
      if (!at || at.href.indexOf(ctrl.src) !== 0 || !/^https?:$/.test(at.protocol)) { v.removeAttribute('data-page'); return; }
      var f = document.createElement('iframe');
      f.className = 'wsd-drawing-frame'; f.loading = 'lazy'; f.title = v.getAttribute('data-title') || 'Drawing';
      f.src = at.origin + at.pathname + '?embed=1';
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
        if (r && ctrl.headless) n.setAttribute('href', ctrl.href(r.path, r.anchor));
        else if (r && opts.route) { n.setAttribute('href', ctrl.href(r.path, r.anchor)); n.setAttribute('data-wsd-path', r.path); if (r.anchor) n.setAttribute('data-wsd-anchor', r.anchor); }
        else { n.setAttribute('href', abs); if (r || /^https?:/i.test(h)) { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener'); } }
      }
    });
    frag.querySelectorAll('img').forEach(function (i) { if (!i.hasAttribute('loading')) i.setAttribute('loading', 'lazy'); });
    return frag;
  }

  // Clicks and hovers inside anything that renders vault links.
  function wireLinks(current, root) {
    root.addEventListener('click', function (ev) {
      var ctrl = current(); if (!ctrl || ctrl.disposed) return;
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      var a = ev.target.closest && ev.target.closest('a[data-wsd-path], a[data-wsd-anchor]');
      if (!a || !root.contains(a)) return;
      if (a.target === '_blank' || ctrl.headless) return;   // headless: the parts' links are ordinary links to the host's pages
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
      clearTimeout(timer); var ctrl = current(); if (!ctrl || ctrl.disposed || ctrl.headless) return;
      timer = setTimeout(function () { ctrl.prefetch(a.getAttribute('data-wsd-path')); }, 80);
    });
  }

  // ---------------------------------------------------------------- base class for the parts
  var PARTS = new Set();   // every part and note on the page: they follow vaults that come and go
  function vaultsChanged() { PARTS.forEach(function (p) { p.attach(); }); }
  // Looks in the element's own tree first, so a whole set works inside a shadow root.
  function vaultFor(part) {
    var id = part.getAttribute('for'), root = part.getRootNode();
    var find = function (r) { return !r.querySelector ? null : id ? (r.getElementById ? r.getElementById(id) : null) : r.querySelector('websidian-vault'); };
    return (!id && part.closest('websidian-vault')) || find(root) || (root !== document ? find(document) : null);
  }
  // Frameworks rewrite the class attribute; the kit's styles hang on its own classes.
  function keepClasses(node, names) { names.forEach(function (n) { if (!node.classList.contains(n)) node.classList.add(n); }); }
  // Runs `gone` only if the element is still out of the page afterwards: moving it is not removing it.
  function whenGone(node, gone) { Promise.resolve().then(function () { if (!node.isConnected) gone(); }); }
  function controllerFor(part) {
    var host = vaultFor(part);
    if (!host || host.tagName !== 'WEBSIDIAN-VAULT') return null;
    return host.ctrl || null;
  }
  // Drawing a part again replaces the link or button that has the focus, and somebody who uses the keyboard
  // would start again at the top of the page. So its successor gets the focus.
  function keepFocus(part, draw) {
    var root = part.getRootNode(), had = root.activeElement;
    if (!had || had === part || !part.contains(had)) return draw();
    var folder = had.tagName === 'SUMMARY' && had.parentNode.getAttribute('data-wsd-folder'), path = had.getAttribute('data-wsd-path');
    var same = function (e) {
      return e.tagName === had.tagName && (had.tagName === 'SUMMARY' ? e.parentNode.getAttribute('data-wsd-folder') === folder : e.getAttribute('data-wsd-path') === path);
    };
    var list = function () { return Array.prototype.filter.call(part.querySelectorAll(had.tagName), same); };
    var nth = list().indexOf(had), done = draw();
    var now = root.activeElement;
    if (part.contains(had) || (now && now !== document.body && now !== part)) return done;   // still there, or the focus went elsewhere on purpose
    var next = list()[nth] || list()[0];
    if (next) next.focus({ preventScroll: true });
    return done;
  }
  function defineVaultPart(name, render) {
    if (customElements.get(name)) return;
    customElements.define(name, class extends HTMLElement {
      // A host can change what a part shows at any time (the folder of a card grid, the root of a tree…).
      static get observedAttributes() { return ['root', 'folder', 'show', 'limit', 'sort', 'mode', 'name', 'levels', 'sequence', 'labels', 'heading', 'fallback', 'depth', 'open-depth', 'where', 'as',
        'class', 'for', 'separator', 'home-label', 'no-current', 'no-home', 'min', 'follow', 'inherit', 'empty', 'captions', 'numbered', 'counts', 'unit', 'label', 'done-label']; }
      attributeChangedCallback(attr, before, now) {
        if (before === now || !this.isConnected) return;
        if (attr === 'class') { keepClasses(this, ['wsd', 'wsd-part']); return; }
        if (attr === 'for') { this.attach(); return; }
        var c = this.ctrl; if (!c) return;
        if (name === 'websidian-cards') this.innerHTML = '';
        if (c.site) this.update('site', c, {});
        if (c.page) this.update('page', c, {});
      }
      connectedCallback() {
        this.classList.add('wsd', 'wsd-part');
        themeFor(this);
        syncInk(this);
        var self = this;
        if (!this.wired) { this.wired = true; wireLinks(function () { return self.ctrl; }, this); }
        PARTS.add(this);
        this.attach();   // again whenever a vault appears or goes
      }
      attach() {
        var c = controllerFor(this);
        if (c === this.ctrl && !(c && c.disposed)) return;
        if (this.ctrl) this.ctrl.parts.delete(this);
        this.ctrl = c || null; this.shown = null;
        if (!c) return;
        c.parts.add(this);
        if (name === 'websidian-cards' && this.hasAttribute('data-wsd-live')) this.innerHTML = '';
        if (c.site) this.update('site', c, {});
        if (c.page) this.update('page', c, {});
      }
      disconnectedCallback() {
        PARTS.delete(this);
        if (this.ctrl) this.ctrl.parts.delete(this);
        this.ctrl = null;
        if (this.io) { this.io.disconnect(); this.io = null; }
      }
      // Empty, without losing the host's <template> or the search box.
      clear() {
        this.shown = null;
        if (name === 'websidian-search') { var i = this.querySelector('input'), r = this.querySelector('.wsd-results'); if (i) i.value = ''; if (r) { r.innerHTML = ''; r.hidden = true; } return; }
        Array.prototype.slice.call(this.childNodes).forEach(function (n) { if (n.nodeName !== 'TEMPLATE') n.remove(); });
      }
      // "tree": more of the tree has arrived. The parts show it as they show the site.
      update(what, ctrl, opts) { var self = this; keepFocus(this, function () { render.call(self, what === 'tree' ? 'site' : what, ctrl, opts || {}); }); }
    });
  }

  // ---------------------------------------------------------------- <websidian-vault>
  if (!customElements.get('websidian-vault')) customElements.define('websidian-vault', class extends HTMLElement {
    static get observedAttributes() { return ['src', 'home', 'routing', 'route-base', 'param', 'headless', 'credentials', 'layout', 'progress-key', 'hide-title', 'hide-section', 'theme', 'class']; }
    attributeChangedCallback(attr, before, now) {
      if (before === now || !this.ctrl) return;
      if (attr === 'class') { keepClasses(this, ['wsd', 'wsd-vault']); return; }
      if (attr === 'theme') { if (!this.ctrl.headless) setTheme(now || 'inherit', this); return; }
      if (attr === 'hide-title' || attr === 'hide-section') { if (this.ctrl.page) this.update('page', this.ctrl, { initial: true }); return; }
      // Another vault, company or page: start again, once for all the attributes a framework changes together.
      var self = this;
      if (this.restarting) return;
      this.restarting = true;
      Promise.resolve().then(function () { self.restarting = false; if (self.ctrl && self.isConnected) self.restart(); });
    }
    connectedCallback() {
      var self = this;
      if (this.ctrl) return;
      // Loaded without `defer`, the script meets the element before its content is there.
      if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', function () { if (self.isConnected) self.connectedCallback(); }, { once: true }); return; }
      this.begin();
      vaultsChanged();
    }
    disconnectedCallback() {
      var self = this;
      whenGone(this, function () { if (!self.ctrl) return; self.ctrl.dispose(); self.ctrl = null; vaultsChanged(); });
    }
    restart() {
      var old = this.ctrl, mine = [];
      if (old) { PARTS.forEach(function (p) { if (p.ctrl === old || p.owner === old) mine.push(p); }); old.dispose(); }
      this.ctrl = null;
      this.innerHTML = '';
      this.classList.remove('wsd-layout-full');
      this.begin();
      mine.forEach(function (p) { p.clear(); });   // nothing of the previous page stays; parts of other vaults are left alone
      vaultsChanged();
    }
    begin() {
      var self = this;
      this.classList.add('wsd', 'wsd-vault');
      if (this.hasAttribute('theme') && !attrBool(this, 'headless')) this.setAttribute('data-wsd-theme', this.getAttribute('theme') || 'inherit');
      themeFor(this);
      syncInk(this);
      var ctrl = this.ctrl = new Controller(this);
      ctrl.parts.add(this);
      // Server-side rendered (integrations/ssr): the page is already here for search engines and first paint.
      // Keep showing it and take its data, so the first page needs no request of its own.
      var ssrDoc = this.querySelector('article[data-wsd-ssr]'), ssrData = this.querySelector('script[type="application/json"][data-wsd-page]');
      if (ssrData) {
        try {
          var seeded = JSON.parse(ssrData.textContent);
          var status = Number(ssrData.getAttribute('data-wsd-status') || 200);
          if (seeded.error) seeded.__status = status;
          var seed = Promise.resolve(seeded);
          ctrl.cache.set(ssrData.getAttribute('data-wsd-key') || '', seed);
          if (seeded.path != null) ctrl.cache.set(seeded.path, seed);
        } catch (e) {}
        ssrData.remove();
      }
      var layout = this.getAttribute('layout');
      if (layout === 'full') {
        this.classList.add('wsd-layout-full');
        this.innerHTML = '<div class="wsd-grid">'
          + '<aside class="wsd-col-nav"><button type="button" class="wsd-nav-toggle" aria-expanded="false">☰ Contents</button><div class="wsd-col-nav-inner"><websidian-search></websidian-search><websidian-nav></websidian-nav></div></aside>'
          + '<div class="wsd-col-main"><websidian-breadcrumbs></websidian-breadcrumbs><div class="wsd-slot-doc"></div><websidian-pager></websidian-pager><websidian-backlinks></websidian-backlinks></div>'
          + '<aside class="wsd-col-toc"><websidian-toc></websidian-toc></aside></div>';
        var btn = this.querySelector('.wsd-nav-toggle'), col = this.querySelector('.wsd-col-nav');
        btn.addEventListener('click', function () { var open = col.classList.toggle('is-open'); btn.setAttribute('aria-expanded', String(open)); });
        if (!this.closesMenu) { this.closesMenu = true; this.addEventListener('websidian:navigate', function () { var c = self.querySelector('.wsd-col-nav'), b = self.querySelector('.wsd-nav-toggle'); if (c) c.classList.remove('is-open'); if (b) b.setAttribute('aria-expanded', 'false'); }); }
      }
      this.docSlot = this.querySelector('.wsd-slot-doc') || this;
      if (this.docSlot === this) this.innerHTML = '';
      this.doc = ssrDoc || el('article', 'wsd-doc markdown-body');
      if (!ssrDoc) this.doc.innerHTML = '<div class="wsd-skeleton"><i></i><i></i><i></i><i></i></div>';
      this.docSlot.appendChild(this.doc);
      // Screen readers hear the new page's title, not the whole page.
      this.live = el('div', 'wsd-live'); this.live.setAttribute('role', 'status'); this.docSlot.appendChild(this.live);
      if (ctrl.headless) this.doc.hidden = true;
      wireLinks(function () { return self.ctrl; }, this.doc);
      ctrl.start();
    }
    update(what, ctrl, opts) {
      if (what === 'tree') return;
      if (what === 'loading') { this.setAttribute('aria-busy', 'true'); this.classList.add('is-loading'); return; }
      this.removeAttribute('aria-busy'); this.classList.remove('is-loading');
      if (what === 'site') {
        if (ctrl.site.brand && ctrl.site.brand.color && !this.style.getPropertyValue('--wsd-accent') && !attrBool(this, 'ignore-brand')) this.style.setProperty('--wsd-brand', ctrl.site.brand.color);
        this.dispatchEvent(new CustomEvent('websidian:ready', { bubbles: true, detail: { site: ctrl.site } }));
        return;
      }
      if (ctrl.headless) return;
      if (what === 'error') {
        // Websidian cannot be reached: what the host's server already put here is still right. A page that is
        // gone or refused is not kept.
        if (this.doc.hasAttribute('data-wsd-ssr') && ctrl.error && !ctrl.error.denied && ctrl.error.status !== 404) return;
        if (ctrl.error && ctrl.error.denied) ctrl.parts.forEach(function (p) { if (p.clear) p.clear(); });
        this.doc.removeAttribute('data-wsd-ssr');
        var home = ctrl.href(ctrl.homePath());
        this.doc.innerHTML = '<div class="wsd-error"><strong>' + (ctrl.error && ctrl.error.status === 404 ? 'Page not found' : ctrl.error && ctrl.error.denied ? 'Please sign in' : 'Could not load this page') + '</strong><p>' + esc(ctrl.error ? ctrl.error.message : '') + '</p><p><a href="' + esc(home) + '" data-wsd-path="' + esc(ctrl.homePath()) + '">Back to the start</a></p></div>';
        return;
      }
      if (what !== 'page') return;
      var page = ctrl.page;
      var body = buildBody(ctrl, page, { route: true });
      var doc = this.doc;
      doc.innerHTML = '';
      doc.removeAttribute('data-wsd-ssr');
      doc.setAttribute('data-path', page.path); doc.setAttribute('data-kind', page.kind);
      if (page.dir === 'rtl') doc.setAttribute('dir', 'rtl'); else doc.removeAttribute('dir');
      if (page.lang) doc.setAttribute('lang', page.lang); else doc.removeAttribute('lang');
      var hide = attrBool(this, 'hide-title');
      if (!page.hasH1 && !hide) doc.appendChild(el('h1', '', esc(page.title)));
      doc.appendChild(body);
      if (hide) { var h1 = doc.querySelector('h1'); if (h1 && h1 === doc.firstElementChild) h1.remove(); }
      if (page.section && page.kind === 'note' && !attrBool(this, 'hide-section')) doc.appendChild(sectionList(ctrl, page.section.items));
      enhance(ctrl, doc);
      if (!opts.initial && this.live) this.live.textContent = page.title;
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
    var root = ctrl.folder(this.getAttribute('root') || '');
    if (root === undefined || (attrBool(this, 'numbered') && !ctrl.all())) return;   // on its way
    root = root || ctrl.site.tree;
    var partial = ctrl.site.partial;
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
    // Re-rendering the tree would close folders the reader opened, or open ones they closed: remember both.
    var was = {};
    this.querySelectorAll('details[data-wsd-folder]').forEach(function (d) { was[d.getAttribute('data-wsd-folder')] = d.open; });
    var moved = this.lastPath !== cur; this.lastPath = cur;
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
        // `open-depth` in a large vault: only where that opens a few folders, not hundreds.
        var auto = contains || (depth < open && (!partial || node.folders.length <= 20));
        var isOpen = was[f.path] === undefined || (moved && contains) ? auto : was[f.path];
        var inside = !partial || ctrl.folders[f.path] ? html(ctrl.folders && ctrl.folders[f.path] || f, depth + 1) : f.count ? '<span class="wsd-nav-wait">…</span>' : '';
        if (isOpen && partial) ctrl.folder(f.path);
        out += '<details class="wsd-nav-folder" data-wsd-folder="' + esc(f.path) + '"' + (isOpen ? ' open' : '') + '><summary>' + label
          + (attrBool(self, 'counts') ? '<span class="wsd-count">' + f.count + '</span>' : '') + '</summary><div class="wsd-nav-children">' + inside + '</div></details>';
      });
      node.notes.forEach(function (n) { out += noteLink(n); });
      return out;
    };
    // The home note leads the tree (it is where a reader starts), unless the host says no-home.
    var homeNote = root === ctrl.site.tree && !attrBool(this, 'no-home') ? root.notes.filter(function (n) { return n.path === ''; })[0] : null;
    var title = this.getAttribute('heading');
    if (!this.opens) {
      this.opens = true;
      // "toggle" does not bubble, so it is caught on the way down.
      this.addEventListener('toggle', function (ev) { var p = ev.target.getAttribute && ev.target.getAttribute('data-wsd-folder'); if (p && ev.target.open && self.ctrl && self.ctrl.site && self.ctrl.site.partial) self.ctrl.folder(p); }, true);
    }
    this.innerHTML = (title ? '<div class="wsd-part-title">' + esc(title) + '</div>' : '') + '<nav class="wsd-nav" aria-label="' + esc(title || 'Contents') + '">' + (homeNote ? link(homeNote.title, '', 'wsd-nav-note', 'home') : '') + html(root, 0) + '</nav>';
    var curEl = this.querySelector('.is-current');
    if (curEl && what === 'page') {
      // Bring the current note into view inside a scrolling column, without moving the host page.
      var box = this.closest('[data-wsd-scroll]') || this;
      if (box.scrollHeight > box.clientHeight) box.scrollTop += curEl.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
    }
  });
  function firstNote(node) {
    if (node.first !== undefined) return node.first;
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
    var tree = this.getAttribute('sequence') === 'tree';
    if (!ctrl.page || (what !== 'page' && !(what === 'site' && tree))) return;
    var prev = ctrl.page.prev, next = ctrl.page.next;
    if (tree && ctrl.all() && ctrl.order) {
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
    if (!follow && what === 'page' && this.innerHTML && !isRelative(this.getAttribute('folder'))) return;
    var folderPath = this.getAttribute('folder') || '';
    // A folder's own page (generated, or its folder note) shows what is in that folder; a note shows its siblings.
    if (follow && ctrl.page) folderPath = ctrl.page.kind === 'section' || ctrl.page.section ? ctrl.page.path : (ctrl.page.crumbs && ctrl.page.crumbs.length ? ctrl.page.crumbs[ctrl.page.crumbs.length - 1].path : '');
    var relative = !follow && isRelative(folderPath);
    if (relative) {
      folderPath = resolvePath(ctrl, folderPath);
      if (folderPath === null) return;
    }
    var node = ctrl.folder(folderPath);
    if (node === undefined) return;   // on its way
    node = node || (relative ? { folders: [], notes: [] } : ctrl.site.tree);
    if (relative) this.hidden = !node.folders.length && !node.notes.length;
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
      if (track && it.folder && ctrl.all()) {
        var all = flatten(it.node).filter(function (o) { return !o.folder; }), done = all.filter(function (o) { return ctrl.isDone(o.path); }).length;
        meta.push(done + '/' + all.length + ' done');
      } else if (track && ctrl.isDone(it.path)) meta.push('✓ done');
      var cover = d.cover || d.image || d.banner;
      return '<a class="wsd-card' + (it.folder ? ' is-folder' : '') + (it.path === ctrl.path ? ' is-current' : '') + '" href="' + esc(ctrl.href(it.path)) + '" data-wsd-path="' + esc(it.path) + '">'
        + (cover ? '<img class="wsd-card-cover" src="' + esc(new URL(cover, ctrl.src).href) + '" alt="" loading="lazy">' : '')
        + (d.icon ? '<span class="wsd-card-icon">' + esc(d.icon) + '</span>' : '')
        + '<span class="wsd-card-title" dir="auto">' + esc(it.title) + '</span>'
        + (desc(d) ? '<span class="wsd-card-desc" dir="auto">' + esc(desc(d)) + '</span>' : '')
        + (meta.length ? '<span class="wsd-card-meta">' + meta.join(' · ') + '</span>' : '') + '</a>';
    }).join('') + '</div>';
    this.setAttribute('data-wsd-live', '');
    // Set from the script, not in the HTML: a strict Content-Security-Policy refuses style attributes.
    this.querySelectorAll('.wsd-card').forEach(function (c, i) { c.style.setProperty('--i', i); });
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
        var f = trail[k].path === '' ? null : ctrl.folder(trail[k].path);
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
    } else if (as === 'link') {
      // A phone number, an e-mail address or a web address as a link.
      var t = String(v), href = /^https?:\/\//i.test(t) ? t : /^[^\s@]+@[^\s@]+$/.test(t) ? 'mailto:' + t : /^\+?[\d\s().-]{5,}$/.test(t) ? 'tel:' + t.replace(/[^\d+]/g, '') : '';
      this.innerHTML = href ? '<a href="' + esc(href) + '"' + (/^http/i.test(href) ? ' target="_blank" rel="noopener"' : '') + '><bdi>' + esc(t.replace(/^https?:\/\//i, '').replace(/\/$/, '')) + '</bdi></a>' : esc(t);
    } else this.textContent = Array.isArray(v) ? v.join(', ') : String(v);
  });

  // ---------------------------------------------------------------- <websidian-list>
  // A folder's notes through the host's own markup: <websidian-list folder="./Projects/" sort="-year">
  //   <template><article><h3>{title}</h3><p data-wsd-if="client">{client}</p></article></template></websidian-list>
  function listItems(ctrl, part, folderPath) {
    var node = ctrl.folder(folderPath); if (!node) return node === undefined ? null : [];
    var show = part.getAttribute('show') || 'notes', items = [];
    if (show !== 'notes') node.folders.forEach(function (f) { items.push({ kind: 'folder', title: f.title, path: f.path, count: f.count, data: f.data || {} }); });
    if (show !== 'folders') node.notes.forEach(function (n) { if (n.kind === 'note' && n.path !== '') items.push({ kind: 'note', title: n.title, path: n.path, data: n.data || {} }); });
    return pickItems(items, { sort: part.getAttribute('sort'), where: part.getAttribute('where'), limit: part.getAttribute('limit') });
  }
  // Same in integrations/ssr/websidian-ssr.cjs.
  function pickItems(items, o) {
    var get = function (it, k) { var v = k === 'title' ? it.title : (it.data || {})[k]; return v == null ? '' : v; };
    var w = /^([\w-]+)\s*=\s*(.*)$/.exec(o.where || '');
    if (w) items = items.filter(function (it) { return [].concat(get(it, w[1])).map(String).indexOf(w[2].trim()) >= 0; });
    var desc = (o.sort || '').charAt(0) === '-', key = (o.sort || '').replace(/^-/, '');
    if (key) items = items.slice().sort(function (a, b) { var c = String(get(a, key)).localeCompare(String(get(b, key)), undefined, { numeric: true }); return desc ? -c : c; });
    return Number(o.limit) ? items.slice(0, Number(o.limit)) : items;
  }
  // React and other frameworks put a <template>'s content in as ordinary children.
  function templateHtml(t) { return t.innerHTML || Array.prototype.map.call(t.childNodes, function (n) { return n.nodeType === 1 ? n.outerHTML : esc(n.textContent); }).join(''); }
  function showOutput(part, cls, html) {
    var out = part.querySelector(':scope > .' + cls);
    if (!out) { out = el('div', cls); part.appendChild(out); }
    var empty = part.getAttribute('empty');
    part.hidden = !html && !empty;
    out.innerHTML = '';
    if (html) out.appendChild(sanitize(html, true)); else if (empty) out.appendChild(el('p', 'wsd-empty', esc(empty)));
  }
  defineVaultPart('websidian-list', function (what, ctrl) {
    if (!ctrl.site || (what !== 'site' && what !== 'page')) return;
    var folder = resolvePath(ctrl, this.getAttribute('folder') || '');
    if (folder === null) return;
    var t = this.querySelector(':scope > template');
    var tpl = t ? templateHtml(t) : '<p><a href="{url}">{title}</a></p>';
    var items = listItems(ctrl, this, folder);
    if (!items) return;   // on its way; what the host's server put here stays until then
    showOutput(this, 'wsd-list', items.map(function (it) {
      var v = {}; Object.keys(it.data).forEach(function (k) { var x = it.data[k]; v[k] = URL_KEYS[k] && typeof x === 'string' && /^\/(?!\/)/.test(x) ? new URL(x, ctrl.src).href : x; });
      v.title = it.title; v.path = it.path; v.kind = it.kind; v.count = it.count; v.url = ctrl.href(it.path);
      return fillTemplate(tpl, v);
    }).join(''));
  });

  // ---------------------------------------------------------------- <websidian-files>
  // The files copied into one folder: photos and videos as a gallery, everything else as downloads.
  // Needs "files": true in the site's embed settings. Same markup in integrations/ssr/websidian-ssr.cjs.
  function filesHtml(items, o, abs) {
    var show = o.show || 'all';
    if (show !== 'all') items = items.filter(function (f) { return show === 'media' ? f.kind === 'image' || f.kind === 'video' : f.kind !== 'image' && f.kind !== 'video'; });
    if (Number(o.limit)) items = items.slice(0, Number(o.limit));
    var media = items.filter(function (f) { return f.kind === 'image' || f.kind === 'video'; }), docs = items.filter(function (f) { return f.kind !== 'image' && f.kind !== 'video'; });
    var cap = function (f) { return o.captions ? '<figcaption dir="auto">' + esc(f.title) + '</figcaption>' : ''; };
    return (media.length ? '<div class="wsd-gallery">' + media.map(function (f) {
      var u = esc(abs(f.url));
      return '<figure>' + (f.kind === 'image' ? '<a href="' + u + '" target="_blank" rel="noopener"><img src="' + u + '" alt="' + esc(f.title) + '" loading="lazy"></a>' : '<video src="' + u + '" controls preload="metadata"></video>') + cap(f) + '</figure>';
    }).join('') + '</div>' : '') + (docs.length ? '<ul class="wsd-downloads">' + docs.map(function (f) {
      return '<li><a href="' + esc(abs(f.url)) + '" target="_blank" rel="noopener" dir="auto">' + esc(f.title) + '</a><span>' + esc(f.ext.toUpperCase()) + ' · ' + sizeText(f.size) + '</span></li>';
    }).join('') + '</ul>' : '');
  }
  defineVaultPart('websidian-files', function (what, ctrl) {
    if (what !== 'site' && what !== 'page') return;
    var self = this, folder = resolvePath(ctrl, this.getAttribute('folder') || '');
    if (folder === null) return;
    var opts = { show: this.getAttribute('show'), limit: this.getAttribute('limit'), captions: attrBool(this, 'captions') };
    var key = JSON.stringify([ctrl.src, folder, opts]);
    if (this.shown && key === String(this.shown)) return;
    key = this.shown = new String(key);   // an object, so a late answer to an earlier, equal request does not count
    var done = function (items) { if (self.shown === key) showOutput(self, 'wsd-files', filesHtml(items, opts, function (u) { return new URL(u, ctrl.src).href; })); };
    ctrl.fetchJson(ctrl.api('_embed/files?folder=' + encodeURIComponent(folder))).then(function (j) {
      if (j.__status < 400 || j.__status === 404 || j.__status === 401 || j.__status === 403) done(j.items || []);
      else if (self.shown === key) self.shown = null;   // Websidian is down: keep what is shown, and try again on the next page
    }, function () { if (self.shown === key) self.shown = null; });
  });


  // ---------------------------------------------------------------- progress (training material)
  defineVaultPart('websidian-progress', function (what, ctrl) {
    if (!ctrl.site || (what !== 'site' && what !== 'page' && what !== 'progress') || !ctrl.all()) return;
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
      this.innerHTML = '<div class="wsd-bar" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><i></i></div><div class="wsd-bar-label">' + done + ' of ' + all.length + ' ' + esc(unit) + ' complete</div>';
    }
  });
  defineVaultPart('websidian-complete', function (what, ctrl) {
    if (what !== 'page' && what !== 'progress') return;
    var self = this, p = ctrl.path;
    if (p == null) return;
    var done = ctrl.isDone(p);
    if (attrBool(this, 'advance')) ctrl.all();   // to know which lesson is next
    this.innerHTML = '<button type="button" class="wsd-complete' + (done ? ' is-done' : '') + '" aria-pressed="' + done + '">' + (done ? '✓ ' + esc(this.getAttribute('done-label') || 'Completed') : esc(this.getAttribute('label') || 'Mark as complete')) + '</button>';
    this.firstChild.addEventListener('click', function () {
      var now = !ctrl.isDone(p);
      ctrl.setDone(p, now);
      if (now && attrBool(self, 'advance') && ctrl.order) {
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
      ctrl = self.ctrl; if (!ctrl) return;
      fetch(ctrl.api('_search?q=' + encodeURIComponent(q) + '&limit=' + (self.getAttribute('limit') || 12)), { credentials: ctrl.credentials }).then(function (r) { return r.ok ? r.json() : r.status; }).then(function (hits) {
        if (input.value.trim() !== q || self.ctrl !== ctrl) return;
        if (typeof hits === 'number') { box.hidden = false; box.innerHTML = '<div class="wsd-r-empty">' + (hits === 429 ? 'Search is busy. Try again in a minute.' : hits === 401 || hits === 403 ? 'Please sign in to search.' : 'Search is not available right now.') + '</div>'; return; }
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
    this.closeResults = close;
  });
  // One pair of listeners for the page, however often search boxes come and go.
  document.addEventListener('click', function (e) {
    PARTS.forEach(function (p) { if (p.closeResults && e.composedPath().indexOf(p) < 0) p.closeResults(); });
  });
  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || typeof e.key !== 'string') return;
    var at = e.composedPath()[0] || e.target;   // the real field, also inside a web component
    var typing = /^(input|textarea|select)$/i.test(at.tagName || '') || at.isContentEditable;
    if (!((e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'))) return;
    // Only the first search on the page answers the hotkey.
    var first = document.querySelector('websidian-search'), box = first && !attrBool(first, 'no-hotkey') && first.querySelector('input');
    if (box) { e.preventDefault(); box.focus(); box.select(); }
  });

  // ---------------------------------------------------------------- <websidian-note> (standalone)
  // One note, or one section of it, anywhere on a page: <websidian-note src="…/site/" path="Glossary" section="Caching">.
  // Links open the public site, or route a vault on the same page when for="id" is set.
  if (!customElements.get('websidian-note')) customElements.define('websidian-note', class extends HTMLElement {
    static get observedAttributes() { return ['path', 'section', 'src', 'for', 'optional', 'hide-title', 'shallow', 'class']; }
    connectedCallback() { this.classList.add('wsd', 'wsd-note'); themeFor(this); syncInk(this); PARTS.add(this); this.load(); }
    disconnectedCallback() { PARTS.delete(this); if (this.watching) { this.watching.parts.delete(this); this.watching = null; } }
    attributeChangedCallback(attr, before, now) {
      if (before === now || !this.isConnected) return;
      if (attr === 'class') { keepClasses(this, ['wsd', 'wsd-note']); return; }
      this.shown = null;
      if (this.done || this.watching) this.load();
    }
    // A vault came or went: load again if this note belongs to it.
    attach() {
      if (!this.getAttribute('for') && !isRelative(this.getAttribute('path') || '')) return;
      var v = vaultFor(this), c = (v && v.ctrl) || null;
      if (c === (this.owner || null)) return;
      if (this.watching) { this.watching.parts.delete(this); this.watching = null; }
      this.shown = null;
      if (c) this.load();
    }
    clear() { this.shown = null; this.innerHTML = ''; }
    // A relative path ("./Services") follows the page the vault shows.
    update(what) { if (what === 'page') this.load(); }
    load() {
      var self = this;
      var raw = this.getAttribute('path') || '', relative = isRelative(raw);
      var id = this.getAttribute('for');
      var target = id || relative ? vaultFor(this) : null;
      var routed = target && target.ctrl;
      this.owner = routed || null;
      if (relative) {
        if (!routed) return;   // attach() loads it when the vault is there
        if (this.watching !== routed) { this.watching = routed; routed.parts.add(this); }
        if (!routed.page) return;
      }
      var ctrl = routed || new Controller(this);
      if (!routed) ctrl.routing = 'none';
      var path = resolvePath(ctrl, raw), section = this.getAttribute('section');
      var key = JSON.stringify([ctrl.src, path, section]);
      if (relative && this.shown && key === String(this.shown)) return;
      key = this.shown = new String(key);   // an object: a late answer to an earlier, equal request does not count
      this.done = true;
      // Rendered by the host's server: leave it in place until the live copy is ready.
      if (!this.querySelector('[data-wsd-ssr]')) this.innerHTML = '<div class="wsd-skeleton"><i></i><i></i></div>';
      var optional = attrBool(this, 'optional');
      var strip = function (p) { return String(p).replace(/\/$/, '').replace(/\.md$/i, ''); };
      ctrl.getPage(path).then(function (page) {
        if (self.shown !== key) return;
        // Relative to this page's folder means exactly there: never a note of the same name somewhere else.
        if (!page.error && relative && strip(page.path) !== strip(path)) page = { error: 'No page at “' + path + '”.' };
        // Websidian is down: what the host's server put here stays.
        if (page.error && page.__status >= 500 && self.querySelector('[data-wsd-ssr]')) { self.shown = null; return; }
        self.hidden = !!(page.error && optional);
        if (page.error) { if (optional) self.innerHTML = ''; else self.innerHTML = '<div class="wsd-error">' + esc(page.error) + '</div>'; return; }
        var doc = el('div', 'wsd-doc markdown-body');
        if (page.dir === 'rtl') doc.setAttribute('dir', 'rtl');
        doc.appendChild(buildBody(ctrl, page, { route: !!routed }));
        if (section) {
          var s = slug(section), h = null;
          doc.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(function (x) { if (!h && (x.id === section || x.id === s || x.textContent.trim().toLowerCase() === section.toLowerCase())) h = x; });
          if (h) {
            var lvl = Number(h.tagName[1]), keep = el('div', 'wsd-doc markdown-body'); keep.setAttribute('dir', doc.getAttribute('dir') || 'auto');
            if (!attrBool(self, 'hide-title')) keep.appendChild(h.cloneNode(true));
            var shallow = attrBool(self, 'shallow');   // stop at the next heading of any level, not only the next sibling section
            for (var n = h.nextElementSibling; n && !(/^H[1-6]$/.test(n.tagName) && (shallow || Number(n.tagName[1]) <= lvl)); n = n.nextElementSibling) keep.appendChild(n.cloneNode(true));
            doc = keep;
          } else if (optional) { self.hidden = true; self.innerHTML = ''; return; }
        } else if (attrBool(self, 'hide-title')) { var h1 = doc.querySelector('h1'); if (h1 && h1 === doc.firstElementChild) h1.remove(); }
        self.innerHTML = ''; self.appendChild(doc);
        if (routed) wireLinks(function () { return self.owner; }, doc);
        enhance(ctrl, doc);
        self.dispatchEvent(new CustomEvent('websidian:load', { bubbles: true, detail: { path: page.path, title: page.title, data: page.data } }));
      }, function (e) {
        if (self.shown !== key) return;
        self.shown = null;
        if (!self.querySelector('[data-wsd-ssr]')) self.innerHTML = '<div class="wsd-error">' + esc(e.message) + '</div>';
      });
    }
  });

  // ---------------------------------------------------------------- <websidian-theme> (optional)
  // A theme picker for readers: <websidian-theme for="box" themes="host,light,dark" labels="Match site|Light|Dark">.
  // `for` is the id of a themed box; without it, every box with data-wsd-theme. The choice is kept in the browser
  // (`no-remember` turns that off).
  var THEME_LABELS = { host: 'Match site', light: 'Light', dark: 'Dark', paper: 'Paper', nord: 'Nord', night: 'Night' };
  if (!customElements.get('websidian-theme')) customElements.define('websidian-theme', class extends HTMLElement {
    connectedCallback() {
      var self = this;
      this.classList.add('wsd', 'wsd-part'); themeFor(this); syncInk(this);
      if (this.firstElementChild) return;
      var names = (this.getAttribute('themes') || 'host,light,dark,paper,nord,night').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return THEME_NAME.test(s); });
      var labels = (this.getAttribute('labels') || '').split('|');
      var id = this.getAttribute('for'), key = 'wsd-theme:' + (id || ''), remember = !attrBool(this, 'no-remember');
      this.innerHTML = '<label class="wsd-theme"><span>' + esc(this.getAttribute('label') || 'Theme') + '</span><select>' + names.map(function (n, i) {
        return '<option value="' + esc(n) + '">' + esc((labels[i] || '').trim() || THEME_LABELS[n] || n) + '</option>';
      }).join('') + '</select></label>';
      var select = this.querySelector('select');
      var boxes = function () { return id ? document.getElementById(id) : null; };
      var use = function (name) { if (!id) setTheme(name); else if (boxes()) setTheme(name, boxes()); };
      select.addEventListener('change', function () {
        if (remember) try { localStorage.setItem(key, select.value); } catch (e) {}
        use(select.value);
      });
      var begin = function () {
        if (!self.isConnected) return;
        var saved = null; if (remember) try { saved = localStorage.getItem(key); } catch (e) {}
        if (saved && names.indexOf(saved) >= 0) { select.value = saved; use(saved); return; }
        var box = id ? boxes() : document.querySelector('[data-wsd-theme]');
        if (box && names.indexOf(box.getAttribute('data-wsd-theme')) >= 0) select.value = box.getAttribute('data-wsd-theme');
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true }); else setTimeout(begin, 0);
    }
  });

  // ---------------------------------------------------------------- public API
  // A host that switches its theme by changing an attribute on <html> or <body> (class, data-theme, style…)
  // or follows the system setting gets new colours, Mermaid and code without calling Websidian.refresh().
  var themeTimer = null;
  function themeChanged() { clearTimeout(themeTimer); themeTimer = setTimeout(function () { window.Websidian.refresh(); }, 60); }
  // Any attribute a design system switches themes with (Bootstrap: data-bs-theme, MUI: data-mui-color-scheme…).
  // undefined = all of them: <html> and <body> rarely change anything else, and a refresh is cheap.
  var THEME_ATTRS = undefined;
  var themeWatch = new MutationObserver(themeChanged);
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: THEME_ATTRS });
  document.addEventListener('DOMContentLoaded', function () { if (document.body) themeWatch.observe(document.body, { attributes: true, attributeFilter: THEME_ATTRS }); });
  if (window.matchMedia) { var mq = matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', themeChanged); }

  window.Websidian = {
    version: VERSION,
    setTheme: setTheme,
    get: function (id) { var h = typeof id === 'string' ? document.getElementById(id) : id; return h && h.ctrl ? api(h.ctrl) : null; },
    // Call after signing in or out without reloading the page: forgets every page seen so far, clears what is
    // shown, and loads it again for the reader as they are now.
    reset: function () {
      PAGE_CACHES.forEach(function (c) { c.clear(); });
      var vaults = [];
      PARTS.forEach(function (p) { if (p.ctrl && vaults.indexOf(p.ctrl.host) < 0) vaults.push(p.ctrl.host); });
      document.querySelectorAll('websidian-vault').forEach(function (v) { if (v.ctrl && vaults.indexOf(v) < 0) vaults.push(v); });
      PARTS.forEach(function (p) { p.clear(); });
      vaults.forEach(function (v) { if (v.ctrl) { v.ctrl.cache.clear(); v.restart(); } });
      PARTS.forEach(function (p) { if (p.localName === 'websidian-note' && !p.shown) p.load(); });
    },
    // Re-run the colour detection after the host switches its own theme (Mermaid and code follow it).
    refresh: function () {
      pageLink = null;
      document.querySelectorAll('[data-wsd-theme]').forEach(applyTheme);
      document.querySelectorAll('.wsd.wsd-vault, .wsd.wsd-part, .wsd.wsd-note').forEach(syncInk);
      document.querySelectorAll('.wsd-doc').forEach(function (doc) {
        var dark = isDarkAt(doc);
        if (dark === doc.classList.contains('wsd-is-dark')) return;   // same look: nothing to redraw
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
      // Every note in reading order. In a large vault it is empty at first and then loaded; `websidian:tree` says when.
      order: function () { c.all(); return (c.order || []).slice(); },
    };
  }
})();
