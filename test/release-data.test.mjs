// 7: E4 the time the data was read, beside the answer; E5 parts issued to production against what the BOM says;
// E6 a new version tried by a few people first. Fictional data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeModel, until } from './helpers/agent.mjs';
import { DATA_TIME } from '../modules/agent/service.mjs';

test('数据读取时间：按工具列出；数据源自己的时间早于读取 10 分钟以上时另外写明；中日英', () => {
  const at = new Date(2026, 11, 15, 15, 4).toISOString();
  const steps = [{ tool: 'plugin:inventory:inventory_stock', title: { 'zh-CN': '查库存', ja: '在庫を確認' }, at }, { tool: 'plugin:erp:erp_stock', title: { 'zh-CN': '查 ERP 库存', ja: 'ERP 在庫' }, at, asOf: new Date(2026, 11, 15, 14, 30).toISOString() }, { tool: 'plugin:inventory:inventory_stock', title: { 'zh-CN': '查库存', ja: '在庫を確認' }, at }];
  const zh = DATA_TIME(steps, 'zh-CN');
  assert.match(zh, /🕒 数据读取时间：(\d+\/\d+ )?15:04（查库存、查 ERP 库存）。查 ERP 库存的数据截至 (\d+\/\d+ )?14:30$/);
  assert.match(DATA_TIME(steps, 'ja'), /データ取得：(\d+\/\d+ )?15:04（在庫を確認・ERP 在庫）。ERP 在庫は (\d+\/\d+ )?14:30 時点のデータ$/);
  assert.doesNotMatch(DATA_TIME([{ title: { 'zh-CN': '查库存' }, at, asOf: new Date(2026, 11, 15, 15, 0).toISOString() }], 'zh-CN'), /截至/, 'a fresh source needs no second time');
});

test('查数据的回答旁边带上数据读取时间，回答正文不变；只查资料时不带', async (t) => {
  const h = await harness(t, { grounded: false });
  const model = await fakeModel(t);
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/inventory/products', 'POST', { code: 'P-1', name: '钢管（架空）', unit: '根', opening: 30 });
  await h.configure({ enabled: true, tools: ['plugin:inventory:inventory_stock', 'core:knowledge_search'], maxSteps: 3 });
  model.reset((request, turn) => (turn === 1 ? { calls: [['inventory_stock', {}]] } : { content: '钢管现有 30 根。' }));
  const r = await h.call('owner', h.as + '/agent/run', 'POST', { question: '钢管还有多少？', draft: true });
  assert.equal(r.answer, '钢管现有 30 根。');
  assert.match(r.dataTime, /^🕒 数据读取时间：\d\d:\d\d（查库存）$/);
  model.reset((request, turn) => (turn === 1 ? { calls: [['knowledge_search', { query: '请假' }]] } : { content: '资料里没有。' }));
  assert.equal((await h.call('owner', h.as + '/agent/run', 'POST', { question: '请假要几天？', draft: true })).dataTime, undefined);
});

test('领料核对：成品生产入库 × BOM = 应领，对比原因为“生产”的出库；少领的列出并通知一次；没 BOM 的单列', async (t) => {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  const inv = h.base + '/inventory', ids = {};
  for (const [code, name, opening] of [['C-1', '办公椅（架空）', 0], ['P-1', '钢管（架空）', 100], ['P-2', '螺丝（架空）', 1000], ['X-1', '外购件（架空）', 0]]) ids[code] = (await h.call('owner', inv + '/products', 'POST', { code, name, opening })).id;
  await h.call('owner', inv + '/boms', 'POST', { product: 'C-1', lines: [{ code: 'P-1', qty: 2 }, { code: 'P-2', qty: 12 }] });
  let check = await h.call('member', inv + '/issue-check?days=7');
  assert.deepEqual([check.produced, check.parts], [[], []], 'nothing produced yet');
  // Issued: 15 tubes (BOM says 20 for 10 chairs) and all 120 screws; then 10 chairs come in from production.
  await h.call('owner', inv + '/movements', 'POST', { product: ids['P-1'], kind: 'out', qty: 15, reason: 'production' });
  await h.call('owner', inv + '/movements', 'POST', { product: ids['P-2'], kind: 'out', qty: 120, reason: 'production' });
  await h.call('owner', inv + '/movements', 'POST', { product: ids['P-1'], kind: 'out', qty: 3, reason: 'sale' });
  await h.call('owner', inv + '/movements', 'POST', { product: ids['C-1'], kind: 'in', qty: 10, reason: 'production' });
  await h.call('owner', inv + '/movements', 'POST', { product: ids['X-1'], kind: 'in', qty: 4, reason: 'production' });
  check = await h.call('member', inv + '/issue-check?days=7');
  assert.deepEqual(check.parts.map((p) => [p.code, p.required, p.issued, p.gap]), [['P-1', 20, 15, 5], ['P-2', 120, 120, 0]]);
  assert.deepEqual([check.gaps, check.noBom.map((p) => p.code)], [1, ['X-1']]);
  const notices = (await h.call('owner', h.base + '/notifications')).items.filter((n) => /领料/.test(JSON.stringify(n.title)));
  assert.equal(notices.length, 1);
  // The assistant's tool gives the same; an odd period falls back to 7 days.
  const tool = (await h.call('owner', h.base + '/plugins/inventory/tools/inventory_issue_check', 'POST', { arguments: { days: 7 } })).result;
  assert.equal(tool.parts[0].gap, 5);
  assert.equal((await h.call('member', inv + '/issue-check?days=99')).days, 7);
});

test('灰度发布：新版本先给选中的人，其他人还用上一版；全员使用或结束；第一次发布和普通成员不能灰度', async (t) => {
  const h = await harness(t, { grounded: true });
  const doc = (name, text) => h.call('owner', h.as + '/docs', 'POST', { name, text, category: '人事', access: 'all' });
  const publish = async (note) => {
    await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'retrieval' });
    await until(async () => (await h.call('owner', h.as + '/acceptance')).ready);
    await h.call('owner', h.as + '/publish', 'POST', { note });
  };
  await doc('差旅制度（架空）', '国内出差住宿每晚 500 元。');
  await h.call('owner', h.as + '/tests', 'POST', { question: '住宿', expected: '500' });
  await publish('v1');
  await h.call('owner', h.as + '/canary', 'POST', { users: ['x'] }, 409);
  await doc('补充通知（架空）', '海外出差住宿每晚 1200 元。');
  await publish('v2');
  const memberId = h.db().prepare("SELECT id FROM users WHERE email='member@agent.test'").get().id;
  const names = async (who) => (await h.call(who, h.as + '/chat', 'POST', { question: '出差住宿', mode: 'retrieval' })).sources.map((s) => s.name || s.title).sort();
  assert.equal((await names('member')).length, 2);
  await h.call('member', h.as + '/canary', 'POST', { users: [memberId] }, 403);
  await h.call('owner', h.as + '/canary', 'POST', { users: [] }, 400);
  await h.call('owner', h.as + '/canary', 'POST', { users: ['not-a-member'] }, 400);
  const s = await h.call('owner', h.as + '/canary', 'POST', { users: [memberId] });
  assert.deepEqual([s.active, s.release.version, s.stable.version, s.users.map((u) => u.name)], [true, 2, 1, ['member']]);
  assert.deepEqual(await names('member'), ['差旅制度（架空）', '补充通知（架空）'], 'the trial group gets v2');
  assert.deepEqual(await names('owner'), ['差旅制度（架空）'], 'everyone else keeps v1');
  assert.equal((await h.call('member', h.as)).releaseVersion, 2);
  await h.call('owner', h.as + '/canary', 'POST', { users: [memberId] }, 409);
  const status = await h.call('owner', h.as + '/canary');
  assert.deepEqual([status.trial.answers >= 0, status.others.answers >= 0], [true, true]);
  // End: everyone back on v1. Start again and make it everyone's.
  await h.call('owner', h.as + '/canary', 'DELETE', {});
  assert.deepEqual(await names('member'), ['差旅制度（架空）']);
  await h.call('owner', h.as + '/canary', 'DELETE', {}, 404);
  await publish('v3');
  await h.call('owner', h.as + '/canary', 'POST', { users: [memberId] });
  await h.call('owner', h.as + '/canary/promote', 'POST', {});
  assert.equal((await names('owner')).length, 2, 'now everyone');
  assert.equal((await h.call('owner', h.as + '/canary')).active, false);
});
