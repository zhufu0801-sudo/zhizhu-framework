// The browser tab's title follows the reader's language (public/ui/page-title.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pickTitle } from '../public/ui/page-title.js';
import { harness } from './helpers/agent.mjs';

test('页面标题：HTML 里写的“中文 / 日本語 / English”按语言只留一种；不是这种写法的不动', () => {
  assert.deepEqual(['zh-CN', 'ja', 'en'].map((l) => pickTitle('审批 / 承認 / Approvals', l)), ['审批 · 知筑', '承認 · 知筑', 'Approvals · 知筑']);
  // Two languages written: English falls back to the first.
  assert.deepEqual(['zh-CN', 'ja', 'en'].map((l) => pickTitle('账号安全 / アカウント', l)), ['账号安全 · 知筑', 'アカウント · 知筑', '账号安全 · 知筑']);
  for (const other of ['知筑 · 企业 AI 工作台', '', 'a / b / c / d', 'a /  / c']) assert.equal(pickTitle(other, 'ja'), '');
});

test('页面标题：每个带返回栏的页面都会用到，浏览器能加载；HTML 里的标题都是能挑的写法', async (t) => {
  const root = new URL('../public/', import.meta.url);
  assert(fs.readFileSync(new URL('ui/back-nav.js', root), 'utf8').includes("import './page-title.js';"));
  // A page that loads the bar either names itself in script or has a title this module can pick from.
  const odd = [];
  for (const file of fs.readdirSync(root).filter((f) => f.endsWith('.html'))) {
    const html = fs.readFileSync(new URL(file, root), 'utf8');
    if (!html.includes('/ui/back-nav.js')) continue;
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] || '';
    const scripts = [...html.matchAll(/<script[^>]*src="\/?([\w./-]+\.js)"/g)].map((m) => m[1]).filter((s) => !s.startsWith('ui/'));
    const named = scripts.some((s) => fs.existsSync(new URL(s, root)) && fs.readFileSync(new URL(s, root), 'utf8').includes('document.title'));
    if (!named && title.includes(' / ') && !pickTitle(title, 'ja')) odd.push(file + ': ' + title);
  }
  assert.deepEqual(odd, []);
  const h = await harness(t, { grounded: false });
  const r = await fetch(h.url('/ui/page-title.js'));
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /javascript/);
});
