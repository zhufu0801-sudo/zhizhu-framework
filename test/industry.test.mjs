// Industry packs: one choice switches on plugins, creates tables, an assistant with tool use,
// bookkeeping categories and the daily brief, through the ordinary checks; applying twice
// duplicates nothing. Temporary database, nothing real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers/agent.mjs';
import { PACKS } from '../modules/industry/packs.mjs';

test('行业包：内容完整，三种语言齐全', () => {
  assert.deepEqual(PACKS.map((p) => p.id), ['manufacturing', 'trading', 'restaurant', 'services']);
  for (const p of PACKS) {
    for (const value of [p.title, p.description, p.assistant.name, p.assistant.mission, p.assistant.welcome, ...p.tables.flatMap((x) => [x.name, x.description]), ...p.tasks.flatMap((x) => [x.name, x.question])])
      for (const lang of ['zh-CN', 'ja', 'en']) assert(typeof value[lang] === 'string' && value[lang].trim(), p.id + ' ' + lang + ' ' + JSON.stringify(value));
    for (const table of p.tables) {
      const counts = ['zh-CN', 'ja', 'en'].map((lang) => table.fields[lang].length);
      assert.equal(new Set(counts).size, 1, p.id + ' fields');
    }
    for (const lang of ['zh-CN', 'ja', 'en']) assert(p.categories[lang].income.length && p.categories[lang].expense.length);
  }
});

test('行业包：应用后插件、表、助手、分类和简报都就位；再应用不重复；只有管理员能用', async (t) => {
  const h = await harness(t, { grounded: false });
  await h.call('member', h.base + '/industry', 'GET', undefined, 403);
  const listed = await h.call('owner', h.base + '/industry');
  assert.equal(listed.packs.length, 4);
  assert.deepEqual(listed.applied, []);
  const first = await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'manufacturing', lang: 'zh-CN' });
  assert.deepEqual(first.steps.filter((s) => s.state !== 'done'), []);
  assert.deepEqual(first.steps.map((s) => s.label.kind), ['plugin', 'plugin', 'plugin', 'plugin', 'categories', 'table', 'table', 'assistant', 'brief']);
  const plugins = Object.fromEntries((await h.call('owner', h.base + '/plugins')).plugins.map((p) => [p.name, p.enabled]));
  for (const name of ['inventory', 'finance', 'dashboard', 'tables']) assert.equal(plugins[name], true, name);
  assert.deepEqual((await h.call('owner', h.base + '/tables')).tables.map((x) => x.name).sort(), ['生产计划', '设备保养']);
  const production = (await h.call('owner', h.base + '/tables')).tables.find((x) => x.name === '生产计划');
  assert.deepEqual(production.fields.map((f) => [f.name, f.type]), [['产品', 'text'], ['数量', 'number'], ['计划完成日', 'date'], ['状态', 'select'], ['负责人', 'text']]);
  assert.deepEqual((await h.call('owner', h.base + '/finance')).settings.categories.expense.slice(0, 2), ['原材料采购', '工资']);
  assert.equal((await h.call('owner', h.base + '/finance')).settings.currency, 'CNY', 'a Chinese pack sets yuan when no currency was chosen');
  const assistant = await h.call('owner', h.base + '/assistants/' + first.assistant);
  assert.equal(assistant.config.name, '工厂助手');
  assert.equal(assistant.config.agent.enabled, true);
  assert(assistant.config.agent.tools.includes('plugin:inventory:inventory_stock'));
  assert(assistant.config.agent.tools.includes('plugin:tables:tables_query'));
  assert.equal(assistant.config.knowledgeMode, 'auto');
  const brief = (await h.call('owner', h.base + '/dashboard')).brief;
  assert.deepEqual([brief.enabled, brief.time, brief.owners], [true, '08:30', true]);

  // Again: nothing new.
  const again = await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'manufacturing', lang: 'zh-CN' });
  assert.deepEqual(again.steps.map((s) => s.state), again.steps.map(() => 'skipped'));
  assert.equal(again.assistant, first.assistant);
  assert.equal((await h.call('owner', h.base + '/assistants')).filter((a) => a.name === '工厂助手').length, 2, 'the fixture assistant and the pack assistant');
  // A second pack in Japanese: only its own table is new; changed categories are kept.
  const trading = await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'trading', lang: 'ja' });
  assert.deepEqual(trading.steps.filter((s) => s.state === 'done').map((s) => s.label.kind), ['table', 'assistant']);
  assert((await h.call('owner', h.base + '/tables')).tables.some((x) => x.name === '顧客フォロー'));
  assert.equal((await h.call('owner', h.base + '/assistants/' + trading.assistant)).config.name, '店舗アシスタント');
  assert.equal((await h.call('owner', h.base + '/finance')).settings.currency, 'CNY', 'a currency already set is kept');
  await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'nope', lang: 'zh-CN' }, 404);
  const state = await h.call('owner', h.base + '/industry');
  assert.deepEqual(state.applied.map((a) => [a.pack, a.assistantName, a.published]), [['manufacturing', '工厂助手', false], ['trading', '店舗アシスタント', false]]);
  assert.match((await h.call('owner', h.base + '/audit')).map((x) => x.action).join('\n'), /应用行业包：制造 · 工厂/);
});

// Seen in a walkthrough with a cloud model: the stock tools were unavailable (their data may not go
// to a cloud model) and nothing said so. Applying a pack now names the plugins; it changes no setting.
test('行业包：使用云端模型时，提示哪些插件的数据还没允许发给云端', async (t) => {
  const h = await harness(t, { grounded: false });
  const model = JSON.parse(h.db().prepare('SELECT model FROM tenants WHERE id=?').get(h.tenant).model);
  h.db().prepare('UPDATE tenants SET model=? WHERE id=?').run(JSON.stringify({ ...model, mode: 'cloud' }), h.tenant);
  const applied = await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'trading', lang: 'zh-CN' });
  const step = applied.steps.find((s) => s.label.kind === 'assistant');
  assert.equal(step.state, 'done');
  assert.match(step.note, /^使用云端模型时，助手暂时用不了这些插件的工具：.*进销存/);
  assert.match(step.note, /允许把本插件的数据发送给云端模型/);
  const plugins = (await h.call('owner', h.base + '/plugins')).plugins;
  assert.equal(plugins.find((p) => p.name === 'inventory').allowCloud, false);
});

test('行业包：日文行业包把记账币种设成日元；已经选过的币种不变', async (t) => {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'services', lang: 'ja' });
  assert.equal((await h.call('owner', h.base + '/finance')).settings.currency, 'JPY');
  await h.call('owner', h.base + '/finance/settings', 'PUT', { currency: 'USD' });
  await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'restaurant', lang: 'ja' });
  assert.equal((await h.call('owner', h.base + '/finance')).settings.currency, 'USD');
});
