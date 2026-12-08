'use strict';
// SIGTERM and SIGINT: requests in progress finish, then the server exits 0. Windows can't send a signal to
// another process (kill() ends it at once), so these run on Linux and macOS only; Testing.md says how to run
// them in a Linux container.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { makeVault } = require('./helpers');

const skip = process.platform === 'win32' ? 'signals reach another process only on Linux and macOS' : false;

async function start(env = {}) {
  const port = 39100 + Math.floor(Math.random() * 400);
  const tmp = makeVault({ 'Home.md': '# Home\n' });
  fs.writeFileSync(path.join(tmp.root, 'big.bin'), Buffer.alloc(32 * 1024 * 1024, 7));   // larger than the socket buffers
  const cfg = path.join(tmp.root, 'cfg.json');
  fs.writeFileSync(cfg, JSON.stringify({ port, host: '127.0.0.1', warm: false, sites: [{ slug: 's', root: '.' }] }));
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, WEBSIDIAN_CONFIG: cfg, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  proc.stdout.on('data', d => { out += d; }); proc.stderr.on('data', d => { out += d; });
  await new Promise((ok, no) => { const t = setInterval(() => { if (out.includes('listening')) { clearInterval(t); ok(); } }, 20); proc.once('exit', c => no(new Error('exited ' + c + '\n' + out))); });
  const exited = new Promise(ok => proc.once('exit', (code, signal) => ok({ code, signal, ms: Date.now() - (proc.signalledAt || Date.now()) })));
  const signal = s => { proc.signalledAt = Date.now(); proc.kill(s); };
  return { port, proc, tmp, exited, signal, log: () => out };
}

// Starts a download of big.bin and stops reading after the headers.
function slowDownload(port) {
  return new Promise((ok, no) => {
    http.get({ host: '127.0.0.1', port, path: '/s/big.bin' }, res => {
      res.pause();
      let n = 0, ended = false;
      const done = new Promise(fin => { res.on('data', d => { n += d.length; }); res.on('end', () => { ended = true; fin(); }); res.on('error', () => fin()); res.on('close', () => fin()); });
      ok({ res, done: done.then(() => ({ n, ended })) });
    }).on('error', no);
  });
}

test('SIGTERM: a download in progress finishes, a new connection is refused, and the server exits 0', { skip }, async () => {
  const s = await start();
  try {
    const idle = new http.Agent({ keepAlive: true });   // an idle keep-alive connection must not hold up the stop
    await new Promise((ok, no) => http.get({ host: '127.0.0.1', port: s.port, path: '/s/', agent: idle }, r => { r.resume(); r.on('end', ok); }).on('error', no));
    const dl = await slowDownload(s.port);
    s.signal('SIGTERM');
    await new Promise(r => setTimeout(r, 300));
    await assert.rejects(new Promise((ok, no) => http.get({ host: '127.0.0.1', port: s.port, path: '/s/' }, ok).on('error', no)));
    dl.res.resume();
    const got = await dl.done;
    assert.equal(got.ended, true); assert.equal(got.n, 32 * 1024 * 1024);
    const ex = await s.exited;
    assert.equal(ex.code, 0, s.log());
    assert.ok(ex.ms < 5000, `took ${ex.ms} ms`);
    assert.match(s.log(), /SIGTERM: finishing requests in progress/);
    assert.match(s.log(), /stopped after \d+ ms/);
  } finally { s.proc.kill('SIGKILL'); s.tmp.rm(); }
});

test('SIGTERM: a stuck download is cut after WEBSIDIAN_STOP_WAIT_MS, and the server still exits 0', { skip }, async () => {
  const s = await start({ WEBSIDIAN_STOP_WAIT_MS: '600' });
  try {
    const dl = await slowDownload(s.port);
    s.signal('SIGTERM');
    const ex = await s.exited;
    assert.equal(ex.code, 0, s.log());
    assert.ok(ex.ms >= 500 && ex.ms < 2500, `took ${ex.ms} ms`);
    dl.res.resume();
    assert.equal((await dl.done).ended, false);
  } finally { s.proc.kill('SIGKILL'); s.tmp.rm(); }
});

test('SIGINT (Ctrl+C) stops the same way, and a second signal stops at once', { skip }, async () => {
  const a = await start();
  try { a.signal('SIGINT'); const ex = await a.exited; assert.equal(ex.code, 0, a.log()); } finally { a.proc.kill('SIGKILL'); a.tmp.rm(); }
  const b = await start({ WEBSIDIAN_STOP_WAIT_MS: '20000' });
  try {
    await slowDownload(b.port);
    b.signal('SIGTERM'); await new Promise(r => setTimeout(r, 200)); b.signal('SIGTERM');
    const ex = await b.exited;
    assert.equal(ex.code, 1, b.log());
    assert.ok(ex.ms < 2000, `took ${ex.ms} ms`);
    assert.match(b.log(), /SIGTERM again: stopping now/);
  } finally { b.proc.kill('SIGKILL'); b.tmp.rm(); }
});
