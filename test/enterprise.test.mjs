import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
import {groundedFixture} from './helpers/grounded-model.mjs';
const cfg = { name: '员工助手', mission: '根据资料回答', grounded: true };
test('员工入口、多轮、流式、额度、只读 MCP 和保密闭环', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enterprise-'));
  let hold,
    arrived,
    streamPause,
    streamArrived,
    modelBody,
    toolFail = false,
    toolChanged = false,
    toolSse = false,
    toolCalls = 0;
  let app = createApp({
    dataDir: dir,
    retriever: {
      async search({ documents }) {
        if (hold) {
          arrived?.();
          await hold;
        }
        return documents.map((d) => ({ ...d, score: 1 }));
      },
    },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  let origin = 'http://127.0.0.1:' + app.server.address().port;
  const cookies = {};
  async function call(who, p, method = 'GET', body, status = 200) {
    const r = await fetch(origin + '/api' + p, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookies[who] || '' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json();
    if (r.headers.get('set-cookie')) cookies[who] = r.headers.get('set-cookie').split(';')[0];
    assert.equal(r.status, status, JSON.stringify(data));
    return data;
  }
  const model = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    modelBody = JSON.parse(body);
    const output=groundedFixture(modelBody,'住宿标准600元 [1]');
    if (modelBody.stream) {
      res.setHeader('Content-Type', 'application/x-ndjson');
      res.write(JSON.stringify({ message: { content: output.slice(0,5) } }) + '\n');
      if (streamPause) {
        streamArrived?.();
        await streamPause;
      }
      res.end(
        JSON.stringify({
          message: { content: output.slice(5) },
          done: true,
          prompt_eval_count: 20,
          eval_count: 10,
        }) + '\n',
      );
    } else
      res.end(
        JSON.stringify({
          message: { content: output },
          prompt_eval_count: 20,
          eval_count: 10,
        }),
      );
  });
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  const tool = {
    name: 'get_order',
    description: '查询虚构订单',
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: {
      type: 'object',
      properties: { orderId: { type: 'string', maxLength: 30 } },
      required: ['orderId'],
      additionalProperties: false,
    },
  };
  const mcp = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const b = JSON.parse(raw);
    assert.equal(req.headers.authorization, 'Bearer fixture-secret');
    if (b.method === 'notifications/initialized') {
      res.writeHead(202);
      res.end();
      return;
    }
    let result;
    if (b.method === 'initialize') {
      res.setHeader('Mcp-Session-Id', 'fixture-session');
      result = {
        protocolVersion: '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'fixture', version: '1' },
      };
    } else {
      assert.equal(req.headers['mcp-session-id'], 'fixture-session');
      assert.equal(req.headers['mcp-protocol-version'], '2025-11-25');
      if (b.method === 'tools/list')
        result = { tools: [{ ...tool, description: toolChanged ? 'changed' : tool.description }] };
      else {
        toolCalls++;
        result = {
          isError: toolFail,
          content: [{ type: 'text', text: '虚构订单 ' + b.params.arguments.orderId + ' 已发货' }],
        };
      }
    }
    const response = JSON.stringify({ jsonrpc: '2.0', id: b.id, result });
    if (toolSse) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.end('event: message\ndata: ' + response + '\n\n');
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.end(response);
    }
  });
  await new Promise((r) => mcp.listen(0, '127.0.0.1', r));
  let tenant, aid, did, memberId, revision;
  const base = () => '/workspaces/' + tenant,
    as = () => base() + '/assistants/' + aid,
    portal = () => base() + '/portal/' + aid;
  try {
    await call('owner', '/register', 'POST', {
      email: 'owner@enterprise.test',
      password: 'test-password-123',
      name: 'owner',
      company: 'fixture',
    });
    tenant = (await call('owner', '/me')).workspaces[0].id;
    aid = (await call('owner', base() + '/assistants', 'POST', cfg)).id;
    did = (
      await call('owner', as() + '/docs', 'POST', {
        name: '差旅',
        text: '住宿标准600元',
        category: '人事',
        access: 'all',
      })
    ).id;
    await call('owner', as() + '/tests', 'POST', { question: '住宿标准', expected: '600' });
    await call('owner', as() + '/evaluate', 'POST', { mode: 'retrieval' });
    await call('owner', as() + '/publish', 'POST', {});
    const invite = await call('owner', base() + '/invites', 'POST', { role: 'member' });
    await call('member', '/register', 'POST', {
      email: 'member@enterprise.test',
      password: 'test-password-123',
      name: 'member',
      invite: invite.token,
    });
    memberId = (await call('member', '/me')).user.id;
    await call('other', '/register', 'POST', {
      email: 'other@enterprise.test',
      password: 'test-password-123',
      name: 'other',
      company: 'other',
    });
    await t.test('员工入口仅下发发布品牌，阻断草稿、未登录与跨企业', async () => {
      const p = await call('member', portal());
      assert.equal(p.name, cfg.name);
      assert(!p.docs && !p.config && !p.mission);
      await call('other', base() + '/portal', 'GET', undefined, 403);
      await call('none', portal(), 'GET', undefined, 401);
      await call('member', portal() + '/chat', 'POST', { question: '住宿', draft: true }, 403);
      const unpublished = (await call('owner', base() + '/assistants', 'POST', cfg)).id;
      await call('owner', base() + '/portal/' + unpublished, 'GET', undefined, 404);
    });
    await t.test('多轮只允许当前用户同助手同发布版本，撤权隐藏历史并拒绝追问', async () => {
      const c = await call('member', portal() + '/chat', 'POST', {
        question: '住宿标准',
        mode: 'retrieval',
      });
      assert(c.historyStored && c.traceId);
      await call(
        'owner',
        portal() + '/chat',
        'POST',
        { question: '继续', mode: 'retrieval', parentId: c.id },
        409,
      );
      await call('member', portal() + '/chat', 'POST', {
        question: '继续',
        mode: 'retrieval',
        parentId: c.id,
      });
      await call('owner', as() + '/docs/' + did, 'PUT', {
        name: '差旅',
        text: '住宿标准600元',
        category: '人事',
        access: 'admin',
        version: 1,
      });
      await call(
        'member',
        portal() + '/chat',
        'POST',
        { question: '继续', mode: 'retrieval', parentId: c.id },
        409,
      );
      assert((await call('member', portal() + '/chats')).every((c) => !c.answer.includes('600')));
      await call('owner', as() + '/docs/' + did, 'PUT', {
        name: '差旅',
        text: '住宿标准600元',
        category: '人事',
        access: 'all',
        version: 2,
      });
    });
    await call('owner', base() + '/model', 'PUT', {
      mode: 'local',
      protocol: 'ollama',
      baseUrl: 'http://127.0.0.1:' + model.address().port,
      model: 'fixture',
    });
    const stream = () =>
      fetch(origin + '/api' + portal() + '/stream', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookies.member },
        body: JSON.stringify({ question: '住宿标准', mode: 'model' }),
      });
    await t.test('真实 HTTP 流逐块输出并保存完整答案；模型收到授权上文', async () => {
      const response = await stream();
      assert(response.headers.get('content-type').startsWith('text/event-stream'));
      const text = await response.text();
      assert(text.includes('event: delta'));
      assert(text.includes('event: complete'));
      assert(text.includes('600'));
      const c = (await call('member', portal() + '/chats'))[0];
      await call('member', portal() + '/chat', 'POST', {
        question: '说明一下',
        mode: 'model',
        parentId: c.id,
      });
      assert(modelBody.messages[1].content.includes('住宿标准'));
    });
    await t.test('流式处理中撤权阻断后续片段、不保存不完整回答', async () => {
      let release;
      streamPause = new Promise((r) => (release = r));
      const reached = new Promise((r) => (streamArrived = r));
      const responsePromise = stream();
      await reached;
      await call('owner', as() + '/docs/' + did, 'PUT', {
        name: '差旅',
        text: '住宿标准600元',
        category: '人事',
        access: 'admin',
        version: 3,
      });
      release();
      streamPause = null;
      const text = await (await responsePromise).text();
      assert(text.includes('event: error'));
      assert(!text.includes('event: complete'));
      // Trace IDs are random hexadecimal and may contain "600"; inspect answer events.
      // Strict grounded mode must not release any answer delta before final validation.
      assert(!text.includes('event: delta'));
      await call('owner', as() + '/docs/' + did, 'PUT', {
        name: '差旅',
        text: '住宿标准600元',
        category: '人事',
        access: 'all',
        version: 4,
      });
    });
    await t.test('额度原子预留限制并发；失败也计入，追踪无正文', async () => {
      let conf = await call('owner', base() + '/governance');
      await call('owner', base() + '/governance', 'PUT', { ...conf, concurrentRequests: 1 });
      let release;
      hold = new Promise((r) => (release = r));
      const reached = new Promise((r) => (arrived = r));
      const first = call('member', portal() + '/chat', 'POST', {
        question: '住宿标准',
        mode: 'retrieval',
      });
      await reached;
      await call(
        'owner',
        portal() + '/chat',
        'POST',
        { question: '住宿标准', mode: 'retrieval' },
        429,
      );
      release();
      hold = null;
      await first;
      const trace = await call('owner', base() + '/traces');
      assert(!JSON.stringify(trace).includes('住宿'));
      assert(trace.failures >= 2);
      conf = await call('owner', base() + '/governance');
      await call('owner', base() + '/governance', 'PUT', { ...conf, dailyRequests: trace.used });
      await call(
        'member',
        portal() + '/chat',
        'POST',
        { question: '住宿标准', mode: 'retrieval' },
        429,
      );
      conf = await call('owner', base() + '/governance');
      await call('owner', base() + '/governance', 'PUT', { ...conf, dailyRequests: 1000 });
      await call('member', base() + '/traces', 'GET', undefined, 403);
    });
    await t.test('关闭新历史不保存正文；本人删除不影响其他人，保留期清理旧记录', async () => {
      let conf = await call('owner', base() + '/governance');
      await call('owner', base() + '/governance', 'PUT', { ...conf, storeHistory: false });
      const c = await call('member', portal() + '/chat', 'POST', {
        question: '住宿标准',
        mode: 'retrieval',
      });
      assert.equal(c.historyStored, false);
      assert(!app.db.prepare('SELECT id FROM chats WHERE id=?').get(c.id));
      const other = await call('owner', portal() + '/chats');
      await call('member', portal() + '/chats', 'DELETE', {});
      assert.equal((await call('member', portal() + '/chats')).length, 0);
      assert.equal((await call('owner', portal() + '/chats')).length, other.length);
      app.db
        .prepare("UPDATE chats SET created='2000-01-01T00:00:00.000Z' WHERE tenant=?")
        .run(tenant);
      conf = await call('owner', base() + '/governance');
      await call('owner', base() + '/governance', 'PUT', {
        ...conf,
        storeHistory: true,
        retentionDays: 30,
      });
      assert.equal((await call('owner', portal() + '/chats')).length, 0);
    });
    await t.test('MCP 默认禁用，凭据加密，发现不授予调用权限', async () => {
      await call('member', base() + '/mcp', 'GET', undefined, 403);
      const c = await call('owner', base() + '/mcp', 'PUT', {
        revision: '',
        enabled: true,
        mode: 'local',
        baseUrl: 'http://127.0.0.1:' + mcp.address().port + '/mcp',
        apiKey: 'fixture-secret',
      });
      revision = c.revision;
      assert(!JSON.stringify(c).includes('fixture-secret'));
      assert(
        !app.db
          .prepare('SELECT config FROM mcp_connections')
          .get()
          .config.includes('fixture-secret'),
      );
      const list = await call('owner', base() + '/mcp/discover', 'POST', {});
      assert.equal(list.length, 1);
      await call(
        'member',
        base() + '/mcp/call',
        'POST',
        { name: 'get_order', arguments: { orderId: 'TEST-1' } },
        403,
      );
      assert.equal(toolCalls, 0);
      const g = await call('owner', base() + '/mcp/grant', 'POST', {
        revision,
        name: list[0].name,
        fingerprint: list[0].fingerprint,
        access: 'admin',
        confirmReadOnly: true,
      });
      revision = g.revision;
      await call(
        'member',
        base() + '/mcp/call',
        'POST',
        { name: 'get_order', arguments: { orderId: 'TEST-1' } },
        403,
      );
    });
    await t.test('MCP 参数、只读授权、定义变更、工具失败与 SSE 响应', async () => {
      await call(
        'owner',
        base() + '/mcp/call',
        'POST',
        { name: 'get_order', arguments: { orderId: '1', extra: 'bad' } },
        400,
      );
      await call(
        'owner',
        base() + '/mcp/call',
        'POST',
        { name: 'get_order', arguments: { orderId: 1 } },
        400,
      );
      let list = await call('owner', base() + '/mcp/discover', 'POST', {});
      const g = await call('owner', base() + '/mcp/grant', 'POST', {
        revision,
        name: 'get_order',
        fingerprint: list[0].fingerprint,
        access: 'all',
        confirmReadOnly: true,
      });
      revision = g.revision;
      toolSse = true;
      const result = await call('member', base() + '/mcp/call', 'POST', {
        name: 'get_order',
        arguments: { orderId: 'TEST-1' },
      });
      assert(result.text.includes('TEST-1'));
      assert(result.traceId);
      toolChanged = true;
      await call(
        'member',
        base() + '/mcp/call',
        'POST',
        { name: 'get_order', arguments: { orderId: 'TEST-1' } },
        409,
      );
      toolChanged = false;
      toolFail = true;
      await call(
        'member',
        base() + '/mcp/call',
        'POST',
        { name: 'get_order', arguments: { orderId: 'TEST-1' } },
        502,
      );
      toolFail = false;
      await call(
        'other',
        base() + '/mcp/call',
        'POST',
        { name: 'get_order', arguments: { orderId: 'TEST-1' } },
        403,
      );
    });
    await t.test('重启保留用量与授权；修改连接撤销全部工具', async () => {
      const usage = (await call('owner', base() + '/traces')).used;
      await app.close();
      app = createApp({ dataDir: dir });
      await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
      origin = 'http://127.0.0.1:' + app.server.address().port;
      assert.equal((await call('owner', base() + '/traces')).used, usage);
      assert.equal((await call('member', base() + '/mcp/tools')).length, 1);
      await call('owner', base() + '/mcp', 'PUT', {
        revision,
        enabled: false,
        clearKey: true,
        mode: 'local',
      });
      assert.equal((await call('member', base() + '/mcp/tools')).length, 0);
    });
  } finally {
    await app.close();
    await new Promise((r) => model.close(r));
    await new Promise((r) => mcp.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
