// E2 订单状态流转 and E1 可用库存: the status rule holds on every way in (page, batch, assistant tool),
// only an administrator can step outside it, with a reason kept in the history; available stock is
// worked out in code. Fictional data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers/agent.mjs';

const sequence = { 待审批: ['已批准'], 已批准: ['生产中'], 生产中: ['已发货'], 已发货: ['已完成'] };

async function orders(t) {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/tables';
  let table = await h.call('owner', at, 'POST', { name: '订单', editAccess: 'all', fields: [
    { name: '订单号', type: 'text' }, { name: '状态', type: 'select', options: ['待审批', '已批准', '生产中', '已发货', '已完成'] },
  ] });
  const f = Object.fromEntries(table.fields.map((x) => [x.name, x.id]));
  table = await h.call('owner', at + '/' + table.id, 'PUT', { revision: table.revision, assistant: 'write' });
  table = await h.call('owner', at + '/' + table.id + '/fields/' + f['状态'], 'PUT', { revision: table.revision, flow: sequence });
  return { h, at, table, f, route: at + '/' + table.id };
}

test('订单状态流转：只能按顺序走下一步；页面、批量和助手工具都一样拦住', async (t) => {
  const { h, table, f, route } = await orders(t);
  assert.deepEqual(table.fields.find((x) => x.id === f['状态']).flow, sequence);
  const row = (await h.call('owner', route + '/rows', 'POST', { values: { [f['订单号']]: 'SO-001', [f['状态']]: '待审批' } })).row;
  // Normal: one step forward.
  const next = await h.call('member', route + '/rows/' + row.id, 'PUT', { values: { [f['状态']]: '已批准' } });
  assert.equal(next.row.values[f['状态']], '已批准');
  // Skipping a step or going back is refused, with the allowed next step named.
  const skip = await h.call('member', route + '/rows/' + row.id, 'PUT', { values: { [f['状态']]: '已完成' } }, 409);
  assert.match(skip.error, /“状态”不能从“已批准”改成“已完成”：下一步只能是 “生产中”/);
  await h.call('owner', route + '/rows/' + row.id, 'PUT', { values: { [f['状态']]: '待审批' } }, 409);
  // A batch paste is all or nothing.
  const other = (await h.call('owner', route + '/rows', 'POST', { values: { [f['订单号']]: 'SO-002', [f['状态']]: '待审批' } })).row;
  await h.call('owner', route + '/rows/batch', 'POST', { updates: [{ id: other.id, values: { [f['状态']]: '已批准' } }, { id: row.id, values: { [f['状态']]: '已发货' } }] }, 409);
  assert.equal((await h.call('owner', route + '/rows/' + other.id)).row.values[f['状态']], '待审批', 'nothing written');
  // The assistant tool goes through the same check.
  const tool = h.base + '/plugins/tables/tools/tables_update_record';
  const asked = await h.call('owner', tool, 'POST', { arguments: { table: '订单', recordNo: row.no, values: JSON.stringify({ 状态: '已完成' }) } });
  const decided = await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {});
  assert.equal(decided.state, 'failed');
  assert.match(JSON.stringify(decided), /下一步只能是/);
  assert.equal((await h.call('owner', route + '/rows/' + row.id)).row.values[f['状态']], '已批准');
  // Editing other fields of a record is not blocked by the rule.
  await h.call('member', route + '/rows/' + row.id, 'PUT', { values: { [f['订单号']]: 'SO-001A' } });
});

test('更正：只有企业管理员，必须写原因，历史里留下“更正”和原因；普通成员 403', async (t) => {
  const { h, f, route } = await orders(t);
  const row = (await h.call('owner', route + '/rows', 'POST', { values: { [f['订单号']]: 'SO-009', [f['状态']]: '已发货' } })).row;
  const denied = await h.call('member', route + '/rows/' + row.id, 'PUT', { values: { [f['状态']]: '生产中' }, correction: '录错了' }, 403);
  assert.match(denied.error, /更正/);
  await h.call('owner', route + '/rows/' + row.id, 'PUT', { values: { [f['状态']]: '生产中' }, correction: '   ' }, 403);
  const fixed = await h.call('owner', route + '/rows/' + row.id, 'PUT', { values: { [f['状态']]: '生产中' }, correction: '实际还没出货，误点' });
  assert.equal(fixed.row.values[f['状态']], '生产中');
  const history = (await h.call('owner', route + '/rows/' + row.id + '/history')).history;
  const last = history[0];
  assert.equal(last.action, 'correct');
  assert.match(last.by, /owner（更正：实际还没出货，误点）/);
});

test('规则跟着选项走：删掉选项时规则里也去掉；清空规则后随便改；第一次填值不受限', async (t) => {
  const { h, at, f, route } = await orders(t);
  let table = await h.call('owner', route);
  table = await h.call('owner', route + '/fields/' + f['状态'], 'PUT', { revision: table.revision, options: ['待审批', '已批准', '已完成'] });
  const flow = table.fields.find((x) => x.id === f['状态']).flow;
  assert.deepEqual(flow, { 待审批: ['已批准'] });
  const row = (await h.call('owner', route + '/rows', 'POST', { values: { [f['状态']]: '已完成' } })).row;
  await h.call('owner', route + '/rows/' + row.id, 'PUT', { values: { [f['状态']]: '待审批' } }, 409);
  table = await h.call('owner', route + '/fields/' + f['状态'], 'PUT', { revision: table.revision, flow: null });
  assert.equal(table.fields.find((x) => x.id === f['状态']).flow, undefined);
  await h.call('owner', route + '/rows/' + row.id, 'PUT', { values: { [f['状态']]: '待审批' } });
  // A rule naming an option that does not exist is refused.
  await h.call('owner', route + '/fields/' + f['状态'], 'PUT', { revision: table.revision, flow: { 待审批: ['不存在'] } }, 400);
  assert.ok(at);
});

test('可用库存：现有 − 未完成销售单占用；在途不算可用；需补货按可用判断；工具带口径说明', async (t) => {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/inventory';
  await h.call('owner', at + '/products', 'POST', { code: 'P-01', name: '法兰（架空）', unit: '个', safety: 20, opening: 50, price: 10, cost: 4 });
  let p = (await h.call('owner', at)).products[0];
  assert.deepEqual([p.stock, p.reserved, p.available, p.incoming, p.low], [50, 0, 50, 0, false]);
  const so = await h.call('owner', at + '/orders', 'POST', { kind: 'sale', party: '客户甲（架空）', lines: [{ code: 'P-01', qty: 35 }] });
  await h.call('owner', at + '/orders', 'POST', { kind: 'purchase', party: '供应商乙（架空）', lines: [{ code: 'P-01', qty: 100 }] });
  p = (await h.call('owner', at)).products[0];
  assert.deepEqual([p.stock, p.reserved, p.available, p.incoming, p.low, p.shortage], [50, 35, 15, 100, true, 5]);
  const tool = (await h.call('owner', h.base + '/plugins/inventory/tools/inventory_stock', 'POST', { arguments: { lowOnly: true } })).result;
  assert.equal(tool.products[0].available, 15);
  assert.match(tool.definitions.available, /现有库存 − 已占用/);
  // Cancelling the sale frees what it held.
  await h.call('owner', at + '/orders/' + so.id + '/cancel', 'POST', {});
  p = (await h.call('owner', at)).products[0];
  assert.deepEqual([p.reserved, p.available, p.low], [0, 50, false]);
  // Members see the same figures, without cost.
  const m = (await h.call('member', at)).products[0];
  assert.deepEqual([m.available, 'cost' in m], [50, false]);
});

test('示例数据：订单（示例）的状态自带“只能走下一步”的规则（中文、日文）', async (t) => {
  const h = await harness(t, { grounded: false });
  for (const name of ['inventory', 'tables']) await h.call('owner', h.base + '/plugins/' + name, 'PUT', { revision: 0, enabled: true });
  for (const [lang, first, second] of [['zh-CN', '待审批', '已批准'], ['ja', '承認待ち', '承認済み']]) {
    if (lang === 'ja') await h.call('owner', h.base + '/start/sample', 'DELETE', {});
    await h.call('owner', h.base + '/start/sample', 'POST', { lang });
    const tables = await h.call('owner', h.base + '/tables');
    const list = Array.isArray(tables) ? tables : tables.tables;
    const order = list.find((x) => x.fields?.some((f) => f.flow));
    assert(order, lang + ': a table with a status rule');
    const status = order.fields.find((f) => f.flow);
    assert.deepEqual(status.flow[first], [second]);
    assert.equal(Object.keys(status.flow).length, status.options.length - 1);
  }
});
