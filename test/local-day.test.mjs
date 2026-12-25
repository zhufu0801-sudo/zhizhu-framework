// "Today", deadlines and daily limits follow the company's day (the server's local day), not UTC: in Japan the UTC
// date is still yesterday until nine in the morning.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

test('公司的一天：早上九点以前也是今天，不是 UTC 的昨天', () => {
  const run = (zone) => {
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { localDay, localTime } from ${JSON.stringify(new URL('../modules/core/values.mjs', import.meta.url).href)};
      const at = '2026-12-31T23:30:00.000Z';
      console.log(JSON.stringify([localDay(0, at), localDay(7, at), localDay(-1, at), localTime(at)]));`], { env: { ...process.env, TZ: zone }, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout);
  };
  assert.deepEqual(run('Asia/Tokyo'), ['2027-01-01', '2027-01-08', '2026-12-31', '2027-01-01 08:30']);
  assert.deepEqual(run('Asia/Shanghai'), ['2027-01-01', '2027-01-08', '2026-12-31', '2027-01-01 07:30']);
  assert.deepEqual(run('UTC'), ['2026-12-31', '2027-01-07', '2026-12-30', '2026-12-31 23:30']);
});

test('“今天”和写进句子里的时间不从 UTC 截取', () => {
  // The privacy shield names a session by the UTC day; nobody reads it, and both places must agree.
  const allowed = new Set(['modules/governance/service.mjs|session', 'modules/core/shield.mjs|session']);
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (['node_modules', 'vendor'].includes(entry.name)) continue;
      const path = dir + '/' + entry.name;
      if (entry.isDirectory()) { walk(path); continue; }
      if (!/\.m?js$/.test(entry.name) || /\.test\.mjs$/.test(entry.name)) continue;
      readFileSync(join(root, path), 'utf8').split('\n').forEach((line, i) => {
        if (/(\bnow\(\)|new Date\((Date\.now\(\)[^()]*)?\)\.toISOString\(\))\.slice\(0, ?(7|10|16|19)\)|\.slice\(0, ?16\)\.replace\('T'/.test(line)
          && !(line.includes('session') && allowed.has(path + '|session'))) found.push(path + ':' + (i + 1));
      });
    }
  };
  for (const dir of ['modules', 'plugins', 'public', 'extras']) if (existsSync(join(root, dir))) walk(dir);
  assert.deepEqual(found, []);
});
