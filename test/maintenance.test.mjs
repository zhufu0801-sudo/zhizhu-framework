import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { VERSION } from '../modules/core/version.mjs';
import { SCHEMA_VERSION } from '../modules/storage/sqlite.mjs';
import { title, writePlugin, harness, fakeModel, fakeMcp } from './helpers/agent.mjs';

const base = (name, more) => ({ manifest: 1, name, version: '1.0.0', engine: '>=0.25.0 <1.0.0', type: 'datasource', title: title(name), ...more });
const crmManifest = base('fixture-crm2', {
  provides: ['customers'],
  credentials: [
    { key: 'baseUrl', type: 'url', required: true, label: title('地址') },
    { key: 'apiKey', type: 'secret', required: true, label: title('密钥') },
    { key: 'note', type: 'text', label: title('备注') },
  ],
});
// The version after this one: a plugin that only supports the current version stops loading there.
const NEXT = VERSION.replace(/^(\d+)\.(\d+)\.\d+$/, (all, major, minor) => major + '.' + (Number(minor) + 1) + '.0'),
  OLD_RANGE = '>=0.25.0 <' + NEXT;
const SECRET = 'fixture-secret-value-0001',
  MCP_KEY = 'fixture-mcp-key-0002';

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maintenance-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Its connection test answers with the address it reached, as real connectors tend to.
  writePlugin(dir, 'fixture-crm2', crmManifest, "export function install(ctx){return {slots:{customers:()=>({customers:[]})},testConnection:({tenant})=>({message:'已连接 '+ctx.settings(tenant).config.baseUrl})}}");
  writePlugin(dir, 'fixture-hook', base('fixture-hook', { type: 'feature' }), "export function install(ctx){return {onEnable(){ctx.fail(409,'启用被拒绝')}}}");
  writePlugin(dir, 'fixture-old', base('fixture-old', { engine: OLD_RANGE }), 'export function install(){return {}}');
  const h = await harness(t, { pluginDirs: [dir], grounded: false });
  await h.stop();
  for (const name of ['fixture-crm2', 'fixture-hook', 'fixture-old']) pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', name);
  await h.restart([dir]);
  const join = async (who, role, at = h.base, by = 'owner') => {
    const invite = await h.call(by, at + '/invites', 'POST', { role });
    await h.call(who, '/register', 'POST', { email: who + '@agent.test', password: 'test-password-123', name: who, invite: invite.token });
  };
  await join('operator', 'implementer');
  await join('editor', 'editor');
  // A second company in the same installation: the place a configuration gets imported into.
  await h.call('owner2', '/register', 'POST', { email: 'owner2@agent.test', password: 'test-password-123', name: 'owner2', company: '第二家企业' });
  const other = '/workspaces/' + (await h.call('owner2', '/me')).workspaces[0].id;
  await join('operator2', 'implementer', other, 'owner2');
  const revision = async (who, at, name) => (await h.call(who, at + '/plugins')).plugins.find((x) => x.name === name).revision;
  return {
    h, dir, other,
    set: async (name, body, who = 'owner', at = h.base, status) => h.call(who, at + '/plugins/' + name, 'PUT', { revision: await revision(who, at, name), ...body }, status),
    audits: async (who = 'owner', at = h.base) => (await h.call(who, at + '/audit')).map((x) => x.name + '|' + x.action),
  };
}

test('实施维护后台：概况只有版本、状态和数量；升级前检查插件兼容', async (t) => {
  const { h, dir, set } = await setup(t);
  const model = await fakeModel(t),
    at = h.base + '/maintenance';
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture-model-name' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '绝密配方', text: '配方编号 XYZ-778 只限研发部。', category: '研发', access: 'admin' });
  await set('fixture-crm2', { enabled: true, config: { baseUrl: 'https://crm.example.test/api', note: '内部备注一二三' }, secrets: { apiKey: SECRET } });
  await set('demo-factory', { enabled: true });
  assert.equal((await h.call('owner', h.base + '/plugins/fixture-crm2/test', 'POST', {})).message, '已连接 https://crm.example.test/api');
  await h.call('member', h.base + '/plugins/demo-factory/tools/factory_get_bom', 'POST', { arguments: { product: '不存在的产品' } }, 404);

  await t.test('企业管理员和实施维护可以看；编辑者和普通成员不能', async () => {
    const view = await h.call('operator', at);
    assert.deepEqual([view.version, view.schemaVersion, view.node, view.deployment], [VERSION, SCHEMA_VERSION, process.version, 'local']);
    assert.equal(view.database.bytes > 0, true);
    assert.deepEqual([view.backup.configured, view.model.configured, view.model.mode, view.model.protocol], [false, true, 'local', 'ollama']);
    assert.deepEqual(view.ledger.ok, true);
    assert.equal(view.ledger.count > 0, true);
    const plugins = Object.fromEntries(view.plugins.map((p) => [p.name, p]));
    assert.deepEqual([plugins['demo-factory'].enabled, plugins['fixture-crm2'].enabled, plugins['fixture-hook'].enabled, plugins.mcp.status, plugins.mcp.bundled, plugins['fixture-crm2'].bundled], [true, true, false, 'loaded', true, false]);
    assert.deepEqual([plugins['fixture-crm2'].health.ok, Object.keys(plugins['fixture-crm2'].health).sort()], [true, ['checked', 'ok']]);
    assert.deepEqual(view.slots.map((s) => [s.slot, s.state, s.provider]), [['customers', 'ready', 'fixture-crm2'], ['demo_inventory', 'ready', 'demo-factory']]);
    assert.deepEqual(view.requests.failures, [{ kind: 'plugin', status: 404, count: 1 }]);
    assert.equal(view.requests.total >= 1, true);
    assert.deepEqual(Object.keys(view.jobs).sort(), ['imports', 'toolAcceptance', 'wiki']);
    assert.equal((await h.call('owner', at)).version, VERSION);
    await h.call('editor', at, 'GET', undefined, 403);
    await h.call('member', at, 'GET', undefined, 403);
    await h.call('operator', at + '/unknown', 'GET', undefined, 404);
  });

  await t.test('里面没有资料内容、模型地址、插件设置值和密钥', async () => {
    const dump = JSON.stringify(await h.call('operator', at));
    for (const hidden of ['XYZ-778', '绝密配方', model.url, 'fixture-model-name', SECRET, 'crm.example.test', '内部备注一二三', 'owner@agent.test', '不存在的产品'])
      assert.equal(dump.includes(hidden), false, hidden);
  });

  await t.test('等待处理的写操作申请只给出数量', async () => {
    const filed = (await h.call('member', h.base + '/plugins/demo-factory/tools/factory_create_purchase_request', 'POST', { arguments: { materialCode: 'M-001', quantity: 10, reason: '补货' } })).approval;
    assert.deepEqual((await h.call('operator', at)).approvals, { pending: 1 });
    await h.call('owner', h.base + '/approvals/' + filed.id + '/reject', 'POST', { note: '不需要' });
    assert.deepEqual((await h.call('operator', at)).approvals, {});
  });

  await t.test('升级前检查：目标版本上哪些插件不能加载；不支持降级', async () => {
    const next = await h.call('operator', at + '/upgrade?version=' + NEXT);
    assert.deepEqual([next.current, next.target, next.direction, next.schemaVersion], [VERSION, NEXT, 'newer', SCHEMA_VERSION]);
    const compatible = Object.fromEntries(next.plugins.map((p) => [p.name, p.compatible]));
    assert.deepEqual([compatible.mcp, compatible['demo-factory'], compatible['fixture-crm2'], compatible['fixture-old']], [true, true, true, false]);
    assert.equal(next.plugins.find((p) => p.name === 'fixture-old').engine, OLD_RANGE);
    const major = await h.call('owner', at + '/upgrade?version=1.0.0');
    assert.equal(major.plugins.every((p) => !p.compatible), true);
    assert.equal((await h.call('owner', at + '/upgrade?version=' + VERSION)).direction, 'same');
    assert.equal((await h.call('owner', at + '/upgrade?version=0.1.0')).direction, 'older');
    for (const bad of ['', 'latest', '1.0', '1.0.0-beta', '>=1.0.0']) await h.call('owner', at + '/upgrade?version=' + encodeURIComponent(bad), 'GET', undefined, 400);
    await h.call('member', at + '/upgrade?version=' + NEXT, 'GET', undefined, 403);
  });

  await t.test('服务器脚本给出同样的检查', async () => {
    await h.stop();
    const rows = pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'check-upgrade', NEXT);
    assert.deepEqual(rows.filter((r) => r.kind === 'third-party').map((r) => [r.name, r.compatible]), [['fixture-crm2', true], ['fixture-hook', true], ['fixture-old', false]]);
    assert.throws(() => pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'check-upgrade', 'next'), /请指定目标版本/);
    await h.restart([dir]);
  });
});

test('配置导出与导入：不带密钥，只增加和调整，先预览再写入', async (t) => {
  const { h, other, set, audits } = await setup(t);
  const mcp = await fakeMcp(t),
    at = h.base + '/maintenance/config',
    into = other + '/maintenance/config';
  // The source company: two plugins on, one explicit data source, one MCP connection with a key.
  await set('demo-factory', { enabled: true, allowCloud: true });
  await set('fixture-crm2', { enabled: true, config: { baseUrl: 'https://crm.example.test/api', note: '华东区' }, secrets: { apiKey: SECRET } });
  await h.call('owner', h.base + '/plugins/slots/demo_inventory', 'PUT', { plugin: 'demo-factory' });
  const connection = await h.call('owner', h.base + '/mcp/connections', 'POST', { key: 'erp', name: 'ERP 只读' });
  await h.call('owner', h.base + '/mcp/connections/' + connection.id, 'PUT', { revision: connection.revision, enabled: true, mode: 'local', baseUrl: mcp.url, apiKey: MCP_KEY });

  let file;
  await t.test('导出：插件、非密钥设置、数据来源和 MCP 连接地址；密钥只留名字', async () => {
    file = await h.call('operator', at);
    assert.deepEqual([file.format, file.formatVersion, file.coreVersion, file.company], ['zhizhu-config', 1, VERSION, 'fixture']);
    const plugins = Object.fromEntries(file.plugins.map((p) => [p.name, p]));
    assert.deepEqual(plugins['fixture-crm2'], { name: 'fixture-crm2', version: '1.0.0', enabled: true, allowCloud: false, config: { baseUrl: 'https://crm.example.test/api', note: '华东区' }, secrets: ['apiKey'] });
    assert.deepEqual([plugins['demo-factory'].enabled, plugins['demo-factory'].allowCloud, plugins['fixture-hook'].enabled], [true, true, false]);
    assert.deepEqual(plugins.mcp.extra, { connections: [{ key: 'erp', name: 'ERP 只读', mode: 'local', baseUrl: mcp.url, hasKey: true }] });
    assert.deepEqual(file.slots, [{ slot: 'demo_inventory', plugin: 'demo-factory' }]);
    const dump = JSON.stringify(file);
    for (const hidden of [SECRET, MCP_KEY]) assert.equal(dump.includes(hidden), false);
    assert((await audits()).includes('operator|导出配置（不含密钥）'));
    await h.call('member', at, 'GET', undefined, 403);
    await h.call('editor', at, 'GET', undefined, 403);
  });

  let preview;
  await t.test('预览：列出将要做的改动和不会做的事，什么都不写', async () => {
    preview = await h.call('owner2', into + '/preview', 'POST', { config: file });
    assert.deepEqual(preview.steps, [
      { type: 'plugin', plugin: 'demo-factory', enabled: true, enabling: true, config: {}, allowCloud: true },
      { type: 'extra', plugin: 'mcp', changes: ['新建 MCP 连接 erp（未启用；需填写密钥并启用，再由企业管理员授权工具）'], notes: [] },
      { type: 'plugin', plugin: 'fixture-crm2', enabled: false, enabling: false, config: { baseUrl: 'https://crm.example.test/api', note: '华东区' } },
      { type: 'slot', slot: 'demo_inventory', plugin: 'demo-factory' },
    ]);
    assert.deepEqual(preview.notes, [{ kind: 'needs-credentials', plugin: 'fixture-crm2', keys: ['apiKey'] }]);
    assert.equal(typeof preview.plan, 'string');
    const untouched = (await h.call('owner2', other + '/plugins')).plugins.find((p) => p.name === 'demo-factory');
    assert.deepEqual([untouched.enabled, untouched.revision], [false, 0]);
    assert.deepEqual(await h.call('owner2', other + '/mcp/connections'), []);
  });

  await t.test('实施维护导入时，不能替企业决定是否发往云端', async () => {
    const mine = await h.call('operator2', into + '/preview', 'POST', { config: file });
    assert.deepEqual(mine.steps[0], { type: 'plugin', plugin: 'demo-factory', enabled: true, enabling: true, config: {} });
    assert.deepEqual(mine.notes[0], { kind: 'cloud-owner', plugin: 'demo-factory' });
    assert.notEqual(mine.plan, preview.plan);
  });

  await t.test('确认导入：必须是预览过的那份计划；情况变了要重新预览', async () => {
    await h.call('owner2', into + '/apply', 'POST', { config: file }, 400);
    await h.call('owner2', into + '/apply', 'POST', { config: file, plan: 'x'.repeat(64) }, 409);
    await h.call('owner2', other + '/plugins/slots/demo_inventory', 'PUT', { plugin: null });
    const applied = await h.call('owner2', into + '/apply', 'POST', { config: file, plan: preview.plan });
    assert.deepEqual([applied.done, applied.failed, applied.steps.length], [[0, 1, 2, 3], null, 4]);
    const plugins = Object.fromEntries((await h.call('owner2', other + '/plugins')).plugins.map((p) => [p.name, p]));
    assert.deepEqual([plugins['demo-factory'].enabled, plugins['demo-factory'].allowCloud], [true, true]);
    assert.deepEqual([plugins['fixture-crm2'].enabled, plugins['fixture-crm2'].config, plugins['fixture-crm2'].hasSecret], [false, { baseUrl: 'https://crm.example.test/api', note: '华东区' }, { apiKey: false }]);
    assert.deepEqual((await h.call('owner2', other + '/plugins')).slots.find((s) => s.slot === 'demo_inventory').bound, 'demo-factory');
    const [created] = await h.call('owner2', other + '/mcp/connections');
    assert.deepEqual([created.key, created.name, created.enabled, created.baseUrl, created.hasKey, created.grants], ['erp', 'ERP 只读', false, mcp.url, false, []]);
    const log = await audits('owner2', other);
    for (const entry of ['owner2|启用插件 demo-factory', 'owner2|允许插件 demo-factory 的工具结果发送到云端模型', 'owner2|更新插件设置 fixture-crm2', 'owner2|指定数据来源：demo_inventory ← demo-factory', 'owner2|导入配置：新增 MCP 连接 erp', 'owner2|导入配置：完成 4 / 4 项'])
      assert(log.includes(entry), entry);
    // The source company is untouched.
    assert.equal((await h.call('owner', h.base + '/mcp/connections'))[0].hasKey, true);
  });

  await t.test('再导入一次：没有要改的；已有的 MCP 连接不动；文件里停用的不会把这里的停用', async () => {
    const again = await h.call('owner2', into + '/preview', 'POST', { config: file });
    assert.deepEqual(again.steps, [{ type: 'extra', plugin: 'mcp', changes: [], notes: ['MCP 连接 erp 已存在，未改动'] }]);
    assert.deepEqual(again.notes, [{ kind: 'needs-credentials', plugin: 'fixture-crm2', keys: ['apiKey'] }]);
    const off = { ...file, plugins: [{ name: 'demo-factory', enabled: false, allowCloud: false }, { name: 'not-installed', enabled: true }, { name: 'fixture-crm2', enabled: true, version: '0.9.0', config: { unknown: 'x', apiKey: 'smuggled' } }], slots: [{ slot: 'demo_inventory', plugin: 'fixture-crm2' }] };
    const kept = await h.call('owner2', into + '/preview', 'POST', { config: off });
    assert.deepEqual(kept.steps, []);
    assert.deepEqual(kept.notes, [
      { kind: 'kept-enabled', plugin: 'demo-factory' },
      { kind: 'missing', plugin: 'not-installed' },
      { kind: 'version', plugin: 'fixture-crm2', file: '0.9.0', here: '1.0.0' },
      { kind: 'unknown-setting', plugin: 'fixture-crm2', keys: ['unknown', 'apiKey'] },
      { kind: 'needs-credentials', plugin: 'fixture-crm2', keys: ['apiKey'] },
      { kind: 'slot-unavailable', slot: 'demo_inventory', plugin: 'fixture-crm2' },
    ]);
  });

  await t.test('中途失败：停在那一步，后面的不执行，如实报告', async () => {
    const risky = { format: 'zhizhu-config', formatVersion: 1, plugins: [{ name: 'fixture-hook', enabled: true }], slots: [{ slot: 'customers', plugin: 'fixture-crm2' }] };
    const plan = await h.call('owner', at + '/preview', 'POST', { config: risky });
    assert.deepEqual(plan.steps.map((s) => s.type), ['plugin', 'slot']);
    // Something changed after the preview: the plan no longer describes what would happen.
    await h.call('owner', h.base + '/plugins/slots/customers', 'PUT', { plugin: 'fixture-crm2' });
    assert.equal((await h.call('owner', at + '/apply', 'POST', { config: risky, plan: plan.plan }, 409)).error, '情况在预览之后发生了变化，请重新预览');
    await h.call('owner', h.base + '/plugins/slots/customers', 'PUT', { plugin: null });
    const result = await h.call('owner', at + '/apply', 'POST', { config: risky, plan: plan.plan });
    assert.deepEqual([result.done, result.failed], [[], { index: 0, error: '启用被拒绝' }]);
    assert.equal((await h.call('owner', h.base + '/plugins')).slots.find((s) => s.slot === 'customers').bound, null);
    assert((await audits()).includes('owner|导入配置：完成 0 / 2 项，第 1 项失败后停止'));
  });

  await t.test('不是配置文件的内容被拒绝', async () => {
    for (const config of [undefined, [], { format: 'other', formatVersion: 1, plugins: [] }, { format: 'zhizhu-config', formatVersion: 2, plugins: [] }, { format: 'zhizhu-config', formatVersion: 1 },
      { format: 'zhizhu-config', formatVersion: 1, plugins: [{ name: 'mcp' }] }, { format: 'zhizhu-config', formatVersion: 1, plugins: [{ name: 'mcp', enabled: true }, { name: 'mcp', enabled: true }] },
      { format: 'zhizhu-config', formatVersion: 1, plugins: [], slots: [{ slot: 'Bad', plugin: 'mcp' }] }])
      await h.call('owner', at + '/preview', 'POST', { config }, 400);
    await h.call('member', at + '/preview', 'POST', { config: file }, 403);
    await h.call('member', at + '/apply', 'POST', { config: file, plan: preview.plan }, 403);
  });
});
