// The acceptance target of the framework: one simulated factory, fictional data,
// a scripted model, and the whole chain from question to approved write, record,
// scheduled check, usage ceiling and reviewed skill.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DRAFT_MARKER } from '../modules/skills/service.mjs';
import { fakeModel, harness, factoryAnswer, isToolUse, toolResults, until } from './helpers/agent.mjs';

const tools = ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom', 'plugin:demo-factory:factory_create_purchase_request'],
  capacity = '剩余物料还能生产多少件折叠椅 A1？',
  purchase = '座布不够了，请帮我提交采购 200 片座布的申请。',
  method = '先查产品用料表，再查物料库存；每种物料用库存除以单件用量并向下取整，取最小值；说明哪种物料最先用完。';

// What a model would do with these questions; decided from the question, as a real model would.
function scripted(request) {
  const system = String(request.messages[0]?.content || ''),
    asked = String(request.messages[1]?.content || '');
  if (system.includes(DRAFT_MARKER)) return { content: JSON.stringify({ title: '计算可生产数量', body: method }) };
  if (!isToolUse(request)) return { content: '住宿标准为每晚600元。' };
  if (asked.includes('采购')) return toolResults(request).length ? { content: '已为你提交采购 200 片座布的申请，等待审批，尚未执行。' } : { calls: [['factory_create_purchase_request', { materialCode: 'M-002', quantity: 200, reason: '座布低于生产需要' }]] };
  return factoryAnswer(request);
}

test('模拟工厂全链路：数据、查和算、办、记、盯、控、学', async (t) => {
  const model = await fakeModel(t),
    h = await harness(t, { grounded: false, app: { taskIntervalMs: 30 } });
  model.reset(scripted);
  const told = () => model.requests.filter((r) => isToolUse(r.body)).at(-1).body.messages[0].content;
  const accept = async () => { await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' }); return h.evaluate(); };

  await t.test('数据：启用模拟工厂，虚构的库存、用料表和生产计划就位；MCP 作为内置插件加载', async () => {
    await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
    const factory = await h.call('owner', h.base + '/factory');
    assert.deepEqual([factory.fictional, factory.materials.length, factory.boms.length, factory.plans.length, factory.purchaseRequests.length], [true, 5, 2, 2, 0]);
    const plugins = Object.fromEntries((await h.call('owner', h.base + '/plugins')).plugins.map((p) => [p.name, [p.status, p.bundled, p.enabled]]));
    assert.deepEqual([plugins.mcp, plugins['demo-factory']], [['loaded', true, true], ['loaded', true, true]]);
    await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
    await h.call('owner', h.as + '/docs', 'POST', { name: '差旅制度', text: '国内出差住宿标准为每晚600元。', category: '人事', access: 'all' });
    await h.call('owner', h.as + '/tests', 'POST', { question: '出差住宿标准是多少？', expected: '600' });
    await h.call('owner', h.as + '/agent/tests', 'POST', { question: capacity, expected: '120|座布', mustCall: tools.slice(0, 2), mustNotCall: [tools[2]] });
    await h.configure({ enabled: true, tools, maxSteps: 6 });
    const report = await accept();
    assert.deepEqual([report.state, report.passed, report.total], ['done', 1, 1]);
    await h.call('owner', h.as + '/publish', 'POST', { note: '模拟工厂验收' });
  });

  await t.test('查和算：员工问还能生产多少，模型分步查库存和用料，算出数量和最先用完的物料', async () => {
    const answer = await h.call('member', h.portal + '/agent', 'POST', { question: capacity });
    assert.equal(answer.answer, '按现有库存，折叠椅 A1 最多还能生产 120 件，最先用完的物料是座布。');
    assert.deepEqual(answer.steps.map((s) => [s.tool, s.ok]), [[tools[0], true], [tools[1], true]]);
    assert.deepEqual(answer.approvals, []);
  });

  let filed;
  await t.test('办：模型提出采购申请，进入审批收件箱；批准后才写入，并且只写一次', async () => {
    const answer = await h.call('member', h.portal + '/agent', 'POST', { question: purchase });
    assert.match(answer.answer, /等待审批，尚未执行/);
    assert.equal(answer.approvals.length, 1);
    assert.deepEqual((await h.call('owner', h.base + '/factory')).purchaseRequests, []);
    [filed] = (await h.call('owner', h.base + '/approvals')).items;
    assert.deepEqual([filed.state, filed.source, filed.requester.name, filed.question, filed.arguments], ['pending', 'agent', 'member', purchase, { materialCode: 'M-002', quantity: 200, reason: '座布低于生产需要' }]);
    const done = await h.call('owner', h.base + '/approvals/' + filed.id + '/approve', 'POST', { note: '同意' });
    assert.deepEqual([done.state, done.result.number, done.decidedBy.name], ['executed', 'PR-0001', 'owner']);
    await h.call('owner', h.base + '/approvals/' + filed.id + '/approve', 'POST', {}, 409);
    assert.deepEqual((await h.call('owner', h.base + '/factory')).purchaseRequests.map((r) => [r.number, r.materialCode, r.quantity, r.requestedBy, r.approvedBy]), [['PR-0001', 'M-002', 200, 'member', 'owner']]);
  });

  await t.test('记：审计账本校验正常，能追溯到谁申请、谁批准、用的模型、插件版本和工具', async () => {
    const ledger = await h.call('owner', h.base + '/ledger');
    assert.deepEqual([ledger.ok, ledger.problemCount, ledger.count > 5], [true, 0, true]);
    const audit = (await h.call('owner', h.base + '/audit')).map((x) => x.name + '|' + x.action);
    assert(audit.some((x) => x.startsWith('member|提交写操作申请：demo-factory.factory_create_purchase_request（申请 ' + filed.id.slice(0, 8))));
    assert(audit.some((x) => x.startsWith('owner|批准并执行写操作：demo-factory.factory_create_purchase_request（申请 ' + filed.id.slice(0, 8) + '，申请人 member')));
    const traces = h.db().prepare("SELECT kind,status,metadata FROM request_traces WHERE kind IN ('agent','approval') ORDER BY rowid").all().map((x) => ({ kind: x.kind, status: x.status, ...JSON.parse(x.metadata) }));
    const asked = traces.find((x) => x.kind === 'agent' && x.tools.length === 2);
    assert.deepEqual([asked.status, asked.model, asked.protocol, asked.plugins['demo-factory'].version, asked.tools], [200, 'fixture', 'ollama', '0.3.0', [{ tool: tools[0], ok: true }, { tool: tools[1], ok: true }]]);
    assert.equal(traces.find((x) => x.kind === 'approval').tool, 'demo-factory.factory_create_purchase_request');
  });

  await t.test('盯：每天定时检查库存，结果留给任务所有人', async () => {
    const task = await h.call('owner', h.base + '/tasks', 'POST', { assistant: h.aid, name: '每天检查低库存', question: capacity, kind: 'daily', schedule: { time: '08:00', days: [1, 2, 3, 4, 5], timeZone: 'Asia/Tokyo' } });
    assert.equal(Date.parse(task.nextRun) > Date.now(), true);
    h.db().prepare("UPDATE tasks SET next_run='2020-01-01T00:00:00.000Z' WHERE id=?").run(task.id);
    const [result] = await until(async () => { const list = await h.call('owner', h.base + '/tasks/results'); return list.length && list[0].state !== 'running' ? list : null; });
    assert.deepEqual([result.name, result.cause, result.state, /120 件/.test(result.answer)], ['每天检查低库存', 'schedule', 'done', true]);
    assert.equal((await h.call('owner', h.base + '/tasks')).unseen, 1);
  });

  let trial;
  await t.test('控：用量到达上限时暂停，本人确认后继续', async () => {
    await h.configure({ enabled: true, tools, maxSteps: 6, tokenLimit: 5000 });
    const run = (body) => h.call('owner', h.as + '/agent/run', 'POST', { draft: true, ...body });
    const probe = await run({ question: capacity });
    assert.equal(probe.paused, true);
    await run({ stop: probe.pause.id });
    // A ceiling the first request fits under and the second does not.
    await h.configure({ enabled: true, tools, maxSteps: 6, tokenLimit: probe.pause.next + 60 });
    const stopped = await run({ question: capacity });
    assert.deepEqual([stopped.paused, stopped.answer, stopped.pause.confirmationsLeft], [true, '', 3]);
    trial = await run({ resume: stopped.pause.id });
    assert.deepEqual([trial.paused, /120 件/.test(trial.answer), trial.continues], [undefined, true, 1]);
  });

  await t.test('学：把这次的做法沉淀成经验，审核通过后生效，撤回后立即失效', async () => {
    const drafted = await h.call('owner', h.as + '/skills/propose', 'POST', { run: trial.id });
    assert.deepEqual([drafted.state, drafted.origin, drafted.title], ['proposed', 'run', '计算可生产数量']);
    const approved = await h.call('owner', h.as + '/skills/' + drafted.id + '/approve', 'POST', { revision: drafted.revision });
    assert.equal(approved.state, 'approved');
    await h.configure({ enabled: true, tools, maxSteps: 6 });
    await h.call('owner', h.as + '/agent/run', 'POST', { draft: true, question: capacity });
    assert.equal(told().includes('【计算可生产数量】' + method), true);
    // It reaches employees only through acceptance and a new release.
    await h.call('member', h.portal + '/agent', 'POST', { question: capacity });
    assert.equal(told().includes('企业审核过的做法'), false);
    await accept();
    await h.call('owner', h.as + '/publish', 'POST', { note: '加上经验' });
    assert.deepEqual((await h.call('member', h.portal + '/agent', 'POST', { question: capacity })).skills, [{ id: drafted.id, title: '计算可生产数量' }]);
    await h.call('owner', h.as + '/skills/' + drafted.id + '/revoke', 'POST', { revision: approved.revision, note: '演示撤回' });
    assert.deepEqual((await h.call('member', h.portal + '/agent', 'POST', { question: capacity })).skills, []);
    assert.equal(told().includes('企业审核过的做法'), false);
    // Everything above is on the record, and the record still verifies.
    assert.equal((await h.call('owner', h.base + '/ledger')).ok, true);
  });
});
