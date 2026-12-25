// 6 业务对象: A1 one sentence → a form already filled in; B1 where customers live; G4 one order or item with what hangs
// on it, as the asker sees it, also as the assistant's tool (numbers checked by G1); D7 documents on objects.
// Fictional companies and numbers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeModel, toolResults } from './helpers/agent.mjs';
import { fillForm, datesIn } from '../modules/objects/service.mjs';

const day = (n, from = new Date(2026, 11, 15)) => { const d = new Date(from); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

test('一句话填表：表名对上才算；明天 / 后天 / 具体日期；天数推出结束日；选项和事由', () => {
  const today = new Date(2026, 11, 15);
  const leave = { name: '请假登记（示例）', fields: [{ id: 'f1', name: '开始日期', type: 'date' }, { id: 'f2', name: '结束日期', type: 'date' }, { id: 'f3', name: '类型', type: 'select', options: ['年假', '病假', '事假'] }, { id: 'f4', name: '事由', type: 'text' }] };
  const r = fillForm(leave, '明天开始请假 3 天，年假，回老家', today);
  assert.deepEqual(r.fill, { f1: '2026-12-16', f2: '2026-12-18', f3: '年假', f4: '明天开始请假 3 天，年假，回老家' });
  assert.deepEqual(fillForm(leave, '12月20日到12月22日请假，病假', today).fill.f2, '2026-12-22');
  assert.equal(fillForm(leave, '明天开会', today), null, 'not this form');
  const ja = { name: '休暇申請', fields: [{ id: 'a', name: '開始日', type: 'date' }, { id: 'b', name: '日数', type: 'number' }] };
  assert.deepEqual(fillForm(ja, '明日から3日休暇を取ります', today).fill, { a: '2026-12-16', b: 3 });
  assert.deepEqual(datesIn('后天和 2027/1/5', today), ['2026-12-17', '2027-01-05']);
  assert.deepEqual(datesIn('没有日期', today), []);
});

async function company(t) {
  const h = await harness(t, { grounded: false });
  for (const name of ['inventory', 'tables']) await h.call('owner', h.base + '/plugins/' + name, 'PUT', { revision: 0, enabled: true });
  const inv = h.base + '/inventory';
  for (const [code, name, opening, unit] of [['C-1', '办公椅（架空）', 0, '把'], ['P-1', '钢管（架空）', 30, '根'], ['P-2', '螺丝（架空）', 1000, '个']]) await h.call('owner', inv + '/products', 'POST', { code, name, unit, opening, safety: 0, price: 100 });
  await h.call('owner', inv + '/boms', 'POST', { product: 'C-1', lines: [{ code: 'P-1', qty: 2 }, { code: 'P-2', qty: 12 }] });
  const so = await h.call('owner', inv + '/orders', 'POST', { kind: 'sale', party: '樱花工业（架空）', lines: [{ code: 'C-1', qty: 20 }] });
  const customers = await h.call('owner', h.base + '/tables', 'POST', { name: '客户', editAccess: 'all', fields: [{ name: '客户名', type: 'text' }, { name: '担当', type: 'text' }, { name: '付款条件', type: 'text' }] });
  await h.call('owner', h.base + '/tables/' + customers.id + '/rows', 'POST', { values: { f1: '樱花工业（架空）', f2: '佐藤', f3: '月末结 60 天' } });
  const leave = await h.call('owner', h.base + '/tables', 'POST', { name: '请假登记', editAccess: 'all', fields: [{ name: '开始日期', type: 'date' }, { name: '结束日期', type: 'date' }, { name: '类型', type: 'select', options: ['年假', '病假'] }] });
  await h.call('owner', h.base + '/tables/' + leave.id + '/views', 'PUT', { views: [{ name: '请假表单', kind: 'form', filters: [], required: ['f1'] }] });
  return { h, so, customers, leave };
}

test('订单全貌：明细带可用和在途、按 BOM 缺的零件、客户资料（来自指定的表）、挂上的资料；越权和不存在', async (t) => {
  const { h, so, customers } = await company(t);
  const O = h.base + '/objects';
  await h.call('member', O + '/sources', 'PUT', { type: 'customer', table: customers.id, field: 'f1' }, 403);
  await h.call('owner', O + '/sources', 'PUT', { type: 'item', table: customers.id, field: 'f1' }, 400);
  await h.call('owner', O + '/sources', 'PUT', { type: 'customer', table: customers.id, field: 'f1' });
  const doc = (await h.call('owner', h.as + '/docs', 'POST', { name: '樱花工业 交货要求（架空）', text: '每批附检验报告。', category: '客户', access: 'all' })).id;
  await h.call('member', O + '/customer/' + encodeURIComponent('樱花工业（架空）') + '/docs', 'POST', { doc }, 403);
  await h.call('owner', O + '/customer/' + encodeURIComponent('樱花工业（架空）') + '/docs', 'POST', { doc });
  const o = await h.call('member', O + '/order/' + so.no);
  assert.deepEqual(o.order.lines.map((l) => [l.code, l.qty, l.available]), [['C-1', 20, -20]]);
  assert.deepEqual(o.shortage.parts.map((p) => [p.code, p.need, p.shortage, p.toBuy]), [['P-1', 40, 10, 10]]);
  assert.deepEqual([o.party.record.values['担当'], o.party.record.values['付款条件']], ['佐藤', '月末结 60 天']);
  assert.deepEqual(o.partyDocs.map((d) => d.name), ['樱花工业 交货要求（架空）']);
  assert.equal((await h.call('owner', O + '/order/' + so.no)).order.total, 2000);
  await h.call('member', O + '/order/SO20990101-001', 'GET', undefined, 404);
  await h.call('member', O + '/planet/x', 'GET', undefined, 400);
  // The customer itself: record, its orders and its documents; then the document is taken off.
  const c = await h.call('owner', O + '/customer/' + encodeURIComponent('樱花工业（架空）'));
  assert.deepEqual([c.record.values['担当'], c.orders.map((x) => x.no), c.docs.length], ['佐藤', [so.no], 1]);
  await h.call('owner', O + '/customer/' + encodeURIComponent('樱花工业（架空）') + '/docs/' + doc, 'DELETE');
  await h.call('owner', O + '/customer/' + encodeURIComponent('樱花工业（架空）') + '/docs/' + doc, 'DELETE', undefined, 404);
  // An equipment type with no table yet says so instead of failing.
  assert.match((await h.call('owner', O + '/equipment/' + encodeURIComponent('激光机 1 号'))).notes[0], /还没有指定/);
});

test('物料全貌：库存口径、未完成订单、用在哪些产品、最近出入库', async (t) => {
  const { h, so } = await company(t);
  const i = await h.call('member', h.base + '/objects/item/P-1');
  assert.deepEqual([i.item.stock, i.item.available], [30, 30]);
  assert.deepEqual(i.usedIn.map((x) => [x.product, x.qty]), [['C-1', 2]]);
  assert.deepEqual((await h.call('member', h.base + '/objects/item/C-1')).openOrders.map((x) => [x.no, x.qty]), [[so.no, 20]]);
  assert.deepEqual((await h.call('member', h.base + '/objects/item/C-1')).ownBom.map((x) => x.code), ['P-1', 'P-2']);
  assert.equal(i.recent[0].qty, 30);
  await h.call('member', h.base + '/objects/item/NOPE', 'GET', undefined, 404);
});

test('功能目录：订单号、BOM 缺料、出入库、请假表单各自打开对的页面并带上内容', async (t) => {
  const { h, so, leave, customers } = await company(t);
  const find = async (q) => (await h.call('member', h.base + '/objects/actions?q=' + encodeURIComponent(q))).actions;
  assert.equal((await find('看看 ' + so.no))[0].url, '/objects?type=order&key=' + so.no);
  const bom = (await find('做 50 把办公椅缺什么料'))[0];
  assert.deepEqual([bom.kind, bom.url], ['bom', '/plugins/inventory/index.html?tab=bom&product=C-1&qty=50']);
  assert.equal((await find('领了 20 根钢管'))[0].kind, 'capture');
  const form = (await find('明天请假，年假')).find((a) => a.kind === 'form');
  assert.match(decodeURIComponent(form.url), new RegExp('#form=' + leave.id + ':[^;]+;fill=\\{"f1":"' + day(1, new Date()) + '","f3":"年假"\\}'));
  assert.deepEqual(form.filled, [['开始日期', day(1, new Date())], ['类型', '年假']]);
  // A customer by name: nothing until the owner says which table holds customers; then the full name in a sentence or
  // the start of the name typed alone opens the customer.
  assert.deepEqual(await find('樱花工业（架空）'), []);
  await h.call('owner', h.base + '/objects/sources', 'PUT', { type: 'customer', table: customers.id, field: 'f1' });
  const url = '/objects?type=customer&key=' + encodeURIComponent('樱花工业（架空）');
  assert.deepEqual((await find('樱花工业（架空）的付款条件')).map((a) => [a.kind, a.url]), [['object', url]]);
  assert.equal((await find('樱花'))[0].url, url);
  assert.equal((await find(so.no + ' 樱花工业（架空）'))[0].url, '/objects?type=order&key=' + so.no);
  assert.deepEqual(await find('今天天气怎么样'), []);
});

test('助手的“查看业务对象全貌”工具：一次拿到订单全貌，回答里的数字经核对', async (t) => {
  const { h, so } = await company(t);
  const model = await fakeModel(t);
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.configure({ enabled: true, tools: ['core:object_context'], maxSteps: 3 });
  assert((await h.call('owner', h.as + '/agent')).tools.some((x) => x.id === 'core:object_context'));
  model.reset((request, turn) => {
    if (turn === 1) return { calls: [['object_context', { type: 'order', key: so.no }]] };
    const [res] = toolResults(request), ctx = res.data || res;
    const short = ctx.shortage.parts[0];
    return { content: `${so.no} 要 ${ctx.order.lines[0].qty} 把办公椅，按 BOM 还缺${short.name} ${short.shortage} 根，建议采购 ${short.toBuy} 根。` };
  });
  const r = await h.call('owner', h.as + '/agent/run', 'POST', { question: so.no + ' 还缺什么料？', draft: true });
  assert.match(r.answer, /还缺钢管（架空） 10 根，建议采购 10 根/);
  assert.deepEqual([r.steps[0].tool, r.steps[0].ok, r.check.missing], ['core:object_context', true, []]);
});
