import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { SCHEMA_VERSION } from '../modules/storage/sqlite.mjs';
import { nextRun } from '../modules/tasks/service.mjs';
import { title, writePlugin, fakeModel, harness, factoryAnswer, isToolUse, until } from './helpers/agent.mjs';

const readTools = ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom'],
  writeTool = 'plugin:demo-factory:factory_create_purchase_request',
  question = '检查库存，折叠椅 A1 还能生产多少件？';
const daily = { kind: 'daily', schedule: { time: '08:00', days: [1, 2, 3, 4, 5], timeZone: 'Asia/Tokyo' } };

test('下次运行时间：按任务所在时区计算，跳过没选的日子', () => {
  const at = (iso) => Date.parse(iso);
  const tokyo = { time: '08:00', days: [1, 2, 3, 4, 5, 6, 7], timeZone: 'Asia/Tokyo' };
  // 2026-12-01 is a Tuesday. 08:00 in Tokyo is 23:00 UTC of the day before.
  assert.equal(nextRun('daily', tokyo, at('2026-12-01T00:00:00Z')), '2026-12-01T23:00:00.000Z');
  assert.equal(nextRun('daily', tokyo, at('2026-11-30T22:59:00Z')), '2026-11-30T23:00:00.000Z');
  assert.equal(nextRun('daily', tokyo, at('2026-11-30T23:00:00Z')), '2026-12-01T23:00:00.000Z');
  // Weekdays only: from Friday evening the next run is Monday morning.
  assert.equal(nextRun('daily', { ...tokyo, days: [1, 2, 3, 4, 5] }, at('2026-12-04T12:00:00Z')), '2026-12-06T23:00:00.000Z');
  assert.equal(nextRun('daily', { ...tokyo, days: [7] }, at('2026-12-01T00:00:00Z')), '2026-12-05T23:00:00.000Z');
  // A zone with summer time: the same wall-clock time on both sides of the change (2026-03-29 in Berlin).
  const berlin = { time: '09:30', days: [1, 2, 3, 4, 5, 6, 7], timeZone: 'Europe/Berlin' };
  assert.equal(nextRun('daily', berlin, at('2026-03-27T12:00:00Z')), '2026-03-28T08:30:00.000Z');
  assert.equal(nextRun('daily', berlin, at('2026-03-28T12:00:00Z')), '2026-03-29T07:30:00.000Z');
  assert.equal(nextRun('interval', { hours: 6 }, at('2026-12-01T00:00:00Z')), '2026-12-01T06:00:00.000Z');
  assert.equal(nextRun('event', { event: 'plugin:x:y', minGapMinutes: 60 }), null);
});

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

test('定时任务：到点自动提问，以本人身份运行，结果只留给本人', async (t) => {
  const { h, model, at, tasks, results, create, makeDue, finished, audits } = await setup(t);
  let task;

  await t.test('创建：校验内容，算出下次运行时间；默认只有管理员和编辑者能用', async () => {
    const before = await tasks();
    assert.deepEqual([before.canCreate, before.settings, before.tasks, before.unseen, before.assistants.map((a) => a.id), before.all], [true, { memberTasks: false }, [], 0, [h.aid], []]);
    task = await create('owner');
    assert.deepEqual([task.name, task.kind, task.schedule, task.state, task.assistant.name, task.failures], ['低库存检查', 'daily', daily.schedule, 'active', '工厂助手', 0]);
    assert.equal(task.nextRun, nextRun('daily', daily.schedule, Date.parse(task.created)));
    assert((await audits()).includes('owner|创建定时任务：低库存检查（助手 工厂助手，每天 08:00（周 1、2、3、4、5）；可用全部只读工具，不能提交写操作申请）'));
    for (const bad of [{ name: '' }, { question: '' }, { question: 'x'.repeat(2001) }, { assistant: 'missing' }, { kind: 'weekly' }, { schedule: null },
      { schedule: { time: '8:00', days: [1], timeZone: 'Asia/Tokyo' } }, { schedule: { time: '08:00', days: [], timeZone: 'Asia/Tokyo' } }, { schedule: { time: '08:00', days: [1, 1], timeZone: 'Asia/Tokyo' } },
      { schedule: { time: '08:00', days: [8], timeZone: 'Asia/Tokyo' } }, { schedule: { time: '08:00', days: [1], timeZone: 'Mars/Olympus' } },
      { kind: 'interval', schedule: { hours: 0 } }, { kind: 'interval', schedule: { hours: 169 } }, { kind: 'interval', schedule: { hours: 1.5 } },
      { kind: 'event', schedule: { event: 'plugin:demo-factory:unknown', minGapMinutes: 60 } }])
      await create('owner', bad, bad.assistant ? 409 : 400);
    // Ordinary members are not allowed until the company says so; maintenance staff never.
    assert.equal((await create('member', {}, 403)).error, '企业没有允许普通成员使用定时任务');
    assert.equal((await tasks('member')).canCreate, false);
  });

  await t.test('到点：自动运行，回答进入本人的结果列表，标为未读', async () => {
    makeDue(task.id);
    const [result] = await finished(1);
    assert.deepEqual([result.task, result.name, result.cause, result.state, result.error, result.seen, result.approvals], [task.id, '低库存检查', 'schedule', 'done', '', false, 0]);
    assert.match(result.answer, /最多还能生产 120 件/);
    assert.deepEqual(result.steps.map((step) => [step.tool, step.ok, typeof step.title['zh-CN']]), [[readTools[0], true, 'string'], [readTools[1], true, 'string']]);
    const now = (await tasks()).tasks[0];
    assert.deepEqual([now.failures, now.state, (await tasks()).unseen], [0, 'active', 1]);
    // The next time was set before the run: it is in the future again, so the task does not run in a loop.
    assert.equal(Date.parse(now.nextRun) > Date.now(), true);
    assert.equal(now.lastRun !== null, true);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal((await results()).length, 1);
    // It went through the same runtime as a question asked by hand: traced, with its own kind.
    const trace = h.db().prepare("SELECT kind,status,user FROM request_traces WHERE kind='agent-scheduled'").all();
    assert.deepEqual(trace.map((x) => [x.kind, x.status]), [['agent-scheduled', 200]]);
    assert.deepEqual(await h.call('owner', at + '/results/seen', 'POST', {}), { unseen: 0 });
    assert.deepEqual([(await results())[0].seen, (await tasks()).unseen], [true, 0]);
  });

  await t.test('结果只属于任务的所有人：别人看不到，管理员也看不到别人的结果', async () => {
    await h.call('owner', at + '/settings', 'PUT', { memberTasks: true });
    assert((await audits()).includes('owner|允许普通成员使用定时任务'));
    const mine = await create('member', { name: '我的检查', kind: 'interval', schedule: { hours: 24 } });
    makeDue(mine.id);
    const [result] = await finished(1, 'member');
    assert.match(result.answer, /120/);
    assert.deepEqual((await results()).map((r) => r.name), ['低库存检查']);
    assert.deepEqual((await results('member')).map((r) => r.name), ['我的检查']);
    // The administrator sees that the task exists, and can stop it, but cannot edit or run it.
    const all = (await tasks()).all;
    assert.deepEqual(all.map((x) => [x.name, x.owner.name]), [['低库存检查', 'owner'], ['我的检查', 'member']]);
    assert.equal((await tasks('member')).all, undefined);
    await h.call('owner', at + '/' + mine.id, 'PUT', { revision: mine.revision, name: 'x', question: 'y', assistant: h.aid, ...daily }, 404);
    await h.call('owner', at + '/' + mine.id + '/run', 'POST', {}, 404);
    const paused = await h.call('owner', at + '/' + mine.id + '/pause', 'POST', {});
    assert.deepEqual([paused.state, paused.reason, paused.nextRun], ['paused', '已由企业管理员暂停', null]);
    assert((await audits()).includes('owner|暂停定时任务：我的检查（所有人 member）'));
    await h.call('member', at + '/' + task.id, 'GET', undefined, 404);
    await h.call('member', at + '/' + task.id + '/pause', 'POST', {}, 404);
    await h.call('member', at + '/' + task.id, 'DELETE', {}, 404);
    assert.equal((await h.call('member', at + '/' + mine.id + '/resume', 'POST', {})).state, 'active');
  });

  await t.test('修改、暂停、恢复、手动运行、删除', async () => {
    const edited = await h.call('owner', at + '/' + task.id, 'PUT', { revision: task.revision, name: '每 6 小时检查', question, assistant: h.aid, kind: 'interval', schedule: { hours: 6 } });
    assert.deepEqual([edited.name, edited.kind, edited.schedule, edited.revision], ['每 6 小时检查', 'interval', { hours: 6 }, task.revision + 1]);
    await h.call('owner', at + '/' + task.id, 'PUT', { revision: task.revision, name: 'x', question, assistant: h.aid, ...daily }, 409);
    const paused = await h.call('owner', at + '/' + task.id + '/pause', 'POST', {});
    assert.deepEqual([paused.state, paused.nextRun, paused.reason], ['paused', null, '']);
    // A paused task is not picked up even if a time is forced on it.
    makeDue(task.id);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal((await results()).length, 1);
    const resumed = await h.call('owner', at + '/' + task.id + '/resume', 'POST', {});
    assert.deepEqual([resumed.state, Date.parse(resumed.nextRun) > Date.now()], ['active', true]);
    assert.deepEqual(await h.call('owner', at + '/' + task.id + '/run', 'POST', {}), { queued: true });
    const list = await finished(2);
    assert.deepEqual(list.map((r) => [r.name, r.cause, r.state]), [['每 6 小时检查', 'manual', 'done'], ['低库存检查', 'schedule', 'done']]);
    await h.call('owner', at + '/' + task.id, 'DELETE', {});
    // Results stay with their owner after the task is gone.
    assert.deepEqual([(await tasks()).tasks.length, (await results()).length], [0, 2]);
    assert((await audits()).includes('owner|删除定时任务：每 6 小时检查'));
  });

  await t.test('数量上限：每人最多 5 个', async () => {
    for (let i = 0; i < 5; i++) await create('owner', { name: '任务 ' + i, kind: 'interval', schedule: { hours: 24 } });
    assert.equal((await create('owner', {}, 409)).error, '每人最多 5 个定时任务');
    for (const item of (await tasks()).tasks) await h.call('owner', at + '/' + item.id, 'DELETE', {});
  });

  await t.test('所有人离开企业或改为实施维护：任务自动暂停，不再运行', async () => {
    const memberId = (await h.call('owner', h.base + '/members')).find((x) => x.name === 'member').id,
      [mine] = (await tasks('member')).tasks;
    await h.call('owner', h.base + '/members/' + memberId, 'PUT', { role: 'implementer' });
    const row = h.db().prepare('SELECT state,reason,next_run FROM tasks WHERE id=?').get(mine.id);
    assert.deepEqual([row.state, row.reason, row.next_run], ['paused', '所有人已改为实施维护，任务已暂停', null]);
    await h.call('member', at, 'GET', undefined, 403);
    await h.call('owner', h.base + '/members/' + memberId, 'PUT', { role: 'member' });
    assert.equal((await tasks('member')).tasks[0].state, 'paused');
    await h.call('member', at + '/' + mine.id + '/resume', 'POST', {});
    await h.call('owner', h.base + '/members/' + memberId, 'DELETE', {});
    assert.equal(h.db().prepare('SELECT state FROM tasks WHERE id=?').get(mine.id).state, 'paused');
    assert.equal((await tasks()).all.find((x) => x.id === mine.id).reason, '所有人已不在本企业，任务已暂停');
    await h.call('owner', at + '/' + mine.id, 'DELETE', {});
  });

  await t.test('企业不再允许普通成员使用后，成员的任务到点也不执行', async () => {
    const invite = await h.call('owner', h.base + '/invites', 'POST', { role: 'member' });
    await h.call('second', '/register', 'POST', { email: 'second@agent.test', password: 'test-password-123', name: 'second', invite: invite.token });
    const mine = await create('second', { name: '成员任务', kind: 'interval', schedule: { hours: 24 } });
    await h.call('owner', at + '/settings', 'PUT', { memberTasks: false });
    const requests = model.requests.length;
    makeDue(mine.id);
    const [result] = await finished(1, 'second');
    assert.deepEqual([result.state, result.error, result.answer], ['failed', '企业没有允许这个角色使用定时任务', undefined]);
    assert.equal(model.requests.length, requests);
    await h.call('second', at + '/' + mine.id + '/run', 'POST', {}, 403);
    await h.call('owner', at + '/' + mine.id, 'DELETE', {});
  });
});

test('定时任务出问题时：连续失败自动暂停，超出用量上限不擅自继续，写操作只提交审批', async (t) => {
  const { h, model, at, tasks, results, create, makeDue, finished, publish, answering } = await setup(t);

  await t.test('连续 3 次失败：自动暂停并写明原因，恢复后重新计数', async () => {
    const task = await create('owner', { kind: 'interval', schedule: { hours: 1 } });
    model.reset((request) => (isToolUse(request) ? { status: 500 } : { content: 'x' }));
    for (let i = 1; i <= 3; i++) {
      makeDue(task.id);
      const list = await finished(i);
      assert.equal(list[0].state, 'failed');
      const now = (await tasks()).tasks[0];
      assert.deepEqual([now.failures, now.state], [i, i < 3 ? 'active' : 'paused']);
    }
    const paused = (await tasks()).tasks[0];
    assert.match(paused.reason, /^连续 3 次没有成功，已自动暂停。最近一次：/);
    assert.equal(paused.nextRun, null);
    model.reset(answering);
    assert.deepEqual([(await h.call('owner', at + '/' + task.id + '/resume', 'POST', {})).failures, (await tasks()).tasks[0].reason], [0, '']);
    makeDue(task.id);
    assert.equal((await finished(4))[0].state, 'done');
    assert.equal((await tasks()).tasks[0].failures, 0);
    await h.call('owner', at + '/' + task.id, 'DELETE', {});
  });

  await t.test('用量上限：没有人确认，任务停止，不留下等待确认的状态', async () => {
    await publish({ enabled: true, tools: readTools, maxSteps: 6, tokenLimit: 5000 });
    const task = await create('owner', { name: '带上限', kind: 'interval', schedule: { hours: 1 } });
    makeDue(task.id);
    const [result] = await finished(5);
    assert.deepEqual([result.name, result.state, result.error, result.answer], ['带上限', 'stopped', '超出单次任务用量上限，没有人确认继续，已停止', undefined]);
    assert.equal(h.db().prepare('SELECT COUNT(*) n FROM agent_pauses').get().n, 0);
    assert.equal((await tasks()).tasks[0].failures, 1);
    await h.call('owner', at + '/' + task.id, 'DELETE', {});
  });

  await t.test('写操作：定时任务里也只是提交申请，进审批收件箱；相同的申请不重复排队', async () => {
    await publish({ enabled: true, tools: [...readTools, writeTool], maxSteps: 6 });
    model.reset((request) => {
      if (!isToolUse(request)) return { content: 'x' };
      return request.messages.some((m) => m.role === 'tool') ? { content: '已提交采购 200 片座布的申请，等待审批，尚未执行。' } : { calls: [['factory_create_purchase_request', { materialCode: 'M-002', quantity: 200, reason: '座布低于安全库存' }]] };
    });
    const task = await create('owner', { name: '自动补货', question: '座布不够就提交采购申请', kind: 'interval', schedule: { hours: 1 }, writes: true });
    makeDue(task.id);
    const [first] = await finished(6);
    assert.deepEqual([first.state, first.approvals], ['done', 1]);
    const inbox = await h.call('owner', h.base + '/approvals');
    assert.deepEqual(inbox.items.map((x) => [x.state, x.source, x.tool, x.question, x.requester.name]), [['pending', 'agent', 'factory_create_purchase_request', '座布不够就提交采购申请', 'owner']]);
    // Nothing was written: the purchase request exists only after a person approves.
    assert.deepEqual((await h.call('owner', h.base + '/factory')).purchaseRequests, []);
    makeDue(task.id);
    await finished(7);
    assert.equal((await h.call('owner', h.base + '/approvals')).items.length, 1);
    await h.call('owner', at + '/' + task.id, 'DELETE', {});
  });

  await t.test('企业关闭历史保存、或助手被删除：任务失败并说明原因', async () => {
    const task = await create('owner', { name: '历史关闭', kind: 'interval', schedule: { hours: 1 } });
    await h.call('owner', h.base + '/governance', 'PUT', { ...(await h.call('owner', h.base + '/governance')), storeHistory: false });
    makeDue(task.id);
    assert.deepEqual([(await finished(8))[0].state, (await results())[0].error], ['failed', '企业关闭了历史保存，定时任务的结果无处存放']);
    assert.equal((await create('owner', { name: '再来一个' }, 409)).error, '企业关闭了历史保存，定时任务的结果无处存放');
    await h.call('owner', h.as, 'DELETE', {});
    makeDue(task.id);
    assert.equal((await finished(9))[0].error, '助手已删除、未发布，或已发布版本没有开启工具调用');
    assert.deepEqual([(await tasks()).assistants, (await tasks()).tasks[0].failures], [[], 2]);
  });
});

test('定时任务：服务重启不丢任务，停机期间错过的只补跑一次；事件触发；升级', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // A fictional plugin that reports "stock_low" when its page endpoint is called.
  writePlugin(dir, 'fixture-alarm', { manifest: 1, name: 'fixture-alarm', version: '1.0.0', engine: '>=0.26.0 <1.0.0', type: 'feature', title: title('库存报警'), resources: ['alarm'],
    events: [{ name: 'stock_low', title: title('库存低于安全线') }] },
  "export function install(ctx){return {routes:{alarm:(request)=>request.method==='POST'?{started:ctx.events.emit(request.tenant,request.body.event||'stock_low')}:undefined}}}");
  const { h, model, at, tasks, results, create, makeDue, finished, answering } = await setup(t, {
    pluginDirs: [dir],
    prepare: async (h) => {
      await h.stop();
      pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', 'fixture-alarm');
      await h.restart([dir]);
      await h.call('owner', h.base + '/plugins/fixture-alarm', 'PUT', { revision: 0, enabled: true });
    },
  });

  await t.test('事件触发：插件报告事件时运行；两次之间有最短间隔；事件不带数据', async () => {
    assert.deepEqual((await tasks()).events, [{ id: 'plugin:fixture-alarm:stock_low', plugin: 'fixture-alarm', pluginTitle: title('库存报警'), name: 'stock_low', title: title('库存低于安全线') }]);
    const task = await create('owner', { name: '报警时检查', kind: 'event', schedule: { event: 'plugin:fixture-alarm:stock_low', minGapMinutes: 10 } });
    assert.deepEqual([task.nextRun, task.schedule], [null, { event: 'plugin:fixture-alarm:stock_low', minGapMinutes: 10 }]);
    model.reset(answering);
    assert.deepEqual(await h.call('member', h.base + '/alarm', 'POST', {}), { started: 1 });
    const [result] = await finished(1);
    assert.deepEqual([result.cause, result.state, result.name], ['event', 'done', '报警时检查']);
    // The model was asked the task's own question; nothing from the event reached it.
    assert.deepEqual([...new Set(model.requests.map((r) => r.body.messages[1].content))], [question]);
    // A second signal right away: the plugin is held to one per minute, and the task to its own minimum gap.
    assert.deepEqual(await h.call('member', h.base + '/alarm', 'POST', {}), { started: 0 });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal((await results()).length, 1);
    // An event the plugin did not declare is the plugin's mistake.
    await h.call('member', h.base + '/alarm', 'POST', { event: 'made_up' }, 502);
    // The plugin is disabled: the event is no longer offered, and the task says so when edited.
    const revision = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'fixture-alarm').revision;
    await h.call('owner', h.base + '/plugins/fixture-alarm', 'PUT', { revision, enabled: false });
    assert.deepEqual((await tasks()).events, []);
    await h.call('owner', at + '/' + task.id, 'PUT', { revision: task.revision, name: task.name, question, assistant: h.aid, kind: 'event', schedule: task.schedule }, 400);
    await h.call('owner', at + '/' + task.id, 'DELETE', {});
  });

  let task;
  await t.test('重启：任务还在；停机期间错过多次也只补跑一次；执行到一半被打断的标明没有结果', async () => {
    task = await create('owner', { name: '每小时', kind: 'interval', schedule: { hours: 1 } });
    await h.stop();
    const db = new DatabaseSync(path.join(h.dataDir, 'zhizhu.sqlite'));
    // Three days in the past, and one run that was in progress when the service stopped.
    db.prepare('UPDATE tasks SET next_run=? WHERE id=?').run(new Date(Date.now() - 3 * 86400000).toISOString(), task.id);
    db.prepare("INSERT INTO task_runs(id,task,tenant,user,assistant,name,cause,state,created) SELECT 'stuck',id,tenant,user,assistant,name,'schedule','running',? FROM tasks WHERE id=?").run(new Date(Date.now() - 60000).toISOString(), task.id);
    db.close();
    await h.restart([dir]);
    const list = await finished(3);
    assert.deepEqual(list.filter((r) => r.name === '每小时').map((r) => [r.cause, r.state, r.error]), [['schedule', 'done', ''], ['schedule', 'interrupted', '服务在执行期间停止，这次没有结果']]);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal((await results()).length, 3);
    const now = (await tasks()).tasks[0];
    assert.equal(Date.parse(now.nextRun) > Date.now() + 3500000, true);
  });

  await t.test('升级：0.25.0 的数据库没有任务表，启动后补上', async () => {
    await h.stop();
    const db = new DatabaseSync(path.join(h.dataDir, 'zhizhu.sqlite'));
    db.exec("DROP TRIGGER tasks_member_removed; DROP TRIGGER tasks_member_operator; DROP TABLE tasks; DROP TABLE task_runs; DROP TABLE task_settings; DELETE FROM schema_migrations WHERE version>25; INSERT OR IGNORE INTO schema_migrations(version,applied) VALUES(25,'fixture')");
    db.close();
    await h.restart([dir]);
    assert.equal(h.db().prepare('SELECT MAX(version) v FROM schema_migrations').get().v, SCHEMA_VERSION);
    assert.deepEqual([(await tasks()).tasks, (await results()).length], [[], 0]);
    assert.equal((await create('owner', {})).state, 'active');
    makeDue((await tasks()).tasks[0].id);
    assert.equal((await finished(1))[0].state, 'done');
  });
});
