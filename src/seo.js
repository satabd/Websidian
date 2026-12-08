'use strict';
// Sitemap, robots.txt and the per-page tags (canonical, OpenGraph, Twitter, hreflang, JSON-LD).
// `publicUrl` in the config (e.g. https://docs.example.com) makes the URLs absolute.
// A site embedded in another web page sets `embed.publicBase` (e.g. https://www.example.com/guides/): its
// canonical URLs and sitemap then name the host page's URLs, so search engines index the host, not Websidian.

const { escapeHtml } = require('./render');

function absolute(config, p) { return (config.publicUrl ? String(config.publicUrl).replace(/\/$/, '') : '') + p; }

// The host page URL the site lives under, or null (see `embed.publicBase` in src/embed.js).
function publicBaseOf(vault, config) {
  const site = (config.sites || []).find(s => s.slug === vault.slug);
  if (!site || !site.embed || typeof site.embed !== 'object') return null;
  return require('./embed').normalBase(site.embed.publicBase);
}

// Where search engines should find a note: the host page when the site is embedded, else this server.
function canonicalUrl(vault, config, rel) {
  const base = publicBaseOf(vault, config);
  if (!base) return absolute(config, vault.noteUrl(rel));
  const site = vault.siteUrl();
  return base + (rel === vault.homeRel() ? '' : vault.noteUrl(rel).slice(site.length));
}

function sitemap(vault, config) {
  const rows = vault.visibleNotesSorted().filter(n => !(n.data && n.data.noindex)).map(n => {
    const lastmod = new Date(n.mtimeMs).toISOString().slice(0, 10);
    return `  <url><loc>${escapeHtml(canonicalUrl(vault, config, n.rel))}</loc><lastmod>${lastmod}</lastmod></url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join('\n')}\n</urlset>\n`;
}

function robots(vaults, config, basePath) {
  const lines = ['User-agent: *'];
  for (const v of vaults) { if (v.auth) lines.push(`Disallow: ${v.siteUrl()}`); }
  lines.push(`Disallow: ${basePath}/_stats`, `Disallow: ${basePath}/_health`);
  for (const v of vaults) if (!v.auth) lines.push(`Sitemap: ${absolute(config, v.siteUrl() + 'sitemap.xml')}`);
  return lines.join('\n') + '\n';
}

// First image in the rendered body, for og:image.
function firstImage(html) { const m = String(html).match(/<img\b[^<>]{0,2000}?\ssrc="([^"<>]{1,4000})"/i); return m ? m[1] : null; }

// The <head> tags for one page. `alternates`: [{lang, url}] for hreflang; `crumbs`: [{title, url}] for the
// BreadcrumbList; `article`: describe the page as an Article in JSON-LD.
// `schema: Organization` (or another type below) in frontmatter describes the page as that thing instead of
// an Article, from the note's own fields. Only fields the site sends to hosts (`embed.fields`) are used.
const ORG = { phone: 'telephone', email: 'email', address: 'address', founded: 'foundingDate', website: 'sameAs' };
const SCHEMAS = {
  Organization: ORG, LocalBusiness: ORG,
  Person: { role: 'jobTitle', email: 'email', phone: 'telephone', website: 'sameAs' },
  Course: { provider: 'provider' },
};
function thingFor(type, { url, title, desc, img, data, origin }) {
  const abs = v => (/^https?:/i.test(v) ? v : v.charAt(0) === '/' && v.charAt(1) !== '/' ? (origin || '') + v : null);
  const t = { '@type': type, name: title, description: desc, url };
  if (img) t.image = img;
  if (SCHEMAS[type] === ORG && typeof data.logo === 'string' && abs(data.logo)) t.logo = abs(data.logo);
  for (const [k, prop] of Object.entries(SCHEMAS[type])) {
    const v = data[k];
    if (v == null || v === '' || typeof v === 'object') continue;
    if (prop === 'sameAs' && !/^https?:\/\//i.test(String(v))) continue;
    t[prop] = prop === 'provider' ? { '@type': 'Organization', name: String(v) } : String(v);
  }
  return t;
}

function tagsFor({ url, title, desc, img, lang, siteName, noindex, alternates, modified, crumbs, article, schema, data = {}, origin }) {
  const thing = typeof schema === 'string' && Object.prototype.hasOwnProperty.call(SCHEMAS, schema) ? schema : null;
  const tags = [
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    `<meta name="description" content="${escapeHtml(desc)}">`,
    `<meta property="og:type" content="${article && !thing ? 'article' : 'website'}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(desc)}">`,
    `<meta property="og:url" content="${escapeHtml(url)}">`,
    `<meta property="og:site_name" content="${escapeHtml(siteName)}">`,
    `<meta name="twitter:card" content="${img ? 'summary_large_image' : 'summary'}">`,
  ];
  if (img) tags.push(`<meta property="og:image" content="${escapeHtml(img)}">`);
  if (lang) tags.push(`<meta property="og:locale" content="${escapeHtml(String(lang))}">`);
  if (noindex) tags.push(`<meta name="robots" content="noindex">`);
  for (const a of alternates || []) tags.push(`<link rel="alternate" hreflang="${escapeHtml(a.lang)}" href="${escapeHtml(a.url)}">`);
  if (!noindex && url && /^https?:/i.test(url)) {
    const graph = [];
    if (thing) graph.push(thingFor(thing, { url, title, desc, img, data, origin }));
    else if (article) graph.push(Object.assign({ '@type': 'Article', headline: title, description: desc, url, mainEntityOfPage: url },
      modified ? { dateModified: modified } : {}, lang ? { inLanguage: String(lang) } : {}, img ? { image: img } : {},
      siteName ? { publisher: { '@type': 'Organization', name: siteName } } : {}));
    if (crumbs && crumbs.length > 1) graph.push({ '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.title, item: c.url })) });
    if (graph.length) tags.push(`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>`);
  }
  return tags.join('\n');
}

function pageTags({ vault, config, rel, title, data, bodyHtml }) {
  const url = canonicalUrl(vault, config, rel);
  const desc = String(data.description || data.summary || firstParagraph(bodyHtml) || title).slice(0, 300);
  const img = typeof data.image === 'string' && data.image ? data.image : firstImage(bodyHtml);
  const tags = [
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    `<meta name="description" content="${escapeHtml(desc)}">`,
    `<meta property="og:type" content="article">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(desc)}">`,
    `<meta property="og:url" content="${escapeHtml(url)}">`,
    `<meta property="og:site_name" content="${escapeHtml(vault.brand.name || vault.title)}">`,
    `<meta name="twitter:card" content="${img ? 'summary_large_image' : 'summary'}">`,
  ];
  if (img) tags.push(`<meta property="og:image" content="${escapeHtml(/^https?:/i.test(img) ? img : absolute(config, img))}">`);
  if (data.lang) tags.push(`<meta property="og:locale" content="${escapeHtml(String(data.lang))}">`);
  if (vault.auth || data.noindex) tags.push(`<meta name="robots" content="noindex">`);
  return tags.join('\n');
}

function firstParagraph(html) {
  const s = String(html || ''), open = /<p(?:\s[^<>]{0,500})?>/i.exec(s);
  if (!open) return '';
  const from = open.index + open[0].length, to = s.indexOf('</p>', from);
  return to < 0 ? '' : s.slice(from, Math.min(to, from + 5000)).replace(/<[^<>]{0,2000}>/g, '').replace(/\s+/g, ' ').trim();
}

module.exports = { sitemap, robots, pageTags, tagsFor, canonicalUrl, publicBaseOf, firstImage, firstParagraph, absolute };
