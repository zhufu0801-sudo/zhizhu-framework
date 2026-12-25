import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { SCHEMA_VERSION } from '../modules/storage/sqlite.mjs';
import { noArgs, title, writePlugin, harness } from './helpers/agent.mjs';

const base = (name, more) => ({ manifest: 1, name, version: '1.0.0', engine: '>=0.25.0 <1.0.0', type: 'datasource', title: title(name), ...more });
// Two interchangeable sources of the data category "stock"; `label` marks which one answered.
const sourceCode = (label, healthy) => `export function install(ctx){return {
  slots:{stock({tenant,slot,operation,arguments:args,consumer}){
    if(operation==='list')return {source:'${label}',slot,consumer,items:[{code:'M-1',qty:${label === 'A' ? 5 : 50}},{code:'M-2',qty:7}]};
    if(operation==='echo')return {source:'${label}',args};
    if(operation==='refuse')ctx.fail(404,'没有这个物料');
    if(operation==='crash')throw new Error('internal detail of source ${label}');
    if(operation==='big')return 'x'.repeat(250000);
    ctx.fail(400,'不支持的数据操作');
  }},
  testConnection(){${healthy ? "return {message:'" + label + " 正常'}" : "ctx.fail(503,'业务系统没有响应')"}},
}}`;
const probe = { type: 'object', additionalProperties: false, properties: { slot: { type: 'string' }, operation: { type: 'string' } }, required: ['operation'] };
const plannerManifest = base('fixture-planner', {
  type: 'feature', requires: ['stock'], resources: ['planner'],
  tools: [
    { name: 'stock_total', title: title('库存合计'), description: '合计库存数量', readOnly: true, access: 'all', inputSchema: noArgs },
    { name: 'stock_probe', title: title('探测'), description: '按给定操作读取数据', readOnly: true, access: 'all', inputSchema: probe },
    { name: 'stock_order', title: title('下单'), description: '按库存下单', readOnly: false, access: 'all', inputSchema: noArgs },
  ],
});
const plannerCode = `export function install(ctx){return {
  routes:{planner:(request)=>({ready:ctx.slots.ready(request.tenant,'stock'),other:ctx.slots.ready(request.tenant,'orders')})},
  tools:{
    async stock_total({tenant}){const data=await ctx.slots.call(tenant,'stock','list');return {source:data.source,consumer:data.consumer,total:data.items.reduce((n,x)=>n+x.qty,0)}},
    stock_probe:({tenant,arguments:a})=>ctx.slots.call(tenant,a.slot||'stock',a.operation,{code:'M-1',nested:{keep:true}}),
    stock_order:()=>({ordered:true}),
  },
}}`;

async function setup(t, extra = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slot-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePlugin(dir, 'fixture-stock-a', base('fixture-stock-a', { provides: ['stock'] }), sourceCode('A', true));
  writePlugin(dir, 'fixture-stock-b', base('fixture-stock-b', { provides: ['stock'] }), sourceCode('B', false));
  writePlugin(dir, 'fixture-planner', plannerManifest, plannerCode);
  const names = ['fixture-stock-a', 'fixture-stock-b', 'fixture-planner', ...(extra(dir) || [])];
  const h = await harness(t, { pluginDirs: [dir], grounded: false });
  await h.stop();
  for (const name of names) pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', name);
  await h.restart([dir]);
  const plugins = h.base + '/plugins';
  const view = async (who = 'owner') => h.call(who, plugins);
  const one = async (name) => (await view()).plugins.find((x) => x.name === name);
  return {
    h, dir, plugins, view, one,
    slot: async () => (await view()).slots.find((x) => x.slot === 'stock'),
    // Enable or disable, always against the current revision.
    set: async (name, enabled, more = {}, who = 'owner', status) => h.call(who, plugins + '/' + name, 'PUT', { revision: (await one(name)).revision, enabled, ...more }, status),
    tool: (name, args = {}, status, who = 'member') => h.call(who, plugins + '/fixture-planner/tools/' + name, 'POST', { arguments: args }, status),
    bind: (plugin, status, who = 'owner', slot = 'stock') => h.call(who, plugins + '/slots/' + slot, 'PUT', { plugin }, status),
    audits: async () => (await h.call('owner', h.base + '/audit')).map((x) => x.action),
  };
}

test('数据来源：功能插件只认数据类别，来源可以更换，缺来源时不提供工具', async (t) => {
  const { h, plugins, view, one, slot, set, tool, bind, audits } = await setup(t);

  await t.test('没有来源：页面上标明缺少，工具不出现也调不了', async () => {
    const planner = await set('fixture-planner', true);
    assert.deepEqual([planner.enabled, planner.sources, planner.unmet], [true, [{ slot: 'stock', state: 'missing', provider: null }], ['stock']]);
    assert.deepEqual(await slot(), { slot: 'stock', state: 'missing', provider: null, bound: null, candidates: [], consumers: ['fixture-planner'] });
    assert.equal((await h.call('member', plugins + '/tools')).some((x) => x.plugin === 'fixture-planner'), false);
    assert.equal((await tool('stock_total', {}, 409)).error, '数据来源未就绪：stock（没有启用提供这类数据的插件）');
    assert.equal((await tool('stock_order', {}, 409)).error, '数据来源未就绪：stock（没有启用提供这类数据的插件）');
    assert.equal((await h.call('owner', h.as + '/agent')).tools.some((x) => x.plugin === 'fixture-planner'), false);
    assert.deepEqual(await h.call('member', h.base + '/planner'), { ready: false, other: false });
  });

  await t.test('启用唯一的来源：自动使用，读取时带上是谁在读', async () => {
    await set('fixture-stock-a', true);
    assert.deepEqual(await slot(), { slot: 'stock', state: 'ready', provider: 'fixture-stock-a', bound: null, candidates: [{ name: 'fixture-stock-a', title: title('fixture-stock-a') }], consumers: ['fixture-planner'] });
    assert.deepEqual((await one('fixture-planner')).unmet, []);
    assert.deepEqual((await tool('stock_total')).result, { source: 'A', consumer: 'fixture-planner', total: 12 });
    assert.equal((await h.call('member', plugins + '/tools')).filter((x) => x.plugin === 'fixture-planner').length, 3);
    assert.deepEqual(await h.call('member', h.base + '/planner'), { ready: true, other: false });
    // The request trace records where the data came from.
    const trace = h.db().prepare("SELECT metadata FROM request_traces WHERE kind='plugin' AND status=200 ORDER BY rowid DESC").get();
    assert.deepEqual(JSON.parse(trace.metadata).slots, { stock: 'fixture-stock-a' });
  });

  await t.test('再启用第二个来源：原来的来源被固定，正在用的插件不受影响', async () => {
    await set('fixture-stock-b', true);
    const now = await slot();
    assert.deepEqual([now.state, now.provider, now.bound, now.candidates.map((x) => x.name)], ['ready', 'fixture-stock-a', 'fixture-stock-a', ['fixture-stock-a', 'fixture-stock-b']]);
    assert.equal((await tool('stock_total')).result.source, 'A');
    assert((await audits()).includes('数据来源 stock 固定为 fixture-stock-a（启用 fixture-stock-b 之前的唯一来源）'));
  });

  await t.test('指定来源：换成另一个，只有管理员或实施维护能改，所选插件必须提供这类数据', async () => {
    const changed = await bind('fixture-stock-b');
    assert.deepEqual(changed.slots.map((x) => [x.slot, x.provider, x.bound]), [['stock', 'fixture-stock-b', 'fixture-stock-b']]);
    assert.deepEqual((await tool('stock_total')).result, { source: 'B', consumer: 'fixture-planner', total: 57 });
    assert((await audits()).includes('指定数据来源：stock ← fixture-stock-b'));
    await bind('fixture-planner', 400);
    await bind('unknown-plugin', 400);
    await bind(7, 400);
    await bind('fixture-stock-a', 400, 'owner', 'Bad-Slot');
    await bind('fixture-stock-a', 403, 'member');
    const invite = await h.call('owner', h.base + '/invites', 'POST', { role: 'implementer' });
    await h.call('operator', '/register', 'POST', { email: 'operator@agent.test', password: 'test-password-123', name: 'operator', invite: invite.token });
    assert.equal((await bind('fixture-stock-a', 200, 'operator')).slots[0].provider, 'fixture-stock-a');
    await bind('fixture-stock-b');
  });

  await t.test('指定的来源停用：不会悄悄改用另一个，直到重新指定或取消指定', async () => {
    await set('fixture-stock-b', false);
    const now = await slot();
    assert.deepEqual([now.state, now.provider, now.bound, now.candidates.map((x) => x.name)], ['unavailable', null, 'fixture-stock-b', ['fixture-stock-a']]);
    assert.equal((await tool('stock_total', {}, 409)).error, '数据来源未就绪：stock（指定的来源当前不可用）');
    assert.deepEqual((await one('fixture-planner')).sources, [{ slot: 'stock', state: 'unavailable', provider: null }]);
    await bind(null);
    assert((await audits()).includes('取消指定数据来源：stock（改为自动选择唯一的来源）'));
    assert.deepEqual([(await slot()).state, (await slot()).provider, (await tool('stock_total')).result.source], ['ready', 'fixture-stock-a', 'A']);
  });

  await t.test('有多个来源而没有指定：不猜，要求指定', async () => {
    await set('fixture-stock-b', true);
    assert.equal((await slot()).bound, 'fixture-stock-a');
    await bind(null);
    assert.equal((await slot()).state, 'ambiguous');
    assert.equal((await tool('stock_total', {}, 409)).error, '数据来源未就绪：stock（有多个来源，需要指定用哪一个）');
    await bind('fixture-stock-a');
  });

  await t.test('读取出错：来源明确拒绝的原样返回，内部错误不外泄，结果过大和未声明的类别被拦下', async () => {
    assert.deepEqual((await tool('stock_probe', { operation: 'echo' })).result, { source: 'A', args: { code: 'M-1', nested: { keep: true } } });
    assert.equal((await tool('stock_probe', { operation: 'refuse' }, 404)).error, '没有这个物料');
    const crashed = await tool('stock_probe', { operation: 'crash' }, 502);
    assert.equal(crashed.error, '数据来源读取失败');
    assert.equal(JSON.stringify(crashed).includes('internal detail'), false);
    assert.equal((await tool('stock_probe', { operation: 'big' }, 502)).error, '数据来源返回的内容过大');
    // Not declared under "requires", or not a valid operation name: the consumer's own mistake.
    assert.equal((await tool('stock_probe', { operation: 'list', slot: 'orders' }, 502)).error, '工具执行失败');
    assert.equal((await tool('stock_probe', { operation: 'Bad Name' }, 502)).error, '工具执行失败');
  });

  await t.test('发往云端：功能插件和它读取的来源都允许才算允许', async () => {
    const cloud = async () => (await h.call('owner', h.as + '/agent')).tools.find((x) => x.id === 'plugin:fixture-planner:stock_total').allowCloud;
    assert.equal(await cloud(), false);
    await set('fixture-planner', true, { allowCloud: true });
    assert.equal(await cloud(), false);
    await set('fixture-stock-a', true, { allowCloud: true });
    assert.equal(await cloud(), true);
    await bind('fixture-stock-b');
    assert.equal(await cloud(), false);
    await bind('fixture-stock-a');
  });

  await t.test('写操作：缺来源时不能申请；申请之后来源没了，批准时不执行', async () => {
    const filed = (await tool('stock_order')).approval;
    await set('fixture-stock-a', false);
    await bind(null);
    await set('fixture-stock-b', false);
    await tool('stock_order', {}, 409);
    assert.equal((await h.call('owner', h.base + '/approvals/' + filed.id + '/approve', 'POST', {}, 409)).error, '数据来源未就绪：stock（没有启用提供这类数据的插件）');
    assert.equal((await h.call('owner', h.base + '/approvals/' + filed.id)).state, 'pending');
    await set('fixture-stock-a', true);
    assert.equal((await h.call('owner', h.base + '/approvals/' + filed.id + '/approve', 'POST', {})).state, 'executed');
  });

  await t.test('连接状态：检查结果保存下来，改设置后作废；可以一次检查全部', async () => {
    await set('fixture-stock-b', true);
    assert.equal((await one('fixture-stock-a')).health, null);
    assert.deepEqual(await h.call('owner', plugins + '/fixture-stock-a/test', 'POST', {}), { ok: true, message: 'A 正常' });
    const good = (await one('fixture-stock-a')).health;
    assert.deepEqual([good.ok, good.message, typeof good.checked], [true, 'A 正常', 'string']);
    assert.equal((await h.call('owner', plugins + '/fixture-stock-b/test', 'POST', {}, 503)).error, '业务系统没有响应');
    assert.deepEqual([(await one('fixture-stock-b')).health.ok, (await one('fixture-stock-b')).health.message], [false, '业务系统没有响应']);
    // Saving settings makes the earlier result meaningless.
    await set('fixture-stock-a', true);
    assert.equal((await one('fixture-stock-a')).health, null);
    const all = await h.call('operator', plugins + '/check', 'POST', {});
    assert.deepEqual(all.results.filter((x) => x.plugin.startsWith('fixture-stock')), [{ plugin: 'fixture-stock-a', ok: true, message: 'A 正常' }, { plugin: 'fixture-stock-b', ok: false, message: '业务系统没有响应' }]);
    assert.equal((await one('fixture-stock-a')).health.ok, true);
    await h.call('member', plugins + '/check', 'POST', {}, 403);
  });
});

test('数据来源：声明了提供就必须能回答；升级补上新表', async (t) => {
  const { h, dir, view, set, bind } = await setup(t, (folder) => {
    writePlugin(folder, 'fixture-empty', base('fixture-empty', { provides: ['stock'] }), 'export function install(){return {}}');
    writePlugin(folder, 'fixture-extra', base('fixture-extra'), 'export function install(){return {slots:{stock(){return 1}}}}');
    return ['fixture-empty', 'fixture-extra'];
  });
  const status = Object.fromEntries((await view()).plugins.map((x) => [x.name, [x.status, x.problem]]));
  assert.deepEqual(status['fixture-empty'], ['failed', 'install 返回的 slots 须与 plugin.json 的 provides 一一对应']);
  assert.deepEqual(status['fixture-extra'], ['failed', 'install 返回的 slots 须与 plugin.json 的 provides 一一对应']);
  assert.equal(status['fixture-stock-a'][0], 'loaded');
  // A plugin that failed to load is not a source.
  assert.deepEqual((await view()).slots, []);

  await set('fixture-stock-a', true);
  await set('fixture-stock-b', true);
  await bind('fixture-stock-b');
  await h.call('owner', h.base + '/plugins/fixture-stock-a/test', 'POST', {});
  await h.stop();
  const db = new DatabaseSync(path.join(h.dataDir, 'zhizhu.sqlite'));
  assert.deepEqual(db.prepare('SELECT slot,plugin FROM plugin_slot_bindings').all().map((r) => [r.slot, r.plugin]), [['stock', 'fixture-stock-b']]);
  db.exec("DROP TABLE plugin_slot_bindings; DROP TABLE plugin_health; DELETE FROM schema_migrations WHERE version>24; INSERT OR IGNORE INTO schema_migrations(version,applied) VALUES(24,'fixture')");
  db.close();
  await h.restart([dir]);
  assert.equal(h.db().prepare('SELECT MAX(version) v FROM schema_migrations').get().v, SCHEMA_VERSION);
  const after = (await view()).slots.find((x) => x.slot === 'stock');
  assert.deepEqual([after.state, after.bound, after.candidates.length], ['ambiguous', null, 2]);
  assert.equal((await bind('fixture-stock-a')).slots[0].provider, 'fixture-stock-a');
});

test('模拟工厂提供 demo_inventory：其他插件可以通过数据类别读取它的库存和用料', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slot-demo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePlugin(dir, 'fixture-reader', base('fixture-reader', {
    type: 'feature', requires: ['demo_inventory'],
    tools: [{ name: 'read_factory', title: title('读工厂'), description: '读库存和用料', readOnly: true, access: 'all', inputSchema: noArgs }],
  }), `export function install(ctx){return {tools:{async read_factory({tenant}){
    const stock=await ctx.slots.call(tenant,'demo_inventory','list_materials'),bom=await ctx.slots.call(tenant,'demo_inventory','get_bom',{product:'折叠椅 A1'});
    return {materials:stock.materials.length,first:stock.materials[0].code,items:bom.items.length,fictional:stock.fictional};
  }}}}`);
  const h = await harness(t, { pluginDirs: [dir], grounded: false });
  await h.stop();
  pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', 'fixture-reader');
  await h.restart([dir]);
  await h.call('owner', h.base + '/plugins/fixture-reader', 'PUT', { revision: 0, enabled: true });
  await h.call('member', h.base + '/plugins/fixture-reader/tools/read_factory', 'POST', {}, 409);
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  assert.deepEqual((await h.call('member', h.base + '/plugins/fixture-reader/tools/read_factory', 'POST', {})).result, { materials: 5, first: 'M-001', items: 4, fictional: true });
});
