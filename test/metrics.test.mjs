// The company's metric definitions: kept with a version per metric, told to the assistant with every question
// that may use tools. Fictional data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeModel } from './helpers/agent.mjs';

test('指标口径表：编辑者维护，算法变了才升版本，查数据时告诉模型', async (t) => {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'compatible', baseUrl: model.url, model: 'fixture' });
  const at = h.base + '/metrics';
  const empty = await h.call('owner', at);
  assert.deepEqual([empty.metrics, empty.defaults.map((m) => m.name)], [[], ['可用库存', '缺料', '逾期订单', '临近交期订单']]);
  await h.call('member', at, 'GET', undefined, 403);
  await h.call('owner', at, 'PUT', { metrics: [{ name: '缺料', formula: 'a', source: 'ERP' }, { name: '缺料', formula: 'b', source: 'ERP' }] }, 400);
  await h.call('owner', at, 'PUT', { metrics: [{ name: '缺料', formula: '可用库存低于安全库存', source: 'ERP', owner: '采购部' }, { name: '逾期订单', formula: '交期早于今天且未完成', source: '订单表' }] });
  let view = await h.call('owner', at, 'PUT', { metrics: [{ name: '缺料', formula: '可用库存低于安全库存的 1.2 倍', source: 'ERP', owner: '采购部' }, { name: '逾期订单', formula: '交期早于今天且未完成', source: '订单表' }] });
  assert.deepEqual(view.metrics.map((m) => [m.name, m.version]), [['缺料', 2], ['逾期订单', 1]]);

  await h.configure({ enabled: true, tools: ['core:knowledge_search'], maxSteps: 2 });
  model.reset(() => ({ content: '没有缺料。' }));
  await h.call('owner', h.as + '/agent/run', 'POST', { question: '现在缺什么料？', draft: true });
  const system = JSON.stringify(model.requests.at(-1).body.messages[0]);
  assert.match(system, /指标口径/);
  assert.match(system, /缺料：可用库存低于安全库存的 1\.2 倍。以 ERP 为准，负责人 采购部（第 2 版）/);

  // Emptied: nothing said any more.
  await h.call('owner', at, 'PUT', { metrics: [] });
  await h.call('owner', h.as + '/agent/run', 'POST', { question: '现在缺什么料？', draft: true });
  assert.doesNotMatch(JSON.stringify(model.requests.at(-1).body.messages[0]), /指标口径/);
});
