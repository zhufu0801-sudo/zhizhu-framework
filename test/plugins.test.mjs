import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server.mjs';
import { normalizeManifest, satisfies } from '../modules/plugins/manifest.mjs';
import { createStore, pluginTables } from '../modules/plugins/store.mjs';
import { digestDirectory } from '../modules/plugins/service.mjs';
import { queries } from '../modules/storage/sqlite.mjs';
import { engineFiles } from '../modules/core/engine.mjs';
import { VERSION } from '../modules/core/version.mjs';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';

const root = path.resolve(import.meta.dirname, '..');
const title = (text) => ({ 'zh-CN': text });
const manifest = (name, extra = {}) => ({ manifest: 1, name, version: '1.0.0', engine: '>=0.19.0 <1.0.0', type: 'feature', title: title(name), ...extra });
const noArgs = { type: 'object', additionalProperties: false, properties: {} };

function writePlugin(dir, name, json, code, files = {}) {
  const folder = path.join(dir, name);
  fs.mkdirSync(path.join(folder, 'public'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'plugin.json'), typeof json === 'string' ? json : JSON.stringify(json));
  if (code !== undefined) fs.writeFileSync(path.join(folder, 'plugin.mjs'), code);
  for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(folder, 'public', file), content);
  return folder;
}

// One running app against a data directory, restartable with other plugin folders.
async function harness(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugins-')),
    dataDir = path.join(dir, 'data'),
    cookies = {};
  let app, origin;
  async function start(pluginDirs = []) {
    if (app) await app.close();
    app = createApp({ dataDir, pluginDirs });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    origin = 'http://127.0.0.1:' + app.server.address().port;
  }
  async function stop() {
    if (app) await app.close();
    app = undefined;
  }
  t.after(async () => {
    await stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function call(who, route, method = 'GET', body, status = 200) {
    const r = await fetch(origin + '/api' + route, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookies[who] || '' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json();
    if (r.headers.get('set-cookie')) cookies[who] = r.headers.get('set-cookie').split(';')[0];
    assert.equal(r.status, status, JSON.stringify(data));
    return data;
  }
  const page = (route) => fetch(origin + route);
  await start();
  await call('owner', '/register', 'POST', { email: 'owner@plugins.test', password: 'test-password-123', name: 'owner', company: 'fixture' });
  const tenant = (await call('owner', '/me')).workspaces[0].id,
    base = '/workspaces/' + tenant;
  const invite = await call('owner', base + '/invites', 'POST', { role: 'member' });
  await call('member', '/register', 'POST', { email: 'member@plugins.test', password: 'test-password-123', name: 'member', invite: invite.token });
  await call('other', '/register', 'POST', { email: 'other@plugins.test', password: 'test-password-123', name: 'other', company: 'other' });
  const otherTenant = (await call('other', '/me')).workspaces[0].id;
  const plugin = async (name, who = 'owner') => (await call(who, base + '/plugins')).plugins.find((p) => p.name === name);
  return { dir, dataDir, start, stop, call, page, base, tenant, otherTenant, plugin, db: () => app.db };
}

test('清单校验：名称、版本范围、凭据、工具与未知字段', () => {
  const ok = normalizeManifest(manifest('good-one', {
    defaultEnabled: true,
    credentials: [{ key: 'apiKey', type: 'secret', required: true, label: title('密钥') }],
    assets: ['index.html', 'js/app.js'],
    pages: [{ asset: 'index.html', title: title('页') }],
    resources: ['good'],
    tools: [{ name: 'read_it', title: title('读'), description: '读', readOnly: true, inputSchema: noArgs }],
  }), 'good-one');
  assert.equal(ok.pages[0].audience, 'owner');
  assert.equal(ok.tools[0].access, 'admin');
  assert.equal(ok.tools[0].timeoutMs, 15000);
  const invalid = (extra, pattern, name = 'bad-one') => assert.throws(() => normalizeManifest(manifest(name, extra), name), pattern);
  assert.throws(() => normalizeManifest(manifest('good-one'), 'other-folder'), /文件夹名/);
  // Optional data categories: listed apart from the required ones, never both.
  assert.deepEqual(normalizeManifest(manifest('good-one', { requires: ['orders'], uses: ['stock'] }), 'good-one').uses, ['stock']);
  assert.deepEqual(normalizeManifest(manifest('good-one'), 'good-one').uses, []);
  invalid({ requires: ['stock'], uses: ['stock'] }, /uses 与 requires 不能列同一类数据/);
  invalid({ uses: ['Bad Name'] }, /uses 名称无效/);
  for (const name of ['A', 'a', 'a--b', 'a-', 'has_underscore', '../x']) assert.throws(() => normalizeManifest(manifest(name)), /name/);
  invalid({ version: '1.0' }, /version/);
  invalid({ engine: 'latest' }, /engine/);
  invalid({ type: 'other' }, /type/);
  invalid({ surprise: 1 }, /未知字段/);
  invalid({ title: { ja: 'のみ' } }, /zh-CN/);
  invalid({ assets: ['../secret.js'] }, /assets/);
  invalid({ assets: ['data.json'] }, /assets/);
  invalid({ pages: [{ asset: 'missing.html', title: title('页') }] }, /pages/);
  invalid({ credentials: [{ key: 'k', type: 'password', label: title('x') }] }, /type/);
  invalid({ credentials: [{ key: 'k', type: 'text', label: title('x') }, { key: 'k', type: 'text', label: title('x') }] }, /重复/);
  invalid({ tools: [{ name: 'no_flag', title: title('x'), description: 'x', inputSchema: noArgs }] }, /readOnly/);
  invalid({ tools: [{ name: 'loose', title: title('x'), description: 'x', readOnly: true, inputSchema: { type: 'object', properties: {} } }] }, /inputSchema/);
  assert(satisfies('0.19.0', '>=0.19.0 <1.0.0'));
  assert(satisfies(VERSION, '>=0.19.0 <1.0.0'));
  assert(!satisfies('1.0.0', '>=0.19.0 <1.0.0'));
  assert(!satisfies('0.18.9', '>=0.19.0'));
  assert(satisfies('2.3.4', '2.3.4') && !satisfies('2.3.5', '=2.3.4') && !satisfies('1.0.0', 'nonsense'));
});

test('插件存储：只能操作自己前缀下的表，不接受任意 SQL 片段', () => {
  const db = new DatabaseSync(':memory:'),
    q = queries(db);
  db.exec('CREATE TABLE users(id TEXT PRIMARY KEY, secret TEXT)');
  q.run('INSERT INTO users VALUES(?,?)', 'u', 'core-secret');
  const store = createStore({ db, ...q }, 'my-plugin'),
    other = createStore({ db, ...q }, 'my');
  store.define('notes', { id: 'TEXT', tenant: 'TEXT', body: 'TEXT', n: 'INTEGER' }, { primaryKey: ['id'], notNull: ['tenant'], indexes: [['tenant']] });
  other.define('plugin__notes'.replace('__', '_'), { id: 'TEXT' });
  assert.deepEqual(pluginTables(q.all, 'my-plugin'), ['plg_my_plugin__notes']);
  assert.deepEqual(pluginTables(q.all, 'my'), ['plg_my__plugin_notes']);
  store.insert('notes', { id: '1', tenant: 'a', body: "x'); DROP TABLE users;--", n: 1 });
  store.insert('notes', { id: '2', tenant: 'b', body: 'two', n: 2 });
  store.upsert('notes', { id: '2', tenant: 'b', body: 'two-b', n: 3 });
  assert.equal(store.count('notes'), 2);
  assert.equal(store.get('notes', { id: '1' }).body, "x'); DROP TABLE users;--");
  assert.deepEqual(store.find('notes', { tenant: 'b' }).map((r) => r.body), ['two-b']);
  assert.deepEqual(store.find('notes', {}, { orderBy: 'n', desc: true, limit: 1 }).map((r) => r.id), ['2']);
  assert.equal(store.update('notes', { n: 9 }, { id: '1' }), 1);
  assert.equal(store.remove('notes', { tenant: 'a' }), 1);
  assert.equal(q.get('SELECT secret FROM users').secret, 'core-secret');
  // Names are never interpolated unchecked.
  assert.throws(() => store.find('users'), /未定义/);
  assert.throws(() => store.define('users; DROP TABLE users', { id: 'TEXT' }), /名称无效/);
  assert.throws(() => store.define('a__b', { id: 'TEXT' }), /名称无效/);
  assert.throws(() => store.define('t', { 'id TEXT); DROP TABLE users;--': 'TEXT' }), /名称无效/);
  assert.throws(() => store.define('t', { id: 'TEXT DEFAULT (SELECT secret FROM users)' }), /类型/);
  assert.throws(() => store.find('notes', { '1=1 OR id': 'x' }), /未定义/);
  assert.throws(() => store.find('notes', {}, { orderBy: 'id; DROP TABLE users' }), /未定义/);
  assert.throws(() => store.find('notes', {}, { limit: 100000 }), /limit/);
  assert.throws(() => store.insert('notes', { id: '3', body: { nested: true } }), /仅支持/);
  assert.throws(() => store.remove('notes', {}), /需要条件/);
  assert.throws(() => store.update('notes', { n: 1 }, {}), /需要条件/);
  // A later version may add nullable columns to an existing table, never required ones.
  store.define('notes', { id: 'TEXT', tenant: 'TEXT', body: 'TEXT', n: 'INTEGER', extra: 'TEXT' }, { primaryKey: ['id'] });
  store.update('notes', { extra: 'ok' }, { id: '2' });
  assert.equal(store.get('notes', { id: '2' }).extra, 'ok');
  assert.throws(() => store.define('notes', { id: 'TEXT', must: 'TEXT' }, { notNull: ['must'] }), /非空/);
  // SQL keywords are valid names because every identifier is quoted.
  store.define('order', { id: 'TEXT', group: 'TEXT', order: 'INTEGER', select: 'TEXT' }, { primaryKey: ['id'], indexes: [['group', 'order']] });
  store.insert('order', { id: 'a', group: 'g', order: 2, select: 's' });
  store.upsert('order', { id: 'b', group: 'g', order: 1, select: null });
  assert.deepEqual(store.find('order', { group: 'g' }, { orderBy: 'order' }).map((r) => r.id), ['b', 'a']);
  assert.equal(store.update('order', { select: 'x' }, { order: 1, select: null }), 1);
  assert.equal(store.remove('order', { group: 'g' }), 2);
  assert.equal(q.get('SELECT COUNT(*) n FROM users').n, 1);
  db.close();
});

test('内置插件：MCP 默认启用可停用；模拟工厂默认关闭，启用后才写入虚构数据', async (t) => {
  const h = await harness(t);
  assert(engineFiles(root).includes('plugins/mcp/plugin.mjs'));
  await h.call('member', h.base + '/plugins', 'GET', undefined, 403);
  const list = (await h.call('owner', h.base + '/plugins')).plugins;
  assert.deepEqual(list.map((p) => [p.name, p.status, p.bundled, p.enabled]), [['chatwork', 'loaded', true, false], ['dashboard', 'loaded', true, false], ['demo-factory', 'loaded', true, false], ['dingtalk', 'loaded', true, false], ['erp', 'loaded', true, false], ['finance', 'loaded', true, false], ['freee', 'loaded', true, false], ['google-chat', 'loaded', true, false], ['inventory', 'loaded', true, false], ['kintone', 'loaded', true, false], ['line-works', 'loaded', true, false], ['mcp', 'loaded', true, true], ['moneyforward', 'loaded', true, false], ['slack', 'loaded', true, false], ['tables', 'loaded', true, false], ['teable', 'loaded', true, false], ['teams', 'loaded', true, false], ['wechat-mp', 'loaded', true, false], ['wecom', 'loaded', true, false]]);
  assert.equal(list.find((p) => p.name === 'demo-factory').title.en, 'Demo factory (fictional data)');

  await t.test('停用 MCP 后接口返回未启用，重新启用恢复', async () => {
    await h.call('owner', h.base + '/mcp');
    let mcp = await h.call('owner', h.base + '/plugins/mcp', 'PUT', { revision: 0, enabled: false });
    assert.equal(mcp.enabled, false);
    await h.call('owner', h.base + '/mcp', 'GET', undefined, 409);
    await h.call('owner', h.base + '/plugins/mcp', 'PUT', { revision: 0, enabled: true }, 409);
    mcp = await h.call('owner', h.base + '/plugins/mcp', 'PUT', { revision: mcp.revision, enabled: true });
    assert.deepEqual([mcp.enabled, mcp.revision], [true, 2]);
    await h.call('owner', h.base + '/mcp');
  });

  await t.test('未启用时不提供接口、工具和页面入口，也没有写入数据', async () => {
    await h.call('owner', h.base + '/factory', 'GET', undefined, 409);
    await h.call('owner', h.base + '/plugins/demo-factory/tools/factory_list_materials', 'POST', {}, 409);
    assert.deepEqual(await h.call('member', h.base + '/plugins/tools'), []);
    assert.deepEqual(await h.call('member', h.base + '/plugins/pages'), []);
    assert.equal(h.db().prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'plg_demo_factory%'").get().n, 0);
  });

  await t.test('启用后：数据按企业隔离，成员可用只读工具，调用进入请求追踪', async () => {
    await h.call('member', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true }, 403);
    const enabled = await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
    assert.equal(enabled.enabled, true);
    const overview = await h.call('member', h.base + '/factory');
    assert.equal(overview.fictional, true);
    assert.deepEqual([overview.materials.length, overview.boms.length, overview.plans.length], [5, 2, 2]);
    await h.call('member', h.base + '/factory/anything', 'GET', undefined, 404);
    await h.call('other', '/workspaces/' + h.otherTenant + '/factory', 'GET', undefined, 409);
    await h.call('other', h.base + '/factory', 'GET', undefined, 403);
    assert.equal(h.db().prepare('SELECT COUNT(DISTINCT tenant) n FROM plg_demo_factory__materials').get().n, 1);

    assert.deepEqual((await h.call('member', h.base + '/plugins/tools')).map((x) => x.name), ['factory_list_materials', 'factory_get_bom', 'factory_list_plans', 'factory_list_purchase_requests', 'factory_create_purchase_request']);
    assert.deepEqual(await h.call('member', h.base + '/plugins/pages'), [{ plugin: 'demo-factory', href: '/plugins/demo-factory/index.html', title: enabled.pages[0].title }]);
    const bom = await h.call('member', h.base + '/plugins/demo-factory/tools/factory_get_bom', 'POST', { arguments: { product: '折叠椅 A1' } });
    assert.equal(bom.tool, 'demo-factory.factory_get_bom');
    assert.equal(bom.readOnly, true);
    assert.deepEqual(bom.result.items.find((i) => i.materialCode === 'M-001'), { materialCode: 'M-001', quantityPerUnit: 2.5 });
    assert.match(bom.traceId, /^[a-f0-9-]{36}$/);
    await h.call('member', h.base + '/plugins/demo-factory/tools/factory_get_bom', 'POST', { arguments: {} }, 400);
    await h.call('member', h.base + '/plugins/demo-factory/tools/factory_get_bom', 'POST', { arguments: { product: '椅', extra: 1 } }, 400);
    await h.call('member', h.base + '/plugins/demo-factory/tools/factory_get_bom', 'POST', { arguments: { product: '不存在的产品' } }, 404);
    await h.call('member', h.base + '/plugins/demo-factory/tools/unknown_tool', 'POST', {}, 404);
    const traces = h.db().prepare("SELECT status,metadata FROM request_traces WHERE kind='plugin' ORDER BY rowid").all();
    assert.deepEqual(traces.map((x) => x.status), [200, 404]);
    const metadata = JSON.parse(traces[0].metadata);
    assert.equal(metadata.tool, 'demo-factory.factory_get_bom');
    assert.deepEqual(metadata.plugins['demo-factory'], { version: '0.3.0', revision: 1 });
    assert.deepEqual(metadata.plugins.mcp, { version: '1.3.0', revision: 2 });
  });

  await t.test('插件页面作为静态资源提供；未声明的文件和路径穿越不可访问', async () => {
    const html = await h.page('/plugins/demo-factory/index.html');
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    const script = await h.page('/plugins/demo-factory/index.js');
    assert.match(script.headers.get('content-type'), /javascript/);
    assert.equal((await h.page('/plugins/demo-factory/index.js')).headers.get('etag'), script.headers.get('etag'));
    for (const route of ['/plugins/demo-factory/plugin.mjs', '/plugins/demo-factory/plugin.json', '/plugins/demo-factory/../../package.json', '/plugins/demo-factory/%2e%2e/plugin.json', '/plugins/mcp/service.mjs', '/plugins/unknown/index.html'])
      assert.equal((await h.page(route)).status, 404, route);
    assert.equal((await h.page('/plugins')).status, 200);
  });

  await t.test('启停插件使已通过的发布验收失效', async () => {
    const aid = (await h.call('owner', h.base + '/assistants', 'POST', { name: '助手', mission: '根据资料回答', grounded: true })).id,
      as = h.base + '/assistants/' + aid;
    await h.call('owner', as + '/docs', 'POST', { name: '制度', text: '住宿标准600元', category: '人事', access: 'all' });
    await h.call('owner', as + '/tests', 'POST', { question: '住宿标准', expected: '600' });
    await h.call('owner', as + '/evaluate', 'POST', { mode: 'retrieval' });
    assert.equal((await h.call('owner', as + '/acceptance')).ready, true);
    const current = await h.plugin('demo-factory');
    await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: current.revision, enabled: false });
    assert.equal((await h.call('owner', as + '/acceptance')).ready, false);
    await h.call('owner', as + '/publish', 'POST', {}, 409);
  });

  await t.test('停用后需输入名称确认才能清除本企业数据；审计留痕', async () => {
    await h.call('owner', h.base + '/factory', 'GET', undefined, 409);
    assert.equal(h.db().prepare('SELECT COUNT(*) n FROM plg_demo_factory__materials').get().n, 5);
    await h.call('owner', h.base + '/plugins/demo-factory/data', 'DELETE', { confirm: 'yes' }, 400);
    await h.call('member', h.base + '/plugins/demo-factory/data', 'DELETE', { confirm: 'demo-factory' }, 403);
    await h.call('owner', h.base + '/plugins/demo-factory/data', 'DELETE', { confirm: 'demo-factory' });
    for (const table of ['materials', 'bom', 'plans']) assert.equal(h.db().prepare('SELECT COUNT(*) n FROM plg_demo_factory__' + table).get().n, 0);
    const actions = h.db().prepare('SELECT action FROM audits WHERE tenant=? ORDER BY rowid', ).all(h.tenant).map((x) => x.action);
    for (const expected of ['停用插件 mcp', '启用插件 mcp', '启用插件 demo-factory', '停用插件 demo-factory', '清除插件数据 demo-factory']) assert(actions.includes(expected), expected);
  });
});

const crmCode = (marker) => `
import fs from 'node:fs';
fs.appendFileSync(${JSON.stringify(marker)}, 'loaded\\n');
export function install(ctx) {
  ctx.store.define('notes', { id: 'TEXT', tenant: 'TEXT', body: 'TEXT' }, { primaryKey: ['id'], notNull: ['tenant'] });
  return {
    slots: { customers: () => ({ customers: [] }) },
    routes: {
      crm(request) {
        if (request.path[0] === 'context') return { ctx: Object.keys(ctx).sort(), request: Object.keys(request).sort(), member: request.member, query: request.query };
        if (request.path[0] === 'settings') return ctx.settings(request.tenant);
        if (request.path[0] === 'crash') throw new Error('internal detail: ' + ctx.settings(request.tenant).secrets.apiKey);
        if (request.path[0] === 'refuse') ctx.fail(422, '插件拒绝了这次请求');
        if (request.path[0] === 'note' && request.method === 'POST') {
          ctx.store.insert('notes', { id: ctx.id(), tenant: request.tenant, body: String(request.body.body) });
          ctx.audit(request.tenant, request.user.id, '新增备注');
          return { count: ctx.store.count('notes', { tenant: request.tenant }) };
        }
        return undefined;
      },
    },
    tools: {
      crm_ping: () => ({ pong: true }),
      crm_admin_only: () => ({ admin: true }),
      crm_write: () => ({ written: true }),
      crm_slow: () => new Promise(() => {}),
      crm_huge: () => 'x'.repeat(300000),
    },
    testConnection({ tenant }) {
      const s = ctx.settings(tenant);
      if (s.secrets.apiKey !== 'fixture-secret-value') throw new Error('bad key ' + s.secrets.apiKey);
      return { message: '已连接 ' + s.config.baseUrl };
    },
  };
}`;
const crmManifest = manifest('fixture-crm', {
  type: 'datasource',
  defaultEnabled: true,
  provides: ['customers'],
  resources: ['crm'],
  assets: ['index.html'],
  pages: [{ asset: 'index.html', title: title('客户'), audience: 'editor' }],
  credentials: [
    { key: 'baseUrl', type: 'url', required: true, label: title('地址') },
    { key: 'apiKey', type: 'secret', required: true, label: title('密钥') },
    { key: 'note', type: 'text', label: title('备注') },
  ],
  tools: [
    { name: 'crm_ping', title: title('测试'), description: 'ping', readOnly: true, access: 'all', inputSchema: noArgs },
    { name: 'crm_admin_only', title: title('管理'), description: 'admin', readOnly: true, inputSchema: noArgs },
    { name: 'crm_write', title: title('写'), description: 'write', readOnly: false, access: 'all', inputSchema: noArgs },
    { name: 'crm_slow', title: title('慢'), description: 'slow', readOnly: true, access: 'all', timeoutMs: 1000, inputSchema: noArgs },
    { name: 'crm_huge', title: title('大'), description: 'huge', readOnly: true, access: 'all', inputSchema: noArgs },
  ],
});

test('第三方插件：未审核不执行代码；审核后受限运行；凭据加密；文件变化需重新审核', async (t) => {
  const h = await harness(t),
    plugins = path.join(h.dir, 'third-party'),
    marker = path.join(h.dir, 'crm-loaded.txt');
  writePlugin(plugins, 'fixture-crm', crmManifest, crmCode(marker), { 'index.html': '<!doctype html><title>crm</title>' });
  writePlugin(plugins, 'mcp', manifest('mcp'), 'export function install(){return {}}');

  await t.test('未审核：列出但不加载，代码没有被执行', async () => {
    await h.start([plugins]);
    const crm = await h.plugin('fixture-crm');
    assert.deepEqual([crm.status, crm.enabled, crm.bundled], ['unapproved', false, false]);
    assert(!fs.existsSync(marker));
    await h.call('owner', h.base + '/crm/context', 'GET', undefined, 404);
    assert.equal((await h.page('/plugins/fixture-crm/index.html')).status, 404);
    await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 0, enabled: true }, 409);
    // A folder cannot take over the name of a bundled plugin.
    const all = (await h.call('owner', h.base + '/plugins')).plugins;
    assert.deepEqual(all.filter((p) => p.name === 'mcp').map((p) => [p.bundled, p.status]), [[true, 'loaded']]);
  });

  await t.test('服务器上审核后才加载；第三方插件默认不启用', async () => {
    await h.stop();
    const listed = pluginAdmin({ dataDir: h.dataDir, pluginDirs: [plugins] }, 'list');
    assert.equal(listed.find((p) => p.name === 'fixture-crm').status, 'unapproved');
    assert.throws(() => pluginAdmin({ dataDir: h.dataDir, pluginDirs: [plugins] }, 'approve', 'mcp'), /不需要审核/);
    assert.throws(() => pluginAdmin({ dataDir: h.dataDir, pluginDirs: [plugins] }, 'approve', 'missing'), /没有找到/);
    const approved = pluginAdmin({ dataDir: h.dataDir, pluginDirs: [plugins] }, 'approve', 'fixture-crm');
    assert.deepEqual([approved.changed, approved.digest], [true, digestDirectory(path.join(plugins, 'fixture-crm'))]);
    assert.equal(pluginAdmin({ dataDir: h.dataDir, pluginDirs: [plugins] }, 'approve', 'fixture-crm').changed, false);
    await h.start([plugins]);
    const crm = await h.plugin('fixture-crm');
    assert.deepEqual([crm.status, crm.enabled], ['loaded', false]);
    assert.equal(fs.readFileSync(marker, 'utf8'), 'loaded\n');
    await h.call('owner', h.base + '/crm/context', 'GET', undefined, 409);
  });

  await t.test('必填凭据缺失不能启用；密钥加密保存且不回显', async () => {
    await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 0, enabled: true }, 400);
    await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 0, enabled: true, config: { baseUrl: 'ftp://crm.example.test' }, secrets: { apiKey: 'fixture-secret-value' } }, 400);
    await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 0, enabled: true, config: { baseUrl: 'https://user:pw@crm.example.test' }, secrets: { apiKey: 'fixture-secret-value' } }, 400);
    await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 0, enabled: true, config: { undeclared: 'x' } }, 400);
    await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 0, enabled: true, secrets: { baseUrl: 'https://crm.example.test' } }, 400);
    const saved = await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 0, enabled: true, config: { baseUrl: 'https://crm.example.test/api', note: ' 备注 ' }, secrets: { apiKey: 'fixture-secret-value' } });
    assert.deepEqual([saved.enabled, saved.revision, saved.config, saved.hasSecret], [true, 1, { baseUrl: 'https://crm.example.test/api', note: '备注' }, { apiKey: true }]);
    assert(!JSON.stringify(saved).includes('fixture-secret-value'));
    assert(!JSON.stringify(await h.call('owner', h.base + '/plugins')).includes('fixture-secret-value'));
    const row = h.db().prepare("SELECT config,secrets FROM plugin_settings WHERE plugin='fixture-crm'").get();
    assert(!(row.config + row.secrets).includes('fixture-secret-value'));
    assert.deepEqual(await h.call('owner', h.base + '/crm/settings'), { enabled: true, allowCloud: false, config: { baseUrl: 'https://crm.example.test/api', note: '备注' }, secrets: { apiKey: 'fixture-secret-value' } });
    // An empty secret field keeps the saved value; stale revisions are refused.
    await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 0, enabled: true }, 409);
    const kept = await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 1, enabled: true, config: { note: '' } });
    assert.deepEqual([kept.config, kept.hasSecret], [{ baseUrl: 'https://crm.example.test/api' }, { apiKey: true }]);
    await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 2, enabled: true, clear: ['apiKey'] }, 400);
    assert.deepEqual((await h.call('owner', h.base + '/plugins/fixture-crm/test', 'POST', {})), { ok: true, message: '已连接 https://crm.example.test/api' });
  });

  await t.test('受限上下文：拿不到核心对象、数据库句柄和请求 Cookie', async () => {
    const seen = await h.call('member', h.base + '/crm/context?x=1');
    assert.deepEqual(seen.ctx, ['audit', 'company', 'coreVersion', 'events', 'fail', 'id', 'log', 'model', 'now', 'plugin', 'settings', 'slots', 'store']);
    assert.deepEqual(seen.request, ['body', 'member', 'method', 'path', 'query', 'tenant', 'user']);
    assert.equal(seen.member.role, 'member');
    assert.deepEqual(seen.query, { x: '1' });
    assert.equal((await h.call('member', h.base + '/crm/note', 'POST', { body: '第一条' })).count, 1);
    assert.equal(h.db().prepare('SELECT COUNT(*) n FROM plg_fixture_crm__notes').get().n, 1);
    assert(h.db().prepare('SELECT action FROM audits WHERE tenant=?').all(h.tenant).some((x) => x.action === '[插件 fixture-crm] 新增备注'));
    await h.call('other', '/workspaces/' + h.otherTenant + '/crm/context', 'GET', undefined, 409);
  });

  await t.test('出错隔离：插件异常不泄露内部信息，核心接口照常工作', async () => {
    const logged = [],
      original = console.error;
    console.error = (line) => logged.push(String(line));
    let crashed;
    try { crashed = await h.call('owner', h.base + '/crm/crash', 'GET', undefined, 502); }
    finally { console.error = original; }
    assert(!JSON.stringify(crashed).includes('fixture-secret-value') && !JSON.stringify(crashed).includes('internal detail'));
    // The log keeps the plugin's message for debugging, with the secret removed.
    assert(logged.some((line) => line.includes('plugin_failed') && line.includes('internal detail')));
    assert(!logged.join('\n').includes('fixture-secret-value'));
    assert.equal((await h.call('owner', h.base + '/crm/refuse', 'GET', undefined, 422)).error, '插件拒绝了这次请求');
    await h.call('owner', h.base + '/crm/unknown', 'GET', undefined, 404);
    assert.equal((await h.call('owner', '/me')).workspaces.length, 1);
    await h.call('owner', h.base + '/assistants');
  });

  await t.test('工具：成员权限、写操作需审批、超时与结果上限', async () => {
    assert.deepEqual((await h.call('member', h.base + '/plugins/tools')).map((x) => x.name), ['crm_ping', 'crm_write', 'crm_slow', 'crm_huge']);
    assert.equal((await h.call('owner', h.base + '/plugins/tools')).length, 5);
    assert.deepEqual((await h.call('member', h.base + '/plugins/fixture-crm/tools/crm_ping', 'POST', {})).result, { pong: true });
    await h.call('member', h.base + '/plugins/fixture-crm/tools/crm_admin_only', 'POST', {}, 403);
    assert.deepEqual((await h.call('owner', h.base + '/plugins/fixture-crm/tools/crm_admin_only', 'POST', {})).result, { admin: true });
    // A write tool is not executed when called: it becomes a request waiting for approval.
    const filed = await h.call('owner', h.base + '/plugins/fixture-crm/tools/crm_write', 'POST', {});
    assert.deepEqual([filed.pending, filed.approval.state, 'result' in filed], [true, 'pending', false]);
    await h.call('owner', h.base + '/plugins/fixture-crm/tools/crm_slow', 'POST', {}, 504);
    await h.call('owner', h.base + '/plugins/fixture-crm/tools/crm_huge', 'POST', {}, 502);
    assert.deepEqual(await h.call('member', h.base + '/plugins/pages'), []);
    assert.deepEqual((await h.call('owner', h.base + '/plugins/pages')).map((page) => page.href), ['/plugins/mcp/index.html', '/plugins/fixture-crm/index.html']);
  });

  await t.test('停用后保留数据和凭据，但接口与工具立即不可用', async () => {
    const off = await h.call('owner', h.base + '/plugins/fixture-crm', 'PUT', { revision: 2, enabled: false });
    assert.deepEqual([off.enabled, off.hasSecret.apiKey], [false, true]);
    await h.call('owner', h.base + '/crm/context', 'GET', undefined, 409);
    await h.call('owner', h.base + '/plugins/fixture-crm/tools/crm_ping', 'POST', {}, 409);
    await h.call('owner', h.base + '/plugins/fixture-crm/test', 'POST', {}, 409);
    await h.call('owner', h.base + '/plugins/fixture-crm/data', 'DELETE', { confirm: 'fixture-crm' }, 409);
    assert.equal(h.db().prepare('SELECT COUNT(*) n FROM plg_fixture_crm__notes').get().n, 1);
  });

  await t.test('审核后文件被改动：不再加载，直到重新审核；撤销与删除数据由服务器操作', async () => {
    await h.stop();
    fs.appendFileSync(path.join(plugins, 'fixture-crm', 'public', 'index.html'), '<!-- changed -->');
    await h.start([plugins]);
    const crm = await h.plugin('fixture-crm');
    assert.deepEqual([crm.status, crm.enabled], ['changed', false]);
    await h.call('owner', h.base + '/crm/context', 'GET', undefined, 404);
    assert.equal(fs.readFileSync(marker, 'utf8'), 'loaded\n');
    await h.stop();
    const admin = { dataDir: h.dataDir, pluginDirs: [plugins] };
    assert.equal(pluginAdmin(admin, 'revoke', 'fixture-crm').changed, true);
    assert.equal(pluginAdmin(admin, 'list').find((p) => p.name === 'fixture-crm').status, 'unapproved');
    assert.throws(() => pluginAdmin(admin, 'drop-data', 'fixture-crm'), /--yes/);
    assert.deepEqual(pluginAdmin(admin, 'drop-data', 'fixture-crm', { yes: true }).tables, ['plg_fixture_crm__notes']);
    await h.start([plugins]);
    assert.equal(h.db().prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'plg_fixture_crm%'").get().n, 0);
    assert.equal(h.db().prepare("SELECT COUNT(*) n FROM plugin_settings WHERE plugin='fixture-crm'").get().n, 0);
  });
});

test('有问题的插件不影响启动：语法错误、初始化异常、异步 install、清单无效、版本不兼容、占用核心接口', async (t) => {
  const h = await harness(t),
    plugins = path.join(h.dir, 'broken');
  const ok = 'export function install(){return {}}';
  writePlugin(plugins, 'bad-syntax', manifest('bad-syntax'), 'export function install( {');
  writePlugin(plugins, 'bad-throw', manifest('bad-throw'), 'export function install(){throw new Error("boom at install")}');
  writePlugin(plugins, 'bad-async', manifest('bad-async'), 'export async function install(){return {}}');
  writePlugin(plugins, 'bad-export', manifest('bad-export'), 'export const nothing = 1;');
  writePlugin(plugins, 'bad-json', '{not json', ok);
  writePlugin(plugins, 'bad-engine', manifest('bad-engine', { engine: '>=99.0.0' }), ok);
  writePlugin(plugins, 'bad-resource', manifest('bad-resource', { resources: ['assistants'] }), 'export function install(){return {routes:{assistants(){return {hijacked:true}}}}}');
  writePlugin(plugins, 'bad-routes', manifest('bad-routes', { resources: ['declared'] }), ok);
  writePlugin(plugins, 'bad-asset', manifest('bad-asset', { assets: ['missing.html'] }), ok);
  writePlugin(plugins, 'bad-name', manifest('other-name'), ok);
  writePlugin(plugins, 'pages', manifest('pages'), ok);
  writePlugin(plugins, 'good-one', manifest('good-one', { resources: ['good'] }), 'export function install(){return {routes:{good(){return {ok:true}}}}}');
  fs.mkdirSync(path.join(plugins, 'not-a-plugin'));
  await h.start([plugins]);
  await h.stop();
  const admin = { dataDir: h.dataDir, pluginDirs: [plugins] };
  for (const name of ['bad-syntax', 'bad-throw', 'bad-async', 'bad-export', 'bad-resource', 'bad-routes', 'bad-asset', 'good-one']) pluginAdmin(admin, 'approve', name);
  for (const name of ['bad-json', 'bad-engine', 'bad-name', 'pages']) assert.throws(() => pluginAdmin(admin, 'approve', name), /不能审核/);
  await h.start([plugins]);
  const status = Object.fromEntries((await h.call('owner', h.base + '/plugins')).plugins.map((p) => [p.name, p]));
  assert.deepEqual(
    Object.fromEntries(Object.entries(status).map(([name, p]) => [name, p.status])),
    {
      'bad-asset': 'failed', 'bad-async': 'failed', 'bad-engine': 'incompatible', 'bad-export': 'failed', 'bad-json': 'invalid',
      'bad-name': 'invalid', 'bad-resource': 'failed', 'bad-routes': 'failed', 'bad-syntax': 'failed', 'bad-throw': 'failed',
      'good-one': 'loaded', pages: 'invalid', 'demo-factory': 'loaded', mcp: 'loaded', tables: 'loaded', dingtalk: 'loaded', 'wechat-mp': 'loaded', wecom: 'loaded', inventory: 'loaded', erp: 'loaded', finance: 'loaded', dashboard: 'loaded', 'line-works': 'loaded', chatwork: 'loaded', slack: 'loaded', teams: 'loaded', 'google-chat': 'loaded', freee: 'loaded', moneyforward: 'loaded', teable: 'loaded', kintone: 'loaded',
    },
  );
  assert.match(status['bad-throw'].problem, /boom at install/);
  assert.match(status['bad-async'].problem, /同步/);
  assert.match(status['bad-resource'].problem, /assistants/);
  assert.match(status['bad-engine'].problem, /99\.0\.0/);
  assert(!('not-a-plugin' in status));
  // The core keeps working and its own resources were not replaced.
  assert(Array.isArray(await h.call('owner', h.base + '/assistants')));
  await h.call('owner', h.base + '/plugins/good-one', 'PUT', { revision: 0, enabled: true });
  assert.deepEqual(await h.call('owner', h.base + '/good'), { ok: true });
  await h.call('owner', h.base + '/plugins/bad-throw', 'PUT', { revision: 0, enabled: true }, 409);
  await h.call('owner', h.base + '/declared', 'GET', undefined, 404);
});

test('插件数据版本：升级需要 migrate，不能用旧插件打开新数据', async (t) => {
  const h = await harness(t);
  const code = (log) => `
import fs from 'node:fs';
export function install(ctx) {
  ctx.store.define('items', { id: 'TEXT', label: 'TEXT' }, { primaryKey: ['id'] });
  return { migrate({ from, to }) { fs.appendFileSync(${JSON.stringify(log)}, from + '>' + to + '\\n'); ctx.store.upsert('items', { id: 'migrated', label: String(to) }); } };
}`;
  const log = path.join(h.dir, 'migrate.log');
  const roots = Object.fromEntries(['v1', 'v2', 'v2-no-migrate', 'v3'].map((name) => [name, path.join(h.dir, name)]));
  writePlugin(roots.v1, 'fixture-data', manifest('fixture-data', { schemaVersion: 1 }), code(log));
  writePlugin(roots.v2, 'fixture-data', manifest('fixture-data', { version: '2.0.0', schemaVersion: 2 }), code(log));
  writePlugin(roots['v2-no-migrate'], 'fixture-data', manifest('fixture-data', { version: '2.0.1', schemaVersion: 2 }), "export function install(ctx){ctx.store.define('items',{id:'TEXT',label:'TEXT'},{primaryKey:['id']});return {}}");
  writePlugin(roots.v3, 'fixture-data', manifest('fixture-data', { version: '3.0.0', schemaVersion: 3 }), 'export function install(){return {migrate(){throw new Error("cannot migrate")}}}');
  async function run(name) {
    await h.stop();
    pluginAdmin({ dataDir: h.dataDir, pluginDirs: [roots[name]] }, 'approve', 'fixture-data');
    await h.start([roots[name]]);
    return h.plugin('fixture-data');
  }
  assert.equal((await run('v1')).status, 'loaded');
  assert(!fs.existsSync(log));
  let failed = await run('v2-no-migrate');
  assert.deepEqual([failed.status, /migrate/.test(failed.problem)], ['failed', true]);
  assert.equal(h.db().prepare("SELECT schema_version v FROM plugin_state WHERE plugin='fixture-data'").get().v, 1);
  assert.equal((await run('v2')).status, 'loaded');
  assert.equal(fs.readFileSync(log, 'utf8'), '1>2\n');
  assert.equal(h.db().prepare("SELECT label FROM plg_fixture_data__items WHERE id='migrated'").get().label, '2');
  // A failed migration is rolled back and leaves the recorded version unchanged.
  failed = await run('v3');
  assert.deepEqual([failed.status, /cannot migrate/.test(failed.problem)], ['failed', true]);
  assert.equal(h.db().prepare("SELECT schema_version v FROM plugin_state WHERE plugin='fixture-data'").get().v, 2);
  const older = await run('v1');
  assert.deepEqual([older.status, /更新的版本/.test(older.problem)], ['failed', true]);
});
