// 访客入口 (modules/identity/guest.mjs): people without an account look at one demo company and ask questions.
// Everything here is called directly, the way someone going around the pages would.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { guestMayCall } from '../modules/identity/guest.mjs';
import { fakeModel, harness, isToolUse, noArgs, title, writePlugin } from './helpers/agent.mjs';

// Stands in for the production plugin: every call that gets through is counted.
const manifest = {
  manifest: 1, name: 'machinery', version: '1.0.0', engine: '>=0.22.0 <1.0.0', type: 'feature', title: title('生产采购'), resources: ['machinery'],
  tools: [
    { name: 'read_stock', title: title('查库存'), description: '查库存', readOnly: true, access: 'all', inputSchema: noArgs },
    { name: 'change_stock', title: title('改库存'), description: '改库存', readOnly: false, access: 'all', inputSchema: noArgs },
  ],
};
const code = `export function install(){let changed=0;return {
  routes:{machinery:({method,path,member})=>{if(method!=='GET')changed++;return {section:path[0]||'',role:member.role,changed};}},
  tools:{read_stock:()=>({stock:7}),change_stock:()=>{changed++;return {done:true}}}}}`;

async function setup(t) {
  const model = await fakeModel(t), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guest-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePlugin(dir, 'machinery', manifest, code);
  const h = await harness(t, { pluginDirs: [dir], grounded: false });
  await h.stop();
  pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', 'machinery');
  await h.restart([dir]);
  await h.call('owner', h.base + '/plugins/machinery', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '差旅制度', text: '国内出差住宿标准为每晚600元。', category: '人事', access: 'all' });
  await h.call('owner', h.as + '/tests', 'POST', { question: '出差住宿标准是多少？', expected: '600' });
  await h.configure({ enabled: true, tools: ['plugin:machinery:read_stock', 'plugin:machinery:change_stock'], maxSteps: 4 });
  model.reset((request) => (isToolUse(request) ? { content: '库存是 7。' } : { content: '住宿标准为每晚600元。' }));
  await h.call('owner', h.as + '/agent/tests', 'POST', { question: '库存多少？', expected: '7' });
  await h.evaluate();
  await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
  await h.call('owner', h.as + '/publish', 'POST', { note: '演示' });
  // A second company of the same administrator, with nothing to do with the entrance.
  await h.call('other', '/register', 'POST', { email: 'other@guest.test', password: 'test-password-123', name: 'other', company: '另一家' });
  const other = (await h.call('other', '/me')).workspaces[0].id;
  const access = (body, status) => h.call('owner', h.base + '/guest-access', 'PUT', { enabled: true, daily: 50, each: 15, confirm: true, ...body }, status);
  return { h, dir, model, other, access };
}

test('访客入口的接口清单：没列出来的一律不通', () => {
  const p = (path) => ['api', 'workspaces', 't', ...path.split('/')];
  for (const [method, route] of [['GET', 'portal'], ['GET', 'portal/a'], ['GET', 'portal/a/chats'], ['GET', 'portal/a/agent/runs'], ['POST', 'portal/a/chat'], ['POST', 'portal/a/agent'], ['GET', 'machinery'], ['GET', 'machinery/stock'], ['GET', 'machinery/machines/m1/bom'], ['POST', 'machinery/prices/quote']])
    assert.equal(guestMayCall(method, p(route)), true, method + ' ' + route);
  for (const [method, route] of [
    ['POST', 'portal'], ['POST', 'portal/a'], ['POST', 'portal/a/stream'], ['POST', 'portal/a/feedback'], ['POST', 'portal/a/agent/feedback'], ['DELETE', 'portal/a/chats'], ['POST', 'portal/a/chat/x'], ['GET', 'portal/a/agent'], ['HEAD', 'portal'],
    ['GET', 'machinery/link'], ['GET', 'machinery/link/places'], ['GET', 'machinery/link/apps'], ['GET', 'machinery/sources'], ['GET', 'machinery/ledger'], ['GET', 'machinery/demo/workbook'], ['POST', 'machinery/ai'], ['POST', 'machinery/stock/move'], ['PUT', 'machinery/settings'], ['DELETE', 'machinery/quotes/1'], ['POST', 'machinery/prices'], ['POST', 'machinery/prices/quote/x'], ['GET', 'machinery/__proto__'], ['GET', 'machinery/a/b/c/d/e'],
    ['GET', 'model'], ['GET', 'members'], ['GET', 'assistants'], ['GET', 'plugins'], ['GET', 'backup'], ['GET', 'guest-access'], ['PUT', 'guest-access'], ['GET', 'notifications'], ['GET', 'approvals/mine'], ['GET', 'inventory']])
    assert.equal(guestMayCall(method, p(route)), false, method + ' ' + route);
});

test('访客入口', async (t) => {
  const { h, dir, model, other, access } = await setup(t);
  const enter = async (who, status) => h.call(who, '/guest', 'POST', {}, status);

  await t.test('默认关闭；只有企业管理员能开，开之前要确认，同时只能开一个企业', async () => {
    await enter('g0', 404);
    await h.call('member', h.base + '/guest-access', 'GET', undefined, 403);
    await h.call('member', h.base + '/guest-access', 'PUT', { enabled: true, daily: 5, each: 5, confirm: true }, 403);
    assert.equal((await h.call('owner', h.base + '/guest-access')).enabled, false);
    await access({ confirm: false }, 400);
    await access({ daily: 0 }, 400);
    await access({ daily: 100000 }, 400);
    await access({ each: '5' }, 400);
    assert.equal((await access({})).enabled, true);
    await h.call('other', '/workspaces/' + other + '/guest-access', 'PUT', { enabled: true, daily: 5, each: 5, confirm: true }, 409);
  });

  await t.test('不登录直接进演示公司：只看得到这一家，不进成员名单，已登录的人不受影响', async () => {
    assert.deepEqual(await enter('g1'), { ok: true, workspace: h.tenant });
    const me = await h.call('g1', '/me');
    assert.deepEqual([me.user.guest, me.workspaces.map((w) => [w.id, w.role]), me.guest.left], [true, [[h.tenant, 'member']], 15]);
    assert.equal(JSON.stringify(me).includes('@'), false);
    assert.deepEqual((await h.call('g1', h.base + '/portal')).map((a) => a.id), [h.aid]);
    assert.equal((await h.call('g1', h.base + '/machinery/stock')).role, 'member');
    assert.equal(JSON.stringify(await h.call('owner', h.base + '/members')).includes('guest.invalid'), false);
    const visitor = me.user.id;
    await enter('g1');
    assert.equal((await h.call('g1', '/me')).user.id, visitor);
    assert.deepEqual(await enter('owner'), { ok: true, signedIn: true });
    assert.equal((await h.call('owner', '/me')).workspaces[0].role, 'owner');
  });

  await t.test('直接调接口：不能改数据、看其他公司、读设置和密钥、进别的系统', async () => {
    const refused = [
      ['POST', '/machinery/stock/move'], ['PUT', '/machinery/settings'], ['DELETE', '/machinery/orders/1'], ['POST', '/machinery/ai'],
      ['GET', '/machinery/link/places'], ['GET', '/machinery/link/apps'], ['GET', '/machinery/ledger'],
      ['GET', '/model'], ['PUT', '/model'], ['GET', '/members'], ['GET', '/assistants'], ['GET', '/assistants/' + h.aid], ['GET', '/assistants/' + h.aid + '/docs'], ['POST', '/assistants'],
      ['GET', '/plugins'], ['GET', '/plugins/pages'], ['POST', '/plugins/machinery/tools/change_stock'], ['POST', '/plugins/machinery/tools/read_stock'], ['GET', '/backup'], ['GET', '/backup-status'], ['GET', '/audit'], ['GET', '/shield'], ['GET', '/mcp-server'], ['POST', '/mcp-server/tokens'],
      ['GET', '/approvals/mine'], ['GET', '/notifications'], ['POST', '/tasks'], ['GET', '/guest-access'], ['PUT', '/guest-access'], ['POST', '/invites'],
      ['POST', '/portal/' + h.aid + '/stream'], ['POST', '/portal/' + h.aid + '/feedback'], ['POST', '/portal/' + h.aid + '/agent/feedback'], ['DELETE', '/portal/' + h.aid + '/chats'],
    ];
    for (const [method, route] of refused) assert.match((await h.call('g1', h.base + route, method, method === 'GET' ? undefined : {}, 403)).error, /访客只能查看和提问/, method + ' ' + route);
    for (const route of ['', '/portal', '/machinery', '/members']) await h.call('g1', '/workspaces/' + other + route, 'GET', undefined, 403);
    await h.call('g1', '/join', 'POST', { invite: 'x' }, 403);
    await h.call('g1', '/guest/x', 'POST', {}, 403);
    // On the account interfaces a visitor is nobody: no sessions to list, no password to set.
    await h.call('g1', '/account/sessions', 'GET', undefined, 401);
    await h.call('g1', '/account/change-password', 'POST', { currentPassword: '!', password: 'test-password-123' }, 401);
    const { email } = h.db().prepare("SELECT email FROM users WHERE email LIKE 'guest-%'").get();
    await h.call('x', '/login', 'POST', { email, password: '!' }, 401);
    assert.equal((await h.call('owner', h.base + '/machinery')).changed, 0);
    assert.equal(h.db().prepare('SELECT COUNT(*) n FROM users u WHERE u.id NOT IN (SELECT user FROM members)').get().n, 1);
  });

  await t.test('提问：查得到数据，改数据的工具连模型都拿不到，也不会冒出审批', async () => {
    model.reset((request) => {
      if (!isToolUse(request)) return { content: '住宿标准为每晚600元。' };
      const names = request.tools.map((x) => x.function.name), used = request.messages.some((m) => m.role === 'tool');
      model.names = names;
      return used ? { content: '库存是 7。' } : { calls: [[names.find((n) => n.includes('read_stock')), {}], ['change_stock', {}]] };
    });
    const answer = await h.call('g1', h.portal + '/agent', 'POST', { question: '库存多少？' });
    assert.match(answer.answer, /7/);
    assert(model.names.some((n) => n.includes('read_stock')));
    assert(!model.names.some((n) => n.includes('change_stock')));
    // The same assistant does offer it to an employee.
    await h.call('member', h.portal + '/agent', 'POST', { question: '库存多少？' });
    assert(model.names.some((n) => n.includes('change_stock')));
    const mine = (await h.call('owner', h.base + '/approvals')).items;
    assert.deepEqual(mine.map((x) => x.requester.name), ['member']);
    assert.equal((await h.call('g1', h.portal + '/agent/runs')).length, 1);
    assert.equal((await h.call('g1', '/me')).guest.left, 14);
    await h.call('g1', h.portal + '/agent', 'POST', { question: 'x', draft: true }, 403);
  });

  await t.test('访客之间互相看不到问过的问题', async () => {
    await enter('g2');
    assert.deepEqual(await h.call('g2', h.portal + '/agent/runs'), []);
  });

  await t.test('次数上限：每人和全部两道，并行提问、换一个访客、重启都绕不过', async () => {
    model.reset((request) => ({ content: isToolUse(request) ? '库存是 7。' : '住宿标准为每晚600元。' }));
    const used = (await h.call('owner', h.base + '/guest-access')).today.questions;
    await access({ daily: used + 4, each: 3 });
    const before = model.requests.length;
    const burst = await Promise.all(Array.from({ length: 8 }, () => fetch(h.url('/api' + h.portal + '/chat'), { method: 'POST', headers: { Origin: h.url(''), 'Content-Type': 'application/json', Cookie: h.cookie('g2') }, body: JSON.stringify({ question: '出差住宿标准是多少？' }) }).then((r) => r.status)));
    assert.equal(burst.filter((s) => s === 200).length <= 3, true, burst.join());
    assert.equal(model.requests.length - before <= 3, true);
    assert.match((await h.call('g2', h.portal + '/chat', 'POST', { question: '再问' }, 429)).error, /今天的提问次数用完了/);
    await enter('g3');
    await h.call('g3', h.portal + '/chat', 'POST', { question: '出差住宿标准是多少？' });
    assert.match((await h.call('g3', h.portal + '/chat', 'POST', { question: '再问' }, 429)).error, /体验入口今天的提问次数用完了/);
    await h.restart([dir]);
    await h.call('g3', h.portal + '/agent', 'POST', { question: '再问' }, 429);
    // Continuing something that does not exist is counted too, and bounded.
    let status = 404;
    for (let i = 0; i < 20 && status === 404; i++) status = (await fetch(h.url('/api' + h.portal + '/agent'), { method: 'POST', headers: { Origin: h.url(''), 'Content-Type': 'application/json', Cookie: h.cookie('g3') }, body: JSON.stringify({ resume: 'x' }) })).status;
    assert.equal(status, 429);
    // Employees are not affected.
    await h.call('member', h.portal + '/chat', 'POST', { question: '出差住宿标准是多少？' });
  });

  await t.test('访客可以改用账号登录；登录后就是普通账号', async () => {
    await enter('g4');
    await h.call('g4', '/login', 'POST', { email: 'member@agent.test', password: 'test-password-123' });
    assert.equal((await h.call('g4', '/me')).user.guest, undefined);
  });

  await t.test('关闭后访客立刻出不来数据，留下的账号和提问一起清掉', async () => {
    assert.equal((await access({ enabled: false })).enabled, false);
    await h.call('g1', '/me', 'GET', undefined, 401);
    await h.call('g1', h.base + '/portal', 'GET', undefined, 401);
    await enter('g5', 404);
    for (const [table, where] of [['guest_visitors', '1=1'], ['users', "email LIKE 'guest-%'"], ['agent_runs', 'user NOT IN (SELECT id FROM users)'], ['chats', 'user NOT IN (SELECT id FROM users)']])
      assert.equal(h.db().prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`).get().n, 0, table);
    assert(h.db().prepare("SELECT 1 FROM audits WHERE action LIKE '关闭访客入口%'").get());
  });
});
