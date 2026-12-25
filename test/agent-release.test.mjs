import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeModel, toolResults, harness, factoryAnswer, isToolUse, until } from './helpers/agent.mjs';

const factoryTools = ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom'];
const question = '剩余物料还能生产多少件折叠椅 A1？';
// Ordinary knowledge questions get a fixed answer; tool-use requests are worked out from the tools.
const helpful = (request) => (isToolUse(request) ? factoryAnswer(request) : { content: '住宿标准为每晚600元。' });

async function factorySetup(t) {
  const model = await fakeModel(t),
    h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '差旅制度', text: '国内出差住宿标准为每晚600元。', category: '人事', access: 'all' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '成本底价', text: '折叠椅 A1 的内部成本底价为每件88元，仅管理层可见。', category: '财务', access: 'admin' });
  await h.call('owner', h.as + '/tests', 'POST', { question: '出差住宿标准是多少？', expected: '600' });
  model.reset(helpful);
  const gate = async (target) => h.call('owner', h.as + '/acceptance' + (target ? '?target=' + target : ''));
  const accept = (target) => h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model', ...(target ? { target } : {}) });
  return { model, h, gate, accept };
}

test('发布检查与员工入口：工具调用验收通过后才能发布，员工使用已发布版本', async (t) => {
  const { model, h, gate, accept } = await factorySetup(t);
  const ask = (who, body, status) => h.call(who, h.portal + '/agent', 'POST', body, status);
  let first, second;

  await t.test('没有开启工具调用的版本：发布不受影响，员工入口不提供工具调用', async () => {
    await accept();
    assert.deepEqual([(await gate()).ready, (await gate()).toolUse], [true, false]);
    first = await h.call('owner', h.as + '/publish', 'POST', { note: '只有资料' });
    assert.equal((await h.call('member', h.base + '/portal'))[0].agent, false);
    assert.match((await ask('member', { question }, 409)).error, /已发布版本没有开启工具调用/);
    assert.equal(model.requests.filter((r) => isToolUse(r.body)).length, 0);
  });

  await t.test('开启工具调用后：没有验收题、没有运行、未通过、已过期都不能发布', async () => {
    await h.configure({ enabled: true, tools: [...factoryTools, 'core:knowledge_search'], maxSteps: 3 });
    await accept();
    let status = await gate();
    assert.deepEqual([status.ready, status.toolUse], [false, true]);
    assert.match(status.reason, /添加验收题/);
    assert.match((await h.call('owner', h.as + '/publish', 'POST', {}, 409)).error, /发布被阻止.*工具调用/);
    await h.call('owner', h.as + '/agent/tests', 'POST', { question, expected: '120|座布', mustCall: ['plugin:demo-factory:factory_get_bom'] });
    assert.match((await gate()).reason, /尚未运行工具调用验收/);
    // A model that answers without looking anything up fails the test, and the release stays blocked.
    model.reset((request) => (isToolUse(request) ? { content: '大概一百件吧。' } : { content: '住宿标准为每晚600元。' }));
    assert.deepEqual([(await h.evaluate()).passed, (await gate()).reason], [0, '最近一次工具调用验收未通过']);
    await h.call('owner', h.as + '/publish', 'POST', {}, 409);
    model.reset(helpful);
    const passed = await h.evaluate();
    assert.deepEqual([passed.state, passed.passed, passed.total, passed.current], ['done', 1, 1, true]);
    assert.equal((await gate()).ready, true);
    // Older than a day counts as not run.
    h.db().prepare('UPDATE agent_evaluations SET finished=? WHERE id=?').run(new Date(Date.now() - 25 * 3600000).toISOString(), passed.id);
    assert.match((await gate()).reason, /超过 24 小时/);
    h.db().prepare('UPDATE agent_evaluations SET finished=? WHERE id=?').run(new Date().toISOString(), passed.id);
    // Changing a tool-use test makes the result stale without touching the ordinary acceptance.
    const extra = await h.call('owner', h.as + '/agent/tests', 'POST', { question: '还能做多少张折叠桌 T2？', expected: '60' });
    assert.match((await gate()).reason, /请重新运行工具调用验收/);
    await h.call('owner', h.as + '/agent/tests/' + extra.id, 'DELETE');
    assert.equal((await gate()).ready, true);
    second = await h.call('owner', h.as + '/publish', 'POST', { note: '加上工具调用' });
    assert.equal(second.version, 2);
  });

  await t.test('员工提问：模型用该员工有权使用的工具作答，记录只属于本人', async () => {
    assert.equal((await h.call('member', h.base + '/portal'))[0].agent, true);
    model.reset(helpful);
    const result = await ask('member', { question });
    assert.equal(result.answer, '按现有库存，折叠椅 A1 最多还能生产 120 件，最先用完的物料是座布。');
    assert.deepEqual(result.steps.map((s) => [s.tool, s.ok]), factoryTools.map((tool) => [tool, true]));
    assert.deepEqual([result.mode, result.historyStored, 'unavailableTools' in result], ['agent', true, false]);
    await ask('member', { question, draft: true }, 403);
    await h.call('member', h.as + '/agent/run', 'POST', { question }, 403);
    const stored = h.db().prepare('SELECT user,version FROM agent_runs').all();
    assert.deepEqual(stored.map((x) => x.version), [second.id]);
    const mine = await h.call('member', h.portal + '/agent/runs');
    assert.deepEqual(mine.map((x) => [x.id, x.question, x.steps.length]), [[result.id, question, 2]]);
    assert(!('sources' in mine[0]) && !('user' in mine[0]));
    assert.deepEqual(await h.call('owner', h.portal + '/agent/runs'), []);
    assert.deepEqual(await h.call('owner', h.as + '/agent/runs'), []);
    const trace = h.db().prepare("SELECT status,metadata FROM request_traces WHERE kind='agent' ORDER BY rowid DESC LIMIT 1").get();
    assert.deepEqual([trace.status, JSON.parse(trace.metadata).tools.length], [200, 2]);
  });

  await t.test('资料权限：员工的检索结果不含仅管理员可见的资料', async () => {
    model.reset((request, turn) => {
      if (!isToolUse(request)) return { content: '住宿标准为每晚600元。' };
      const results = toolResults(request);
      return results.length ? { content: '找到：' + results[0].data.results.map((r) => r.title).join('、') } : { calls: [['knowledge_search', { query: '住宿标准 成本底价 折叠椅' }]] };
    });
    assert.equal((await ask('member', { question: '有哪些相关资料？' })).answer, '找到：差旅制度');
    const asOwner = (await ask('owner', { question: '有哪些相关资料？' })).answer;
    assert(asOwner.includes('差旅制度') && asOwner.includes('成本底价'), asOwner);
    assert(!JSON.stringify(model.requests.filter((r) => r.body.messages.some((m) => m.role === 'tool'))[0].body).includes('88元'));
    // With each stored answer only references to what was read are kept, never the text itself.
    const references = h.db().prepare("SELECT sources FROM agent_runs WHERE question='有哪些相关资料？' ORDER BY rowid").all().map((x) => JSON.parse(x.sources));
    assert.deepEqual(references.map((list) => list.map((source) => source.name).sort()), [['差旅制度'], ['差旅制度', '成本底价'].sort()]);
    assert(!JSON.stringify(references).includes('元'));
  });

  await t.test('草稿的改动不影响员工；版本在回答途中变化则本次作废', async () => {
    await h.configure({ enabled: false, tools: [], maxSteps: 3 });
    model.reset(helpful);
    assert.match((await ask('member', { question })).answer, /120 件/);
    model.reset((request, turn) => {
      if (turn === 1) h.db().prepare('UPDATE assistants SET release=? WHERE id=?').run(first.id, h.aid);
      return factoryAnswer(request);
    });
    assert.match((await ask('member', { question }, 409)).error, /助手配置已变化/);
    h.db().prepare('UPDATE assistants SET release=? WHERE id=?').run(second.id, h.aid);
  });

  await t.test('保存的回答：所用资料或工具不再可用时隐藏，恢复后重新可见，可由本人删除', async () => {
    const visible = async () => (await h.call('member', h.portal + '/agent/runs')).map((x) => [x.question, !!x.hidden]);
    assert.deepEqual(await visible(), [[question, false], ['有哪些相关资料？', false], [question, false]]);
    // The document the member's search had returned becomes admin-only.
    const doc = h.db().prepare("SELECT id FROM docs WHERE name='差旅制度'").get().id;
    h.db().prepare("UPDATE docs SET access='admin' WHERE id=?").run(doc);
    let runs = await h.call('member', h.portal + '/agent/runs');
    assert.deepEqual(runs.map((x) => !!x.hidden), [false, true, false]);
    assert.deepEqual([runs[1].answer.includes('差旅制度'), runs[1].steps.length], [false, 0]);
    h.db().prepare("UPDATE docs SET access='all' WHERE id=?").run(doc);
    // The plugin whose tools produced the other answers is switched off.
    let plugin = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'demo-factory');
    plugin = await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: plugin.revision, enabled: false });
    assert.deepEqual((await visible()).map((x) => x[1]), [true, false, true]);
    model.reset(() => ({ content: '现在查不到库存数据。' }));
    assert.equal((await ask('member', { question })).answer, '现在查不到库存数据。');
    assert.deepEqual(model.requests[0].body.tools.map((x) => x.function.name), ['knowledge_search']);
    await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: plugin.revision, enabled: true });
    assert.deepEqual((await visible()).map((x) => x[1]), [false, false, false, false]);
    // "Delete my history" covers tool-use answers as well, and only the member's own.
    await ask('owner', { question: '有哪些相关资料？' });
    await h.call('member', h.portal + '/chats', 'DELETE', {});
    assert.deepEqual(await h.call('member', h.portal + '/agent/runs'), []);
    assert(h.db().prepare('SELECT COUNT(*) n FROM agent_runs').get().n >= 1);
  });

  await t.test('回滚到旧版本：该版本也要先通过工具调用验收', async () => {
    // Publish a third version with a different mission, then go back to the second.
    await h.configure({ enabled: true, tools: factoryTools, maxSteps: 2 });
    model.reset(helpful);
    await accept();
    await h.evaluate();
    const third = await h.call('owner', h.as + '/publish', 'POST', { note: '减少工具' });
    assert.equal(third.version, 3);
    await accept(second.id);
    assert.match((await gate(second.id)).reason, /尚未运行工具调用验收/);
    assert.match((await h.call('owner', h.as + '/releases', 'POST', { id: second.id }, 409)).error, /工具调用/);
    await h.call('owner', h.as + '/agent/evaluation?target=unknown', 'GET', undefined, 404);
    const onRelease = await h.evaluate({ target: second.id });
    assert.deepEqual([onRelease.state, onRelease.target, onRelease.passed, onRelease.current], ['done', second.id, 1, true]);
    // The draft's own result is kept separately.
    assert.equal((await h.call('owner', h.as + '/agent/evaluation')).target, 'draft');
    const rolledBack = await h.call('owner', h.as + '/releases', 'POST', { id: second.id });
    assert.equal(rolledBack.version, 4);
    // Rolling back to the version without tool use needs no tool-use acceptance.
    await accept(first.id);
    assert.deepEqual([(await gate(first.id)).ready, (await gate(first.id)).toolUse], [true, false]);
  });
});

test('工具调用验收任务：后台运行，可取消，内容变化即失效，服务重启后标为中断', async (t) => {
  const { model, h } = await factorySetup(t);
  await h.configure({ enabled: true, tools: factoryTools, maxSteps: 3 });
  for (const expected of ['120', '座布', '折叠椅']) await h.call('owner', h.as + '/agent/tests', 'POST', { question, expected });
  const view = () => h.call('owner', h.as + '/agent/evaluation');
  // The model answers only when released, so a run can be observed while it is in progress.
  let release = [];
  const held = (request) => (isToolUse(request) ? new Promise((resolve) => release.push(() => resolve(factoryAnswer(request)))) : { content: '住宿标准为每晚600元。' });
  const letGo = () => { for (const go of release.splice(0)) go(); };

  await t.test('运行中：可以看到进度，不能重复启动，本人不能同时发起别的请求', async () => {
    model.reset(held);
    const started = await h.call('owner', h.as + '/agent/evaluate', 'POST', {});
    assert.deepEqual([started.state, started.total, started.completed, started.current], ['running', 3, 0, false]);
    await until(() => release.length === 1);
    assert.match((await h.call('owner', h.as + '/agent/evaluate', 'POST', {}, 429)).error, /正在运行/);
    assert.match((await h.call('owner', h.as + '/agent/run', 'POST', { question, draft: true }, 429)).error, /已有一个请求正在处理/);
    assert.match((await h.call('owner', h.as + '/acceptance')).reason, /.+/);
    // Finish the first test (two model requests), then look at the progress.
    letGo();
    await until(() => release.length === 1);
    letGo();
    await until(async () => (await view()).completed === 1);
    assert.deepEqual([(await view()).state, (await view()).passed], ['running', 1]);
  });

  await t.test('取消：立即停止，不产生结论', async () => {
    await until(() => release.length === 1);
    const cancelled = await h.call('owner', h.as + '/agent/evaluation/cancel', 'POST', {});
    assert.equal(cancelled.state, 'cancelled');
    await until(async () => !h.db().prepare("SELECT 1 FROM agent_evaluations WHERE state='running'").get());
    letGo();
    assert.deepEqual([(await view()).state, (await view()).completed, (await view()).current], ['cancelled', 1, false]);
    await h.call('owner', h.as + '/agent/evaluation/cancel', 'POST', {}, 409);
    // The person is free again for other requests.
    model.reset(factoryAnswer);
    assert.match((await h.call('owner', h.as + '/agent/run', 'POST', { question, draft: true })).answer, /120 件/);
  });

  await t.test('运行期间内容变化：停止并标为失效', async () => {
    release = [];
    model.reset(held);
    await h.call('owner', h.as + '/agent/evaluate', 'POST', {});
    await until(() => release.length === 1);
    // An editor changes a document while the first test is still running.
    await h.call('owner', h.as + '/docs', 'POST', { name: '新资料', text: '新增的一份资料。', category: '人事', access: 'all' });
    letGo();
    await until(() => release.length === 1);
    letGo();
    const stale = await until(async () => { const v = await view(); return v.state !== 'running' ? v : null; });
    assert.deepEqual([stale.state, stale.completed, stale.current], ['stale', 1, false]);
    assert.match(stale.error, /内容发生变化/);
  });

  await t.test('服务重启：运行中的任务标为中断，可以重新运行', async () => {
    release = [];
    model.reset(held);
    await h.call('owner', h.as + '/agent/evaluate', 'POST', {});
    await until(() => release.length === 1);
    await h.restart([]);
    letGo();
    const interrupted = await view();
    assert.deepEqual([interrupted.state, interrupted.current], ['interrupted', false]);
    assert.match((await h.call('owner', h.as + '/acceptance')).reason, /.+/);
    model.reset(factoryAnswer);
    const done = await h.evaluate();
    assert.deepEqual([done.state, done.passed, done.total], ['done', 3, 3]);
  });
});
