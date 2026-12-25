// 8: A2 cards beside an answer (built from tool results, with an action that goes to approval); C2 the AI column of a
// data table. Fictional data; the model is a scripted local server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeModel, toolResults } from './helpers/agent.mjs';
import { cardFor, cardsFor } from '../modules/agent/service.mjs';
import { fillPrompt } from '../modules/tables-ai/service.mjs';

test('卡片只从工具结果生成：订单卡、物料卡、缺料卡（不缺就没有）；未知工具不出卡片', () => {
  const order = cardFor('core:object_context', {}, { order: { no: 'SO-1', party: '樱花工业（架空）', day: '2026-12-15', lines: [{}] }, shortage: { parts: [{}, {}] } });
  assert.equal(order.component, 'object');
  assert.deepEqual(order.fields.map(([, v]) => v), ['樱花工业（架空）', '2026-12-15', '1', '2']);
  const item = cardFor('core:object_context', {}, { item: { code: 'P-1', name: '钢管', available: 30, incoming: 0, safety: 5, unit: '根' } });
  assert.deepEqual([item.component, item.fields[0][1]], ['object', '30 根']);
  const short = cardFor('plugin:inventory:inventory_bom_explode', {}, { parts: [{ code: 'P-1', name: '钢管', unit: '根', shortage: 10, toBuy: 10 }, { code: 'P-2', toBuy: 0 }], items: [{ code: 'C-1', qty: 20 }] });
  assert.deepEqual([short.component, short.rows.length, short.action.path, short.action.approval, short.action.body], ['shortage', 1, '/inventory/bom/purchase', true, { items: [{ code: 'C-1', qty: 20 }] }]);
  assert.equal(cardFor('plugin:inventory:inventory_bom_explode', {}, { parts: [{ code: 'P-2', toBuy: 0 }] }), null);
  assert.equal(cardFor('plugin:x:anything', {}, { order: { no: 'X' } }), null);
  assert.deepEqual(cardsFor('core:object_context', {}, { order: { no: 'SO-1', day: 'd', lines: [] }, shortage: { parts: [{ code: 'P-1', toBuy: 3, shortage: 3 }] } }).map((c) => c.component), ['object', 'shortage']);
});

async function company(t) {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  for (const name of ['inventory', 'tables']) await h.call('owner', h.base + '/plugins/' + name, 'PUT', { revision: 0, enabled: true });
  return { h, model };
}

test('回答带卡片：查订单全貌后出订单卡；缺料卡的按钮提交的是采购申请（进审批，不直接下单）', async (t) => {
  const { h, model } = await company(t);
  const inv = h.base + '/inventory';
  for (const [code, name, opening, unit] of [['C-1', '办公椅（架空）', 0, '把'], ['P-1', '钢管（架空）', 30, '根']]) await h.call('owner', inv + '/products', 'POST', { code, name, unit, opening, safety: 0, price: 100 });
  await h.call('owner', inv + '/boms', 'POST', { product: 'C-1', lines: [{ code: 'P-1', qty: 2 }] });
  const so = await h.call('owner', inv + '/orders', 'POST', { kind: 'sale', party: '樱花工业（架空）', lines: [{ code: 'C-1', qty: 20 }] });
  await h.configure({ enabled: true, tools: ['core:object_context'], maxSteps: 3 });
  model.reset((request, turn) => {
    if (turn === 1) return { calls: [['object_context', { type: 'order', key: so.no }]] };
    const ctx = toolResults(request)[0].data;
    return { content: `${so.no} 还缺钢管 ${ctx.shortage.parts[0].shortage} 根。` };
  });
  const r = await h.call('owner', h.as + '/agent/run', 'POST', { question: so.no + ' 缺什么？', draft: true });
  assert.deepEqual(r.cards.map((c) => c.component), ['object', 'shortage']);
  assert.deepEqual(r.cards[1].action.body, { order: so.no });
  assert.equal(r.cards[0].title['zh-CN'], '订单 ' + so.no);
  assert.doesNotMatch(r.answer, /订单卡/, 'cards are beside the answer, not in it');
  // The action a shortage card carries: a purchase request, which waits for a person.
  const asked = await h.call('member', inv + '/bom/purchase', 'POST', r.cards[1].action.body);
  assert.deepEqual([asked.approval.state, asked.approval.arguments.lines], ['pending', '[{"code":"P-1","qty":10,"price":100}]']);
  // The member who filed it cannot approve it; the order exists only after a person with the right approves.
  await h.call('member', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {}, 403);
  assert.equal((await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {})).state, 'executed');
});

test('AI 列：用 {字段名} 写提示；只填空白格并记入修改历史；成员不能设置；云端模型且未允许时拒绝', async (t) => {
  const { h, model } = await company(t);
  const at = h.base + '/tables';
  const table = await h.call('owner', at, 'POST', { name: '客户问询（架空）', editAccess: 'all', fields: [{ name: '内容', type: 'text' }, { name: '紧急程度', type: 'text' }, { name: '金额', type: 'number' }] });
  const [content, urgency] = table.fields.map((f) => f.id);
  const rows = [];
  for (const [text, set] of [['设备停机，今天必须来人', ''], ['下个月想要报价', ''], ['已处理', '低']]) rows.push((await h.call('owner', at + '/' + table.id + '/rows', 'POST', { values: { [content]: text, ...(set ? { [urgency]: set } : {}) } })).row);
  const A = h.base + '/ai-columns';
  // Edge: prompt must name fields of this table; not itself; only text fields.
  assert.match((await h.call('owner', A, 'PUT', { table: table.id, field: urgency, prompt: '判断紧急程度' }, 400)).error, /\{字段名\}/);
  assert.match((await h.call('owner', A, 'PUT', { table: table.id, field: urgency, prompt: '根据{备注}判断' }, 400)).error, /没有的字段：备注/);
  assert.match((await h.call('owner', A, 'PUT', { table: table.id, field: urgency, prompt: '根据{紧急程度}判断' }, 400)).error, /自己/);
  await h.call('owner', A, 'PUT', { table: table.id, field: table.fields[2].id, prompt: '根据{内容}' }, 400);
  // Unauthorized: a member can neither set nor run it.
  await h.call('member', A, 'PUT', { table: table.id, field: urgency, prompt: '根据{内容}判断：高/中/低' }, 403);
  await h.call('owner', A, 'PUT', { table: table.id, field: urgency, prompt: '根据{内容}判断紧急程度：高/中/低' });
  assert.equal((await h.call('member', A + '?table=' + table.id)).columns.length, 1);
  await h.call('member', A + '/run', 'POST', { table: table.id, field: urgency }, 403);
  // Normal: the empty cells are filled from each row's own text; the filled cell is left alone.
  const asked = [];
  model.reset((request) => { const q = request.messages.at(-1).content; asked.push(q); return { content: /停机/.test(q) ? '「高」' : '低' }; });
  const out = await h.call('owner', A + '/run', 'POST', { table: table.id, field: urgency });
  assert.deepEqual([out.filled, out.failed, out.skipped], [2, 0, 1]);
  assert.deepEqual(asked, ['根据设备停机，今天必须来人判断紧急程度：高/中/低', '根据下个月想要报价判断紧急程度：高/中/低']);
  const after = await h.call('owner', at + '/' + table.id + '/rows/' + rows[0].id);
  assert.equal(after.row.values[urgency], '高', 'quotes stripped');
  const history = (await h.call('owner', at + '/' + table.id + '/rows/' + rows[0].id + '/history')).history;
  assert.equal(history[0].by, 'owner', 'written as the person who pressed the button');
  // Nothing left to fill: no model call.
  asked.length = 0;
  assert.equal((await h.call('owner', A + '/run', 'POST', { table: table.id, field: urgency })).filled, 0);
  assert.equal(asked.length, 0);
  // Cloud model and tables not allowed to the cloud: refused before any call.
  // (Set in place: the settings page only takes an HTTPS address for a cloud model.)
  const db = h.db(), m = JSON.parse(db.prepare('SELECT model FROM tenants').get().model);
  db.prepare('UPDATE tenants SET model=?').run(JSON.stringify({ ...m, mode: 'cloud' }));
  assert.match((await h.call('owner', A + '/run', 'POST', { table: table.id, field: urgency, overwrite: true }, 409)).error, /云端/);
  // Removing the AI column keeps the values.
  await h.call('owner', A, 'DELETE', { table: table.id, field: urgency });
  assert.equal((await h.call('owner', at + '/' + table.id + '/rows/' + rows[0].id)).row.values[urgency], '高');
  assert.equal(fillPrompt('{内容}/{不存在}', table.fields, { [content]: ['a', 'b'] }), 'a、b/{不存在}');
});
