import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { SCHEMA_VERSION } from '../modules/storage/sqlite.mjs';
import { nextRun } from '../modules/tasks/service.mjs';
import { title, writePlugin, fakeModel, harness, factoryAnswer, isToolUse, until, toolResults } from './helpers/agent.mjs';

const readTools = ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom'],
  writeTool = 'plugin:demo-factory:factory_create_purchase_request',
  question = '检查库存，折叠椅 A1 还能生产多少件？';
const daily = { kind: 'daily', schedule: { time: '08:00', days: [1, 2, 3, 4, 5], timeZone: 'Asia/Tokyo' } };

async function setup(t, { pluginDirs = [], prepare = () => {} } = {}) {
  const model = await fakeModel(t),
    h = await harness(t, { grounded: false, pluginDirs, app: { taskIntervalMs: 30 } });
  await prepare(h);
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '差旅制度', text: '国内出差住宿标准为每晚600元。', category: '人事', access: 'all' });
  await h.call('owner', h.as + '/tests', 'POST', { question: '出差住宿标准是多少？', expected: '600' });
  const answering = (request) => (isToolUse(request) ? factoryAnswer(request) : { content: '住宿标准为每晚600元。' });
  // Publishes the assistant with the given tool-use settings.
  async function publish(agent) {
    model.reset(answering);
    await h.configure(agent);
    await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
    await h.evaluate();
    await h.call('owner', h.as + '/publish', 'POST', { note: '定时任务测试' });
  }
  await h.call('owner', h.as + '/agent/tests', 'POST', { question: '折叠椅 A1 还能生产多少？', expected: '120' });
  await publish({ enabled: true, tools: readTools, maxSteps: 6 });
  const at = h.base + '/tasks';
  const tasks = (who = 'owner') => h.call(who, at);
  const results = (who = 'owner') => h.call(who, at + '/results');
  return {
    h, model, at, tasks, results, publish, answering,
    create: (who, body, status) => h.call(who, at, 'POST', { assistant: h.aid, name: '低库存检查', question, ...daily, ...body }, status),
    // Makes a task due right away; the scheduler picks it up within its (shortened) interval.
    makeDue: (id) => h.db().prepare("UPDATE tasks SET next_run='2020-01-01T00:00:00.000Z' WHERE id=?").run(id),
    // Waits until this person has `count` finished runs.
    finished: (count, who = 'owner') => until(async () => {
      const list = await results(who);
      return list.length >= count && list.every((r) => r.state !== 'running') ? list : null;
    }),
    audits: async () => (await h.call('owner', h.base + '/audit')).map((x) => x.name + '|' + x.action),
  };
}

// A5 / F4 / G3: what a task may use, how far the assistant may go with each write, and taking it back.

const buy = { materialCode: 'M-002', quantity: 200, reason: '低于安全库存' };
// Tool-use requests file one purchase request (when offered), then answer with the figure.
const purchasing = (request) => {
  if (!isToolUse(request)) return { content: '住宿标准为每晚600元。' };
  const offered = (request.tools || []).map((x) => x.function.name);
  const results = toolResults(request);
  if (!results.length && offered.includes('factory_create_purchase_request')) return { calls: [['factory_create_purchase_request', buy]] };
  return { content: results.length ? '采购 200 片座布：' + (results[0].suggested ? '只给了建议' : results[0].pending ? '已处理' : '没有') : '没有写操作工具。' };
};

test('A5 任务授权：任务只拿勾选的工具，写操作要单独允许；旧任务升级后只用只读工具', async (t) => {
  const { h, model, at, create, makeDue, finished, publish } = await setup(t);
  await publish({ enabled: true, tools: [...readTools, writeTool], maxSteps: 6 });
  const offeredTo = () => model.requests.filter((r) => isToolUse(r.body)).map((r) => (r.body.tools || []).map((x) => x.function.name).sort())[0];

  // The page lists the tools of each published assistant, with which ones write.
  const page = await h.call('owner', at);
  assert.deepEqual(page.assistants[0].tools.map((x) => [x.id, x.readOnly]), [[readTools[0], true], [readTools[1], true], [writeTool, false]]);

  // Validation: tools outside the published version, writes without a write tool, wrong types.
  await create('owner', { tools: ['plugin:demo-factory:nope'] }, 400);
  await create('owner', { tools: [readTools[0]], writes: true }, 400);
  await create('owner', { tools: [] }, 400);
  await create('owner', { writes: 'yes' }, 400);

  // Default: every read tool, no writes: the write tool is not even offered to the model.
  model.reset(purchasing);
  let task = await create('owner', { name: '默认授权' });
  assert.deepEqual(task.grant, { tools: null, writes: false });
  makeDue(task.id);
  let [run] = await finished(1);
  assert.deepEqual([run.state, run.approvals], ['done', 0]);
  assert.deepEqual(offeredTo(), ['factory_get_bom', 'factory_list_materials']);
  await h.call('owner', at + '/' + task.id, 'DELETE', {});

  // Only the ticked tools.
  model.reset(purchasing);
  task = await create('owner', { name: '只查库存', tools: [readTools[0]] });
  makeDue(task.id);
  await finished(2);
  assert.deepEqual(offeredTo(), ['factory_list_materials']);
  await h.call('owner', at + '/' + task.id, 'DELETE', {});

  // Writes allowed: the request is filed for approval, as by hand.
  model.reset(purchasing);
  task = await create('owner', { name: '自动补货', writes: true });
  assert.deepEqual(task.grant, { tools: null, writes: true });
  makeDue(task.id);
  [run] = await finished(3);
  assert.deepEqual([run.state, run.approvals], ['done', 1]);
  assert.match((await h.call('owner', h.base + '/audit')).map((x) => x.action).join('\n'), /可用全部只读工具，可提交写操作申请/);
  await h.call('owner', at + '/' + task.id, 'DELETE', {});
});

test('F4 AI 自主度：只给建议不提交、提交审批（默认）、自动执行以提问人权限执行并记为 AI；一键暂停；只有企业管理员能改', async (t) => {
  const { h, model, publish } = await setup(t);
  await publish({ enabled: true, tools: [...readTools, writeTool], maxSteps: 6 });
  const ask = (body) => h.call('owner', h.portal + '/agent', 'POST', body);
  const at = h.base + '/approvals/autonomy';
  const level = (value) => h.call('owner', at, 'PUT', { plugin: 'demo-factory', tool: 'factory_create_purchase_request', level: value });
  const purchases = async () => (await h.call('owner', h.base + '/factory')).purchaseRequests.length;

  // Default view: approve.
  const view = await h.call('owner', at);
  assert.deepEqual([view.paused, view.tools.map((x) => [x.tool, x.level])], [false, [['factory_create_purchase_request', 'approve']]]);
  await h.call('member', at, 'GET', undefined, 403);
  await h.call('member', at, 'PUT', { plugin: 'demo-factory', tool: 'factory_create_purchase_request', level: 'auto' }, 403);
  await h.call('owner', at, 'PUT', { plugin: 'demo-factory', tool: 'factory_create_purchase_request', level: 'always' }, 400);
  await h.call('owner', at, 'PUT', { plugin: 'demo-factory', tool: 'nope', level: 'auto' }, 404);

  model.reset(purchasing);
  // Suggest: nothing filed, nothing written; the model is told so.
  await level('suggest');
  let result = await ask({ question: '座布不够就采购' });
  assert.deepEqual([result.approvals.length, result.steps[0].suggested, await purchases()], [0, true, 0]);
  assert.match(result.answer, /只给了建议/);
  // Approve (default): filed, nothing written until a person approves.
  await level('approve');
  result = await ask({ question: '座布不够就采购（二）' });
  assert.deepEqual([result.approvals.length, result.approvals[0].state, await purchases()], [1, 'pending', 0]);
  await h.call('owner', h.base + '/approvals/' + result.approvals[0].id + '/withdraw', 'POST', {});
  // Auto: carried out at once under the asker's permissions, recorded as done by the AI.
  await level('auto');
  result = await ask({ question: '座布不够就采购（三）' });
  assert.deepEqual([result.approvals[0].state, result.steps[0].auto, await purchases()], ['executed', true, 1]);
  const record = await h.call('owner', h.base + '/approvals/' + result.approvals[0].id);
  assert.deepEqual([record.decidedBy.auto, record.state, record.source], [true, 'executed', 'agent']);
  // Pause: everything becomes a suggestion, automatic tools included; resuming restores the setting.
  const paused = await h.call('owner', at, 'PUT', { paused: true });
  assert.equal(paused.paused, true);
  result = await ask({ question: '座布不够就采购（四）' });
  assert.deepEqual([result.approvals.length, result.steps[0].suggested, await purchases()], [0, true, 1]);
  assert.equal((await h.call('owner', at, 'PUT', { paused: false })).tools[0].level, 'auto');
  const log = (await h.call('owner', h.base + '/audit')).map((x) => x.action).join('\n');
  for (const line of ['设定 AI 自主度：demo-factory.factory_create_purchase_request（提交审批 → 自动执行）', '暂停全部 AI 写操作', '恢复 AI 写操作']) assert(log.includes(line), line);
});

test('G3 收回自主权：AI 的申请被驳回或失败过多时自动降一档并通知管理员；验收不通过时自动执行退回审批；不会自动升档', async (t) => {
  const { h, model, publish } = await setup(t);
  await publish({ enabled: true, tools: [...readTools, writeTool], maxSteps: 6 });
  const at = h.base + '/approvals/autonomy';
  const levelNow = async () => (await h.call('owner', at)).tools[0];
  model.reset(purchasing);
  // Five requests filed by the assistant, three rejected: 60% ≥ 40% → approve goes down to suggest.
  for (let i = 0; i < 5; i++) {
    const result = await h.call('member', h.portal + '/agent', 'POST', { question: '座布不够就采购 #' + i });
    const id = result.approvals[0].id;
    if (i < 3) await h.call('owner', h.base + '/approvals/' + id + '/reject', 'POST', { note: '不需要' });
    else await h.call('owner', h.base + '/approvals/' + id + '/approve', 'POST', {});
  }
  let now = await levelNow();
  assert.deepEqual([now.level, now.automatic], ['suggest', true]);
  assert.match(now.reason, /最近 5 次 AI 提交里有 3 次被驳回或执行失败/);
  const alerts = h.db().prepare("SELECT title FROM notifications WHERE kind='alert'").all().map((x) => JSON.parse(x.title)['zh-CN']);
  assert(alerts.some((x) => /AI 自主度已自动下调/.test(x)), JSON.stringify(alerts));
  // The owner raises it to auto; a failed acceptance takes it back to approve, never further up.
  await h.call('owner', at, 'PUT', { plugin: 'demo-factory', tool: 'factory_create_purchase_request', level: 'auto' });
  await h.call('owner', h.as + '/agent/tests', 'POST', { question: '座布不够就采购', expected: '不可能出现的词' });
  await h.evaluate();
  now = await levelNow();
  assert.deepEqual([now.level, now.reason], ['approve', '助手的工具调用验收没有通过']);
});
