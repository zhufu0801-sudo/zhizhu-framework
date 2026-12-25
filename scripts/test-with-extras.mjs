// Runs the whole test suite together with the tests of the packs kept under extras/.
//
// A pack under extras/<name>/ is a hot-plug pack (docs/HOT-PLUG.md): nothing of it is installed into the product. Its
// test (extras/<name>/<name>.test.mjs) starts a server whose packs folder is extras/, plugs the pack in the way an
// administrator does on the plugins page, and tests it there. So the tests simply run in place.
//
//   node scripts/test-with-extras.mjs              all tests
//   node scripts/test-with-extras.mjs machinery    only test files whose name contains "machinery"
//
// Without any extras it is the same as the normal test run.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wanted = (file) => file.endsWith('.test.mjs') && (!process.argv[2] || path.basename(file).includes(process.argv[2]));
const extrasDir = path.join(root, 'extras');
const extras = fs.existsSync(extrasDir) ? fs.readdirSync(extrasDir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && fs.existsSync(path.join(extrasDir, entry.name, 'plugin.json'))).map((entry) => entry.name) : [];
const tests = [
  ...fs.readdirSync(path.join(root, 'test')).filter(wanted).map((file) => path.join('test', file)),
  ...extras.flatMap((name) => fs.readdirSync(path.join(extrasDir, name)).filter(wanted).map((file) => path.join('extras', name, file))),
];
console.log('packs tested from extras/: ' + (extras.join(', ') || '(none)'));
const run = spawnSync(process.execPath, ['--test', ...tests], { cwd: root, stdio: 'inherit', env: process.env });
// The private copies a pack runs from are removed when each test server closes; this clears what a crash left.
try { fs.rmSync(path.join(extrasDir, '.loaded'), { recursive: true, force: true }); } catch { /* nothing to clear */ }
process.exitCode = run.status ?? 1;
