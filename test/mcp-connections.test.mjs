import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fakeModel, toolResults, harness, fakeMcp } from './helpers/agent.mjs';

// Connect, discover and grant the fixture tool on one connection.
async function grantOrders(h, connection, url, access) {
  const at = h.base + '/mcp/connections/' + connection.id;
  const saved = await h.call('owner', at, 'PUT', { revision: connection.revision, enabled: true, mode: 'local', baseUrl: url, apiKey: 'fixture-secret' });
  const [found] = await h.call('owner', at + '/discover', 'POST', {});
  return h.call('owner', at + '/grant', 'POST', { revision: saved.revision, name: found.name, fingerprint: found.fingerprint, access, confirmReadOnly: true });
}

test('MCP 多连接：各自的地址、密钥和授权，工具按“标识.工具名”区分', async (t) => {
  const model = await fakeModel(t),
    serverA = await fakeMcp(t, 'A'),
    serverB = await fakeMcp(t, 'B'),
    h = await harness(t),
    connections = h.base + '/mcp/connections';
  let erp, crm;

  await t.test('新增与校验：标识格式、重复、数量上限、权限', async () => {
    assert.deepEqual(await h.call('owner', connections), []);
    await h.call('member', connections, 'GET', undefined, 403);
    await h.call('member', connections, 'POST', { key: 'crm', name: 'CRM' }, 403);
    for (const key of ['', 'CRM', '1st', 'a_b', 'a'.repeat(21), 'has.dot']) await h.call('owner', connections, 'POST', { key, name: 'x' }, 400);
    await h.call('owner', connections, 'POST', { key: 'crm', name: '' }, 400);
    crm = await h.call('owner', connections, 'POST', { key: 'crm', name: 'CRM 订单' });
    assert.deepEqual([crm.key, crm.name, crm.enabled, crm.mode, crm.hasKey, crm.grants], ['crm', 'CRM 订单', false, 'local', false, []]);
    assert.match((await h.call('owner', connections, 'POST', { key: 'crm', name: '重复' }, 409)).error, /已存在/);
    // The original single-connection interface creates and addresses the connection called "default".
    await h.call('owner', h.base + '/mcp', 'PUT', { revision: '', enabled: false, mode: 'local' });
    erp = (await h.call('owner', connections)).find((c) => c.key === 'default');
    assert.equal(erp.name, '默认连接');
    for (let i = 0; i < 8; i++) await h.call('owner', connections, 'POST', { key: 'spare-' + i, name: '备用 ' + i });
    assert.match((await h.call('owner', connections, 'POST', { key: 'one-more', name: '第 11 个' }, 400)).error, /上限/);
    await h.call('owner', connections + '/unknown', 'GET', undefined, 404);
    await h.call('owner', connections + '/' + crm.id, 'PUT', { revision: 'stale', enabled: false }, 409);
    await h.call('owner', connections + '/' + crm.id + '/discover', 'POST', {}, 409);
  });

  await t.test('两个连接各自授权同名工具；成员只看到对全员开放的那个', async () => {
    erp = await grantOrders(h, erp, serverA.url, 'admin');
    crm = await grantOrders(h, crm, serverB.url, 'all');
    assert.deepEqual([erp.grants.length, crm.grants.length, crm.hasKey], [1, 1, true]);
    assert(!JSON.stringify(await h.call('owner', connections)).includes('fixture-secret'));
    assert.deepEqual((await h.call('owner', h.base + '/mcp/tools')).map((x) => [x.name, x.label]), [['crm.get_order', 'CRM 订单 · get_order'], ['default.get_order', '默认连接 · get_order']]);
    assert.deepEqual((await h.call('member', h.base + '/mcp/tools')).map((x) => x.name), ['crm.get_order']);
    const call = (who, name, status) => h.call(who, h.base + '/mcp/call', 'POST', { name, arguments: { orderId: 'DEMO-1' } }, status);
    assert.equal(JSON.parse((await call('member', 'crm.get_order')).text).server, 'B');
    assert.equal(JSON.parse((await call('owner', 'default.get_order')).text).server, 'A');
    // A bare name still means the default connection.
    assert.equal(JSON.parse((await call('owner', 'get_order')).text).server, 'A');
    await call('member', 'get_order', 403);
    await call('member', 'default.get_order', 403);
    await call('owner', 'spare-0.get_order', 403);
    await call('owner', 'nowhere.get_order', 403);
    assert.deepEqual([serverA.calls, serverB.calls], [2, 1]);
  });

  await t.test('助手的工具表：每个连接的工具各占一项，模型调用到对应的服务', async () => {
    await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
    const ids = (await h.call('owner', h.as + '/agent')).tools.map((x) => x.id);
    assert.deepEqual(ids, ['core:knowledge_search', 'core:object_context', 'plugin:mcp:crm.get_order', 'plugin:mcp:default.get_order']);
    await h.configure({ enabled: true, tools: ids.slice(2), maxSteps: 2 });
    model.reset((request, turn) => (turn === 1 ? { calls: [['crm_get_order', { orderId: 'DEMO-9' }], ['default_get_order', { orderId: 'DEMO-9' }]] } : { content: toolResults(request).map((r) => JSON.parse(r.data.text).server).join('') }));
    const result = await h.call('owner', h.as + '/agent/run', 'POST', { question: 'DEMO-9 在哪两个系统里？', draft: true });
    assert.equal(result.answer, 'BA');
    assert.deepEqual(model.requests[0].body.tools.map((x) => x.function.name), ['crm_get_order', 'default_get_order']);
    assert.deepEqual(result.steps.map((s) => s.tool), ['plugin:mcp:crm.get_order', 'plugin:mcp:default.get_order']);
  });

  await t.test('公网连接的工具按对外工具处理', async () => {
    const row = h.db().prepare('SELECT config FROM mcp_connections WHERE id=?').get(crm.id);
    h.db().prepare('UPDATE mcp_connections SET config=? WHERE id=?').run(JSON.stringify({ ...JSON.parse(row.config), mode: 'cloud' }), crm.id);
    assert.deepEqual((await h.call('owner', h.as + '/agent')).tools.filter((x) => x.plugin === 'mcp').map((x) => [x.name, x.external]), [['crm.get_order', true], ['default.get_order', false]]);
    h.db().prepare('UPDATE mcp_connections SET config=? WHERE id=?').run(row.config, crm.id);
  });

  await t.test('撤销单个授权、改名、删除连接互不影响；变化计入追踪和验收指纹', async () => {
    const revisionIn = () => JSON.parse(h.db().prepare("SELECT metadata FROM request_traces WHERE kind='mcp' ORDER BY rowid DESC LIMIT 1").get().metadata).mcpRevision;
    await h.call('owner', h.base + '/mcp/call', 'POST', { name: 'crm.get_order', arguments: { orderId: 'DEMO-2' } });
    const before = revisionIn();
    // Renaming or changing the address clears that connection's grants only.
    await h.call('owner', connections + '/' + erp.id + '/revoke', 'POST', { revision: 'stale', name: 'get_order' }, 409);
    await h.call('owner', connections + '/' + erp.id + '/revoke', 'POST', { revision: erp.revision, name: 'missing' }, 404);
    erp = await h.call('owner', connections + '/' + erp.id + '/revoke', 'POST', { revision: erp.revision, name: 'get_order' });
    assert.deepEqual(erp.grants, []);
    assert.deepEqual((await h.call('owner', h.base + '/mcp/tools')).map((x) => x.name), ['crm.get_order']);
    await h.call('owner', h.base + '/mcp/call', 'POST', { name: 'crm.get_order', arguments: { orderId: 'DEMO-3' } });
    assert.notEqual(revisionIn(), before);
    await h.call('owner', connections + '/' + crm.id, 'DELETE', { revision: 'stale' }, 409);
    await h.call('member', connections + '/' + crm.id, 'DELETE', { revision: crm.revision }, 403);
    await h.call('owner', connections + '/' + crm.id, 'DELETE', { revision: crm.revision });
    assert.deepEqual(await h.call('owner', h.base + '/mcp/tools'), []);
    assert.equal((await h.call('owner', connections)).length, 9);
    assert.deepEqual((await h.call('owner', h.as + '/agent')).missing, ['plugin:mcp:crm.get_order', 'plugin:mcp:default.get_order']);
    const actions = h.db().prepare('SELECT action FROM audits WHERE tenant=?').all(h.tenant).map((x) => x.action);
    for (const expected of ['新增 MCP 连接 crm', '授权只读 MCP 工具', '撤销 MCP 工具授权', '删除 MCP 连接 crm']) assert(actions.includes(expected), expected);
  });
});

test('从单连接升级：原来的地址、密钥和授权保留为“默认连接”', async (t) => {
  const server = await fakeMcp(t, 'A'),
    h = await harness(t);
  const connection = await h.call('owner', h.base + '/mcp', 'PUT', { revision: '', enabled: true, mode: 'local', baseUrl: server.url, apiKey: 'fixture-secret' });
  const [found] = await h.call('owner', h.base + '/mcp/discover', 'POST', {});
  const granted = await h.call('owner', h.base + '/mcp/grant', 'POST', { revision: connection.revision, name: found.name, fingerprint: found.fingerprint, access: 'all', confirmReadOnly: true });
  await h.stop();
  // Rebuild the table in the shape used up to 0.20.0, keeping the stored row.
  const db = new DatabaseSync(path.join(h.dataDir, 'zhizhu.sqlite'));
  const row = db.prepare('SELECT tenant,revision,config,grants FROM mcp_connections').get();
  db.exec('DROP TABLE mcp_connections; CREATE TABLE mcp_connections(tenant TEXT PRIMARY KEY,revision TEXT,config TEXT,grants TEXT)');
  db.prepare('INSERT INTO mcp_connections VALUES(?,?,?,?)').run(row.tenant, row.revision, row.config, row.grants);
  db.close();
  await h.restart([]);
  const [migrated] = await h.call('owner', h.base + '/mcp/connections');
  assert.deepEqual([migrated.key, migrated.name, migrated.revision, migrated.enabled, migrated.baseUrl, migrated.hasKey, migrated.grants.length],
    ['default', '默认连接', granted.revision, true, granted.baseUrl, true, 1]);
  assert.deepEqual(await h.call('owner', h.base + '/mcp'), migrated);
  // The stored key still opens, so the tool keeps working without any re-entry.
  assert.match((await h.call('member', h.base + '/mcp/call', 'POST', { name: 'get_order', arguments: { orderId: 'DEMO-7' } })).text, /DEMO-7/);
  // Starting again changes nothing further.
  await h.restart([]);
  assert.deepEqual(await h.call('owner', h.base + '/mcp/connections'), [migrated]);
});
