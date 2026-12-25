// The wizard's model test asks the way questions are asked (with a tool), and the status says what is wrong:
// a model name the local Ollama does not have, a model without tool calling. Also: an ERP that is connected
// while the assistants cannot read it. A fake Ollama on its usual port; skipped where a real one runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { harness } from './helpers/agent.mjs';

async function fakeOllama(t) {
  const asked = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.method === 'GET' && req.url === '/api/tags') return send(200, { models: [{ name: 'qwen3:4b-instruct' }, { name: 'deepseek-r1:8b' }] });
      if (req.method === 'POST' && req.url === '/api/chat') {
        const body = JSON.parse(raw || '{}');
        asked.push(body);
        if (!['qwen3:4b-instruct', 'deepseek-r1:8b'].includes(body.model)) return send(404, { error: `model "${body.model}" not found, try pulling it first` });
        if (body.model === 'deepseek-r1:8b' && body.tools) return send(400, { error: 'registry.ollama.ai/library/deepseek-r1:8b does not support tools' });
        return send(200, { model: body.model, message: { role: 'assistant', content: '好' }, done: true, done_reason: 'stop', prompt_eval_count: 5, eval_count: 1 });
      }
      send(404, { error: 'not found' });
    });
  });
  const listening = await new Promise((resolve) => {
    server.once('error', () => resolve(false));
    server.listen(11434, '127.0.0.1', () => resolve(true));
  });
  if (listening) t.after(() => new Promise((resolve) => server.close(resolve)));
  return listening ? asked : null;
}

test('三步开始的模型测试：带工具试问一次；本机没有的模型名、不支持工具的模型在状态里说清楚', async (t) => {
  const asked = await fakeOllama(t);
  if (!asked) return t.skip('这台电脑的 11434 端口已有 Ollama 在运行');
  const h = await harness(t, { grounded: false });
  const st = h.base + '/start';
  const issue = async (code) => (await h.call('owner', st)).issues.find((i) => i.code === code);

  // Set up elsewhere with a cloud model name on the local Ollama: never tested, yet the status finds it.
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'deepseek-flash' });
  let view = await h.call('owner', st);
  assert.deepEqual([view.model.checked, view.model.reason], ['failed', 'model_missing']);
  assert.deepEqual((await issue('model_failed')).params, { reason: 'model_missing', model: 'deepseek-flash' });

  // A model that is there but cannot call tools: refused at the test, not at the first question.
  const noTools = await h.call('owner', st + '/model', 'POST', { preset: 'ollama', model: 'deepseek-r1:8b' });
  assert.equal(noTools.ok, false);
  assert.match(noTools.message, /不支持工具调用/);
  assert(asked.at(-1).tools?.length, 'the test request carries a tool');
  assert.equal((await issue('model_failed')).params.reason, 'no_tools');

  // A model with tool calling passes, and the status no longer asks for a test.
  const ok = await h.call('owner', st + '/model', 'POST', { preset: 'ollama', model: 'qwen3:4b-instruct' });
  assert.deepEqual([ok.ok, ok.selectedAvailable], [true, true]);
  view = await h.call('owner', st);
  assert.equal(view.model.checked, 'passed');
  assert(!view.issues.some((i) => /^model_/.test(i.code)));
  // Changing the model again clears the old result.
  await h.call('owner', h.base + '/model', 'PUT', { ...(await h.call('owner', h.base + '/model')), model: 'qwen3:4b-instruct', contextTokens: 16384 });
  assert.equal((await h.call('owner', st)).model.checked, '');
});

test('ERP 已连接但助手查不了 ERP 库存：状态提示，一键加上工具', async (t) => {
  const h = await harness(t, { grounded: false });
  const st = h.base + '/start';
  await h.call('owner', h.base + '/plugins/erp', 'PUT', { revision: 0, enabled: true });
  await h.configure({ enabled: true, tools: ['core:knowledge_search'], maxSteps: 2 });
  assert(!(await h.call('owner', st)).issues.some((i) => i.code === 'erp_tool_missing'));
  await h.call('owner', st + '/sample', 'POST', { lang: 'zh-CN' });
  const missing = (await h.call('owner', st)).issues.find((i) => i.code === 'erp_tool_missing');
  assert.deepEqual(missing.params.tools, ['plugin:erp:erp_stock']);
  assert.equal(missing.params.assistants.length, 1);
  await h.call('owner', st + '/tools', 'POST', { tools: ['plugin:tables:tables_query'] }, 400);
  await h.call('member', st + '/tools', 'POST', { tools: ['plugin:erp:erp_stock'] }, 403);
  // A second assistant that answers with tools and already reads the ERP: the company has a way to ask, so the
  // first one is no longer reported. Without it, the report comes back.
  const other = await h.call('owner', h.base + '/assistants', 'POST', { name: '仓库助手', mission: '回答仓库的问题' });
  const otherAt = h.base + '/assistants/' + other.id;
  await h.call('owner', otherAt, 'PUT', { revision: (await h.call('owner', otherAt)).revision, agent: { enabled: true, tools: ['plugin:erp:erp_stock'], maxSteps: 2 } });
  assert(!(await h.call('owner', st)).issues.some((i) => i.code === 'erp_tool_missing'));
  await h.call('owner', otherAt, 'DELETE');
  assert((await h.call('owner', st)).issues.some((i) => i.code === 'erp_tool_missing'));
  const added = await h.call('owner', st + '/tools', 'POST', { tools: ['plugin:erp:erp_stock'] });
  assert.equal(added.changed.length, 1);
  assert(!(await h.call('owner', st)).issues.some((i) => i.code === 'erp_tool_missing'));
  // Added to what the assistant had, nothing taken away.
  const agent = (await h.call('owner', h.as)).config.agent;
  assert.deepEqual(agent.tools, ['core:knowledge_search', 'plugin:erp:erp_stock']);
});

test('真实模型验收：示例数据带两道验收题，状态页提示去跑，跑完按结果提示；清除示例时题也清掉', async (t) => {
  const { fakeModel } = await import('./helpers/agent.mjs');
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  const st = h.base + '/start';
  const codes = async () => (await h.call('owner', st)).issues.filter((i) => /^accept_/.test(i.code));
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'compatible', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  await h.configure({ enabled: true, tools: ['plugin:tables:tables_list', 'plugin:tables:tables_query'], maxSteps: 3 });
  assert.deepEqual((await codes()).map((i) => i.code), ['accept_no_tests']);

  await h.call('owner', st + '/sample', 'POST', { lang: 'zh-CN' });
  const tests = await h.call('owner', h.as + '/agent/tests');
  assert.deepEqual(tests.map((x) => [x.question, x.expected]), [['订单（示例）表里一共有几条订单？', '8'], ['客户（示例）表里等级是 C 的客户是哪家？', '北辰建材']]);
  assert.deepEqual((await codes()).map((i) => [i.code, i.params.tests]), [['accept_not_run', 2]]);

  // One right answer and one wrong: the status says which question failed.
  model.reset((request) => ({ content: JSON.stringify(request).includes('几条订单') ? '一共有 8 条。' : '是东海精密机械。' }));
  const done = await h.evaluate();
  assert.deepEqual([done.passed, done.total], [1, 2]);
  const failed = (await codes())[0];
  assert.equal(failed.code, 'accept_failed');
  assert.deepEqual(failed.params.failed, ['客户（示例）表里等级是 C 的客户是哪家？']);

  // Right on both: nothing left to say.
  model.reset((request) => ({ content: JSON.stringify(request).includes('几条订单') ? '一共有 8 条。' : '是北辰建材。' }));
  await h.evaluate();
  assert.deepEqual(await codes(), []);

  // The sample's questions go with the sample.
  await h.call('owner', st + '/sample', 'DELETE');
  assert.deepEqual(await h.call('owner', h.as + '/agent/tests'), []);
});

test('状态页的“定时任务出过错”：只数失败过的和被知筑停掉的；人为暂停的不算', async (t) => {
  const h = await harness(t, { grounded: false });
  const user = h.db().prepare('SELECT user FROM members WHERE tenant=? LIMIT 1').get(h.tenant).user;
  const add = (id, state, reason, failures) => h.db().prepare("INSERT INTO tasks(id,tenant,user,assistant,name,question,kind,schedule,state,reason,failures,created,updated) VALUES(?,?,?,?,?,?,'daily','{}',?,?,?,'2026-12-23T00:00:00.000Z','2026-12-23T00:00:00.000Z')")
    .run(id, h.tenant, user, h.aid, id, 'q', state, reason, failures);
  const count = async () => (await h.call('owner', h.base + '/start')).issues.find((i) => i.code === 'tasks_failing')?.params.count || 0;
  add('running', 'active', '', 0); add('owner-paused', 'paused', '', 0); add('admin-paused', 'paused', '已由企业管理员暂停', 0);
  assert.equal(await count(), 0);
  add('failed-once', 'active', '', 1);
  assert.equal(await count(), 1);
  add('auto-paused', 'paused', '连续 3 次没有成功，已自动暂停。最近一次：模型没有回答', 3); add('owner-left', 'paused', '所有人已不在本企业，任务已暂停', 0);
  assert.equal(await count(), 3);
});
