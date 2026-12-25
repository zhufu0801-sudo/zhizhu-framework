// 8: C4 the trace of each data answer; E7 an AI step's contract in a flow; G5 an answer kept as a flow draft.
// Fictional data; the model is a scripted local server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeModel, factoryAnswer, isToolUse, until } from './helpers/agent.mjs';
import { contractOf, judgeContract } from '../modules/flows/service.mjs';

test('AI 步骤的交付要求：格式、必有的词、必须调用的工具、预算、数字核实；不合格写明原因', () => {
  const c = contractOf({ format: 'number', words: '钢管、根', mustCall: ['factory_list_materials'], maxTools: 2, onFail: 'human' }).contract;
  assert.deepEqual(c, { format: 'number', words: ['钢管', '根'], mustCall: ['factory_list_materials'], maxTools: 2, onFail: 'human' });
  const ok = judgeContract(c, { answer: '钢管还能做 1,200 根。', steps: [{ tool: 'plugin:demo-factory:factory_list_materials', ok: true }], check: { missing: [] } });
  assert.deepEqual(ok, { reasons: [], value: '1200' });
  const bad = judgeContract(c, { answer: '大概够用。', steps: [{ tool: 'a', ok: true }, { tool: 'b', ok: true }, { tool: 'c', ok: false }], check: { missing: ['9999'] } });
  assert.deepEqual(bad.reasons, ['调用了 3 次工具，超过上限 2 次', '没有调用必须用的工具：factory_list_materials', '回答里没有“钢管”', '回答里没有“根”', '有数字没能核实：9999', '要求交付一个数字，回答里没有']);
  const choice = contractOf({ format: 'choice', options: '加急|正常' }).contract;
  assert.equal(judgeContract(choice, { answer: '建议走加急。', steps: [] }).value, '加急');
  assert.match(judgeContract(choice, { answer: '加急或正常都行', steps: [] }).reasons[0], /多个选项/);
  assert.throws(() => contractOf({ format: 'choice', options: ['只有一个'] }), /至少要写两个选项/);
  assert.throws(() => contractOf({ maxTools: 99 }), /1–20/);
  assert.deepEqual(contractOf(undefined), {});
});

async function factory(t) {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.as + '/docs', 'POST', { name: '说明（架空）', text: '折叠椅 A1 由钢管和螺丝组成。', category: '生产', access: 'all' });
  await h.call('owner', h.as + '/tests', 'POST', { question: '折叠椅', expected: '钢管' });
  await h.call('owner', h.as + '/agent/tests', 'POST', { question: '折叠椅 A1 还能生产多少？', expected: '120' });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom'], maxSteps: 4 });
  model.reset((request) => (isToolUse(request) ? factoryAnswer(request) : { content: '折叠椅 A1 由钢管和螺丝组成。[1]' }));
  await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
  await h.evaluate();
  await until(async () => (await h.call('owner', h.as + '/acceptance')).ready);
  await h.call('owner', h.as + '/publish', 'POST', { note: '追踪测试' });
  return { h, model };
}

test('调用追踪：每次查数据的回答的工具、参数、结果、耗时；只看有问题的；成员看不到；存成流程草稿', async (t) => {
  const { h, model } = await factory(t);
  // One answer with a failing call (a tool that does not exist) and one clean answer.
  model.reset((request, turn) => (turn === 1 ? { calls: [['no_such_tool', {}], ['factory_list_materials', {}]] } : { content: '查到了物料清单。' }));
  await h.call('owner', h.as + '/agent/run', 'POST', { question: '物料有哪些？' });
  model.reset((request) => factoryAnswer(request));
  const good = await h.call('owner', h.as + '/agent/run', 'POST', { question: '折叠椅 A1 还能生产多少？' });
  const list = await h.call('owner', h.base + '/ai-traces?days=7');
  assert.equal(list.summary.runs >= 2, true);
  const bad = list.items.find((x) => x.question === '物料有哪些？');
  assert.deepEqual([bad.problems, bad.tools.map((s) => s.ok)], [['tool_failed'], [false, true]]);
  assert.deepEqual((await h.call('owner', h.base + '/ai-traces?days=7&only=problems')).items.map((x) => x.question), ['物料有哪些？']);
  const detail = await h.call('owner', h.base + '/ai-traces/' + good.id);
  assert.deepEqual(detail.steps.map((s) => [s.tool, s.ok]), [['plugin:demo-factory:factory_list_materials', true], ['plugin:demo-factory:factory_get_bom', true]]);
  assert.equal(detail.asker, 'owner');
  await h.call('member', h.base + '/ai-traces?days=7', 'GET', undefined, 403);
  await h.call('owner', h.base + '/ai-traces/nope', 'GET', undefined, 404);
  // G5: kept as a flow, switched off, its AI step requiring the tools the answer used.
  const flow = await h.call('owner', h.base + '/flows/from-run', 'POST', { run: good.id });
  assert.equal(flow.enabled, false);
  assert.deepEqual(flow.steps[0].contract.mustCall, ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom']);
  await h.call('member', h.base + '/flows/from-run', 'POST', { run: good.id }, 403);
  const plain = (await h.call('owner', h.base + '/ai-traces?days=7')).items.find((x) => !x.tools.some((s) => s.ok));
  if (plain) await h.call('owner', h.base + '/flows/from-run', 'POST', { run: plain.id }, 409);
});

test('流程里的 AI 步骤按交付要求验收：合格时只把数字交给后面的步骤；不合格时停下并通知人', async (t) => {
  const { h, model } = await factory(t);
  model.reset((request) => factoryAnswer(request));
  const make = (contract) => h.call('owner', h.base + '/flows', 'POST', { name: '产能检查（架空）', trigger: { type: 'manual' }, steps: [{ type: 'ask', assistant: h.aid, question: '折叠椅 A1 还能生产多少？', contract }, { type: 'notify', to: 'owner', title: '产能：{answer}' }] });
  const runOf = async (flow) => { await h.call('owner', h.base + '/flows/' + flow.id + '/run', 'POST', {}); return until(async () => { const v = await h.call('owner', h.base + '/flows/' + flow.id); const r = v.runs[0]; return r && ['done', 'failed', 'stopped'].includes(r.state) ? r : null; }); };
  const good = await runOf(await make({ format: 'number', words: '折叠椅', mustCall: ['factory_get_bom'], maxTools: 4 }));
  assert.equal(good.state, 'done');
  assert((await h.call('owner', h.base + '/notifications')).items.some((n) => JSON.stringify(n.title).includes('产能：120"')));
  const bad = await runOf(await make({ format: 'choice', options: '够|不够', onFail: 'human' }));
  assert.equal(bad.state, 'failed');
  assert.match(JSON.stringify(bad.log), /AI 的结果没通过交付要求：回答不是给定的选项之一（够 \/ 不够）（已交给人处理）/);
  assert((await h.call('owner', h.base + '/notifications')).items.some((n) => /没通过/.test(JSON.stringify(n.title))));
  await h.call('owner', h.base + '/flows', 'POST', { name: 'x', trigger: { type: 'manual' }, steps: [{ type: 'ask', assistant: h.aid, question: 'q', contract: { maxTools: 0.5 } }] }, 400);
});
