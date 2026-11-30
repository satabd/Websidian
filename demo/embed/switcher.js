// Demo only: a floating menu to jump between the embedding scenarios. Not part of the embed kit.
(function () {
  var pages = [
    ['index.html', 'All scenarios'], ['docs.html', '1 · Product docs'], ['wiki.html', '2 · Team wiki'],
    ['academy.html', '3 · Training course'], ['help.html', '4 · Help center'], ['landing.html', '5 · Landing page snippets'], ['reader.html', '6 · Handbook reader'], ['rumailahub.html', 'RumailaHub mockup'], ['/companies/', 'Company profiles, with sign-in'], ['themes.html', 'Themes'],
  ];
  var here = location.pathname.split('/').pop() || 'index.html';
  var box = document.createElement('div');
  box.className = 'demo-switch';
  box.innerHTML = '<button type="button" aria-expanded="false">Scenarios ▾</button><nav hidden>' + pages.map(function (p) {
    return '<a href="' + p[0] + '"' + (p[0] === here ? ' aria-current="page"' : '') + '>' + p[1] + '</a>';
  }).join('') + '</nav>';
  var css = document.createElement('style');
  css.textContent = '.demo-switch{position:fixed;inset-inline-end:16px;bottom:16px;z-index:1000;font:13px/1.4 system-ui,sans-serif}'
    + '.demo-switch button{background:#111827;color:#fff;border:0;border-radius:999px;padding:9px 16px;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.25);font:inherit;font-weight:600}'
    + '.demo-switch nav{position:absolute;bottom:46px;inset-inline-end:0;background:#fff;color:#111;border-radius:12px;box-shadow:0 18px 50px rgba(0,0,0,.3);padding:6px;min-width:220px}'
    + '.demo-switch nav a{display:block;padding:8px 12px;border-radius:8px;color:#111;text-decoration:none}.demo-switch nav a:hover{background:#f3f4f6}.demo-switch nav a[aria-current]{font-weight:700;color:#7c3aed}';
  document.head.appendChild(css);
  document.addEventListener('DOMContentLoaded', function () {
    document.body.appendChild(box);
    var b = box.querySelector('button'), n = box.querySelector('nav');
    b.addEventListener('click', function () { n.hidden = !n.hidden; b.setAttribute('aria-expanded', String(!n.hidden)); });
    document.addEventListener('click', function (e) { if (!box.contains(e.target)) n.hidden = true; });
  });
})();
