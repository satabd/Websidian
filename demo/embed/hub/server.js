'use strict';
// A company site (in the style of rumailahub.com) whose pages are enriched with two vaults, on its own sign-in:
//
//   /companies/               the directory: one card per company folder
//   /companies/palm-lifting/  a company profile: every section comes from that company's folder
//   /tender                   a page the site writes itself, with parts from both vaults
//   /workspace                a page for signed-in companies only, with that company's private files
//
// Websidian never sees a password or a session. The site tells it who is reading (see `viewer`), and Websidian
// leaves out what the rules in demo/websidian.config.json do not allow that reader.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { connect } = require('../../../integrations/ssr/websidian-ssr.cjs');
const config = require('../../websidian.config.json');

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- the site's own users and sessions ------------------------------------------------------------------
// DEMO ONLY: anybody may pick a user (no passwords). A real site uses the sign-in it already has.
const USERS = {
  member: { name: 'Sara, member', company: null, staff: false },
  palm: { name: 'Ali, Palm Lifting', company: 'palm-lifting', staff: false },
  delta: { name: 'Noor, Delta Inspection', company: 'delta-inspection', staff: false },
  staff: { name: 'Site staff', company: null, staff: true },
};
const sessions = new Map();   // random id → user key
function userOf(req) {
  const m = /(?:^|;\s*)hub_session=([a-f0-9]{48})(?:;|$)/.exec(req.headers.cookie || '');
  const key = m && sessions.get(m[1]);
  return key ? { id: key, ...USERS[key] } : null;
}

// ---- the connection to Websidian ------------------------------------------------------------------------
// The only place where the site's users become Websidian groups.
const profiles = connect({
  server: 'http://127.0.0.1:8093/', site: 'profiles', base: '/companies/',
  secret: config.sites.find(s => s.slug === 'profiles').access.secret,
  viewer: req => {
    const u = userOf(req);
    return u && { user: u.id, groups: [...(u.company ? ['company:' + u.company] : []), ...(u.staff ? ['staff'] : [])] };
  },
});
const guides = connect({ server: 'http://127.0.0.1:8093/', site: 'rumaila', base: '/guides/' });   // public: no readers to tell apart

// ---- pages ----------------------------------------------------------------------------------------------
function layout(name, req, values = {}) {
  const user = userOf(req);
  const here = new URL(req.url, 'http://x').pathname;
  const link = (href, text) => `<a href="${href}"${here === href || (href !== '/guides/' && href.length > 1 && here.startsWith(href)) ? ' class="on"' : ''}>${text}</a>`;
  const as = (key, text) => `<a href="/demo-user?as=${key}&amp;back=${encodeURIComponent(req.url)}"${(user ? user.id : 'visitor') === key ? ' class="on"' : ''}>${text}</a>`;
  const top = `<div class="mock"><span>Demo site, invented companies. View this page as:</span>${as('visitor', 'Visitor')}${as('member', 'Member')}${as('palm', 'Palm Lifting')}${as('delta', 'Delta Inspection')}${as('staff', 'Site staff')}</div>
<header><div class="in"><a class="logo" href="/companies/">SAMPLE <span>HUB</span></a><nav>${link('/companies/', 'Companies')}${link('/tender', 'Tender')}${link('/guides/', 'Guides')}${link('/workspace', 'My workspace')}</nav><span class="who">${user ? 'Signed in: ' + esc(user.name) : 'Not signed in'}</span></div></header>`;
  const all = { top: () => top, head: () => fs.readFileSync(path.join(__dirname, 'head.html'), 'utf8') };
  return fs.readFileSync(path.join(__dirname, name), 'utf8')
    .replace(/\{\{(top|head)\}\}/g, (m, k) => all[k]())
    .replace(/\{\{(\w+)\}\}/g, (m, k) => esc(values[k]));
}

const companyPages = profiles.pages({
  template: (req, page) => {
    const isCompany = page.kind === 'note' && /^[^/]+\/$/.test(page.path);
    const company = (page.path || '').split('/')[0];
    return layout(page.status === 200 && page.path === '' ? 'directory.html' : isCompany ? 'profile.html' : 'article.html', req,
      { path: page.path, company: company ? company + '/' : '', companyUrl: '/companies/' + (company ? encodeURIComponent(company) + '/' : '') });
  },
  // The other-language edition of a profile, as a link in the site's own markup.
  transform: (html, page) => html.replace('<!--languages-->', () => (page.translations || []).map(t => `<a class="chip" hreflang="${esc(t.lang)}" href="${esc(new URL(t.url).pathname)}">${t.lang === 'ar' ? 'العربية' : 'English'}</a>`).join('')),
});

function send(res, html, status = 200) {
  // Every page depends on who is reading, so no shared cache may keep it.
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-cache', Vary: 'Cookie' }).end(html);
}

// A path on this site only. Browsers drop tabs and line breaks and read "\\" as "/", so let the parser decide.
function safeBack(back) {
  try { const u = new URL(back, 'http://here.invalid'); if (back.startsWith('/') && u.origin === 'http://here.invalid') return u.pathname.replace(/^\/+/, '/') + u.search + u.hash; } catch {}
  return '/companies/';
}

async function own(req, res, next) {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/demo-user') {
    const as = u.searchParams.get('as'), back = u.searchParams.get('back') || '';
    const headers = { 'Cache-Control': 'no-store', Location: safeBack(back) };
    if (Object.prototype.hasOwnProperty.call(USERS, as)) {
      const id = crypto.randomBytes(24).toString('hex');
      if (sessions.size > 1000) sessions.clear();
      sessions.set(id, as);
      headers['Set-Cookie'] = `hub_session=${id}; Path=/; HttpOnly; SameSite=Lax`;
    } else {
      const m = /hub_session=([a-f0-9]{48})/.exec(req.headers.cookie || ''); if (m) sessions.delete(m[1]);   // signing out ends the session
      headers['Set-Cookie'] = 'hub_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax';
    }
    return res.writeHead(302, headers).end();
  }
  if (u.pathname === '/tender') {
    let html = layout('tender.html', req);
    html = await guides.enrich(html, { req, id: 'guides' });
    html = await profiles.enrich(html, { req, id: 'cos' });
    return send(res, html);
  }
  if (u.pathname === '/workspace') {
    // The page's own security: no company, no page. The parts below follow the same session by themselves.
    const user = userOf(req);
    if (!user || !user.company) return send(res, layout('refused.html', req), 403);
    return send(res, await profiles.enrich(layout('workspace.html', req, { company: user.company + '/' }), { req }));
  }
  return next();
}

module.exports = (req, res, next) => profiles.gateway(req, res, () => guides.gateway(req, res, () => companyPages(req, res,
  () => own(req, res, next).catch(e => { console.error(e); if (!res.headersSent) send(res, 'Something went wrong', 500); }))));
