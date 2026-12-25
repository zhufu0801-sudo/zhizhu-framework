import test from 'node:test';
import assert from 'node:assert/strict';
import { agentConfig } from '../modules/agent/config.mjs';
import { fakeModel, toolResults, harness, factoryAnswer, isToolUse } from './helpers/agent.mjs';

const tools = ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom', 'plugin:demo-factory:factory_create_purchase_request'];
const question = '剩余物料还能生产多少件折叠椅 A1？';

async function setup(t) {
  const model = await fakeModel(t),
    h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '差旅制度', text: '国内出差住宿标准为每晚600元。', category: '人事', access: 'all' });
  await h.call('owner', h.as + '/tests', 'POST', { question: '出差住宿标准是多少？', expected: '600' });
  const run = (body, status) => h.call('owner', h.as + '/agent/run', 'POST', { draft: true, ...body }, status);
  // The smallest ceiling stops the task before anything is sent, and reports what the first request would need.
  await h.configure({ enabled: true, tools, maxSteps: 8, tokenLimit: 5000 });
  model.reset(factoryAnswer);
  const probe = await run({ question });
  assert.equal(probe.paused, true);
  await run({ stop: probe.pause.id });
  // A ceiling that lets the first request through and is reached once tool results are added.
  const tight = probe.pause.next + 60;
  return { model, h, run, tight, first: probe.pause.next };
}

test('单次任务用量上限的设置', () => {
  assert.deepEqual(agentConfig({ tokenLimit: 0 }), { enabled: false, tools: [], maxSteps: 6 });
  assert.equal(agentConfig({ tokenLimit: 5000 }).tokenLimit, 5000);
  for (const bad of [4999, 10000001, -1, 1.5, '5000']) assert.throws(() => agentConfig({ tokenLimit: bad }), (e) => e.status === 400, String(bad));
});

test('用量超过上限时暂停，本人确认后继续', async (t) => {
  const { model, h, run, tight, first } = await setup(t);

  await t.test('开始前就超过上限：不请求模型，也不留下记录；放弃后不能再继续', async () => {
    await h.configure({ enabled: true, tools, maxSteps: 8, tokenLimit: 5000 });
    model.reset(factoryAnswer);
    const stopped = await run({ question });
    assert.deepEqual([stopped.paused, stopped.answer, stopped.steps.length, stopped.tokens, stopped.generationUsed, stopped.historyStored], [true, '', 0, 0, false, false]);
    assert.deepEqual([stopped.pause.used, stopped.pause.next, stopped.pause.limit, stopped.pause.confirmationsLeft, stopped.pause.minutes], [0, first, 5000, 3, 30]);
    assert(first > 5000);
    assert.equal(model.requests.length, 0);
    assert.equal(h.db().prepare('SELECT COUNT(*) n FROM agent_runs').get().n, 0);
    // What is kept while waiting is sealed.
    const kept = h.db().prepare('SELECT state FROM agent_pauses').all();
    assert.equal(kept.length, 1);
    assert(!kept[0].state.includes('折叠椅') && !kept[0].state.includes('question'));
    assert.deepEqual(await run({ stop: stopped.pause.id }), { stopped: true });
    assert.match((await run({ resume: stopped.pause.id }, 404)).error, /没有可以继续的任务/);
  });

  let paused;
  await t.test('中途超过上限：已查到的结果保留，停下来等确认', async () => {
    await h.configure({ enabled: true, tools, maxSteps: 8, tokenLimit: tight });
    model.reset(factoryAnswer);
    paused = await run({ question });
    assert.deepEqual([paused.paused, paused.steps.map((s) => s.ok), paused.tokens, paused.pause.used, paused.pause.limit, paused.generationUsed], [true, [true, true], 15, 15, tight, true]);
    assert(paused.pause.used + paused.pause.next > tight);
    assert.equal(model.requests.length, 1);
    // Only the person who was asked can go on, and only where the task was started.
    await h.call('member', h.portal + '/agent', 'POST', { resume: paused.pause.id }, 404);
    await h.call('owner', h.portal + '/agent', 'POST', { resume: paused.pause.id }, 404);
  });

  await t.test('确认继续：接着做完，用量按整个任务累计，确认写入审计记录；只能继续一次', async () => {
    // The first refusal above used the saved state up: asking again starts over.
    model.reset(factoryAnswer);
    paused = await run({ question });
    model.reset(factoryAnswer);
    const done = await run({ resume: paused.pause.id });
    assert.equal(done.answer, '按现有库存，折叠椅 A1 最多还能生产 120 件，最先用完的物料是座布。');
    assert.deepEqual([done.paused, done.tokens, done.totalTokens, done.continues, done.steps.length, model.requests.length], [undefined, 15, 30, 1, 2, 1]);
    // The model was sent the tool results gathered before the pause.
    assert.equal(toolResults(model.requests[0].body).length, 2);
    assert.deepEqual({ ...h.db().prepare('SELECT tokens,question FROM agent_runs ORDER BY rowid DESC LIMIT 1').get() }, { tokens: 30, question });
    assert(h.db().prepare('SELECT action FROM audits WHERE tenant=?').all(h.tenant).some((x) => x.action === '确认继续超出用量上限的工具调用任务（已用 15 tokens，第 1 次确认）'));
    await run({ resume: paused.pause.id }, 404);
    assert.equal(h.db().prepare('SELECT COUNT(*) n FROM agent_pauses').get().n, 0);
  });

  await t.test('等待期间服务重启仍可继续；超时或助手变化后作废', async () => {
    model.reset(factoryAnswer);
    let waiting = await run({ question });
    await h.restart([]);
    model.reset(factoryAnswer);
    assert.match((await run({ resume: waiting.pause.id })).answer, /120 件/);
    model.reset(factoryAnswer);
    waiting = await run({ question });
    h.db().prepare('UPDATE agent_pauses SET expires=?').run(new Date(Date.now() - 1000).toISOString());
    assert.match((await run({ resume: waiting.pause.id }, 409)).error, /超过 30 分钟/);
    model.reset(factoryAnswer);
    waiting = await run({ question });
    await h.configure({ enabled: true, tools, maxSteps: 7, tokenLimit: tight });
    assert.match((await run({ resume: waiting.pause.id }, 409)).error, /发生了变化/);
  });

  await t.test('确认三次后仍超出：任务停止', async () => {
    // A model that keeps looking things up and never concludes.
    const endless = () => ({ calls: [['factory_list_materials', {}]] });
    model.reset(endless);
    let state = await run({ question });
    const left = [state.pause.confirmationsLeft];
    for (let i = 0; i < 3; i++) {
      model.reset(endless);
      state = await run({ resume: state.pause.id }, i < 2 ? 200 : 409);
      if (state.paused) left.push(state.pause.confirmationsLeft);
    }
    assert.deepEqual(left, [3, 2, 1]);
    assert.match(state.error, /已经确认继续 3 次/);
    assert.equal(h.db().prepare('SELECT COUNT(*) n FROM agent_pauses').get().n, 0);
  });

  await t.test('验收运行没有人可问：按已确认继续，并记下超出过上限', async () => {
    await h.call('owner', h.as + '/agent/tests', 'POST', { question, expected: '120|座布' });
    model.reset((request) => (isToolUse(request) ? factoryAnswer(request) : { content: '住宿标准为每晚600元。' }));
    const report = await h.evaluate();
    assert.deepEqual([report.passed, report.results[0].overLimit], [1, 1]);
  });

  await t.test('员工入口：暂停前提出的写操作申请，在确认并答完之后才进入收件箱', async () => {
    await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
    await h.call('owner', h.as + '/publish', 'POST', { note: '带用量上限' });
    const asking = (request) => {
      if (!isToolUse(request)) return { content: '住宿标准为每晚600元。' };
      return toolResults(request).length ? { content: '已提交采购申请，尚未执行。' } : { calls: [['factory_list_materials', {}], ['factory_create_purchase_request', { materialCode: 'M-002', quantity: 200 }]] };
    };
    model.reset(asking);
    const waiting = await h.call('member', h.portal + '/agent', 'POST', { question: '座布不够了，帮我申请采购 200 片' });
    assert.deepEqual([waiting.paused, waiting.steps.map((s) => !!s.pending), waiting.approvals], [true, [false, true], []]);
    assert.equal((await h.call('owner', h.base + '/approvals')).items.length, 0);
    // A draft pause cannot be continued from the portal and the other way round.
    await h.call('member', h.as + '/agent/run', 'POST', { resume: waiting.pause.id, draft: true }, 403);
    model.reset(asking);
    const done = await h.call('member', h.portal + '/agent', 'POST', { resume: waiting.pause.id });
    assert.deepEqual([done.answer, done.approvals.length, done.steps[1].approval === done.approvals[0].id], ['已提交采购申请，尚未执行。', 1, true]);
    const [filed] = (await h.call('owner', h.base + '/approvals')).items;
    assert.deepEqual([filed.requester.name, filed.arguments, filed.question], ['member', { materialCode: 'M-002', quantity: 200 }, '座布不够了，帮我申请采购 200 片']);
    // Declining from the portal.
    model.reset(asking);
    const again = await h.call('member', h.portal + '/agent', 'POST', { question: '再申请 100 片座布' });
    assert.deepEqual(await h.call('member', h.portal + '/agent', 'POST', { stop: again.pause.id }), { stopped: true });
    await h.call('member', h.portal + '/agent', 'POST', { resume: again.pause.id }, 404);
  });
});
