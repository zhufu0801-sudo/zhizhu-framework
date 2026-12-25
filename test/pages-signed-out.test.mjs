// Pages opened without being signed in, and addresses that do not exist.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { harness } from './helpers/agent.mjs';
import { safePath, waitingPage } from '../public/ui/sign-in-first.js';

test('登录后回到原来要看的页面：只认本站的路径，过半小时作废，坏数据不影响', () => {
  for (const ok of ['/flows', '/?page=members', '/plugins/erp/index.html#scan', '/me?x=1']) assert.equal(safePath(ok), ok);
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '', null, 5, '/a b', '/' + 'x'.repeat(600)]) assert.equal(safePath(bad), '');
  const store = (v) => ({ getItem: () => v });
  assert.equal(waitingPage(1000, store(JSON.stringify({ path: '/flows', at: 0 }))), '/flows');
  assert.equal(waitingPage(31 * 60000, store(JSON.stringify({ path: '/flows', at: 0 }))), '');
  assert.equal(waitingPage(1000, store(JSON.stringify({ path: '//evil.example', at: 0 }))), '');
  for (const broken of [null, '', '{', '1', '[]']) assert.equal(waitingPage(1000, store(broken)), '');
});

test('没有的地址：人看到能回首页的页面，程序得到简短的回答，都是 404；页面用到的文件都能加载', async (t) => {
  const h = await harness(t, { grounded: false });
  const page = await fetch(h.url('/no-such-page'), { headers: { accept: 'text/html,application/xhtml+xml' } });
  assert.deepEqual([page.status, page.headers.get('content-type').split(';')[0]], [404, 'text/html']);
  assert.match(await page.text(), /not-found\.js/);
  const program = await fetch(h.url('/no-such.js'), { headers: { accept: '*/*', 'accept-language': 'ja' } });
  assert.deepEqual([program.status, (await program.json()).error], [404, 'ページが見つかりません']);
  // Search engines are told to keep all of it out.
  for (const at of ['/', '/guest', '/no-such-page', '/api/health']) assert.equal((await fetch(h.url(at))).headers.get('x-robots-tag'), 'noindex, nofollow', at);
  const api = await fetch(h.url('/api/no-such'), { headers: { accept: 'text/html' } });
  assert.equal(api.headers.get('content-type').split(';')[0], 'application/json');
  for (const file of ['/not-found.js', '/ui/sign-in-first.js', '/messages.js', '/audit-words.js']) {
    const r = await fetch(h.url(file));
    assert.equal(r.status, 200, file); assert.match(r.headers.get('content-type'), /javascript/);
  }
});

test('每个独立页面没登录时都会先去登录：不再停在只有一句话的空页面', () => {
  const nav = fs.readFileSync(new URL('../public/ui/back-nav.js', import.meta.url), 'utf8');
  assert.match(nav, /signedOut\(\) && !OPEN_PAGES\.has/);
  for (const page of ['flows', 'notifications', 'start', 'status', 'sync', 'ask']) {
    const text = fs.readFileSync(new URL('../public/' + page + '.js', import.meta.url), 'utf8');
    assert(!/status ?===? ?401\) ?\{ ?location\.href/.test(text), page);
  }
});
