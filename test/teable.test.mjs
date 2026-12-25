// The Teable plugin against a local stand-in for Teable's REST API (the endpoints and bodies follow
// Teable's API reference; this does not show how a real Teable behaves).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { harness, until } from './helpers/agent.mjs';
import { apiOrigin, plainCell, plainRecord } from '../plugins/teable/plugin.mjs';
import { frameSources } from '../modules/core/http.mjs';

async function fakeTeable(t) {
  const calls = [];
  const tables = [{ id: 'tblOrders', name: '订单' }, { id: 'tblStock', name: '库存' }];
  const erpFields = ['物料编码', '品名', '仓库', '库存', '单位', 'ERP 更新时间'].map((name, i) => ({ id: 'e' + i, name, type: name === '库存' ? 'number' : 'singleLineText' }));
  const fields = { tblOrders: [{ id: 'f1', name: '订单号', type: 'singleLineText' }, { id: 'f2', name: '数量', type: 'number' }, { id: 'f3', name: '状态', type: 'singleSelect', options: { choices: [{ name: '生产中' }, { name: '已发货' }, { name: '已完成' }] } }, { id: 'f4', name: '金额', type: 'formula' }], tblStock: [{ id: 'f1', name: '品名', type: 'singleLineText' }] };
  const records = { tblOrders: [{ id: 'rec1', fields: { 订单号: 'SO-1', 数量: 10, 状态: '生产中', 金额: 100, 客户: [{ id: 'recC1', title: '东海精密' }] } }, { id: 'rec2', fields: { 订单号: 'SO-2', 数量: 5, 状态: '已发货' } }], tblStock: Array.from({ length: 450 }, (_, i) => ({ id: 'recS' + i, fields: { 品名: '物料 ' + i } })) };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const u = new URL(req.url, 'http://x'), body = raw ? JSON.parse(raw) : undefined;
    calls.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body, auth: req.headers.authorization });
    const send = (status, json) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(json)); };
    if (req.headers.authorization !== 'Bearer teable-token') return send(401, { message: 'Unauthorized' });
    let m;
    if (req.method === 'GET' && u.pathname === '/api/base/bseDemo/table') return send(200, tables);
    if (req.method === 'GET' && (m = u.pathname.match(/^\/api\/table\/(\w+)\/field$/)) && fields[m[1]]) return send(200, fields[m[1]]);
    if ((m = u.pathname.match(/^\/api\/table\/(\w+)\/record$/)) && records[m[1]]) {
      if (req.method === 'GET') { const skip = Number(u.searchParams.get('skip') || 0), take = Number(u.searchParams.get('take') || 100); return send(200, { records: records[m[1]].slice(skip, skip + take) }); }
      if (req.method === 'PATCH') { for (const r of body.records) Object.assign(records[m[1]].find((x) => x.id === r.id).fields, r.fields); return send(200, body.records); }
      if (req.method === 'POST') { const made = body.records.map((r, i) => ({ id: 'recNew' + (records[m[1]].length + i), autoNumber: 100 + records[m[1]].length + i, fields: r.fields })); records[m[1]].push(...made); return send(201, { records: made }); }
    }
    if ((req.method === 'PATCH' || req.method === 'GET' || req.method === 'DELETE') && (m = u.pathname.match(/^\/api\/table\/(\w+)\/record\/(\w+)$/)) && records[m[1]]) {
      const row = records[m[1]].find((r) => r.id === m[2]);
      if (!row) return send(404, { message: 'Not found' });
      if (req.method === 'DELETE') { records[m[1]].splice(records[m[1]].indexOf(row), 1); return send(200, {}); }
      // As Teable does: a field set to null is emptied.
      if (req.method === 'PATCH') for (const [k, v] of Object.entries(body.record.fields)) { if (v === null) delete row.fields[k]; else row.fields[k] = v; }
      return send(200, row);
    }
    send(404, { message: 'Not found' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }));
  return { calls, records, tables, fields, erpFields, url: 'http://127.0.0.1:' + server.address().port };
}

test('Teable 地址：https 任意，http 只接受本机和内网', () => {
  assert.equal(apiOrigin('https://table.example.com/x'), 'https://table.example.com');
  assert.equal(apiOrigin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.equal(apiOrigin('http://192.168.1.20:3000/'), 'http://192.168.1.20:3000');
  for (const bad of ['http://table.example.com', 'http://8.8.8.8', 'ftp://127.0.0.1', 'https://user:pw@table.example.com', 'not a url', '']) assert.equal(apiOrigin(bad), '', bad);
  assert.deepEqual(plainRecord({ id: 'rec1', fields: { a: [{ id: 'x', title: '东海' }], b: null, c: { name: '王' }, d: 3, e: true } }), { id: 'rec1', a: ['东海'], b: '', c: '王', d: 3, e: true });
  assert.equal(plainCell(undefined), '');
});

test('Teable：查表和记录；新增、修改经审批后只写一次；只碰一个项目', async (t) => {
  const teable = await fakeTeable(t);
  const h = await harness(t, { grounded: false });
  const at = h.base + '/plugins/teable', tools = at + '/tools/';
  await h.call('owner', at, 'PUT', { revision: 0, enabled: true, config: { baseUrl: teable.url, publicUrl: 'https://table.example.com', baseId: 'bseDemo' }, secrets: { token: 'teable-token' } });
  assert.match((await h.call('owner', at + '/test', 'POST', {})).message, /已连接 Teable：项目里有 2 张表（订单、库存）/);

  const tables = (await h.call('owner', tools + 'teable_tables', 'POST', { arguments: {} })).result;
  assert.equal(tables.openAt, 'https://table.example.com/base/bseDemo');
  assert.deepEqual(tables.tables[0], { table: '订单', fields: [{ name: '订单号', type: 'singleLineText' }, { name: '数量', type: 'number' }, { name: '状态', type: 'singleSelect' }, { name: '金额', type: 'formula', computed: true }] });
  // Members read through the assistant too; the token never appears in a result.
  assert.equal(JSON.stringify(tables).includes('teable-token'), false);
  assert.equal((await h.call('member', tools + 'teable_records', 'POST', { arguments: { table: '订单' } })).result.total, 2);

  const all = (await h.call('owner', tools + 'teable_records', 'POST', { arguments: { table: '订单' } })).result;
  assert.deepEqual(all.records[0], { id: 'rec1', 订单号: 'SO-1', 数量: 10, 状态: '生产中', 金额: 100, 客户: ['东海精密'] });
  assert.deepEqual((await h.call('owner', tools + 'teable_records', 'POST', { arguments: { table: '订单', field: '状态', value: '已发货' } })).result.records.map((r) => r.订单号), ['SO-2']);
  assert.deepEqual((await h.call('owner', tools + 'teable_records', 'POST', { arguments: { table: '订单', keyword: '东海' } })).result.records.map((r) => r.id), ['rec1']);
  await h.call('owner', tools + 'teable_records', 'POST', { arguments: { table: '订单', field: '状态' } }, 400);
  assert.match((await h.call('owner', tools + 'teable_records', 'POST', { arguments: { table: '没有的表' } }, 404)).error, /现有的表：订单、库存/);
  // A long table is read page by page and counted in full.
  const stock = (await h.call('owner', tools + 'teable_records', 'POST', { arguments: { table: '库存', keyword: '物料 44', limit: 5 } })).result;
  assert.deepEqual([stock.total, stock.count, stock.note], [11, 5, undefined]);

  // Writing: a request first, the record only after approval, and once.
  const asked = await h.call('owner', tools + 'teable_add_record', 'POST', { arguments: { table: '订单', fields: JSON.stringify({ 订单号: 'SO-3', 数量: 7 }) } });
  assert.equal(asked.approval.state, 'pending');
  assert.equal(teable.records.tblOrders.length, 2);
  await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {});
  assert.deepEqual(teable.records.tblOrders[2], { id: 'recNew2', autoNumber: 102, fields: { 订单号: 'SO-3', 数量: 7 } });
  assert.deepEqual(teable.calls.find((c) => c.method === 'GET' && c.path.endsWith('/record')).query, { take: '200', skip: '0', fieldKeyType: 'name', cellFormat: 'text' });
  const post = teable.calls.find((c) => c.method === 'POST');
  assert.deepEqual([post.body.fieldKeyType, post.body.typecast], ['name', true]);
  await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {}, 409);
  assert.equal(teable.records.tblOrders.length, 3);

  const change = await h.call('owner', tools + 'teable_update_record', 'POST', { arguments: { table: '订单', recordId: 'rec2', fields: '{"状态":"已完成"}' } });
  await h.call('owner', h.base + '/approvals/' + change.approval.id + '/approve', 'POST', {});
  assert.equal(teable.records.tblOrders[1].fields.状态, '已完成');
  // Unknown and computed fields: the approved request fails with the reason, and nothing is written.
  const refuse = async (fields) => {
    const filed = await h.call('owner', tools + 'teable_add_record', 'POST', { arguments: { table: '订单', fields } });
    return h.call('owner', h.base + '/approvals/' + filed.approval.id + '/approve', 'POST', {});
  };
  const unknown = await refuse('{"不存在":1}');
  assert.deepEqual([unknown.state, /没有“不存在”这个字段。字段有：订单号、数量、状态、金额/.test(unknown.error)], ['failed', true]);
  assert.match((await refuse('{"金额":1}')).error, /自动计算/);
  assert.match((await refuse('[1]')).error, /JSON 对象/);
  assert.equal(teable.records.tblOrders.length, 3);
  await h.call('member', tools + 'teable_add_record', 'POST', { arguments: { table: '订单', fields: '{"订单号":"x"}' } }, 403);
  // Every call stayed inside the configured project and its tables.
  assert(teable.calls.every((c) => c.auth === 'Bearer teable-token' && (c.path === '/api/base/bseDemo/table' || /^\/api\/table\/tbl(Orders|Stock)\//.test(c.path))));

  // ERP stock into the "ERP 库存" table: the table must exist; rows are matched by item and warehouse.
  const sync = (rows, who = 'owner', status) => h.call(who, h.base + '/teable/sync-stock', 'POST', { rows }, status);
  const stockRows = [{ code: 'M-1001', name: '钢管', warehouse: 'W-MAIN', qty: 470, unit: '根', updated: '2026-12-12T04:39:35.452Z' }, { code: 'M-1002', name: '螺丝', warehouse: 'W-MAIN', qty: 7800, unit: '个', updated: '' }];
  assert.match((await sync(stockRows, 'owner', 409)).error, /请先在 Teable 的项目里建一张叫“ERP 库存”的表/);
  teable.tables.push({ id: 'tblErp', name: 'ERP 库存' }); teable.fields.tblErp = teable.erpFields.slice(0, 4); teable.records.tblErp = [];
  assert.match((await sync(stockRows, 'owner', 409)).error, /缺少字段：单位、ERP 更新时间/);
  teable.fields.tblErp = teable.erpFields;
  assert.deepEqual(await sync(stockRows), { table: 'ERP 库存', created: 2, updated: 0, unchanged: 0 });
  assert.deepEqual(teable.records.tblErp.map((r) => [r.fields.物料编码, r.fields.库存]), [['M-1001', 470], ['M-1002', 7800]]);
  stockRows[0].qty = 420;
  assert.deepEqual(await sync(stockRows), { table: 'ERP 库存', created: 0, updated: 1, unchanged: 1 });
  assert.deepEqual(teable.records.tblErp.map((r) => r.fields.库存), [420, 7800]);
  await sync(stockRows, 'member', 403);
  await sync([], 'owner', 400);
  await sync([{ name: '没有编码', qty: 1 }], 'owner', 400);
  assert(teable.calls.every((c) => c.auth === 'Bearer teable-token' && (c.path === '/api/base/bseDemo/table' || /^\/api\/table\/tbl(Orders|Stock|Erp)\//.test(c.path))));

  // A wrong token and a public http address are explained, not passed on.
  await h.call('owner', at, 'PUT', { revision: (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'teable').revision, enabled: true, secrets: { token: 'wrong' } });
  assert.match((await h.call('owner', at + '/test', 'POST', {}, 502)).error, /拒绝了访问令牌/);
  await h.call('owner', at, 'PUT', { revision: (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'teable').revision, enabled: true, config: { baseUrl: 'http://table.example.com', baseId: 'bseDemo' } });
  assert.match((await h.call('owner', at + '/test', 'POST', {}, 400)).error, /https/);
});

test('可嵌入的站点：默认一个都不允许；只接受运维列出的 HTTPS origin', async (t) => {
  for (const bad of [['http://table.example.com'], ['https://table.example.com/x'], ['https://u:p@table.example.com'], ['*'], ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example', 'https://e.example', 'https://f.example']]) assert.throws(() => frameSources(bad), /可嵌入的站点/);
  assert.deepEqual(frameSources(['https://table.example.com']), ['https://table.example.com']);
  const policy = async (app) => (await fetch((await harness(t, { grounded: false, app })).url('/api/health'))).headers.get('content-security-policy');
  const plain = await policy({});
  assert.equal(plain.includes('frame-src'), false);
  assert.match(plain, /default-src 'self';.*frame-ancestors 'none'/);
  const listed = await policy({ frameOrigins: ['https://table.example.com'] });
  assert.match(listed, /frame-src 'self' https:\/\/table\.example\.com; frame-ancestors 'none'/);
});

test('ERP 库存定时同步到 Teable：ERP 是可选的数据来源，没有它时其余功能照常', async (t) => {
  const teable = await fakeTeable(t);
  const h = await harness(t, { grounded: false });
  const at = h.base + '/plugins/teable', auto = h.base + '/teable/auto';
  await h.call('owner', at, 'PUT', { revision: 0, enabled: true, config: { baseUrl: teable.url, baseId: 'bseDemo' }, secrets: { token: 'teable-token' } });
  // Without the ERP plugin: the tools work, the timed copy cannot be turned on.
  assert.equal((await h.call('owner', h.base + '/plugins/teable/tools/teable_records', 'POST', { arguments: { table: '订单' } })).result.total, 2);
  assert.deepEqual([(await h.call('owner', auto)).erp, (await h.call('owner', auto)).sync.on], [false, false]);
  assert.match((await h.call('owner', auto, 'PUT', { sync: { on: true, minutes: 5 } }, 409)).error, /请先启用“ERP 连接与扫码”插件/);
  await h.call('member', auto, 'GET', undefined, 403);

  await h.call('owner', h.base + '/plugins/erp', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/erp/connections', 'POST', { name: '演示 ERP', adapter: 'demo', config: {} });
  await h.call('owner', h.base + '/erp/sync', 'POST', {});
  const erpItems = (await h.call('owner', h.base + '/erp/items')).items;
  assert.equal(erpItems.length, 5);
  const view = await h.call('owner', h.base + '/plugins');
  assert.deepEqual(view.slots.find((x) => x.slot === 'erp_stock'), { slot: 'erp_stock', state: 'ready', provider: 'erp', bound: null, candidates: [{ name: 'erp', title: view.plugins.find((p) => p.name === 'erp').title }], consumers: ['teable'] });
  assert.deepEqual(view.plugins.find((p) => p.name === 'teable').uses, ['erp_stock']);
  // The optional source being there or not never hides the plugin's tools.
  assert.deepEqual(view.plugins.find((p) => p.name === 'teable').unmet, []);

  // Turned on: copied at once; the table must exist, and the reason is shown when it does not.
  let now = await h.call('owner', auto, 'PUT', { sync: { on: true, minutes: 5 } });
  assert.deepEqual([now.erp, now.sync.on, now.sync.minutes], [true, true, 5]);
  assert.match(now.sync.error, /请先在 Teable 的项目里建一张叫“ERP 库存”的表/);
  teable.tables.push({ id: 'tblErp', name: 'ERP 库存' }); teable.fields.tblErp = teable.erpFields; teable.records.tblErp = [];
  now = await h.call('owner', auto + '/run', 'POST', {});
  assert.deepEqual([now.sync.error, now.sync.note], ['', '新增 5 行，更新 0 行，没有变化 0 行']);
  assert.deepEqual(teable.records.tblErp.map((r) => r.fields.物料编码).sort(), erpItems.map((i) => i.code).sort());
  assert.equal(teable.records.tblErp.find((r) => r.fields.物料编码 === 'M-1001').fields.库存, 420);
  now = await h.call('owner', auto + '/run', 'POST', {});
  assert.equal(now.sync.note, '新增 0 行，更新 0 行，没有变化 5 行');
  // Someone edits the copy in Teable: the next run puts the ERP's number back.
  teable.records.tblErp.find((r) => r.fields.物料编码 === 'M-1001').fields.库存 = 1;
  assert.equal((await h.call('owner', auto + '/run', 'POST', {})).sync.note, '新增 0 行，更新 1 行，没有变化 4 行');
  assert.equal(teable.records.tblErp.find((r) => r.fields.物料编码 === 'M-1001').fields.库存, 420);
  const log = (await h.call('owner', h.base + '/audit')).map((x) => x.action);
  assert.equal(log.filter((x) => /定时把 ERP 库存同步到 Teable/.test(x)).length, 2);

  await h.call('owner', auto, 'PUT', { sync: { on: true, minutes: 0 } }, 400);
  now = await h.call('owner', auto, 'PUT', { sync: { on: false } });
  assert.equal(now.sync.on, false);
  // The ERP plugin goes away: nothing else of the Teable plugin is affected.
  await h.call('owner', h.base + '/plugins/erp', 'PUT', { revision: view.plugins.find((p) => p.name === 'erp').revision, enabled: false });
  assert.equal((await h.call('owner', auto)).erp, false);
  assert.equal((await h.call('owner', h.base + '/plugins/teable/tools/teable_records', 'POST', { arguments: { table: '订单' } })).result.total, 2);
});

test('Teable 里新增、修改、删除的记录启动知筑的流程：流程读得到字段，写回的内容不再触发', async (t) => {
  const teable = await fakeTeable(t);
  const h = await harness(t, { grounded: false, app: { flowIntervalMs: 100 } });
  const at = h.base + '/plugins/teable', auto = h.base + '/teable/auto', fl = h.base + '/flows';
  await h.call('owner', at, 'PUT', { revision: 0, enabled: true, config: { baseUrl: teable.url, baseId: 'bseDemo' }, secrets: { token: 'teable-token' } });
  teable.records.tblOrders[0].autoNumber = 1; teable.records.tblOrders[1].autoNumber = 2;
  assert.deepEqual((await h.call('owner', fl)).tables, []);
  await h.call('owner', auto, 'PUT', { watch: { tables: ['没有的表'], seconds: 30 } }, 404);
  await h.call('owner', auto, 'PUT', { watch: { tables: ['订单'], seconds: 5 } }, 400);
  let now = await h.call('owner', auto, 'PUT', { watch: { tables: ['订单'], seconds: 30 } });
  assert.deepEqual([now.watch.tables, now.watch.seconds, now.watch.error, now.watch.found], [['订单'], 30, '', null]);

  // The watched table is offered to flows, with its fields; it is not a table flows can write.
  const options = await h.call('owner', fl);
  assert.deepEqual(options.tables.map((x) => [x.id, x.name, x.outside, x.writable, x.fields.map((f) => f.id + ' ' + f.name + ' ' + f.type)]), [['teable:tblOrders', 'Teable · 订单', 'teable', true, ['f1 订单号 text', 'f2 数量 text', 'f3 状态 select', 'f4 金额 formula']]]);
  assert.deepEqual(options.tables[0].fields[2].options, ['生产中', '已发货', '已完成']);
  assert(options.events.some((e) => e.id === 'plugin:teable:records_changed'));
  const trigger = { type: 'record', table: 'teable:tblOrders', on: ['create', 'update'], when: [{ field: '状态', op: 'eq', value: '已发货' }] };
  // A computed field cannot be filled in by a flow.
  assert.match((await h.call('owner', fl, 'POST', { name: '改公式', trigger, steps: [{ type: 'update', target: 'trigger', values: { f4: '1' } }] }, 400)).error, /“金额”不能由流程填写/);
  const flow = await h.call('owner', fl, 'POST', { name: '发货通知', trigger, steps: [{ type: 'condition', match: 'all', conditions: [{ field: '状态', op: 'changed' }] }, { type: 'notify', to: 'admins', title: '{table} #{no} {订单号} 已发货（{数量}）', body: '' }] });
  assert.deepEqual((await h.call('owner', fl + '/records?table=teable:tblOrders')).records, [{ id: 'rec2', no: 2, label: 'SO-2' }, { id: 'rec1', no: 1, label: 'SO-1' }]);
  // The first look only recorded the state: rec2 was already "已发货" and started nothing.
  const runs = async () => (await h.call('owner', fl + '/' + flow.id)).runs.filter((r) => !r.test);
  const bells = async () => (await h.call('owner', h.base + '/notifications')).items.filter((n) => n.link === '/flows').map((n) => n.title['zh-CN']);
  assert.deepEqual([await runs(), await bells()], [[], []]);

  // A record changed in Teable: seen at the next look, with what it was before.
  teable.records.tblOrders[0].fields.状态 = '已发货';
  now = await h.call('owner', auto + '/run', 'POST', {});
  assert.equal(now.watch.found.count, 1);
  await until(async () => (await bells()).length === 1);
  assert.deepEqual(await bells(), ['Teable · 订单 #1 SO-1 已发货（10）']);
  assert.deepEqual((await runs()).map((r) => [r.cause, r.state]), [['record_update', 'done']]);
  // Nothing changed: nothing starts. A field other than 状态 changes: the flow stops at its condition.
  await h.call('owner', auto + '/run', 'POST', {});
  teable.records.tblOrders[0].fields.数量 = 12;
  await h.call('owner', auto + '/run', 'POST', {});
  await until(async () => (await runs()).length === 2);
  assert.deepEqual((await runs()).map((r) => r.state), ['stopped', 'done']);
  // A record that does not meet the trigger's condition starts nothing.
  teable.records.tblOrders[1].fields = { ...teable.records.tblOrders[1].fields, 状态: '生产中' };
  await h.call('owner', auto + '/run', 'POST', {});
  // A new record: a flow starts (its condition "changed" has no earlier state, so it stops there).
  teable.records.tblOrders.push({ id: 'rec3', autoNumber: 3, fields: { 订单号: 'SO-3', 数量: 1, 状态: '已发货' } });
  await h.call('owner', auto + '/run', 'POST', {});
  await until(async () => (await runs()).length === 3);
  assert.deepEqual((await runs()).map((r) => [r.cause, r.state]), [['record_create', 'stopped'], ['record_update', 'stopped'], ['record_update', 'done']]);
  // Missing from one read and back in the next (Teable being edited meanwhile): not reported as new.
  const gone = teable.records.tblOrders.pop();
  await h.call('owner', auto + '/run', 'POST', {});
  teable.records.tblOrders.push(gone);
  await h.call('owner', auto + '/run', 'POST', {});
  // A test run with a record of the Teable table writes and sends nothing.
  const trial = await h.call('owner', fl + '/' + flow.id + '/test', 'POST', { record: 'rec1' });
  assert.deepEqual([trial.test, trial.log.at(-1).state], [true, 'stopped']);
  assert.equal((await runs()).length, 3);
  assert.equal((await bells()).length, 1);

  // Many at once: flows get the first 20 and the page says so.
  for (let i = 0; i < 25; i++) teable.records.tblOrders.push({ id: 'bulk' + i, autoNumber: 10 + i, fields: { 订单号: 'B-' + i, 数量: 1, 状态: '生产中' } });
  now = await h.call('owner', auto + '/run', 'POST', {});
  assert.deepEqual([now.watch.found.count, /一次变了 25 条，只把前 20 条交给流程/.test(now.watch.found.more)], [20, true]);
  // Teable cannot be read: said on the page, and the next good look goes on from the last state.
  await h.call('owner', at, 'PUT', { revision: (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'teable').revision, enabled: true, secrets: { token: 'wrong' } });
  assert.match((await h.call('owner', auto + '/run', 'POST', {})).watch.error, /“订单”：Teable 拒绝了访问令牌/);
  await h.call('owner', at, 'PUT', { revision: (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'teable').revision, enabled: true, secrets: { token: 'teable-token' } });
  assert.equal((await h.call('owner', auto + '/run', 'POST', {})).watch.error, '');
  assert.equal((await runs()).length, 3);
  // Every read used the token against the configured project's tables only.
  assert(teable.calls.filter((c) => c.auth === 'Bearer teable-token').every((c) => c.path === '/api/base/bseDemo/table' || /^\/api\/table\/tblOrders\//.test(c.path)));

  // A flow writes the record that started it: Teable gets the value, later steps see it, and the write is not
  // taken for a change at the next look (so it starts nothing, this flow included).
  const mark = await h.call('owner', fl, 'POST', { name: '发货后记完成', trigger: { type: 'record', table: 'teable:tblOrders', on: ['update'], when: [{ field: '状态', op: 'eq', value: '已发货' }] },
    steps: [{ type: 'update', target: 'trigger', values: { f3: '已完成', f2: '' } }, { type: 'notify', to: 'owner', title: '{订单号} 现在是 {状态}，数量 {数量}', body: '' }, { type: 'update', target: 'new', table: 'teable:tblOrders', values: { f1: '补-{订单号}', f2: '1' } }] });
  const marked = async () => (await h.call('owner', fl + '/' + mark.id)).runs.filter((r) => !r.test);
  teable.records.tblOrders.find((r) => r.id === 'bulk3').fields.状态 = '已发货';
  await h.call('owner', auto + '/run', 'POST', {});
  await until(async () => (await marked())[0]?.state === 'done');
  assert.deepEqual((await marked())[0].log.map((x) => x.message), ['已修改：状态', '已通知 1 人：B-3 现在是 已完成，数量 1', '已新增记录 #' + teable.records.tblOrders.at(-1).autoNumber]);
  assert.deepEqual([teable.records.tblOrders.find((r) => r.id === 'bulk3').fields, teable.records.tblOrders.at(-1).fields], [{ 订单号: 'B-3', 数量: 1, 状态: '已完成' }, { 订单号: '补-B-3', 数量: '1' }]);
  const patched = teable.calls.filter((c) => c.method === 'PATCH' && c.path === '/api/table/tblOrders/record/bulk3');
  assert.deepEqual(patched.map((c) => c.body), [{ record: { fields: { 状态: '已完成' } }, fieldKeyType: 'name', typecast: true }]);
  const before = (await h.call('owner', auto)).watch.found;
  await h.call('owner', auto + '/run', 'POST', {});
  await h.call('owner', auto + '/run', 'POST', {});
  assert.deepEqual([(await h.call('owner', auto)).watch.found, (await marked()).length], [before, 1]);
  assert((await h.call('owner', h.base + '/audit')).map((x) => x.action).some((x) => /流程（发货后记完成） 修改了 Teable“订单”的第 13 号记录：状态/.test(x)));
  // Teable refuses the write: the run fails at that step with the reason.
  await h.call('owner', at, 'PUT', { revision: (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'teable').revision, enabled: true, secrets: { token: 'wrong' } });
  const failing = await h.call('owner', fl, 'POST', { name: '手动写', trigger: { type: 'manual' }, steps: [{ type: 'update', target: 'new', table: 'teable:tblOrders', values: { f1: 'X' } }] });
  const failed = await h.call('owner', fl + '/' + failing.id + '/run', 'POST', {});
  assert.deepEqual([failed.state, /拒绝了访问令牌/.test(failed.log[0].message)], ['failed', true]);
  await h.call('owner', at, 'PUT', { revision: (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'teable').revision, enabled: true, secrets: { token: 'teable-token' } });

  // A record deleted in Teable: reported once it was missing from two looks in a row, with what it last held.
  const bye = await h.call('owner', fl, 'POST', { name: '删除提醒', trigger: { type: 'record', table: 'teable:tblOrders', on: ['delete'], when: [] }, steps: [{ type: 'notify', to: 'owner', title: 'Teable 删除了 {订单号}（{状态}）', body: '' }] });
  teable.records.tblOrders.splice(teable.records.tblOrders.findIndex((r) => r.id === 'bulk7'), 1);
  await h.call('owner', auto + '/run', 'POST', {});
  assert.deepEqual((await h.call('owner', fl + '/' + bye.id)).runs, []);
  await h.call('owner', auto + '/run', 'POST', {});
  await until(async () => (await bells()).includes('Teable 删除了 B-7（生产中）'));
  assert.deepEqual((await h.call('owner', fl + '/' + bye.id)).runs.map((r) => [r.cause, r.state]), [['record_delete', 'done']]);
  await h.call('owner', auto + '/run', 'POST', {});
  assert.equal((await h.call('owner', fl + '/' + bye.id)).runs.length, 1);

  // No longer watched: gone from the flows page, and what was kept of its records is deleted.
  await h.call('member', auto, 'PUT', { watch: { tables: [], seconds: 30 } }, 403);
  now = await h.call('owner', auto, 'PUT', { watch: { tables: [], seconds: 30 } });
  assert.deepEqual(now.watch.tables, []);
  assert.deepEqual((await h.call('owner', fl)).tables, []);
  assert.deepEqual((await h.call('owner', fl + '/records?table=teable:tblOrders')).records, []);
});

test('数据同步：知筑的数据表和 Teable 的表双向同步；写进监视中的 Teable 表不启动流程；删除也同步', async (t) => {
  const teable = await fakeTeable(t);
  const h = await harness(t, { grounded: false, app: { flowIntervalMs: 100, syncIntervalMs: 100 } });
  const at = h.base + '/tables', sy = h.base + '/sync', auto = h.base + '/teable/auto';
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/plugins/teable', 'PUT', { revision: 0, enabled: true, config: { baseUrl: teable.url, baseId: 'bseDemo' }, secrets: { token: 'teable-token' } });
  const own = await h.call('owner', at, 'POST', { name: '订单', fields: [{ name: '订单号', type: 'text' }, { name: '数量', type: 'number' }, { name: '状态', type: 'text' }] });
  const f = Object.fromEntries(own.fields.map((x) => [x.name, x.id]));
  const add = async (values) => (await h.call('owner', at + '/' + own.id + '/rows', 'POST', { values })).row;
  const mine = async () => (await h.call('owner', at + '/' + own.id + '/rows')).rows.map((r) => [r.values[f.订单号], r.values[f.数量] ?? '', r.values[f.状态] ?? ''].join('|')).sort();
  const theirs = () => teable.records.tblOrders.map((r) => [r.fields.订单号, r.fields.数量 ?? '', r.fields.状态 ?? ''].join('|')).sort();
  const own1 = await add({ [f.订单号]: 'SO-1', [f.数量]: 10, [f.状态]: '待审批' });
  await add({ [f.订单号]: 'SO-8', [f.数量]: 8, [f.状态]: '待审批' });
  // The Teable table is watched, with a flow on it: what a sync writes there must start nothing.
  await h.call('owner', auto, 'PUT', { watch: { tables: ['订单'], seconds: 30 } });
  const flow = await h.call('owner', h.base + '/flows', 'POST', { name: 'Teable 订单有变化', trigger: { type: 'record', table: 'teable:tblOrders', on: ['create', 'update', 'delete'], when: [] }, steps: [{ type: 'notify', to: 'owner', title: 'T {订单号}', body: '' }] });
  const flowRuns = async () => (await h.call('owner', h.base + '/flows/' + flow.id)).runs.length;

  const listed = await h.call('owner', sy);
  const tt = listed.tables.find((x) => x.id === 'teable:tblOrders');
  assert.deepEqual([listed.problems, tt.name, tt.readOnly, tt.canRemove, tt.fields.map((x) => x.name + (x.fixed ? '*' : ''))], [[], 'Teable · 订单', false, true, ['订单号', '数量', '状态', '金额*']]);
  const rule = { name: '订单和 Teable 一致', a: own.id, b: 'teable:tblOrders', direction: 'both', lead: 'b', deletes: true, minutes: 5, pairs: [[f.订单号, 'f1'], [f.数量, 'f2'], [f.状态, 'f3']] };
  assert.match((await h.call('owner', sy, 'POST', { ...rule, pairs: [...rule.pairs.slice(0, 2), [f.状态, 'f4']] }, 400)).error, /“金额”是算出来的或关联、附件字段，不能被写入/);
  let made = await h.call('owner', sy, 'POST', rule);
  // First run: the same order differs in 状态 and Teable leads; each side gets what only the other had.
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.deepEqual([made.state.ok, made.state.written], [true, 3]);
  assert.deepEqual([await mine(), theirs()], [['SO-1|10|生产中', 'SO-2|5|已发货', 'SO-8|8|待审批'], ['SO-1|10|生产中', 'SO-2|5|已发货', 'SO-8|8|待审批']]);
  // Changed in 知筑: Teable follows, an emptied field is emptied there too. Changed in Teable: 知筑 follows.
  await h.call('owner', at + '/' + own.id + '/rows/' + own1.id, 'PUT', { values: { [f.数量]: 12, [f.状态]: '' } });
  teable.records.tblOrders.find((r) => r.fields.订单号 === 'SO-2').fields.数量 = 30;
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.deepEqual([await mine(), theirs()], [['SO-1|12|', 'SO-2|30|已发货', 'SO-8|8|待审批'], ['SO-1|12|', 'SO-2|30|已发货', 'SO-8|8|待审批']]);
  const last = teable.calls.filter((c) => c.method === 'PATCH').at(-1);
  assert.deepEqual([last.path, last.body], ['/api/table/tblOrders/record/rec1', { record: { fields: { 数量: '12', 状态: null } }, fieldKeyType: 'name', typecast: true }]);
  // Deleted in 知筑: deleted in Teable. Deleted in Teable: deleted in 知筑.
  await h.call('owner', at + '/' + own.id + '/rows/' + own1.id, 'DELETE', {});
  teable.records.tblOrders.splice(teable.records.tblOrders.findIndex((r) => r.fields.订单号 === 'SO-8'), 1);
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.match(made.state.text, /表 B：新增 0，更新 0，删除 1；表 A：新增 0，更新 0，删除 1/);
  assert.deepEqual([await mine(), theirs()], [['SO-2|30|已发货'], ['SO-2|30|已发货']]);
  // What the looks at Teable report: only what people did there (数量 of SO-2, the deleted SO-8) - nothing the sync wrote.
  await h.call('owner', auto + '/run', 'POST', {});
  await h.call('owner', auto + '/run', 'POST', {});
  await until(async () => (await flowRuns()) === 2);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual((await h.call('owner', h.base + '/flows/' + flow.id)).runs.map((r) => r.cause).sort(), ['record_delete', 'record_update']);
  // Teable cannot be reached: the rule says why, and nothing in 知筑 is touched.
  await h.call('owner', h.base + '/plugins/teable', 'PUT', { revision: (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'teable').revision, enabled: true, secrets: { token: 'wrong' } });
  made = await h.call('owner', sy + '/' + made.id + '/run', 'POST', {});
  assert.deepEqual([made.state.ok, /Teable 拒绝了访问令牌/.test(made.state.error), await mine()], [false, true, ['SO-2|30|已发货']]);
  assert.match((await h.call('owner', sy)).problems[0].error, /Teable 拒绝了访问令牌/);
  // Anyone with the Teable page open makes the looks faster for a while.
  assert.deepEqual(await h.call('member', h.base + '/teable/alive', 'POST', {}), { fast: 10 });
});
