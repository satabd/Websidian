'use strict';
// `npm test`. Lists the test files itself, because Node 20 does not expand "test/**/*.test.js".
// Options for Node's test runner can follow: npm test -- --test-reporter=tap
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const files = ['test', 'integrations/openclaw/websidian/test'].flatMap(dir =>
  fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.test.js')).sort().map(f => `${dir}/${f}`));
const r = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], { cwd: root, stdio: 'inherit' });
if (r.error) console.error(r.error.message);
process.exit(r.status === null ? 1 : r.status);
