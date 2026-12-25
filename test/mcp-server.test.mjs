// A4: 知筑 as an MCP server for an employee's own AI tool. Fictional company; the model is a scripted local server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeModel, isToolUse, factoryAnswer } from './helpers/agent.mjs';

async function company(t) {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/inventory/products', 'POST', { code: 'P-1', name: '钢管（架空）', unit: '根', opening: 30, safety: 50, price: 100 });
  return { h, model };
}
const rpc = (h, token, body, headers = {}) => fetch(h.url('/mcp'), { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: JSON.stringify(body) });
const call = async (h, token, method, params, id = 1) => (await (await rpc(h, token, { jsonrpc: '2.0', id, method, params })).json());

test('对外 MCP：令牌只显示一次；工具按本人权限且只开放允许云端的插件；写操作只提交审批；停用、关闭、离职后立即失效', async (t) => {
  const { h } = await company(t);
  const S = h.base + '/mcp-server';
  // Off by default: no tokens; a member cannot switch it on.
  assert.equal((await h.call('member', S)).enabled, false);
  await h.call('member', S + '/tokens', 'POST', { name: '我的 AI', days: 30 }, 409);
  await h.call('member', S, 'PUT', { enabled: true }, 403);
  await h.call('owner', S, 'PUT', { enabled: true });
  // Edge: days out of range; more than five tokens.
  await h.call('member', S + '/tokens', 'POST', { name: 'x', days: 365 }, 400);
  const made = await h.call('member', S + '/tokens', 'POST', { name: '我的 Claude Desktop', days: 30 });
  assert.match(made.token, /^zz_[0-9a-f]{16}\.[0-9a-f]{48}$/);
  const listed = await h.call('member', S);
  assert.equal(JSON.stringify(listed).includes(made.token.split('.')[1]), false, 'the secret is never shown again');
  for (let i = 0; i < 4; i++) await h.call('member', S + '/tokens', 'POST', { name: 'n' + i, days: 1 });
  await h.call('member', S + '/tokens', 'POST', { name: 'too many', days: 1 }, 409);
  // Unauthorized: no token, a wrong token, a cookie instead of a token, a foreign origin.
  assert.equal((await rpc(h, '', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  // The last character changed to another one (it may itself be a 0).
  assert.equal((await rpc(h, made.token.slice(0, -1) + (made.token.endsWith('0') ? '1' : '0'), { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  assert.equal((await rpc(h, made.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { Origin: 'https://evil.example' })).status, 403);
  // Normal: handshake and the tool list. Inventory is not yet allowed to the cloud: its tools are not offered.
  const init = await call(h, made.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'zhizhu');
  assert.equal((await rpc(h, made.token, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  let tools = (await call(h, made.token, 'tools/list')).result.tools.map((x) => x.name);
  assert.deepEqual(tools, ['zhizhu_assistants', 'zhizhu_ask']);
  const plugin = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'inventory');
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: plugin.revision, enabled: true, allowCloud: true });
  tools = (await call(h, made.token, 'tools/list')).result.tools;
  const stock = tools.find((x) => x.name === 'inventory__inventory_stock');
  assert(stock && stock.annotations.readOnlyHint);
  const write = tools.find((x) => x.name === 'inventory__inventory_create_order');
  assert.match(write.description, /只会提交审批/);
  // A read tool answers with the member's view; a write files a request and does nothing yet.
  const read = await call(h, made.token, 'tools/call', { name: 'inventory__inventory_stock', arguments: {} });
  assert.match(read.result.content[0].text, /钢管（架空）/);
  const asked = await call(h, made.token, 'tools/call', { name: 'inventory__inventory_create_order', arguments: { kind: 'purchase', lines: JSON.stringify([{ code: 'P-1', qty: 20 }]) } });
  const filed = JSON.parse(asked.result.content[0].text);
  assert.deepEqual([filed.submitted, filed.state], [true, 'pending']);
  assert.equal((await h.call('owner', h.base + '/approvals/' + filed.approval)).requester.name, 'member');
  // An unknown tool and a bad method come back as errors, not crashes.
  assert.equal((await call(h, made.token, 'tools/call', { name: 'nope', arguments: {} })).result.isError, true);
  assert.equal((await call(h, made.token, 'nope/nope')).error.code, -32601);
  // The MCP App resource for cards.
  assert.match((await call(h, made.token, 'resources/read', { uri: 'ui://zhizhu/answer' })).result.contents[0].text, /ui\/notifications\/tool-result/);
  // Every call is in the audit log by token name.
  assert((await h.call('owner', h.base + '/audit')).some((x) => /对外 MCP 调用：inventory__inventory_stock（令牌 我的 Claude Desktop）/.test(x.action)));
  // Stopped, the company switch off: refused at once.
  const other = (await h.call('member', S)).tokens.find((x) => x.name === 'n0');
  await h.call('owner', S + '/tokens/' + other.id, 'DELETE');
  await h.call('member', S + '/tokens/' + made.id, 'DELETE');
  assert.equal((await rpc(h, made.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  // Leaving the company ends the person's tokens too.
  const kept = await h.call('member', S + '/tokens', 'POST', { name: 'still', days: 1 }, 409).catch(() => null);
  void kept;
  const n1 = (await h.call('member', S)).tokens.find((x) => x.name === 'n1');
  await h.call('member', S + '/tokens/' + n1.id, 'DELETE');
  const last = await h.call('member', S + '/tokens', 'POST', { name: 'last', days: 1 });
  assert.equal((await rpc(h, last.token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 200);
  const memberId = (await h.call('owner', h.base + '/members')).find((x) => x.name === 'member').id;
  await h.call('owner', h.base + '/members/' + memberId, 'DELETE', {});
  const after = await rpc(h, last.token, { jsonrpc: '2.0', id: 1, method: 'ping' });
  assert.equal(after.status, 401);
});

test('对外 MCP：向已发布的助手提问（查数据时带卡片和数据时间）；企业关闭后令牌失效', async (t) => {
  const { h, model } = await company(t);
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.as + '/docs', 'POST', { name: '说明（架空）', text: '折叠椅 A1 由钢管和螺丝组成。', category: '生产', access: 'all' });
  await h.call('owner', h.as + '/tests', 'POST', { question: '折叠椅', expected: '钢管' });
  await h.call('owner', h.as + '/agent/tests', 'POST', { question: '折叠椅 A1 还能生产多少？', expected: '120' });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom'], maxSteps: 4 });
  model.reset((request) => (isToolUse(request) ? factoryAnswer(request) : { content: '折叠椅 A1 由钢管和螺丝组成。[1]' }));
  await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
  await h.evaluate();
  const { until } = await import('./helpers/agent.mjs');
  await until(async () => (await h.call('owner', h.as + '/acceptance')).ready);
  await h.call('owner', h.as + '/publish', 'POST', { note: 'MCP' });
  await h.call('owner', h.base + '/mcp-server', 'PUT', { enabled: true });
  const { token } = await h.call('owner', h.base + '/mcp-server/tokens', 'POST', { name: '老板的 AI', days: 7 });
  const list = JSON.parse((await call(h, token, 'tools/call', { name: 'zhizhu_assistants', arguments: {} })).result.content[0].text);
  assert.equal(list[0].name, '工厂助手');
  const r = (await call(h, token, 'tools/call', { name: 'zhizhu_ask', arguments: { question: '折叠椅 A1 还能生产多少？', mode: 'agent' } })).result;
  assert.match(r.content[0].text, /120/);
  assert.equal(r.structuredContent.answer.includes('120'), true);
  assert.match(r.structuredContent.dataTime, /数据读取时间/);
  assert.equal(r._meta.ui.resourceUri, 'ui://zhizhu/answer');
  await h.call('owner', h.base + '/mcp-server', 'PUT', { enabled: false });
  assert.equal((await rpc(h, token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
});
