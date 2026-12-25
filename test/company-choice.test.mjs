import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Someone who belongs to two companies picks one once; every page must open on that company and remember a change.
// A page that falls back to the first company shows another company's figures without saying so.
const root = new URL('../', import.meta.url);
const pages = [
  ...fs.readdirSync(new URL('public/', root)).filter((f) => f.endsWith('.js')).map((f) => 'public/' + f),
  ...fs.readdirSync(new URL('plugins/', root)).map((p) => `plugins/${p}/public/index.js`).filter((f) => fs.existsSync(new URL(f, root))),
];
test('属于两家企业的人：每个能切换企业的页面都沿用并记住上次选的企业', () => {
  const choosers = pages.filter((f) => /id="(tenant|workspace|workspace-select)"/.test(fs.readFileSync(new URL(f, root), 'utf8')));
  assert(choosers.length > 30, 'the pages with a company menu were found: ' + choosers.length);
  for (const f of choosers) {
    const s = fs.readFileSync(new URL(f, root), 'utf8');
    assert(s.includes("localStorage.getItem('zz_workspace')"), f + ' opens on the company chosen last');
    assert(s.includes("localStorage.setItem('zz_workspace'"), f + ' remembers a change');
  }
});
