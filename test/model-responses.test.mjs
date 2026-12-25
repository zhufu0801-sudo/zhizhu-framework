import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chatWithTools, generate, generateGrounded } from '../modules/models/provider.mjs';
import { generationSettings, REASONING_EFFORTS } from '../modules/models/config.mjs';
import { harness } from './helpers/agent.mjs';

// A stand-in for a service that speaks the OpenAI Responses API (and, for one check, Chat
// Completions). `script(body, request)` returns { output, status, incomplete, http, error, events }.
async function fakeResponses(t) {
  const state = { requests: [], script: () => ({ output: [] }) };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    state.requests.push({ url: req.url, authorization: req.headers.authorization, body });
    const reply = await state.script(body, state.requests.length);
    if (reply.http) {
      res.writeHead(reply.http, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: reply.error }));
      return;
    }
    if (reply.events) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const event of reply.events) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.endsWith('/chat/completions')
      ? { choices: [{ message: reply.message || { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { total_tokens: 9 } }
      : {
          id: 'resp_' + state.requests.length,
          object: 'response',
          status: reply.status || 'completed',
          ...(reply.incomplete ? { incomplete_details: { reason: reply.incomplete } } : {}),
          output: reply.output,
          usage: { input_tokens: 30, output_tokens: 12, total_tokens: 42 },
        }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return Object.assign(state, {
    url: 'http://127.0.0.1:' + server.address().port + '/v1',
    reset(script) { state.requests.length = 0; state.script = script; },
  });
}
const text = (value) => ({ id: 'msg_1', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', annotations: [], text: value }] });
const call = (id, name, args) => ({ id: 'fc_' + id, type: 'function_call', status: 'completed', call_id: id, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) });
const reasoning = (sealed = true) => ({ id: 'rs_1', type: 'reasoning', summary: [], ...(sealed ? { encrypted_content: 'gAAAA-sealed' } : {}) });
const tools = [{ name: 'lookup', description: '查', parameters: { type: 'object', additionalProperties: false, properties: { q: { type: 'string' } }, required: ['q'] } }];
const base = { mode: 'local', protocol: 'responses', model: 'fixture', outputTokens: 1024, contextTokens: 16384, timeoutSeconds: 10 };

test('Responses 接口：工具调用的请求与响应格式、无状态回传、收尾与截断', async (t) => {
  const service = await fakeResponses(t),
    config = { ...base, baseUrl: service.url };
  const opening = [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }];

  service.reset(() => ({ output: [reasoning(), call('call_1', 'lookup', { q: 'y' })] }));
  const first = await chatWithTools(config, 'secret-key', opening, tools);
  assert.deepEqual(first, {
    content: '',
    toolCalls: [{ id: 'call_1', name: 'lookup', arguments: { q: 'y' }, valid: true }],
    tokens: 42,
    echo: { protocol: 'responses', items: [reasoning(), call('call_1', 'lookup', { q: 'y' })] },
  });
  const sent = service.requests[0];
  assert.equal(sent.url, '/v1/responses');
  assert.equal(sent.authorization, 'Bearer secret-key');
  assert.deepEqual(sent.body, {
    model: 'fixture',
    input: opening,
    tools: [{ type: 'function', name: 'lookup', description: '查', parameters: tools[0].parameters, strict: false }],
    stream: false,
    store: false,
    max_output_tokens: 1024,
  });

  // The next turn returns what the service sent, unchanged, followed by the tool result.
  const transcript = [...opening,
    { role: 'assistant', content: first.content, toolCalls: first.toolCalls, echo: first.echo },
    { role: 'tool', id: 'call_1', name: 'lookup', content: '{"ok":true}' }];
  service.reset(() => ({ output: [reasoning(), text('结论')] }));
  assert.deepEqual(await chatWithTools(config, '', transcript, tools), { content: '结论', toolCalls: [], tokens: 42 });
  assert.deepEqual(service.requests[0].body.input.slice(2), [
    reasoning(), call('call_1', 'lookup', { q: 'y' }),
    { type: 'function_call_output', call_id: 'call_1', output: '{"ok":true}' },
  ]);
  assert.equal(service.requests[0].authorization, undefined);
  assert.equal(service.requests[0].body.tool_choice, undefined);

  // A stored run (no echo) is rebuilt from the protocol-neutral transcript; the concluding turn
  // keeps the definitions and forbids calling them; the reasoning effort is sent when set.
  const stored = [...opening,
    { role: 'assistant', content: '先查一下', toolCalls: [{ id: 'call_a', name: 'lookup', arguments: { q: 'x' } }] },
    { role: 'tool', id: 'call_a', name: 'lookup', content: '{"ok":true}' }];
  await chatWithTools({ ...config, reasoningEffort: 'low' }, '', stored, tools, { final: true });
  const rebuilt = service.requests[1].body;
  assert.deepEqual(rebuilt.input.slice(2), [
    { role: 'assistant', content: '先查一下' },
    { type: 'function_call', call_id: 'call_a', name: 'lookup', arguments: '{"q":"x"}' },
    { type: 'function_call_output', call_id: 'call_a', output: '{"ok":true}' },
  ]);
  assert.equal(rebuilt.tool_choice, 'none');
  assert.equal(rebuilt.tools.length, 1);
  assert.deepEqual(rebuilt.reasoning, { effort: 'low' });
  assert.equal(rebuilt.temperature, undefined);

  // Reasoning that cannot be sent back (no encrypted content) is left out together with the item ids.
  service.reset(() => ({ output: [reasoning(false), text('我查一下'), call('call_2', 'lookup', { q: 'z' })] }));
  const unsealed = await chatWithTools(config, '', opening, tools);
  assert.equal(unsealed.content, '我查一下');
  assert.deepEqual(unsealed.echo.items, [
    { type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', annotations: [], text: '我查一下' }] },
    { type: 'function_call', status: 'completed', call_id: 'call_2', name: 'lookup', arguments: '{"q":"z"}' },
  ]);

  // Malformed arguments are flagged, not guessed, and are not sent back as they came.
  service.reset(() => ({ output: [call('call_3', 'lookup', '{not json'), call('', 'lookup', '[1]'), call('call_5', 'lookup', '')] }));
  const malformed = await chatWithTools(config, '', opening, tools);
  assert.deepEqual(malformed.toolCalls.map((x) => [x.id, x.valid, x.arguments]), [['call_3', false, null], ['call_1', false, null], ['call_5', true, {}]]);
  assert.deepEqual(malformed.echo.items.map((x) => [x.call_id, x.arguments]), [['call_3', '{}'], ['call_1', '{}'], ['call_5', '']]);

  // No tools: no tool fields. Output cut at the limit is reported. Unusable replies are refused.
  service.reset(() => ({ output: [text('一半')], status: 'incomplete', incomplete: 'max_output_tokens' }));
  assert.deepEqual(await chatWithTools(config, '', opening, []), { content: '一半', toolCalls: [], tokens: 42, truncated: true });
  assert.equal(service.requests[0].body.tools, undefined);
  service.reset(() => ({ output: 'nothing' }));
  await assert.rejects(chatWithTools(config, '', opening, tools), (e) => e.status === 502 && e.reasonCode === 'MODEL_EMPTY');
  service.reset(() => ({ output: Array.from({ length: 17 }, (_, i) => call('c' + i, 'lookup', {})) }));
  await assert.rejects(chatWithTools(config, '', opening, tools), (e) => e.reasonCode === 'MODEL_TOOL_CALL');
  await assert.rejects(chatWithTools(config, '', [{ role: 'user', content: '字'.repeat(20000) }], tools), (e) => e.status === 413);
});

test('Responses 接口：普通回答（整段与流式）；推理强度也可用于 Chat Completions', async (t) => {
  const service = await fakeResponses(t),
    config = { ...base, baseUrl: service.url },
    assistant = { mission: '回答问题', tone: '简洁', grounded: false, answerLanguage: 'zh-CN' },
    sources = [{ id: 'd1', name: '差旅制度', version: 1, text: '住宿标准为每晚600元。' }];

  service.reset(() => ({ output: [reasoning(), text('每晚600元 [1]')] }));
  assert.deepEqual(await generate({ ...config, reasoningEffort: 'medium' }, 'k', assistant, '住宿标准是多少？', sources), { answer: '每晚600元 [1]', tokens: 42 });
  const whole = service.requests[0].body;
  assert.equal(service.requests[0].url, '/v1/responses');
  assert.deepEqual([whole.model, whole.stream, whole.store, whole.max_output_tokens, whole.reasoning, whole.temperature, whole.messages],
    ['fixture', false, false, 1024, { effort: 'medium' }, undefined, undefined]);
  assert.deepEqual(whole.input.map((m) => m.role), ['system', 'user']);

  service.reset(() => ({ events: [
    { type: 'response.created', response: { id: 'resp_1', status: 'in_progress', error: null } },
    { type: 'response.output_text.delta', delta: '每晚' },
    { type: 'response.output_text.delta', delta: '600元 [1]' },
    { type: 'response.completed', response: { status: 'completed', usage: { total_tokens: 77 } } },
  ] }));
  const parts = [];
  assert.deepEqual(await generate(config, 'k', assistant, '住宿标准是多少？', sources, [], (d) => parts.push(d)), { answer: '每晚600元 [1]', tokens: 77 });
  assert.deepEqual(parts, ['每晚', '600元 [1]']);
  assert.equal(service.requests[0].body.stream, true);

  service.reset(() => ({ events: [
    { type: 'response.output_text.delta', delta: '每晚' },
    { type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, usage: { total_tokens: 50 } } },
  ] }));
  assert.deepEqual(await generate(config, 'k', assistant, '住宿标准是多少？', sources, [], () => {}), { answer: '每晚', tokens: 50, truncated: true });
  service.reset(() => ({ events: [{ type: 'response.output_text.delta', delta: '每' }, { type: 'response.failed', response: { status: 'failed' } }] }));
  await assert.rejects(generate(config, 'k', assistant, '住宿标准是多少？', sources, [], () => {}), (e) => e.reasonCode === 'MODEL_STREAM');
  service.reset(() => ({ events: [{ type: 'response.output_text.delta', delta: '每' }] }));
  await assert.rejects(generate(config, 'k', assistant, '住宿标准是多少？', sources, [], () => {}), (e) => e.reasonCode === 'MODEL_STREAM');
  service.reset(() => ({ output: [reasoning()], status: 'incomplete', incomplete: 'max_output_tokens' }));
  await assert.rejects(generate(config, 'k', assistant, '住宿标准是多少？', sources), (e) => e.code === 'MODEL_OUTPUT_LIMIT');

  // Chat Completions: the effort goes out as reasoning_effort, and only when it is set.
  const compatible = { ...config, protocol: 'compatible', tokenParameter: 'max_completion_tokens', temperatureMode: 'omit' };
  service.reset(() => ({}));
  await chatWithTools({ ...compatible, reasoningEffort: 'none' }, '', [{ role: 'user', content: 'U' }], tools);
  await generate({ ...compatible, reasoningEffort: 'none' }, '', assistant, '住宿标准是多少？', sources);
  await chatWithTools(compatible, '', [{ role: 'user', content: 'U' }], tools);
  assert.deepEqual(service.requests.map((r) => [r.url, r.body.reasoning_effort, r.body.max_completion_tokens, r.body.temperature]), [
    ['/v1/chat/completions', 'none', 1024, undefined],
    ['/v1/chat/completions', 'none', 1024, undefined],
    ['/v1/chat/completions', undefined, 1024, undefined],
  ]);

  assert.equal(generationSettings({}).reasoningEffort, '');
  assert.deepEqual(REASONING_EFFORTS.map((v) => generationSettings({ reasoningEffort: v }).reasoningEffort), [...REASONING_EFFORTS]);
  assert.throws(() => generationSettings({ reasoningEffort: 'maximum' }), (e) => e.status === 400);
});

test('模型服务拒绝请求时：原因只写进服务器日志，不含密钥', async (t) => {
  const service = await fakeResponses(t),
    config = { ...base, baseUrl: service.url },
    logged = [],
    original = console.error;
  console.error = (line) => logged.push(String(line));
  try {
    service.reset(() => ({ http: 400, error: { type: 'invalid_request_error', code: 'unsupported_parameter', param: 'tools', message: 'Tool calling requires the Responses API. key sk-live-abcdef123456 secret-key ' + 'x'.repeat(900) } }));
    await assert.rejects(chatWithTools(config, 'secret-key', [{ role: 'user', content: 'U' }], tools),
      (e) => e.status === 502 && e.reasonCode === 'MODEL_HTTP' && e.message === '模型服务返回 HTTP 400，请检查模型名称、密钥和协议');
    for (let i = 0; i < 100 && !logged.length; i++) await new Promise((r) => setTimeout(r, 20));
  } finally { console.error = original; }
  assert.equal(logged.length, 1);
  const entry = JSON.parse(logged[0]);
  assert.deepEqual([entry.event, entry.status, entry.host, entry.route], ['model_http_error', 400, '127.0.0.1', '/v1/responses']);
  assert.match(entry.detail, /^invalid_request_error \| unsupported_parameter \| tools \| Tool calling requires the Responses API\. key \[key\] \[key\] x+$/);
  assert.equal(entry.detail.length, 500);
});

test('Responses 接口：管理员可以选择该协议，助手用它完成一次带工具的任务', async (t) => {
  const service = await fakeResponses(t),
    h = await harness(t, { grounded: false }),
    question = '剩余物料还能生产多少件折叠椅 A1？';
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  assert.match((await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'grpc', baseUrl: service.url, model: 'fixture' }, 400)).error, /字段选项无效/);
  assert.match((await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'responses', baseUrl: service.url, model: 'fixture', reasoningEffort: 'strong' }, 400)).error, /字段选项无效/);
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'responses', baseUrl: service.url, model: 'fixture', reasoningEffort: 'low' });
  const saved = await h.call('owner', h.base + '/model');
  assert.deepEqual([saved.protocol, saved.reasoningEffort, saved.tokenParameter], ['responses', 'low', 'max_tokens']);
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom'], maxSteps: 4 });

  // Turn 1: read stock and usage. Turn 2: compute from what the tools returned.
  service.reset((body) => {
    const results = body.input.filter((item) => item.type === 'function_call_output');
    if (!results.length)
      return { output: [reasoning(), call('call_stock', 'factory_list_materials', {}), call('call_bom', 'factory_get_bom', { product: '折叠椅 A1' })] };
    const [stock, bom] = ['call_stock', 'call_bom'].map((id) => JSON.parse(results.find((item) => item.call_id === id).output).data);
    let best = Infinity, limiting = '';
    for (const item of bom.items) {
      const material = stock.materials.find((m) => m.code === item.materialCode),
        possible = Math.floor(material.stock / item.quantityPerUnit);
      if (possible < best) { best = possible; limiting = material.name; }
    }
    return { output: [reasoning(), text(`折叠椅 A1 最多还能生产 ${best} 件，最先用完的物料是${limiting}。`)] };
  });
  const run = await h.call('owner', h.as + '/agent/run', 'POST', { question, draft: true });
  assert.equal(run.answer, '折叠椅 A1 最多还能生产 120 件，最先用完的物料是座布。');
  assert.deepEqual(run.steps.map((s) => [s.tool, s.ok]), [['plugin:demo-factory:factory_list_materials', true], ['plugin:demo-factory:factory_get_bom', true]]);
  assert.equal(service.requests.length, 2);
  const [opening, followUp] = service.requests.map((r) => r.body);
  assert.deepEqual(opening.tools.map((x) => [x.type, x.name, x.strict]), [['function', 'factory_list_materials', false], ['function', 'factory_get_bom', false]]);
  assert.deepEqual(opening.reasoning, { effort: 'low' });
  // Read-only tools: the rules about requests for approval are not part of the instructions.
  assert.doesNotMatch(opening.input[0].content, /需审批|最多提交/);
  // The second request returns the first reply's items as they were, then one result per call.
  assert.deepEqual(followUp.input.slice(opening.input.length).map((item) => [item.type, item.call_id]), [
    ['reasoning', undefined], ['function_call', 'call_stock'], ['function_call', 'call_bom'],
    ['function_call_output', 'call_stock'], ['function_call_output', 'call_bom'],
  ]);
  assert.equal(followUp.input[opening.input.length].encrypted_content, 'gAAAA-sealed');
});

// Seen with a real key: the account had no credit left (HTTP 429) and the page said the model might
// not support tools. Key and quota refusals are now reported as what they are.
test('额度用完或密钥被拒时，工具调用如实提示，不说成模型不支持工具', async (t) => {
  const service = await fakeResponses(t),
    h = await harness(t, { grounded: false }),
    original = console.error;
  console.error = () => {};
  t.after(() => { console.error = original; });
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'responses', baseUrl: service.url, model: 'fixture' });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials'], maxSteps: 2 });
  const cases = [
    [429, { type: 'insufficient_quota', code: 'insufficient_quota', message: 'You have no credits remaining.' }, /^模型服务返回 HTTP 429，额度已用完、余额不足或请求太频繁/],
    [401, { type: 'invalid_request_error', code: 'invalid_api_key', message: 'Incorrect API key provided.' }, /^模型服务返回 HTTP 401，密钥无效或没有使用该模型的权限/],
    [404, { type: 'invalid_request_error', code: 'model_not_found', message: 'model "deepseek-flash" not found' }, /^模型服务返回 HTTP 404，找不到这个地址/],
    [400, { type: 'invalid_request_error', code: 'unsupported_parameter', param: 'tools', message: 'no tools' }, /^模型服务拒绝了带工具的请求/],
  ];
  for (const [status, error, expected] of cases) {
    service.reset(() => ({ http: status, error }));
    const refused = await h.call('owner', h.as + '/agent/run', 'POST', { question: '还有多少座布？', draft: true }, 502);
    assert.match(refused.error, expected);
  }
});

test('被核对规则拒绝的回答草稿：默认丢弃，只有打开诊断开关才写进服务器日志', async (t) => {
  const service = await fakeResponses(t),
    config = { ...base, baseUrl: service.url },
    assistant = { mission: '回答问题', tone: '简洁', grounded: true, answerLanguage: 'zh-CN' },
    sources = [{ id: 'd1', name: '差旅制度', version: 1, text: '国内出差住宿标准为每晚600元。' }],
    draft = JSON.stringify({ answerType: 'answer', claims: [{ answer: '住宿标准为每晚800元。', evidence: [{ ref: 'S1L1' }] }] }),
    original = console.error,
    before = process.env.ZHIZHU_LOG_REFUSED_ANSWERS;
  const refused = async () => {
    const logged = [];
    console.error = (line) => logged.push(String(line));
    try { await assert.rejects(generateGrounded(config, '', assistant, '住宿标准是多少？', sources), (e) => e.status === 502 && e.reasonCode === 'GROUNDED_NUMBER'); }
    finally { console.error = original; }
    return logged.filter((line) => line.includes('grounded_refused')).map((line) => JSON.parse(line));
  };
  service.reset(() => ({ output: [text(draft)] }));
  try {
    delete process.env.ZHIZHU_LOG_REFUSED_ANSWERS;
    assert.deepEqual(await refused(), []);
    process.env.ZHIZHU_LOG_REFUSED_ANSWERS = '1';
    assert.deepEqual(await refused(), [1, 2].map((attempt) => ({ event: 'grounded_refused', code: 'GROUNDED_NUMBER', attempt, question: '住宿标准是多少？', draft })));
    // The question reaches the check: a premise from it is read against the cited range.
    service.reset(() => ({ output: [text(JSON.stringify({ answerType: 'answer', claims: [{ answer: '工作满3年的，年休假5天。', evidence: [{ ref: 'S1L1' }] }] }))] }));
    const leave = [{ id: 'd2', name: '年休假', version: 1, text: '职工累计工作已满1年不满10年的，年休假5天；已满10年不满20年的，年休假10天。' }];
    assert.equal((await generateGrounded(config, '', assistant, '工作满 3 年有几天年休假？', leave)).answer, '工作满3年的，年休假5天。 [1]');
    await assert.rejects(generateGrounded(config, '', assistant, '年休假有几天？', leave), (e) => e.reasonCode === 'GROUNDED_NUMBER');
  } finally {
    if (before === undefined) delete process.env.ZHIZHU_LOG_REFUSED_ANSWERS; else process.env.ZHIZHU_LOG_REFUSED_ANSWERS = before;
  }
});
