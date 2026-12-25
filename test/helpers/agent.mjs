// Shared fixtures for the tool-use tests: a scripted model server, an MCP server,
// a started application with an owner, a member and one assistant.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../../server.mjs';

export const noArgs = { type: 'object', additionalProperties: false, properties: {} };
export const title = (text) => ({ 'zh-CN': text });

// A scripted model server that speaks both supported protocols.
// script(request, turn) returns { content } or { calls: [[name, args, extraFields?], ...] } or { status };
// `message` adds provider-specific fields to the assistant message.
export async function fakeModel(t) {
  const state = { requests: [], script: () => ({ content: 'ok' }) };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const request = JSON.parse(raw),
      ollama = req.url === '/api/chat';
    state.requests.push({ url: req.url, body: request });
    const reply = await state.script(request, state.requests.length, ollama);
    if (reply.status) { res.writeHead(reply.status); res.end('{}'); return; }
    const calls = (reply.calls || []).map(([name, args, extra = {}], index) =>
      ollama
        ? { function: { name, arguments: args }, ...extra }
        : { id: 'call_' + state.requests.length + '_' + index, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) }, ...extra });
    const message = { role: 'assistant', content: reply.content ?? '', ...(calls.length ? { tool_calls: calls } : {}), ...(reply.message || {}) };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(ollama
      ? { message, done: true, done_reason: reply.truncated ? 'length' : 'stop', prompt_eval_count: 10, eval_count: 5 }
      : { choices: [{ message, finish_reason: reply.truncated ? 'length' : calls.length ? 'tool_calls' : 'stop' }], usage: { total_tokens: 15 } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return Object.assign(state, {
    url: 'http://127.0.0.1:' + server.address().port,
    reset(script) { state.requests.length = 0; state.script = script; },
  });
}
// Tool results the model has received so far, protocol-independent.
export const toolResults = (request) => request.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));

export function writePlugin(dir, name, json, code) {
  const folder = path.join(dir, name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'plugin.json'), JSON.stringify(json));
  fs.writeFileSync(path.join(folder, 'plugin.mjs'), code);
}

export async function harness(t, { pluginDirs = [], grounded = true, app: appOptions = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-')),
    dataDir = path.join(dir, 'data'),
    cookies = {};
  let app = createApp({ dataDir, pluginDirs, ...appOptions });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  let origin = 'http://127.0.0.1:' + app.server.address().port;
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  async function call(who, route, method = 'GET', body, status = 200) {
    const r = await fetch(origin + '/api' + route, { method, headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookies[who] || '' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json();
    if (r.headers.get('set-cookie')) cookies[who] = r.headers.get('set-cookie').split(';')[0];
    assert.equal(r.status, status, JSON.stringify(data));
    return data;
  }
  await call('owner', '/register', 'POST', { email: 'owner@agent.test', password: 'test-password-123', name: 'owner', company: 'fixture' });
  const tenant = (await call('owner', '/me')).workspaces[0].id,
    base = '/workspaces/' + tenant;
  const invite = await call('owner', base + '/invites', 'POST', { role: 'member' });
  await call('member', '/register', 'POST', { email: 'member@agent.test', password: 'test-password-123', name: 'member', invite: invite.token });
  const aid = (await call('owner', base + '/assistants', 'POST', { name: '工厂助手', mission: '回答生产与库存问题', grounded })).id,
    as = base + '/assistants/' + aid;
  // Save the agent settings the way the settings page does: through the assistant config.
  async function configure(agent) {
    const revision = (await call('owner', as)).revision;
    await call('owner', as, 'PUT', { revision, agent });
  }
  // Tool-use acceptance runs in the background: start it and wait for the outcome.
  async function evaluate(body = {}) {
    const started = await call('owner', as + '/agent/evaluate', 'POST', body);
    assert.equal(started.state, 'running');
    const query = body.target ? '?target=' + body.target : '';
    return until(async () => {
      const view = await call('owner', as + '/agent/evaluation' + query);
      return view.id === started.id && view.state !== 'running' ? view : null;
    });
  }
  return {
    dir, dataDir, call, base, as, tenant, aid, configure, evaluate, portal: base + '/portal/' + aid, db: () => app.db,
    url: (route) => origin + route,
    cookie: (who) => cookies[who] || '',
    async restart(dirs) {
      await app.close();
      app = createApp({ dataDir, pluginDirs: dirs, ...appOptions });
      await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
      origin = 'http://127.0.0.1:' + app.server.address().port;
    },
    stop: () => app.close(),
  };
}

// The factory question, answered the way a real model would: read stock and
// usage with tools, then compute from what the tools returned.
export function factoryScript(request, turn) {
  if (turn === 1) return { calls: [['factory_list_materials', {}], ['factory_get_bom', { product: '折叠椅 A1' }]] };
  const [stock, bom] = toolResults(request).map((r) => r.data);
  let best = Infinity, limiting = '';
  for (const item of bom.items) {
    const material = stock.materials.find((m) => m.code === item.materialCode),
      possible = Math.floor(material.stock / item.quantityPerUnit);
    if (possible < best) { best = possible; limiting = material.name; }
  }
  return { content: `按现有库存，折叠椅 A1 最多还能生产 ${best} 件，最先用完的物料是${limiting}。` };
}


// True for requests of the tool-use runtime, false for ordinary knowledge answers.
export const isToolUse = (request) => String(request.messages?.[0]?.content || '').includes('可以调用提供的工具');
// The factory answer regardless of how many requests the server has seen.
export const factoryAnswer = (request) => factoryScript(request, request.messages.some((m) => m.role === 'tool') ? 2 : 1);

// A fictional MCP server with one read-only order lookup. `label` marks which server answered.
export async function fakeMcp(t, label = 'A') {
  const tool = { name: 'get_order', description: '查询虚构订单', annotations: { readOnlyHint: true, destructiveHint: false }, inputSchema: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'], additionalProperties: false } };
  const state = { calls: 0 };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const b = JSON.parse(raw);
    if (b.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
    if (b.method === 'tools/call') state.calls++;
    const result = b.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
      : b.method === 'tools/list' ? { tools: [tool] }
        : { content: [{ type: 'text', text: JSON.stringify({ fictional: true, server: label, orderId: b.params.arguments.orderId, status: '已发货' }) }] };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: b.id, result }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return Object.assign(state, { url: 'http://127.0.0.1:' + server.address().port + '/mcp' });
}

export async function until(check, timeout = 10000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw Error('condition not reached in time');
    await new Promise((r) => setTimeout(r, 20));
  }
}
