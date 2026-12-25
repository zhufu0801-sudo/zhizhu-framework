// Getting started: the status overview, the one-step model setup, letting plugins' data go to a cloud model,
// the sample set (in and out again) and a one-sentence draft of tables and flows. Fictional data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeModel } from './helpers/agent.mjs';

test('三步开始：状态总览、一步设模型、批量允许云端、示例数据放入和清除', async (t) => {
  const h = await harness(t, { grounded: false });
  const st = h.base + '/start';
  await h.call('member', st, 'GET', undefined, 403);

  let view = await h.call('owner', st);
  assert.equal(view.model.configured, false);
  assert.equal(view.issues[0].code, 'model_missing');
  assert(view.presets.some((p) => p.id === 'deepseek'));
  assert(view.issues.some((i) => i.code === 'no_published'));

  // A preset needs what it needs: a key for DeepSeek, a model name for Ollama.
  await h.call('owner', st + '/model', 'POST', { preset: 'nope' }, 400);
  await h.call('owner', st + '/model', 'POST', { preset: 'deepseek' }, 400);
  await h.call('owner', st + '/model', 'POST', { preset: 'ollama' }, 400);
  // Saved even when the service cannot be reached; the answer says what went wrong instead of failing.
  const saved = await h.call('owner', st + '/model', 'POST', { preset: 'ollama', model: 'qwen3:8b' });
  assert.equal(saved.saved, true);
  // Either nothing answers on this computer (a message says so), or an Ollama there answers without this model
  // (the answer lists what it has instead).
  assert.equal(saved.ok, false);
  if (saved.message !== undefined) assert.match(saved.message, /Ollama|连不上|连接/);
  else assert(Array.isArray(saved.models) && saved.selectedAvailable === false);
  const model = await h.call('owner', h.base + '/model');
  assert.deepEqual([model.mode, model.protocol, model.baseUrl, model.model, model.contextTokens], ['local', 'ollama', 'http://127.0.0.1:11434', 'qwen3:8b', 32768]);
  view = await h.call('owner', st);
  assert.equal(view.model.preset, 'ollama');
  assert(!view.issues.some((i) => i.code === 'model_missing'));

  // Plugins' data to a cloud model: several at once, only by the owner.
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', st + '/cloud', 'POST', { plugins: ['tables'] });
  assert.equal((await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'tables').allowCloud, true);
  await h.call('owner', st + '/cloud', 'POST', { plugins: ['tables'], allow: false });
  assert.equal((await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'tables').allowCloud, false);
  await h.call('owner', st + '/cloud', 'POST', { plugins: ['nope'] }, 404);

  // The sample set: tables with links, formulas, views and reminders, flows on them, the demo ERP when it is on.
  await h.call('owner', h.base + '/plugins/erp', 'PUT', { revision: 0, enabled: true });
  const put = await h.call('owner', st + '/sample', 'POST', { lang: 'zh-CN' });
  assert.deepEqual(put.created.filter((c) => c.kind === 'table').map((c) => c.label), ['客户（示例）', '产品（示例）', '订单（示例）', '设备保养（示例）']);
  assert.equal(put.created.filter((c) => c.kind === 'flow').length, 3);
  assert(put.created.some((c) => c.kind === 'erp'));
  await h.call('owner', st + '/sample', 'POST', { lang: 'zh-CN' }, 409);
  const tables = (await h.call('owner', h.base + '/tables')).tables;
  const orders = tables.find((x) => x.name === '订单（示例）');
  const full = await h.call('owner', h.base + '/tables/' + orders.id);
  assert.deepEqual(full.views.map((v) => v.kind), ['board', 'calendar', 'gantt', 'grid']);
  // Customers carry each one's orders, counted and summed (the amount is a formula of the orders table).
  const customers = tables.find((x) => x.name === '客户（示例）');
  const cf = (name) => customers.fields.find((f) => f.name === name).id;
  const crows = (await h.call('owner', h.base + '/tables/' + customers.id + '/rows')).rows;
  assert.deepEqual(crows.map((r) => r.values[cf('订单数')]).reduce((a, b) => a + b, 0), 8);
  assert.equal(Math.round(crows.reduce((a, r) => a + (r.values[cf('订单金额合计')] || 0), 0) * 100) / 100, 40 * 260 + 120 * 250 + 300 * 42 + 60 * 28 + 800 * 12 + 20000 * 0.38 + 10 * 300 + 150 * 26);
  assert.equal(full.reminders[0].days, 3);
  const rows = (await h.call('owner', h.base + '/tables/' + orders.id + '/rows')).rows;
  assert.equal(rows.length, 8);
  const amount = orders.fields.find((f) => f.name === '金额').id, customer = orders.fields.find((f) => f.name === '客户').id;
  assert.equal(rows.find((r) => r.values[amount] === 10400)?.values[customer].length, 1);
  const erp = await h.call('owner', h.base + '/erp');
  assert(erp.connections.some((c) => c.adapter === 'demo'));
  view = await h.call('owner', st);
  assert.equal(view.sample.present, true);
  assert(view.issues.some((i) => i.code === 'sample_present'));
  assert.equal(view.flows.total, 3);

  // The new-order flow runs on a sample order: it waits for approval.
  await h.call('owner', h.base + '/tables/' + orders.id + '/rows', 'POST', { values: { [orders.fields[0].id]: 'SO-NEW' } });

  const removed = await h.call('owner', st + '/sample', 'DELETE');
  assert.deepEqual(removed.kept, []);
  assert.equal((await h.call('owner', h.base + '/tables')).tables.filter((x) => /示例/.test(x.name)).length, 0);
  assert.equal((await h.call('owner', h.base + '/flows')).flows.length, 0);
  const after = await h.call('owner', h.base + '/erp');
  assert.equal(after.connections.length, 0);
  assert.equal(after.factories.length, 0);
  assert.equal((await h.call('owner', st)).sample.present, false);

  // Japanese sample names, and it can be put in again after clearing.
  const ja = await h.call('owner', st + '/sample', 'POST', { lang: 'ja' });
  assert(ja.created.some((c) => c.label === '受注（サンプル）'));
  await h.call('owner', st + '/sample', 'DELETE');
});

test('一句话起草：模型给草稿，人确认后才创建；不合规的内容被删掉', async (t) => {
  const h = await harness(t, { grounded: false });
  const model = await fakeModel(t);
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'compatible', baseUrl: model.url, model: 'fake', revision: (await h.call('owner', h.base + '/model')).revision });
  const draftOut = {
    tables: [
      { name: '报修单', description: '设备报修', fields: [
        { name: '设备', type: 'text' }, { name: '报修日', type: 'date' }, { name: '状态', type: 'select', options: ['待处理', '处理中', '已完成'] },
        { name: '客户', type: 'link', table: '不存在的表' }, { name: '天数', type: 'formula', expr: 'DAYS(TODAY(), {报修日})' }, { name: '怪', type: 'weird' }],
        views: [{ name: '看板', kind: 'board', field: '状态' }, { name: '错', kind: 'calendar', field: '状态' }],
        reminders: [{ field: '报修日', days: 2, label: '报修快两天了' }] },
    ],
    flows: [
      { name: '新报修通知', trigger: { type: 'record', table: '报修单', on: ['create'] }, steps: [{ type: 'notify', title: '新报修：{设备}', body: '{报修日}' }] },
      { name: '无效', trigger: { type: 'record', table: '没有' }, steps: [{ type: 'notify', title: 'x' }] },
    ],
    summary: '建了报修单和通知',
  };
  model.reset(() => ({ content: '好的：' + JSON.stringify(draftOut) }));
  await h.call('member', h.base + '/start/draft', 'POST', { text: '建一张报修单' }, 403);
  const { draft } = await h.call('owner', h.base + '/start/draft', 'POST', { text: '建一张报修单，新报修就通知我', lang: 'zh-CN' });
  const table = draft.tables[0];
  assert.deepEqual(table.fields.map((f) => [f.name, f.type]), [['设备', 'text'], ['报修日', 'date'], ['状态', 'select'], ['客户', 'text'], ['天数', 'formula'], ['怪', 'text']]);
  assert.deepEqual(table.views.map((v) => v.kind), ['board']);
  assert.deepEqual(draft.flows.map((f) => f.name), ['新报修通知']);
  assert(draft.skipped.some((x) => x.startsWith('link:')) && draft.skipped.some((x) => x.startsWith('flow-trigger:')));
  // Nothing exists yet.
  assert.equal((await h.call('owner', h.base + '/flows')).flows.length, 0);

  const applied = await h.call('owner', h.base + '/start/draft/apply', 'POST', { draft, lang: 'zh-CN' });
  assert.deepEqual(applied.created.map((c) => c.kind), ['table', 'flow']);
  const made = (await h.call('owner', h.base + '/tables')).tables.find((x) => x.name === '报修单');
  const full = await h.call('owner', h.base + '/tables/' + made.id);
  assert.deepEqual([full.views[0].kind, full.reminders[0].days], ['board', 2]);
  const flows = (await h.call('owner', h.base + '/flows')).flows;
  assert.equal(flows[0].trigger?.table ?? flows[0].definition?.trigger?.table, made.id);

  // A model reply that is not a draft: said plainly.
  model.reset(() => ({ content: '我不明白' }));
  await h.call('owner', h.base + '/start/draft', 'POST', { text: '随便' }, 502);
});

test('示例数据：进销存里放物料（三种低于安全库存），没有资料的助手带一份制度和一道题，清除时一起拿走', async (t) => {
  const h = await harness(t, { grounded: false });
  const st = h.base + '/start';
  for (const name of ['inventory', 'tables']) await h.call('owner', h.base + '/plugins/' + name, 'PUT', { revision: 0, enabled: true });
  await h.configure({ enabled: true, tools: ['plugin:inventory:inventory_stock', 'plugin:tables:tables_query'], maxSteps: 3 });
  // An item the company already has is left alone.
  await h.call('owner', h.base + '/inventory/products', 'POST', { code: 'M-1002', name: '自家螺丝', safety: 1, opening: 10 });

  const put = await h.call('owner', st + '/sample', 'POST', { lang: 'zh-CN' });
  assert(put.created.some((c) => c.kind === 'inventory' && c.label === '5'));
  // 2B: the sample chair has a BOM; exploding it shows its parts against stock.
  const chair = await h.call('owner', h.base + '/inventory/bom/explode', 'POST', { items: [{ code: 'C-3001', qty: 100 }] });
  assert.deepEqual(chair.parts.find((p) => p.code === 'M-1001').need, 206);
  assert(put.created.some((c) => c.kind === 'doc' && c.label === '仓库与采购管理规定（示例）'));
  const stock = (await h.call('owner', h.base + '/inventory')).products;
  assert.equal(stock.find((p) => p.code === 'M-1002').name, '自家螺丝');
  assert.deepEqual(stock.filter((p) => p.low).map((p) => p.code).sort(), ['M-1001', 'M-1003', 'M-2002']);
  const docs = await h.call('owner', h.as + '/docs');
  assert.deepEqual(docs.map((d) => d.name), ['仓库与采购管理规定（示例）']);
  assert.deepEqual((await h.call('owner', h.as + '/tests')).map((x) => [x.question, x.expected]), [['采购申请多少金额以上要厂长审批？', '厂长']]);
  const agentTests = (await h.call('owner', h.as + '/agent/tests')).map((x) => [x.question, x.expected]);
  assert.deepEqual(agentTests.at(-1), ['哪些物料低于安全库存？', '钢管|座布|包装箱']);

  // Something recorded on a sample item after it was put in: that item is used, so it stays and is named.
  const tube = stock.find((p) => p.code === 'M-1001');
  await h.call('owner', h.base + '/inventory/movements', 'POST', { product: tube.id, kind: 'in', reason: 'purchase', qty: 10 });
  const removed = await h.call('owner', st + '/sample', 'DELETE');
  assert.deepEqual(removed.kept, ['M-1001']);
  assert.deepEqual((await h.call('owner', h.base + '/inventory')).products.map((p) => p.code).sort(), ['M-1001', 'M-1002']);
  assert.deepEqual(await h.call('owner', h.as + '/docs'), []);
  assert.deepEqual(await h.call('owner', h.as + '/tests'), []);
  assert.deepEqual(await h.call('owner', h.as + '/agent/tests'), []);
});

test('行业包建议的定时任务：助手发布后状态页提示，一键建好，不重复', async (t) => {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  const st = h.base + '/start';
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'compatible', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '仓库规定', text: '盘点在每月最后一个工作日进行。', category: '制度', access: 'all' });
  await h.call('owner', h.as + '/tests', 'POST', { question: '什么时候盘点？', expected: '最后一个工作日' });
  model.reset(() => ({ content: '每月最后一个工作日盘点。' }));
  // The pack was applied to this assistant (as the industry page records it).
  h.db().prepare('INSERT INTO industry_applied(tenant,pack,lang,assistant,applied,applied_by) VALUES(?,?,?,?,?,?)').run(h.tenant, 'manufacturing', 'zh-CN', h.aid, new Date().toISOString(), 'test');
  // Not published yet: tasks cannot be made, so nothing is said.
  assert(!(await h.call('owner', st)).issues.some((i) => i.code === 'industry_tasks'));
  await h.configure({ enabled: true, tools: ['core:knowledge_search'], maxSteps: 2 });
  await h.call('owner', h.as + '/agent/tests', 'POST', { question: '什么时候盘点？', expected: '最后一个工作日' });
  await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
  await h.evaluate();
  await h.call('owner', h.as + '/publish', 'POST', { note: '首次发布' });
  const issue = (await h.call('owner', st)).issues.find((i) => i.code === 'industry_tasks');
  assert.deepEqual(issue.params, { pack: '制造 · 工厂', names: ['每日低库存检查', '本周到期的生产计划'] });
  await h.call('member', st + '/industry-tasks', 'POST', {}, 403);
  const made = await h.call('owner', st + '/industry-tasks', 'POST', { timeZone: 'Asia/Tokyo' });
  assert.deepEqual(made.created, ['每日低库存检查', '本周到期的生产计划']);
  const tasks = (await h.call('owner', h.base + '/tasks')).tasks || (await h.call('owner', h.base + '/tasks'));
  const list = Array.isArray(tasks) ? tasks : tasks.list || [];
  assert.equal(list.filter((x) => /低库存|生产计划/.test(x.name)).length, 2);
  assert(!(await h.call('owner', st)).issues.some((i) => i.code === 'industry_tasks'));
  assert.deepEqual((await h.call('owner', st + '/industry-tasks', 'POST', { timeZone: 'Asia/Tokyo' })).created, []);
});
