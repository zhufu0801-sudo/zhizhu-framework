// Flows: a trigger and steps from top to bottom, built on the page. Fictional data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, until } from './helpers/agent.mjs';

test('流程：记录触发、条件、审批（通过和驳回）、改记录、通知；试运行不写；流程写的不再触发；事件和定时', async (t) => {
  const h = await harness(t, { grounded: false, app: { flowIntervalMs: 100 } });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/tables', fl = h.base + '/flows';
  const stock = await h.call('owner', at, 'POST', { name: '库存', fields: [{ name: '品名', type: 'text' }, { name: '库存', type: 'number' }, { name: '安全库存', type: 'number' }, { name: '状态', type: 'select', options: ['正常', '已批准补货'] }] });
  const f = Object.fromEntries(stock.fields.map((x) => [x.name, x.id]));
  const add = async (values) => (await h.call('owner', at + '/' + stock.id + '/rows', 'POST', { values })).row;

  const options = await h.call('owner', fl);
  assert.deepEqual([options.flows, options.tables.map((x) => x.name), options.templates.length], [[], ['库存'], 3]);
  await h.call('member', fl, 'GET', undefined, 403);
  await h.call('owner', fl, 'POST', { name: '空', trigger: { type: 'manual' }, steps: [] }, 400);
  await h.call('owner', fl, 'POST', { name: '错', trigger: { type: 'manual' }, steps: [{ type: 'update', target: 'trigger', values: { [f['状态']]: '正常' } }] }, 400);

  const flow = await h.call('owner', fl, 'POST', {
    name: '低于安全库存要补货', trigger: { type: 'record', table: stock.id, on: ['create', 'update'], when: [] },
    steps: [
      { type: 'condition', match: 'all', conditions: [{ field: '库存', op: 'lt', value: '{安全库存}' }] },
      { type: 'approval', title: '补货 {品名}' },
      { type: 'update', target: 'trigger', values: { [f['状态']]: '已批准补货' } },
      { type: 'notify', to: 'admins', title: '{品名} 已批准补货（{库存} / {安全库存}）', body: '' },
    ],
  });

  // Enough stock: the condition stops it.
  await add({ [f['品名']]: '螺丝', [f['库存']]: 500, [f['安全库存']]: 100 });
  let runs = await until(async () => { const v = await h.call('owner', fl + '/' + flow.id); return v.runs.length ? v.runs : null; });
  assert.deepEqual([runs[0].state, runs[0].log.at(-1).message], ['stopped', '条件不满足，到此为止']);

  // Too little: it waits for approval in the usual inbox, then changes the record and tells administrators.
  const low = await add({ [f['品名']]: '钢板', [f['库存']]: 3, [f['安全库存']]: 10 });
  const pending = await until(async () => (await h.call('owner', h.base + '/approvals')).items.find((a) => a.plugin === '@flow'));
  assert.equal(pending.toolTitle['zh-CN'], '流程审批：补货 钢板');
  // The flow is the owner's, and the owner is the one who decides: the owner is still told there is something to approve.
  const asked = await until(async () => (await h.call('owner', h.base + '/notifications')).items.find((n) => n.kind === 'approval'));
  assert.equal(asked.title['zh-CN'], '待审批：流程审批：补货 钢板');
  assert.equal((await h.call('owner', fl + '/' + flow.id)).runs[0].state, 'waiting');
  await h.call('owner', h.base + '/approvals/' + pending.id + '/approve', 'POST', {});
  runs = await until(async () => { const v = await h.call('owner', fl + '/' + flow.id); return v.runs[0].state === 'done' ? v.runs : null; });
  assert.deepEqual(runs[0].log.map((x) => x.state), ['ok', 'waiting', 'ok', 'ok', 'ok']);
  const changed = (await h.call('owner', at + '/' + stock.id + '/rows/' + low.id)).row;
  assert.equal(changed.values[f['状态']], '已批准补货');
  assert.equal((await h.call('owner', at + '/' + stock.id + '/rows/' + low.id + '/history')).history[0].by, '流程（低于安全库存要补货）');
  // What the flow wrote did not start it again.
  assert.equal((await h.call('owner', fl + '/' + flow.id)).runs.length, 2);
  const bell = await until(async () => (await h.call('owner', h.base + '/notifications')).items.find((n) => n.link === '/flows'));
  assert.equal(bell.title['zh-CN'], '钢板 已批准补货（3 / 10）');

  // Rejected: it stops there and the record stays as it was.
  const other = await add({ [f['品名']]: '铝板', [f['库存']]: 1, [f['安全库存']]: 5 });
  const second = await until(async () => (await h.call('owner', h.base + '/approvals')).items.find((a) => a.plugin === '@flow' && a.state === 'pending'));
  await h.call('owner', h.base + '/approvals/' + second.id + '/reject', 'POST', { note: '先不买' });
  await until(async () => (await h.call('owner', fl + '/' + flow.id)).runs[0].state === 'stopped');
  assert.equal((await h.call('owner', at + '/' + stock.id + '/rows/' + other.id)).row.values[f['状态']], undefined);

  // A test run with a record of your choice: every step says what it would do; nothing is written or sent.
  const records = (await h.call('owner', fl + '/records?table=' + stock.id)).records;
  assert.equal(records[0].label, '铝板');
  const test = await h.call('owner', fl + '/' + flow.id + '/test', 'POST', { record: other.id });
  assert.deepEqual([test.test, test.state, test.log.map((x) => x.state)], [true, 'done', ['ok', 'test', 'test', 'test']]);
  assert.match(test.log[2].message, /会修改触发的记录 #3/);
  assert.equal((await h.call('owner', at + '/' + stock.id + '/rows/' + other.id + '/history')).history.length, 1);

  // A schedule due now (in the company's time zone) runs once.
  const zone = 'Asia/Tokyo', parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const daily = await h.call('owner', fl, 'POST', { name: '每天', trigger: { type: 'schedule', time: parts.hour + ':' + parts.minute, days: [1, 2, 3, 4, 5, 6, 7], timeZone: zone }, steps: [{ type: 'notify', to: 'owner', title: '每天 {today}', body: '' }] });
  await until(async () => (await h.call('owner', fl + '/' + daily.id)).runs.length === 1);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await h.call('owner', fl + '/' + daily.id)).runs.length, 1);
  // Switched off: nothing starts; edits need the current revision.
  const off = await h.call('owner', fl + '/' + flow.id, 'PUT', { ...flow, enabled: false, revision: flow.revision });
  await h.call('owner', fl + '/' + flow.id, 'PUT', { ...flow, revision: flow.revision }, 409);
  assert.equal(off.enabled, false);
  await add({ [f['品名']]: '铜', [f['库存']]: 0, [f['安全库存']]: 5 });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await h.call('owner', fl + '/' + flow.id)).runs.filter((r) => !r.test).length, 3);
  // Manual run of a flow that only notifies; deleting removes it and its runs.
  const manual = await h.call('owner', fl, 'POST', { name: '手动', trigger: { type: 'manual' }, steps: [{ type: 'notify', to: 'owner', title: '手动运行', body: '' }] });
  assert.equal((await h.call('owner', fl + '/' + manual.id + '/run', 'POST', {})).state, 'done');
  await h.call('owner', fl + '/' + manual.id, 'DELETE', {});
  await h.call('owner', fl + '/' + manual.id, 'GET', undefined, 404);

  // A deleted record starts a flow too, with what it held; such a flow cannot write to it any more.
  const removed = { type: 'record', table: stock.id, on: ['delete'], when: [] };
  assert.match((await h.call('owner', fl, 'POST', { name: '删了还改', trigger: removed, steps: [{ type: 'update', target: 'trigger', values: { [f['状态']]: '正常' } }] }, 400)).error, /删除记录时也运行的流程不能改触发的记录/);
  await h.call('owner', fl, 'POST', { name: '没选时机', trigger: { ...removed, on: [] }, steps: [{ type: 'notify', to: 'owner', title: 'x', body: '' }] }, 400);
  const onDelete = await h.call('owner', fl, 'POST', { name: '删除提醒', trigger: removed, steps: [{ type: 'notify', to: 'owner', title: '已删除 #{no} {品名}（库存 {库存}）', body: '' }] });
  await h.call('owner', at + '/' + stock.id + '/rows/' + other.id, 'DELETE', {});
  const gone = await until(async () => (await h.call('owner', h.base + '/notifications')).items.find((n) => /^已删除/.test(n.title['zh-CN'])));
  assert.equal(gone.title['zh-CN'], '已删除 #3 铝板（库存 1）');
  assert.deepEqual((await h.call('owner', fl + '/' + onDelete.id)).runs.map((r) => [r.cause, r.state]), [['record_delete', 'done']]);
});

test('流程通知“新增或修改这条记录的人”：员工录入后，批准和驳回都会告诉他本人', async (t) => {
  const h = await harness(t, { grounded: false, app: { flowIntervalMs: 100 } });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/tables', fl = h.base + '/flows';
  const orders = await h.call('owner', at, 'POST', { name: '订单', fields: [{ name: '订单号', type: 'text' }] });
  await h.call('owner', at + '/' + orders.id, 'PUT', { revision: orders.revision, editAccess: 'all' });
  const no = orders.fields[0].id;
  await h.call('owner', fl, 'POST', {
    name: '订单审批', trigger: { type: 'record', table: orders.id, on: ['create'], when: [] },
    steps: [{ type: 'approval', title: '新订单 {订单号}' }, { type: 'notify', to: 'trigger', title: '你录入的订单 {订单号} 已批准', body: '' }],
  });
  const mine = async () => (await h.call('member', h.base + '/notifications')).items.map((n) => [n.title['zh-CN'], n.link]);
  await h.call('member', at + '/' + orders.id + '/rows', 'POST', { values: { [no]: 'SO-1' } });
  const first = await until(async () => (await h.call('owner', h.base + '/approvals')).items.find((a) => a.state === 'pending'));
  await h.call('owner', h.base + '/approvals/' + first.id + '/approve', 'POST', {});
  await until(async () => (await mine()).length === 1);
  assert.deepEqual(await mine(), [['你录入的订单 SO-1 已批准', '/plugins/tables/index.html']]);
  await h.call('member', at + '/' + orders.id + '/rows', 'POST', { values: { [no]: 'SO-2' } });
  const second = await until(async () => (await h.call('owner', h.base + '/approvals')).items.find((a) => a.state === 'pending'));
  await h.call('owner', h.base + '/approvals/' + second.id + '/reject', 'POST', { note: '客户还没确认' });
  await until(async () => (await mine()).length === 2);
  assert.deepEqual((await mine())[0], ['审批被驳回：新订单 SO-2', '/plugins/tables/index.html']);
  // Entered by the owner: the owner is the one told (and nobody else).
  await h.call('owner', at + '/' + orders.id + '/rows', 'POST', { values: { [no]: 'SO-3' } });
  const third = await until(async () => (await h.call('owner', h.base + '/approvals')).items.find((a) => a.state === 'pending'));
  await h.call('owner', h.base + '/approvals/' + third.id + '/approve', 'POST', {});
  await until(async () => (await h.call('owner', h.base + '/notifications')).items.some((n) => n.title['zh-CN'] === '你录入的订单 SO-3 已批准'));
  assert.equal((await mine()).length, 2);
});
