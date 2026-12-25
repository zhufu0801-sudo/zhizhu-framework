// Data sync: rules that keep two tables the same. The plan of a run is tested by itself; the rest goes through
// the HTTP routes with 知筑's own tables and the demo ERP (Teable as a source is tested with the Teable plugin).
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, until } from './helpers/agent.mjs';
import { plan, plain } from '../modules/sync/service.mjs';

test('同步计划：单向、双向、冲突、新增、删除、空的和重复的关键字段', () => {
  assert.deepEqual(['40', '40.00', ' 7 ', null, ['a', 'b'], { title: '东海' }, '007x'].map(plain), ['40', '40', '7', '', 'a、b', '东海', '007x']);
  const row = (id, k, v) => ({ id, values: { k, v } }), pairs = [['k', 'k'], ['v', 'v']];
  const run = (def, a, b, links = new Map()) => plan({ lead: 'a', deletes: false, pairs, ...def }, a, b, links);
  const ops = (r) => r.actions.map((x) => [x.op, x.side, x.key, x.values || null]);
  // One way: B is made like A; what only B has is left alone; a number spelt differently is no difference.
  let r = run({ direction: 'a2b' }, [row('a1', 'K1', '1'), row('a2', 'K2', '2'), row('a3', 'K3', '3.0')], [row('b1', 'K1', 'x'), row('b3', 'K3', 3), row('b9', 'K9', '9')]);
  assert.deepEqual(ops(r), [['update', 'b', 'K1', { v: '1' }], ['create', 'b', 'K2', { k: 'K2', v: '2' }]]);
  assert.deepEqual([r.stats.same, r.stats.toB, r.stats.addB, r.stats.addA], [1, 1, 1, 0]);
  // Both ways, first meeting: new ones go across, a difference follows the leading side and counts as a conflict.
  r = run({ direction: 'both', lead: 'b' }, [row('a1', 'K1', '1'), row('a2', 'K2', '2')], [row('b1', 'K1', 'x'), row('b3', 'K3', '3')]);
  assert.deepEqual(ops(r), [['update', 'a', 'K1', { v: 'x' }], ['create', 'b', 'K2', { k: 'K2', v: '2' }], ['create', 'a', 'K3', { k: 'K3', v: '3' }]]);
  assert.equal(r.stats.conflicts, 1);
  // Both ways, after a run: the side that changed since then is copied; both changed: the leading side.
  const seen = plan({ direction: 'both', lead: 'a', deletes: false, pairs }, [row('a1', 'K1', '1'), row('a2', 'K2', '2'), row('a3', 'K3', '3')], [row('b1', 'K1', '1'), row('b2', 'K2', '2'), row('b3', 'K3', '3')], new Map()).links;
  assert.equal(seen.size, 3);
  r = run({ direction: 'both' }, [row('a1', 'K1', '1'), row('a2', 'K2', 'A2'), row('a3', 'K3', 'A3')], [row('b1', 'K1', 'B1'), row('b2', 'K2', '2'), row('b3', 'K3', 'B3')], seen);
  assert.deepEqual(ops(r), [['update', 'a', 'K1', { v: 'B1' }], ['update', 'b', 'K2', { v: 'A2' }], ['update', 'b', 'K3', { v: 'A3' }]]);
  assert.equal(r.stats.conflicts, 1);
  // Deleted on one side: kept on the other and not added back; carried over only when the rule says so.
  r = run({ direction: 'both' }, [row('a1', 'K1', '1')], [row('b1', 'K1', '1'), row('b2', 'K2', '2')], seen);
  assert.deepEqual([ops(r), r.stats.missing, r.links.has('K2'), r.links.has('K3')], [[], 1, true, false]);
  r = run({ direction: 'both', deletes: true }, [row('a1', 'K1', '1')], [row('b1', 'K1', '1'), row('b2', 'K2', '2')], seen);
  assert.deepEqual(ops(r), [['remove', 'b', 'K2', null]]);
  // One way: the mirrored side gets a record back that was deleted there; with deletions carried over, what A
  // no longer has is removed from B.
  r = run({ direction: 'a2b' }, [row('a1', 'K1', '1'), row('a2', 'K2', '2')], [row('b1', 'K1', '1')], seen);
  assert.deepEqual(ops(r), [['create', 'b', 'K2', { k: 'K2', v: '2' }]]);
  r = run({ direction: 'a2b', deletes: true }, [row('a1', 'K1', '1')], [row('b1', 'K1', '1'), row('b2', 'K2', '2')], seen);
  assert.deepEqual(ops(r), [['remove', 'b', 'K2', null]]);
  r = run({ direction: 'a2b', deletes: true }, [row('a1', 'K1', '1')], [row('b1', 'K1', '1'), row('b7', 'K7', '7')], seen);
  assert.deepEqual(ops(r), []); // K7 was never in A: it is B's own
  // No key, or a key several records share: left alone and reported.
  r = run({ direction: 'both' }, [row('a0', '', 'x'), row('a1', 'K1', '1'), row('a1b', 'K1', '1b'), row('a2', 'K2', '2')], [row('b1', 'K1', 'x'), row('b2', 'K2', '2')]);
  assert.deepEqual([ops(r), r.stats.noKey, r.stats.duplicates, r.stats.same], [[], 1, ['K1'], 1]);
  // An empty value clears the other side; a new record carries only what is filled in.
  r = run({ direction: 'a2b' }, [row('a1', 'K1', ''), row('a2', 'K2', '')], [row('b1', 'K1', 'old')]);
  assert.deepEqual(ops(r), [['update', 'b', 'K1', { v: '' }], ['create', 'b', 'K2', { k: 'K2' }]]);
});

test('数据同步：两张数据表双向同步、冲突、删除、单向覆盖；写入的不启动流程；有人改动后很快同步', async (t) => {
  const h = await harness(t, { grounded: false, app: { flowIntervalMs: 100, syncIntervalMs: 100 } });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/tables', sy = h.base + '/sync';
  const A = await h.call('owner', at, 'POST', { name: '订单A', fields: [{ name: '订单号', type: 'text' }, { name: '数量', type: 'number' }, { name: '状态', type: 'text' }] });
  const B = await h.call('owner', at, 'POST', { name: '订单B', fields: [{ name: '单号', type: 'text' }, { name: '件数', type: 'number' }, { name: '状态', type: 'text' }, { name: '加倍', type: 'formula', expr: '{件数}*2' }] });
  const fa = Object.fromEntries(A.fields.map((x) => [x.name, x.id])), fb = Object.fromEntries(B.fields.map((x) => [x.name, x.id]));
  const add = async (table, values) => (await h.call('owner', at + '/' + table.id + '/rows', 'POST', { values })).row;
  const rows = async (table, f) => (await h.call('owner', at + '/' + table.id + '/rows')).rows.map((r) => Object.values(f).slice(0, 3).map((id) => r.values[id] ?? '').join('|')).sort();
  const a1 = await add(A, { [fa.订单号]: 'SO-1', [fa.数量]: 10, [fa.状态]: '新' });
  await add(A, { [fa.订单号]: 'SO-2', [fa.数量]: 20, [fa.状态]: '新' });
  const b1 = await add(B, { [fb.单号]: 'SO-1', [fb.件数]: 11, [fb.状态]: '新' });
  await add(B, { [fb.单号]: 'SO-3', [fb.件数]: 30, [fb.状态]: '旧' });
  // A flow on table B: what a sync writes must not start it.
  const flow = await h.call('owner', h.base + '/flows', 'POST', { name: 'B 有变化', trigger: { type: 'record', table: B.id, on: ['create', 'update', 'delete'], when: [] }, steps: [{ type: 'notify', to: 'owner', title: 'B {单号}', body: '' }] });

  const listed = await h.call('owner', sy);
  assert.deepEqual([listed.rules, listed.problems, listed.tables.map((x) => [x.name, x.source, x.readOnly])], [[], [], [['订单A', 'tables', false], ['订单B', 'tables', false]]]);
  assert.equal(listed.tables[1].fields.find((x) => x.name === '加倍').fixed, true);
  await h.call('member', sy, 'GET', undefined, 403);
  const rule = { name: '订单两边一致', a: A.id, b: B.id, direction: 'both', lead: 'a', minutes: 5, pairs: [[fa.订单号, fb.单号], [fa.数量, fb.件数], [fa.状态, fb.状态]] };
  assert.match((await h.call('owner', sy, 'POST', { ...rule, b: A.id }, 400)).error, /两边不能是同一张表/);
  assert.match((await h.call('owner', sy, 'POST', { ...rule, pairs: [] }, 400)).error, /关键字段/);
  assert.match((await h.call('owner', sy, 'POST', { ...rule, pairs: [['', fb.单号]] }, 400)).error, /请选择两边用来对上记录的关键字段/);
  assert.match((await h.call('owner', sy, 'POST', { ...rule, pairs: [...rule.pairs.slice(0, 2), [fa.状态, fb.加倍]] }, 400)).error, /“加倍”是算出来的或关联、附件字段，不能被写入/);
  assert.match((await h.call('owner', sy, 'POST', { ...rule, pairs: [...rule.pairs, [fa.数量, fb.状态]] }, 400)).error, /同一个字段只能对应一次/);
  // Reading a computed field is fine when that side is not written.
  await h.call('owner', sy, 'POST', { ...rule, name: '只读公式', direction: 'b2a', pairs: [rule.pairs[0], [fa.数量, fb.加倍]] });
  let made = await h.call('owner', sy, 'POST', { ...rule, enabled: true });
  assert.deepEqual([made.enabled, made.revision, made.state], [false, 1, {}]);

  // Looking first writes nothing.
  const look = await h.call('owner', sy + '/' + made.id + '/preview', 'POST', {});
  assert.deepEqual([look.stats.toB, look.stats.addA, look.stats.addB, look.stats.conflicts, look.sample.map((x) => x.op + ' ' + x.side + ' ' + x.key)], [1, 1, 1, 1, ['update b SO-1', 'create b SO-2', 'create a SO-3']]);
  assert.deepEqual(await rows(B, fb), ['SO-1|11|新', 'SO-3|30|旧']);
  // A run: the leading side wins where they differed, new records go both ways.
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.deepEqual([made.state.ok, made.state.written, made.state.error], [true, 3, '']);
  assert.match(made.state.text, /表 B：新增 1，更新 1；表 A：新增 1，更新 0；一致 0 条；两边内容冲突 1 条/);
  assert.deepEqual([await rows(A, fa), await rows(B, fb)], [['SO-1|10|新', 'SO-2|20|新', 'SO-3|30|旧'], ['SO-1|10|新', 'SO-2|20|新', 'SO-3|30|旧']]);
  assert.equal((await h.call('owner', sy + '/' + made.id + '/run', 'POST', {})).state.text, '两边一致，没有要写的；一致 3 条');

  // Changed on one side each: both arrive. Changed on both: the leading side (A).
  await h.call('owner', at + '/' + A.id + '/rows/' + a1.id, 'PUT', { values: { [fa.数量]: 12 } });
  await h.call('owner', at + '/' + B.id + '/rows/' + b1.id, 'PUT', { values: { [fb.状态]: '已发货' } });
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.match(made.state.text, /两边内容冲突 1 条/);
  assert.deepEqual(await rows(B, fb), ['SO-1|12|新', 'SO-2|20|新', 'SO-3|30|旧']);
  const b3 = (await h.call('owner', at + '/' + B.id + '/rows')).rows.find((r) => r.values[fb.单号] === 'SO-3');
  await h.call('owner', at + '/' + B.id + '/rows/' + b3.id, 'PUT', { values: { [fb.状态]: '完成', [fb.件数]: '' } });
  await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.deepEqual(await rows(A, fa), ['SO-1|12|新', 'SO-2|20|新', 'SO-3||完成']);

  // Deleted in B: A keeps it and B does not get it back. With "删除也同步" the next run deletes it in A too.
  await h.call('owner', at + '/' + B.id + '/rows/' + b3.id, 'DELETE', {});
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.match(made.state.text, /一边已删除、另一边保留 1 条/);
  assert.deepEqual([(await rows(A, fa)).length, (await rows(B, fb)).length], [3, 2]);
  made = await h.call('owner', sy + '/' + made.id, 'PUT', { ...rule, deletes: true, revision: made.revision });
  await h.call('owner', sy + '/' + made.id, 'PUT', { ...rule, deletes: true, revision: 1 }, 409);
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.match(made.state.text, /表 A：新增 0，更新 0，删除 1/);
  assert.deepEqual(await rows(A, fa), ['SO-1|12|新', 'SO-2|20|新']);

  // Nothing a run wrote started the flow on B: its three runs are the two edits and the delete made by hand.
  const flowRuns = async () => (await h.call('owner', h.base + '/flows/' + flow.id)).runs.length;
  await until(async () => (await flowRuns()) === 3);
  // Turned on: a record added by hand reaches the other table within seconds, without anyone running the rule.
  made = await h.call('owner', sy + '/' + made.id, 'PUT', { only: 'enabled', enabled: true, revision: made.revision });
  assert.equal(made.enabled, true);
  // Turning it on runs it once; the record below comes after that run.
  const before = made.state.at;
  await until(async () => (await h.call('owner', sy + '/' + made.id)).state.at !== before);
  await add(A, { [fa.订单号]: 'SO-9', [fa.数量]: 9, [fa.状态]: '新' });
  assert.equal((await rows(B, fb)).includes('SO-9|9|新'), false);
  await until(async () => (await rows(B, fb)).includes('SO-9|9|新'), 8000);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await flowRuns(), 3);
  const log = (await h.call('owner', h.base + '/audit')).map((x) => x.action);
  assert(log.some((x) => /^数据同步（订单两边一致）：写了 1 条/.test(x)) && log.some((x) => x === '启用数据同步规则：订单两边一致'));

  // One way: B follows A; an edit in B is put back, a record only B has is left alone.
  made = await h.call('owner', sy + '/' + made.id, 'PUT', { ...rule, direction: 'a2b', revision: made.revision });
  assert.equal(made.enabled, false);
  await h.call('owner', at + '/' + B.id + '/rows/' + b1.id, 'PUT', { values: { [fb.件数]: 999 } });
  await add(B, { [fb.单号]: 'B-ONLY', [fb.件数]: 1, [fb.状态]: 'x' });
  await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.deepEqual([await rows(A, fa), await rows(B, fb)], [['SO-1|12|新', 'SO-2|20|新', 'SO-9|9|新'], ['B-ONLY|1|x', 'SO-1|12|新', 'SO-2|20|新', 'SO-9|9|新']]);

  // A table that is gone: the run says so on the rule; deleting the rule touches no data.
  await h.call('owner', at + '/' + B.id, 'DELETE', { confirm: '订单B' });
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.deepEqual([made.state.ok, !!made.state.error], [false, true]);
  // Told once, when it goes from working to failing; the status page lists it while it is enabled and failing.
  const told = async () => (await h.call('owner', h.base + '/notifications')).items.filter((n) => n.title['zh-CN'] === '数据同步出错：订单两边一致');
  assert.equal((await told()).length, 1);
  await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.equal((await told()).length, 1);
  made = await h.call('owner', sy + '/' + made.id);
  made = await h.call('owner', sy + '/' + made.id, 'PUT', { only: 'enabled', enabled: true, revision: made.revision });
  await until(async () => (await h.call('owner', h.base + '/start')).issues.some((i) => i.code === 'sync_failed' && i.params.count === 1));
  await h.call('owner', sy + '/' + made.id, 'DELETE', {});
  assert.equal((await h.call('owner', sy)).rules.length, 1);
  assert.equal((await rows(A, fa)).length, 3);
});

test('数据同步：ERP 库存只能读出来，同步进一张数据表', async (t) => {
  const h = await harness(t, { grounded: false, app: { syncIntervalMs: 100 } });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/plugins/erp', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/erp/connections', 'POST', { name: '演示 ERP', adapter: 'demo', config: {} });
  await h.call('owner', h.base + '/erp/sync', 'POST', {});
  const at = h.base + '/tables', sy = h.base + '/sync';
  const mirror = await h.call('owner', at, 'POST', { name: '库存镜像', fields: [{ name: '键', type: 'text' }, { name: '品名', type: 'text' }, { name: '库存', type: 'number' }, { name: '备注', type: 'text' }] });
  const f = Object.fromEntries(mirror.fields.map((x) => [x.name, x.id]));
  const erp = (await h.call('owner', sy)).tables.find((x) => x.id === 'erp:stock');
  assert.deepEqual([erp.name, erp.readOnly, erp.fields.map((x) => x.name)], ['ERP · 库存', true, ['编码@仓库', '物料编码', '品名', '仓库', '库存', '单位', '工厂', 'ERP 更新时间']]);
  const rule = { name: 'ERP 库存进表', a: 'erp:stock', b: mirror.id, direction: 'a2b', minutes: 10, pairs: [['key', f.键], ['name', f.品名], ['qty', f.库存]] };
  assert.match((await h.call('owner', sy, 'POST', { ...rule, direction: 'both' }, 400)).error, /“ERP · 库存”只能读，不能往里写/);
  let made = await h.call('owner', sy, 'POST', rule);
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.match(made.state.text, /表 B：新增 5，更新 0/);
  const list = async () => (await h.call('owner', at + '/' + mirror.id + '/rows')).rows;
  const steel = (await list()).find((r) => r.values[f.键] === 'M-1001@W-MAIN');
  assert.deepEqual([steel.values[f.品名], steel.values[f.库存]], ['演示钢管 Φ25', 420]);
  // Someone's own column is theirs; a synced number changed by hand is put back.
  await h.call('owner', at + '/' + mirror.id + '/rows/' + steel.id, 'PUT', { values: { [f.库存]: 1, [f.备注]: '月底盘点' } });
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  const again = (await list()).find((r) => r.id === steel.id);
  assert.deepEqual([again.values[f.库存], again.values[f.备注], made.state.written], [420, '月底盘点', 1]);
  // Turned on, the stock changing in the ERP reaches the table at once, not at the rule's 10-minute interval.
  made = await h.call('owner', sy + '/' + made.id, 'PUT', { only: 'enabled', enabled: true, revision: made.revision });
  await until(async () => (await h.call('owner', sy + '/' + made.id)).state.at !== made.state.at);
  h.db().prepare("UPDATE plg_erp__demo_stock SET qty=777,updated=? WHERE code='M-1001' AND warehouse='W-MAIN'").run(new Date(Date.now() + 1000).toISOString());
  await h.call('owner', h.base + '/erp/sync', 'POST', {});
  await until(async () => (await list()).find((r) => r.id === steel.id).values[f.库存] === 777, 8000);
});

test('数据同步：数据表里登记的出入库写进 ERP，ERP 的结果（状态、单号）回到数据表；写进 ERP 的不能再改', async (t) => {
  const h = await harness(t, { grounded: false, app: { syncIntervalMs: 100 } });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/plugins/erp', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/erp/connections', 'POST', { name: '演示 ERP', adapter: 'demo', config: {} });
  await h.call('owner', h.base + '/erp/sync', 'POST', {});
  const factory = (await h.call('owner', h.base + '/erp/sites', 'POST', { kind: 'factory', code: 'F1', name: '一厂' })).factories.find((x) => x.code === 'F1');
  await h.call('owner', h.base + '/erp/sites', 'POST', { kind: 'warehouse', code: 'W-MAIN', name: '主仓库', parent: factory.id });
  const at = h.base + '/tables', sy = h.base + '/sync';
  const book = await h.call('owner', at, 'POST', { name: '出入库登记', fields: [{ name: '单号', type: 'text' }, { name: '物料', type: 'text' }, { name: '数量', type: 'number' }, { name: '方向', type: 'select', options: ['入库', '出库'] }, { name: '仓库', type: 'text' }, { name: '状态', type: 'text' }, { name: 'ERP 单号', type: 'text' }, { name: '原因', type: 'text' }] });
  const f = Object.fromEntries(book.fields.map((x) => [x.name, x.id]));
  const add = (values) => h.call('owner', at + '/' + book.id + '/rows', 'POST', { values: Object.fromEntries(Object.entries(values).map(([k, v]) => [f[k], v])) });
  await add({ 单号: 'IN-001', 物料: 'M-1001', 数量: 30, 方向: '入库', 仓库: 'W-MAIN' });
  await add({ 单号: 'OUT-001', 物料: 'M-1001', 数量: 5, 方向: '出库', 仓库: 'w-main' });
  await add({ 单号: 'BAD-1', 物料: 'M-1001', 数量: 1, 方向: '入库', 仓库: '不存在' });
  const moves = (await h.call('owner', sy)).tables.find((x) => x.id === 'erp:moves');
  assert.deepEqual([moves.name, !!moves.readOnly, moves.fields.map((x) => x.name)], ['ERP · 出入库（写进 ERP）', false, ['登记号', '物料编码或条码', '品名', '数量', '方向', '仓库', '备注', '状态', 'ERP 单号', '原因', '登记时间']]);
  const rule = { name: '出入库写进 ERP', a: book.id, b: 'erp:moves', direction: 'both', lead: 'a', minutes: 10, pairs: [[f.单号, 'key'], [f.物料, 'code'], [f.数量, 'qty'], [f.方向, 'direction'], [f.仓库, 'warehouse'], [f.状态, 'status'], [f['ERP 单号'], 'ref'], [f.原因, 'error']] };
  let made = await h.call('owner', sy, 'POST', rule);
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.equal(made.state.ok, false);
  assert.match(made.state.error, /“BAD-1”：没有仓库“不存在”/);
  const scans = async () => (await h.call('owner', h.base + '/erp/scans')).scans;
  await until(async () => (await scans()).filter((s) => s.status === 'synced').length === 2, 8000);
  assert.deepEqual((await scans()).map((s) => [s.source, s.code, s.qty, s.direction, s.warehouseCode]).sort(), [['sync', 'M-1001', 30, 'in', 'W-MAIN'], ['sync', 'M-1001', 5, 'out', 'W-MAIN']]);
  // The ERP's answer comes back: run again (enabled rules do it by themselves when the queue moves).
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  const rows = async () => Object.fromEntries((await h.call('owner', at + '/' + book.id + '/rows')).rows.map((r) => [r.values[f.单号], r.values]));
  let now = await rows();
  assert.deepEqual([now['IN-001'][f.状态], !!now['IN-001'][f['ERP 单号']], now['OUT-001'][f.状态]], ['已写入', true, '已写入']);
  // A second run books nothing twice.
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.equal((await scans()).length, 2);
  // Booked: changing the quantity is refused (a reversal is a new movement); a fixed bad row goes through.
  const inRow = (await h.call('owner', at + '/' + book.id + '/rows')).rows.find((r) => r.values[f.单号] === 'IN-001');
  await h.call('owner', at + '/' + book.id + '/rows/' + inRow.id, 'PUT', { values: { [f.数量]: 31 } });
  const bad = (await h.call('owner', at + '/' + book.id + '/rows')).rows.find((r) => r.values[f.单号] === 'BAD-1');
  await h.call('owner', at + '/' + book.id + '/rows/' + bad.id, 'PUT', { values: { [f.仓库]: '主仓库' } });
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.match(made.state.error, /“IN-001”：这笔已经写进 ERP/);
  await until(async () => (await scans()).length === 3 && (await scans()).every((s) => s.status === 'synced'), 8000);
  // Turned on: the ERP's answer reaches the table by itself.
  made = await h.call('owner', sy + '/' + made.id, 'PUT', { only: 'enabled', enabled: true, revision: made.revision });
  await until(async () => (await rows())['BAD-1'][f.状态] === '已写入', 8000);
  now = await rows();
  assert.equal(now['IN-001'][f.数量], 31); // the table keeps what was typed; the ERP keeps 30 and the rule reports it
});

test('数据同步：进销存（库存、订单可读，出入库可以新增）和记账（只读，只有能看账的人看得到）', async (t) => {
  const h = await harness(t, { grounded: false, app: { syncIntervalMs: 100 } });
  for (const name of ['tables', 'inventory', 'finance']) await h.call('owner', h.base + '/plugins/' + name, 'PUT', { revision: 0, enabled: true });
  const invite = await h.call('owner', h.base + '/invites', 'POST', { role: 'editor' });
  await h.call('editor', '/register', 'POST', { email: 'editor@agent.test', password: 'test-password-123', name: 'editor', invite: invite.token });
  await h.call('owner', h.base + '/inventory/products', 'POST', { code: 'M-001', name: '螺丝', unit: '个', safety: 10, opening: 30 });
  const [cash] = await h.call('owner', h.base + '/finance/accounts', 'POST', { name: '现金', kind: 'cash' });
  await h.call('owner', h.base + '/finance/entries', 'POST', { kind: 'income', amount: 500, category: '销售收入', account: cash.id, party: '虚构客户', ref: 'INV-1' });
  const at = h.base + '/tables', sy = h.base + '/sync';
  const ids = (list) => list.tables.map((x) => x.id);
  assert.deepEqual(ids(await h.call('owner', sy)).filter((x) => /^(inventory|finance):/.test(x)).sort(), ['finance:balances', 'finance:entries', 'inventory:moves', 'inventory:orders', 'inventory:stock']);
  assert.deepEqual(ids(await h.call('editor', sy)).filter((x) => /^finance:/.test(x)), []);

  // Movements typed into a table are booked in 进销存, once; the stock comes back into another table.
  const book = await h.call('owner', at, 'POST', { name: '到货登记', fields: [{ name: '号', type: 'text' }, { name: '编码', type: 'text' }, { name: '数量', type: 'number' }, { name: '方向', type: 'text' }] });
  const f = Object.fromEntries(book.fields.map((x) => [x.name, x.id]));
  for (const [no, qty, dir] of [['A1', 20, '入库'], ['A2', 5, '出库'], ['A3', 999, '出库']]) await h.call('owner', at + '/' + book.id + '/rows', 'POST', { values: { [f.号]: no, [f.编码]: 'm-001', [f.数量]: qty, [f.方向]: dir } });
  let rule = await h.call('owner', sy, 'POST', { name: '到货进进销存', a: book.id, b: 'inventory:moves', direction: 'a2b', minutes: 10, pairs: [[f.号, 'key'], [f.编码, 'code'], [f.数量, 'qty'], [f.方向, 'kind']] });
  rule = await h.call('owner', sy + '/' + rule.id + '/run', 'POST', {});
  assert.match(rule.state.error, /“A3”：库存不足/);
  rule = await h.call('owner', sy + '/' + rule.id + '/run', 'POST', {});
  const stock = async () => (await h.call('owner', h.base + '/inventory')).products.find((p) => p.code === 'M-001').stock;
  assert.equal(await stock(), 45);
  const moved = (await h.call('owner', h.base + '/inventory/movements')).filter((m) => m.ref?.startsWith?.('sync:') || /数据同步/.test(m.by));
  assert.equal(moved.length, 2);
  const mirror = await h.call('owner', at, 'POST', { name: '库存镜像', fields: [{ name: '编码', type: 'text' }, { name: '库存', type: 'number' }, { name: '低', type: 'text' }] });
  const g = Object.fromEntries(mirror.fields.map((x) => [x.name, x.id]));
  let copy = await h.call('owner', sy, 'POST', { name: '库存镜像', a: 'inventory:stock', b: mirror.id, direction: 'a2b', minutes: 10, pairs: [['code', g.编码], ['stock', g.库存], ['low', g.低]] });
  copy = await h.call('owner', sy + '/' + copy.id + '/run', 'POST', {});
  const mirrored = async () => (await h.call('owner', at + '/' + mirror.id + '/rows')).rows[0].values;
  assert.deepEqual(await mirrored(), { [g.编码]: 'M-001', [g.库存]: 45 });
  // Turned on: a movement on the 进销存 page reaches the mirror by itself.
  await h.call('owner', sy + '/' + copy.id, 'PUT', { only: 'enabled', enabled: true, revision: copy.revision });
  const product = (await h.call('owner', h.base + '/inventory')).products[0];
  await h.call('owner', h.base + '/inventory/movements', 'POST', { product: product.id, kind: 'out', reason: 'sale', qty: 40 });
  await until(async () => (await mirrored())[g.库存] === 5 && (await mirrored())[g.低] === '是', 8000);

  // The books: the owner copies them into a table only the owner can see.
  const books = await h.call('owner', at, 'POST', { name: '收支（只给老板看）', fields: [{ name: '编号', type: 'text' }, { name: '金额', type: 'number' }, { name: '单位', type: 'text' }, { name: '状态', type: 'text' }] });
  await h.call('owner', at + '/' + books.id, 'PUT', { revision: (await h.call('owner', at + '/' + books.id)).revision, viewAccess: 'admin' });
  const k = Object.fromEntries(books.fields.map((x) => [x.name, x.id]));
  let money = await h.call('owner', sy, 'POST', { name: '收支', a: 'finance:entries', b: books.id, direction: 'a2b', minutes: 10, pairs: [['id', k.编号], ['amount', k.金额], ['party', k.单位], ['status', k.状态]] });
  money = await h.call('owner', sy + '/' + money.id + '/run', 'POST', {});
  const entry = (await h.call('owner', at + '/' + books.id + '/rows')).rows[0].values;
  assert.deepEqual([entry[k.金额], entry[k.单位], entry[k.状态]], [500, '虚构客户', '已收付']);
  await h.call('editor', sy, 'POST', { name: '偷看', a: 'finance:entries', b: books.id, direction: 'a2b', minutes: 10, pairs: [['id', k.编号]] }, 400);
});
