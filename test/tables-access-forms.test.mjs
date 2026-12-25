// 9: data tables — field permissions for members, public forms (no sign-in), dragging Gantt bars.
// Fictional data in temporary companies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers/agent.mjs';
import { moveBar, movable } from '../plugins/tables/public/gantt-move.js';

async function company(t) {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/tables';
  let table = await h.call('owner', at, 'POST', { name: '客户（架空）', editAccess: 'all', fields: [
    { name: '客户名', type: 'text' }, { name: '担当', type: 'text' }, { name: '信用额度', type: 'number' }, { name: '内部评级', type: 'select', options: ['A', 'B', 'C'] },
  ] });
  table = await h.call('owner', at + '/' + table.id, 'PUT', { revision: table.revision, assistant: 'read' });
  const f = Object.fromEntries(table.fields.map((x) => [x.name, x.id]));
  const route = at + '/' + table.id;
  const row = (await h.call('owner', route + '/rows', 'POST', { values: { [f['客户名']]: '樱花工业（架空）', [f['担当']]: '佐藤', [f['信用额度']]: 5000000, [f['内部评级']]: 'B' } })).row;
  return { h, at, table, f, route, row };
}
const lock = async (h, route, table, id, value) => {
  const now = await h.call('owner', route);
  return h.call('owner', route + '/fields/' + id, 'PUT', { revision: now.revision, lock: value });
};

test('按列权限：成员只读的字段改不了；成员看不到的字段在列表、单条、历史、导出、搜索、助手里都没有；管理员照常', async (t) => {
  const { h, f, route, row, table } = await company(t);
  await lock(h, route, table, f['信用额度'], 'read');
  await lock(h, route, table, f['内部评级'], 'hide');
  // Normal: the member sees the read-only field and may change the others.
  const seen = await h.call('member', route);
  assert.deepEqual(seen.fields.map((x) => [x.name, x.lock || '']), [['客户名', ''], ['担当', ''], ['信用额度', 'read']]);
  await h.call('member', route + '/rows/' + row.id, 'PUT', { values: { [f['担当']]: '铃木' } });
  // Unauthorized: changing the read-only field, writing the hidden one, and adding a record with either.
  assert.match((await h.call('member', route + '/rows/' + row.id, 'PUT', { values: { [f['信用额度']]: 9000000 } }, 403)).error, /只有管理员和编辑者可以修改：“信用额度”/);
  await h.call('member', route + '/rows/' + row.id, 'PUT', { values: { [f['内部评级']]: 'A' } }, 400);
  await h.call('member', route + '/rows', 'POST', { values: { [f['客户名']]: '富士商事（架空）', [f['信用额度']]: 1 } }, 403);
  await h.call('member', route + '/rows', 'POST', { values: { [f['客户名']]: '富士商事（架空）' } });
  // Hidden everywhere a member reads.
  const list = await h.call('member', route + '/rows');
  assert.equal(list.rows.every((r) => !(f['内部评级'] in r.values)), true);
  assert.equal((await h.call('member', route + '/rows/' + row.id)).row.values[f['内部评级']], undefined);
  assert.equal((await h.call('member', route + '/rows?q=B')).matched, 0, 'search does not match a hidden value');
  const history = (await h.call('member', route + '/rows/' + row.id + '/history')).history;
  assert.equal(history.flatMap((x) => x.changes).some((c) => c.field === f['内部评级']), false);
  const csv = (await h.call('member', route + '/export')).csv;
  assert.equal(csv.includes('内部评级') || csv.includes(',B'), false, 'not in the export');
  assert.match((await h.call('owner', route + '/export')).csv, /内部评级/);
  const tool = await h.call('member', h.base + '/plugins/tables/tools/tables_list', 'POST', { arguments: {} });
  assert.equal(JSON.stringify(tool).includes('内部评级'), false, 'the assistant does not see it for the member');
  // The owner sees and changes everything; the hidden value survived the member's edit.
  const own = (await h.call('owner', route + '/rows/' + row.id)).row.values;
  assert.deepEqual([own[f['担当']], own[f['内部评级']]], ['铃木', 'B']);
  await h.call('owner', route + '/rows/' + row.id, 'PUT', { values: { [f['信用额度']]: 6000000 } });
  // Edge: the field naming a record cannot be hidden; a bad value is refused; a formula naming a hidden field is hidden too.
  assert.match((await h.call('owner', route + '/fields/' + f['客户名'], 'PUT', { revision: (await h.call('owner', route)).revision, lock: 'hide' }, 400)).error, /不能对成员隐藏/);
  await h.call('owner', route + '/fields/' + f['担当'], 'PUT', { revision: (await h.call('owner', route)).revision, lock: 'secret' }, 400);
  const withFormula = await h.call('owner', route + '/fields', 'POST', { revision: (await h.call('owner', route)).revision, name: '评级说明', type: 'formula', expr: '{内部评级}' });
  assert(withFormula.fields.some((x) => x.name === '评级说明'));
  assert.equal((await h.call('member', route)).fields.some((x) => x.name === '评级说明'), false);
  // Opening the field again gives it back to members.
  await lock(h, route, table, f['内部评级'], '');
  assert.equal((await h.call('member', route + '/rows/' + row.id)).row.values[f['内部评级']], 'B');
});

test('公开表单：不登录可以打开和提交；必填、只收表单上的字段、防机器人、频率上限；停止公开后链接失效；成员不能开', async (t) => {
  const { h, f, route, table } = await company(t);
  await lock(h, route, table, f['内部评级'], 'hide');
  const current = await h.call('owner', route);
  const views = [{ name: '新客户登记', kind: 'form', filters: [], hidden: [f['担当']], required: [f['客户名']], note: '请填写贵公司信息（架空）' }];
  // Unauthorized: a member cannot make it public.
  await h.call('member', route + '/views', 'PUT', { views: [{ ...views[0], public: true }] }, 403);
  const saved = await h.call('owner', route + '/views', 'PUT', { views: [{ ...views[0], public: true }] });
  const token = saved.views[0].public;
  assert.match(token, /^[0-9a-f]{40}$/);
  const hook = h.url('/hooks/tables/' + h.tenant + '/form');
  // Opened without any cookie: the form's own fields, no hidden ones, no field hidden from members.
  const form = await (await fetch(hook + '?k=' + token)).json();
  assert.deepEqual([form.title, form.note, form.fields.map((x) => x.name), form.required], ['新客户登记', '请填写贵公司信息（架空）', ['客户名', '信用额度'], [f['客户名']]]);
  const post = (body) => fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ k: token, ...body }) });
  // Normal.
  let r = await post({ values: { [f['客户名']]: '北辰物产（架空）', [f['信用额度']]: 300000 } });
  assert.equal(r.status, 200);
  const no = (await r.json()).no;
  const added = (await h.call('owner', route + '/rows')).rows.find((x) => x.no === no);
  assert.equal(added.values[f['客户名']], '北辰物产（架空）');
  const history = (await h.call('owner', route + '/rows/' + added.id + '/history')).history;
  assert.deepEqual([history[0].by, history[0].action], ['公开表单', 'create']);
  // Edge: required missing; a field not on the form; a hidden one; a bad token; a robot.
  assert.match((await (await post({ values: { [f['信用额度']]: 1 } })).json()).error, /请填写：客户名/);
  assert.equal((await post({ values: { [f['客户名']]: 'x', [f['担当']]: '我' } })).status, 400);
  assert.equal((await post({ values: { [f['客户名']]: 'x', [f['内部评级']]: 'A' } })).status, 400);
  assert.equal((await fetch(hook + '?k=' + '0'.repeat(40))).status, 404);
  const before = (await h.call('owner', route + '/rows')).total;
  assert.equal((await post({ values: { [f['客户名']]: '机器人' }, website: 'http://spam' })).status, 200);
  assert.equal((await h.call('owner', route + '/rows')).total, before, 'robot dropped quietly');
  // Rate limit: at most 20 a link in 10 minutes.
  let last = 0;
  for (let i = 0; i < 20; i++) last = (await post({ values: { [f['客户名']]: '连投 ' + i } })).status;
  assert.equal(last, 429);
  // Turning it off: the link stops working; on again makes a new link.
  const off = await h.call('owner', route + '/views', 'PUT', { views: [{ ...saved.views[0], public: false }] });
  assert.equal(off.views[0].public, undefined);
  assert.equal((await fetch(hook + '?k=' + token)).status, 404);
  const again = await h.call('owner', route + '/views', 'PUT', { views: [{ ...off.views[0], public: true }] });
  assert.notEqual(again.views[0].public, token);
  // Saving the view again keeps the same link.
  const kept = await h.call('owner', route + '/views', 'PUT', { views: [{ ...again.views[0], note: '改了说明' }] });
  assert.equal(kept.views[0].public, again.views[0].public);
  void current;
});

test('甘特图拖动：整条移动、只拖结束日期（不早于开始）；公式日期不能拖；改日期走普通的记录修改（成员只读时被拦）', async (t) => {
  assert.deepEqual(moveBar({ start: '2026-12-28', end: '2027-01-02', startField: 's', endField: 'e' }, 3), { s: '2026-12-31', e: '2027-01-05' });
  assert.deepEqual(moveBar({ start: '2026-12-28', end: '', startField: 's', endField: '' }, -2), { s: '2026-12-26' });
  assert.deepEqual(moveBar({ start: '2026-12-28', end: '2027-01-02', startField: 's', endField: 'e' }, 2, 'end'), { e: '2027-01-04' });
  assert.deepEqual(moveBar({ start: '2026-12-28', end: '2027-01-02', startField: 's', endField: 'e' }, -30, 'end'), { e: '2026-12-28' });
  assert.equal(moveBar({ start: '2026-12-28', end: '2026-12-28', startField: 's', endField: 'e' }, -1, 'end'), null);
  assert.equal(moveBar({ start: '2026-12-28', startField: 's', endField: '' }, 1, 'end'), null);
  assert.equal(moveBar({ start: '', startField: 's' }, 1), null);
  assert.equal(movable(true, { type: 'date' }, { type: 'formula' }), false);
  assert.equal(movable(true, { type: 'date', lock: 'read' }, null), false);
  assert.equal(movable(false, { type: 'date' }, null), false);
  assert.equal(movable(true, { type: 'date' }, { type: 'date' }), true);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/tables';
  const table = await h.call('owner', at, 'POST', { name: '生产计划（架空）', editAccess: 'all', fields: [{ name: '工单', type: 'text' }, { name: '开始', type: 'date' }, { name: '结束', type: 'date' }] });
  const [, s, e] = table.fields.map((x) => x.id), route = at + '/' + table.id;
  const row = (await h.call('owner', route + '/rows', 'POST', { values: { f1: 'WO-001 办公椅 20 把', [s]: '2026-12-28', [e]: '2027-01-02' } })).row;
  const values = moveBar({ start: '2026-12-28', end: '2027-01-02', startField: s, endField: e }, 3);
  await h.call('member', route + '/rows/' + row.id, 'PUT', { values });
  const after = (await h.call('owner', route + '/rows/' + row.id)).row.values;
  assert.deepEqual([after[s], after[e]], ['2026-12-31', '2027-01-05']);
  await h.call('owner', route + '/fields/' + e, 'PUT', { revision: (await h.call('owner', route)).revision, lock: 'read' });
  await h.call('member', route + '/rows/' + row.id, 'PUT', { values: moveBar({ start: '2026-12-31', end: '2027-01-05', startField: s, endField: e }, 1) }, 403);
});
