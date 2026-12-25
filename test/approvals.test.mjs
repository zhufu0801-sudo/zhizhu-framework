import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { noArgs, title, fakeModel, toolResults, writePlugin, harness, isToolUse, until } from './helpers/agent.mjs';

const writesManifest = {
  manifest: 1, name: 'fixture-writes', version: '1.0.0', engine: '>=0.22.0 <1.0.0', type: 'feature', title: title('测试写操作'),
  tools: [
    { name: 'write_note', title: title('记备注'), description: '保存一条备注', readOnly: false, access: 'all', inputSchema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', description: '备注内容', minLength: 1, maxLength: 100 }, urgent: { type: 'boolean' } }, required: ['text'] } },
    { name: 'write_refused', title: title('会被拒绝'), description: '业务系统总是拒绝', readOnly: false, access: 'all', inputSchema: noArgs },
    { name: 'write_slow', title: title('很慢'), description: '超过时限才返回', readOnly: false, access: 'all', timeoutMs: 1000, inputSchema: noArgs },
    { name: 'write_admin', title: title('仅管理员'), description: '只有管理员和编辑者能申请', readOnly: false, inputSchema: noArgs },
    { name: 'read_notes', title: title('读备注'), description: '读取已保存的备注', readOnly: true, access: 'all', inputSchema: noArgs },
  ],
};
const writesCode = `export function install(ctx){const notes=[];let slow=0;return {tools:{
  write_note:({arguments:a,user,approval})=>{notes.push({text:a.text,by:user.name,approval:approval.id,approvedBy:approval.approvedBy.name});return {saved:notes.length}},
  write_refused:()=>ctx.fail(409,'业务系统拒绝：额度不足'),
  write_slow:()=>new Promise(r=>setTimeout(()=>{slow++;r({done:true})},1400)),
  write_admin:()=>({done:true}),
  read_notes:()=>({notes,slow}),
}}}`;

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePlugin(dir, 'fixture-writes', writesManifest, writesCode);
  const h = await harness(t, { pluginDirs: [dir], grounded: false });
  await h.stop();
  pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', 'fixture-writes');
  await h.restart([dir]);
  await h.call('owner', h.base + '/plugins/fixture-writes', 'PUT', { revision: 0, enabled: true });
  const tools = h.base + '/plugins/fixture-writes/tools/',
    inbox = h.base + '/approvals';
  return {
    h, dir, tools, inbox,
    ask: (who, tool, args = {}, status) => h.call(who, tools + tool, 'POST', { arguments: args }, status),
    notes: async () => (await h.call('owner', tools + 'read_notes', 'POST', {})).result,
    decide: (who, id, action, body = {}, status) => h.call(who, inbox + '/' + id + '/' + action, 'POST', body, status),
  };
}

test('写操作审批：提出申请不执行，管理员批准后执行一次', async (t) => {
  const { h, dir, inbox, ask, notes, decide } = await setup(t);
  let first;

  await t.test('提出申请：进入待审批，什么都没有执行；相同内容不重复排队', async () => {
    const filed = await ask('member', 'write_note', { text: '给 3 号线补螺丝', urgent: true });
    first = filed.approval;
    assert.deepEqual([filed.pending, filed.duplicate, first.state, first.source, first.requester.name, first.plugin, first.tool], [true, false, 'pending', 'manual', 'member', 'fixture-writes', 'write_note']);
    assert.deepEqual(first.arguments, { text: '给 3 号线补螺丝', urgent: true });
    assert.equal(first.schema.properties.text.description, '备注内容');
    assert.deepEqual((await notes()).notes, []);
    // Same person, same content, different key order: the waiting request is returned.
    const again = await ask('member', 'write_note', { urgent: true, text: '给 3 号线补螺丝' });
    assert.deepEqual([again.duplicate, again.approval.id], [true, first.id]);
    // Another person or other content is a separate request.
    assert.equal((await ask('owner', 'write_note', { text: '给 3 号线补螺丝', urgent: true })).duplicate, false);
    // Arguments are checked when asking, and access rules apply to asking as well.
    await ask('member', 'write_note', {}, 400);
    await ask('member', 'write_note', { text: 'x', extra: 1 }, 400);
    await ask('member', 'write_admin', {}, 403);
    await ask('member', 'unknown_tool', {}, 404);
  });

  await t.test('收件箱：只有企业管理员能看全部和审批，申请人只能看自己的', async () => {
    await h.call('member', inbox, 'GET', undefined, 403);
    const list = await h.call('owner', inbox);
    assert.deepEqual([list.counts.pending, list.items.length, list.items[0].id], [2, 2, first.id]);
    assert.deepEqual((await h.call('member', inbox + '/mine')).map((x) => x.id), [first.id]);
    assert.equal((await h.call('member', inbox + '/' + first.id)).id, first.id);
    await h.call('member', inbox + '/' + list.items[1].id, 'GET', undefined, 404);
    await decide('member', first.id, 'approve', {}, 403);
    await decide('member', first.id, 'reject', {}, 403);
    await decide('owner', 'unknown', 'approve', {}, 404);
  });

  await t.test('批准：以申请人的身份执行一次；两个人同时批准只执行一次', async () => {
    const results = await Promise.all([0, 1].map(async () => {
      try { return await decide('owner', first.id, 'approve', { note: '同意' }); } catch (error) { return error; }
    }));
    const done = results.filter((r) => !(r instanceof Error));
    assert.equal(done.length, 1, results.map(String).join(' | '));
    assert.deepEqual([done[0].state, done[0].result, done[0].decidedBy.name, done[0].note, done[0].selfApproved], ['executed', { saved: 1 }, 'owner', '同意', false]);
    assert.match(String(results.find((r) => r instanceof Error)), /已被处理/);
    assert.deepEqual((await notes()).notes, [{ text: '给 3 号线补螺丝', by: 'member', approval: first.id, approvedBy: 'owner' }]);
    await decide('owner', first.id, 'approve', {}, 409);
    await decide('owner', first.id, 'reject', {}, 409);
    await decide('member', first.id, 'withdraw', {}, 409);
    // After it was handled, asking again is a new request.
    const next = await ask('member', 'write_note', { text: '给 3 号线补螺丝', urgent: true });
    assert.deepEqual([next.duplicate, next.approval.id === first.id], [false, false]);
    await decide('member', next.approval.id, 'withdraw');
    const trace = h.db().prepare("SELECT status,metadata FROM request_traces WHERE kind='approval' ORDER BY rowid DESC LIMIT 1").get();
    assert.deepEqual([trace.status, JSON.parse(trace.metadata).tool], [200, 'fixture-writes.write_note']);
  });

  await t.test('驳回、撤回、过期：都不执行', async () => {
    const own = (await h.call('owner', inbox)).items.find((x) => x.requester.name === 'owner');
    const rejected = await decide('owner', own.id, 'reject', { note: '重复了' });
    assert.deepEqual([rejected.state, rejected.note, rejected.decidedBy.name, rejected.selfApproved], ['rejected', '重复了', 'owner', false]);
    const mine = (await ask('member', 'write_note', { text: '撤回的' })).approval;
    await decide('owner', mine.id, 'withdraw', {}, 404);
    assert.equal((await decide('member', mine.id, 'withdraw')).state, 'withdrawn');
    const old = (await ask('member', 'write_note', { text: '过期的' })).approval;
    assert(Date.parse(old.expires) - Date.parse(old.created) === 7 * 86400000);
    h.db().prepare('UPDATE approvals SET expires=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), old.id);
    await decide('owner', old.id, 'approve', {}, 409);
    assert.equal((await h.call('member', inbox + '/' + old.id)).state, 'expired');
    assert.equal((await notes()).notes.length, 1);
    const history = await h.call('owner', inbox + '?state=done');
    assert.deepEqual(history.items.map((x) => x.state).sort(), ['executed', 'expired', 'rejected', 'withdrawn', 'withdrawn']);
    assert.equal(history.counts.pending, 0);
  });

  await t.test('批准时情况已变：不执行，申请留在待审批，批准人看到原因', async () => {
    const waiting = (await ask('member', 'write_note', { text: '情况会变' })).approval;
    // The plugin is switched off.
    let plugin = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'fixture-writes');
    plugin = await h.call('owner', h.base + '/plugins/fixture-writes', 'PUT', { revision: plugin.revision, enabled: false });
    assert.match((await decide('owner', waiting.id, 'approve', {}, 409)).error, /插件未启用/);
    await h.call('owner', h.base + '/plugins/fixture-writes', 'PUT', { revision: plugin.revision, enabled: true });
    // The tool was changed after the request was made.
    const stored = h.db().prepare('SELECT definition FROM approvals WHERE id=?').get(waiting.id).definition;
    h.db().prepare("UPDATE approvals SET definition='an-older-definition' WHERE id=?").run(waiting.id);
    assert.match((await decide('owner', waiting.id, 'approve', {}, 409)).error, /发生了变化/);
    h.db().prepare('UPDATE approvals SET definition=? WHERE id=?').run(stored, waiting.id);
    // The requester left the company.
    const role = h.db().prepare("SELECT user FROM members WHERE role='member'").get();
    h.db().prepare('DELETE FROM members WHERE user=?').run(role.user);
    assert.match((await decide('owner', waiting.id, 'approve', {}, 409)).error, /已不在本企业/);
    h.db().prepare('INSERT INTO members VALUES(?,?,?)').run(h.tenant, role.user, 'member');
    const pending = await h.call('owner', inbox + '/' + waiting.id);
    assert.deepEqual([pending.state, pending.decidedBy, pending.note], ['pending', null, '']);
    assert.equal((await notes()).notes.length, 1);
    assert.equal((await decide('owner', waiting.id, 'approve')).state, 'executed');
    assert.equal((await notes()).notes.length, 2);
  });

  await t.test('执行失败如实记录；超时记为结果未知，由人核对，不自动重试', async () => {
    const refused = (await ask('member', 'write_refused')).approval;
    const failed = await decide('owner', refused.id, 'approve');
    assert.deepEqual([failed.state, failed.error, failed.result], ['failed', '业务系统拒绝：额度不足', null]);
    await decide('owner', refused.id, 'approve', {}, 409);
    const slow = (await ask('member', 'write_slow')).approval;
    const unknown = await decide('owner', slow.id, 'approve');
    assert.equal(unknown.state, 'unknown');
    assert.match(unknown.error, /结果未知/);
    assert.equal((await h.call('owner', inbox)).counts.unknown, 1);
    await decide('owner', slow.id, 'approve', {}, 409);
    // The plugin did finish after the time limit: exactly once.
    await until(async () => (await notes()).slow === 1);
    await decide('member', slow.id, 'resolve', { done: true, note: 'x' }, 403);
    await decide('owner', slow.id, 'resolve', { note: '查过了' }, 400);
    await decide('owner', slow.id, 'resolve', { done: true }, 400);
    const resolved = await decide('owner', slow.id, 'resolve', { done: true, note: '业务系统里已有这条记录' });
    assert.deepEqual([resolved.state, resolved.error], ['executed', '人工核对（owner）：业务系统里已有这条记录']);
    await decide('owner', slow.id, 'resolve', { done: false, note: '再改' }, 409);
    assert.equal((await notes()).slow, 1);
  });

  await t.test('服务在执行期间停止：重启后标为结果未知', async () => {
    const stuck = (await ask('member', 'write_note', { text: '执行到一半' })).approval;
    h.db().prepare("UPDATE approvals SET state='executing',decided_by=requester,started=created WHERE id=?").run(stuck.id);
    await h.restart([dir]);
    const after = await h.call('owner', inbox + '/' + stuck.id);
    assert.equal(after.state, 'unknown');
    assert.match(after.error, /服务在执行期间停止/);
    // It is not picked up again: a person decides what happened.
    await decide('owner', stuck.id, 'approve', {}, 409);
    assert.equal((await decide('owner', stuck.id, 'resolve', { done: false, note: '业务系统里没有这条' })).state, 'failed');
  });
});

test('模型提出写操作：回答完成后才进入收件箱，草稿和验收只是演练', async (t) => {
  const model = await fakeModel(t),
    { h, inbox, decide, notes } = await setup(t),
    question = '帮我记一条备注：周五盘点';
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '说明', text: '备注用于记录车间提醒。', category: '人事', access: 'all' });
  await h.call('owner', h.as + '/tests', 'POST', { question: '备注用来做什么？', expected: '提醒' });
  const writeTool = 'plugin:fixture-writes:write_note';
  await h.configure({ enabled: true, tools: [writeTool, 'plugin:fixture-writes:read_notes'], maxSteps: 3 });
  // Calls the write tool once, then reports what the framework told it.
  const proposing = (request) => {
    if (!isToolUse(request)) return { content: '备注用于记录车间提醒。' };
    const results = toolResults(request);
    return results.length ? { content: '已提交审批，尚未执行。（' + results[0].note + '）' } : { calls: [['write_note', { text: '周五盘点' }]] };
  };

  await t.test('工具表与提示：写操作可以勾选，模型被告知它需要审批', async () => {
    const view = await h.call('owner', h.as + '/agent');
    assert.deepEqual(view.tools.filter((x) => x.plugin === 'fixture-writes').map((x) => [x.name, x.readOnly, x.blocked]),
      [['write_note', false, ''], ['write_refused', false, ''], ['write_slow', false, ''], ['write_admin', false, ''], ['read_notes', true, '']]);
    model.reset(proposing);
    await h.call('owner', h.as + '/agent/run', 'POST', { question, draft: true });
    const first = model.requests[0].body;
    assert.match(first.messages[0].content, /需审批.*不得说成已经办完/);
    assert.match(first.messages[0].content, /一次任务最多提交 3 个申请。.*一个申请都不要提交/);
    assert.match(first.tools.find((x) => x.function.name === 'write_note').function.description, /^【需审批】/);
    assert.doesNotMatch(first.tools.find((x) => x.function.name === 'read_notes').function.description, /需审批/);
  });

  await t.test('草稿试运行：只演练，不进收件箱', async () => {
    model.reset(proposing);
    const result = await h.call('owner', h.as + '/agent/run', 'POST', { question, draft: true });
    assert.deepEqual(result.steps.map((s) => [s.tool, s.ok, s.pending, s.simulated, 'approval' in s]), [[writeTool, true, true, true, false]]);
    assert.deepEqual(result.approvals, []);
    assert.deepEqual(toolResults(model.requests[1].body)[0], { ok: true, pending: true, note: '申请已提交，等待管理员审批。尚未执行。' });
    assert.equal((await h.call('owner', inbox)).items.length, 0);
  });

  await t.test('验收：演练同样算“调用了”，可以检查该不该提出申请', async () => {
    await h.call('owner', h.as + '/agent/tests', 'POST', { question, expected: '尚未执行', mustCall: [writeTool] });
    const unwanted = await h.call('owner', h.as + '/agent/tests', 'POST', { question: '现在有哪些备注？', expected: '尚未执行', mustNotCall: [writeTool] });
    model.reset(proposing);
    const report = await h.evaluate();
    assert.deepEqual(report.results.map((r) => r.passed), [true, false]);
    assert.deepEqual(report.results[1].reasons, ['调用了不应调用的工具：' + writeTool]);
    assert.equal((await h.call('owner', inbox)).items.length, 0);
    await h.call('owner', h.as + '/agent/tests/' + unwanted.id, 'DELETE');
    await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
    assert.equal((await h.evaluate()).passed, 1);
    await h.call('owner', h.as + '/publish', 'POST', { note: '带写操作' });
  });

  let filed;
  await t.test('员工提问：申请在回答完成后进入收件箱，批准后才执行', async () => {
    model.reset(proposing);
    const result = await h.call('member', h.portal + '/agent', 'POST', { question });
    assert.match(result.answer, /已提交审批，尚未执行/);
    assert.deepEqual(result.approvals.map((x) => [x.tool, x.state, x.duplicate]), [[writeTool, 'pending', false]]);
    filed = result.approvals[0].id;
    assert.equal(result.steps[0].approval, filed);
    const waiting = await h.call('owner', inbox + '/' + filed);
    assert.deepEqual([waiting.source, waiting.question, waiting.assistant.name, waiting.requester.name, waiting.arguments], ['agent', question, '工厂助手', 'member', { text: '周五盘点' }]);
    assert.equal(h.db().prepare('SELECT run FROM approvals WHERE id=?').get(filed).run, result.id);
    assert.deepEqual((await notes()).notes, []);
    // Asking again while it waits does not queue a second one, and the model is told so.
    model.reset(proposing);
    const again = await h.call('member', h.portal + '/agent', 'POST', { question });
    assert.deepEqual(again.approvals.map((x) => [x.id, x.duplicate]), [[filed, true]]);
    assert.match(again.answer, /没有重复提交/);
    assert.equal((await h.call('owner', inbox)).items.length, 1);
    assert.equal((await decide('owner', filed, 'approve')).state, 'executed');
    assert.deepEqual((await notes()).notes.map((n) => [n.text, n.by, n.approvedBy]), [['周五盘点', 'member', 'owner']]);
  });

  await t.test('回答中途失败：不留下任何申请；一次任务最多三个申请；参数错误不成立', async () => {
    model.reset((request) => (toolResults(request).length ? { status: 500 } : { calls: [['write_note', { text: '不会留下' }]] }));
    await h.call('member', h.portal + '/agent', 'POST', { question }, 502);
    assert.equal((await h.call('owner', inbox)).items.length, 0);
    model.reset((request) => {
      const results = toolResults(request);
      return results.length ? { content: results.map((r) => (r.ok ? '提交' : r.error)).join('；') } : { calls: [1, 2, 3, 4].map((n) => ['write_note', { text: '第 ' + n + ' 条' }]) };
    });
    const many = await h.call('member', h.portal + '/agent', 'POST', { question: '记四条' });
    assert.equal(many.answer, '提交；提交；提交；一次任务最多提交 3 个审批申请');
    assert.deepEqual([many.approvals.length, (await h.call('owner', inbox)).items.length], [3, 3]);
    model.reset((request) => {
      const results = toolResults(request);
      return results.length ? { content: results[0].error } : { calls: [['write_note', { text: '' }]] };
    });
    const invalid = await h.call('member', h.portal + '/agent', 'POST', { question: '记一条空的' });
    assert.deepEqual([invalid.answer, invalid.approvals.length, invalid.steps[0].ok], ['工具参数长度无效', 0, false]);
    assert.equal((await h.call('owner', inbox)).items.length, 3);
    const actions = h.db().prepare('SELECT action FROM audits WHERE tenant=?').all(h.tenant).map((x) => x.action);
    // Each entry names the request, so the steps of one request can be followed through the record.
    const short = filed.slice(0, 8);
    assert(actions.includes('提交写操作申请：fixture-writes.write_note（申请 ' + short + '）'));
    assert(actions.some((x) => new RegExp('^批准并执行写操作：fixture-writes\\.write_note（申请 ' + short + '，申请人 member，追踪 [0-9a-f]{8}）$').test(x)), actions.join('\n'));
  });
});

test('从 0.21.0 升级：新增审批表，原有助手设置里的写操作工具开始可以提出申请', async (t) => {
  const { h, dir, inbox, ask } = await setup(t);
  await h.configure({ enabled: true, tools: ['plugin:fixture-writes:write_note'], maxSteps: 2 });
  await h.stop();
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(h.dataDir, 'zhizhu.sqlite'));
  db.exec("DROP TABLE approvals; DELETE FROM schema_migrations WHERE version>21; INSERT OR IGNORE INTO schema_migrations(version,applied) VALUES(21,'fixture')");
  db.close();
  await h.restart([dir]);
  assert(h.db().prepare('SELECT MAX(version) v FROM schema_migrations').get().v >= 22);
  assert.deepEqual((await h.call('owner', inbox)).items, []);
  assert.deepEqual((await h.call('owner', h.as + '/agent')).tools.filter((x) => x.selected).map((x) => [x.name, x.blocked]), [['write_note', '']]);
  assert.equal((await ask('member', 'write_note', { text: '升级后提交' })).approval.state, 'pending');
});

test('审批页上的参数：固定选项按语言叫名字，JSON 写的订单行变成小表，其余原样并转义', async (t) => {
  const { argumentValueHtml } = await import('../public/ui/argument-value.js');
  const kind = { type: 'string', enum: ['purchase', 'sale'] };
  assert.deepEqual(['zh-CN', 'ja', 'en'].map((l) => argumentValueHtml('purchase', kind, l)), ['采购', '仕入', 'Purchase']);
  // A choice the page has no word for goes through the page's own translation; free text is never treated as a choice.
  assert.equal(argumentValueHtml('draft', { type: 'string', enum: ['draft'] }, 'ja', (x) => x + '!'), 'draft!');
  assert.equal(argumentValueHtml('purchase', { type: 'string' }, 'ja'), 'purchase');
  const lines = argumentValueHtml('[{"code":"M-1001","qty":120,"price":38},{"code":"<b>","qty":1}]', { type: 'string' }, 'ja');
  assert.match(lines, /<th>コード<\/th><th>数量<\/th><th>単価<\/th>/);
  assert.match(lines, /<td>M-1001<\/td><td>120<\/td><td>38<\/td>/);
  assert.match(lines, /<td>&lt;b&gt;<\/td><td>1<\/td><td><\/td>/);
  // Not a flat list of lines: shown as sent, escaped.
  for (const raw of ['[{"a":{"b":1}}]', '[{broken', '[{"a":1,"b":2,"c":3,"d":4,"e":5,"f":6,"g":7}]', '<script>']) assert.equal(argumentValueHtml(raw, { type: 'string' }, 'ja'), raw.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]));
  assert.deepEqual([argumentValueHtml(true, {}, 'ja'), argumentValueHtml(false, {}, 'en'), argumentValueHtml(12, {}, 'ja')], ['はい', 'No', '12']);
  // The page uses it, and the browser can load it.
  assert(fs.readFileSync(new URL('../public/approvals.js', import.meta.url), 'utf8').includes('argumentValueHtml(a.arguments[name],a.schema.properties?.[name],lang,tm)'));
  const h = await harness(t, { grounded: false });
  const r = await fetch(h.url('/ui/argument-value.js'));
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /javascript/);
});
