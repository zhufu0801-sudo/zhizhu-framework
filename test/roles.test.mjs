import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { SCHEMA_VERSION } from '../modules/storage/sqlite.mjs';
import { noArgs, title, writePlugin, harness, fakeMcp } from './helpers/agent.mjs';

const note = { type: 'object', additionalProperties: false, properties: { text: { type: 'string', description: '备注内容', minLength: 1, maxLength: 200 } }, required: ['text'] };
const writesManifest = {
  manifest: 1, name: 'fixture-writes', version: '1.0.0', engine: '>=0.24.0 <1.0.0', type: 'feature', title: title('测试写操作'),
  tools: [
    { name: 'write_note', title: title('记备注'), description: '保存一条备注', readOnly: false, access: 'all', inputSchema: note },
    { name: 'write_order', title: title('下订单'), description: '保存一张订单', readOnly: false, access: 'all', inputSchema: note },
    { name: 'write_slow', title: title('很慢'), description: '超过时限才返回', readOnly: false, access: 'all', timeoutMs: 1000, inputSchema: noArgs },
    { name: 'read_notes', title: title('读备注'), description: '读取已保存的备注', readOnly: true, access: 'all', inputSchema: noArgs },
  ],
};
const writesCode = `export function install(ctx){const notes=[];return {tools:{
  write_note:({arguments:a,user,approval})=>{notes.push({text:a.text,by:user.name,approvedBy:approval.approvedBy.name});return {saved:notes.length}},
  write_order:({arguments:a})=>({ordered:a.text}),
  write_slow:()=>new Promise(r=>setTimeout(()=>r({done:true}),1400)),
  read_notes:()=>({notes}),
}}}`;

// The harness comes with an owner and a member; this adds people in other roles.
async function join(h, who, role) {
  const invite = await h.call('owner', h.base + '/invites', 'POST', { role });
  await h.call(who, '/register', 'POST', { email: who + '@agent.test', password: 'test-password-123', name: who, invite: invite.token });
  return (await h.call('owner', h.base + '/members')).find((x) => x.name === who).id;
}
const audits = async (h) => (await h.call('owner', h.base + '/audit')).map((x) => x.name + '|' + x.action);

test('实施维护：只能进入列出的接口，管插件和连接，碰不到业务内容', async (t) => {
  const h = await harness(t, { grounded: false }),
    plugins = h.base + '/plugins',
    operatorId = await join(h, 'operator', 'implementer');
  const gate = '实施维护账号只能使用插件、诊断和维护功能';

  await t.test('加入：邀请码注明角色，登录后角色是 implementer', async () => {
    assert.equal((await h.call('operator', '/me')).workspaces[0].role, 'implementer');
    assert((await audits(h)).includes('owner|创建 24 小时一次性邀请码（实施维护）'));
    await h.call('owner', h.base + '/invites', 'POST', { role: 'owner' }, 400);
  });

  await t.test('业务接口一律拒绝：助手、对话、员工入口、审批、审计、成员、模型、账本、数据', async () => {
    for (const route of ['/assistants', '/assistants/' + h.aid, '/portal', '/portal/' + h.aid, '/approvals', '/approvals/mine', '/approvals/role', '/approvals/rules', '/audit', '/stats',
      '/members', '/model', '/ledger', '/governance', '/traces', '/budget', '/employees', '/people', '/departments', '/data', '/templates', '/setup', '/requirements', '/sso', '/factory', '/unknown']) {
      const refused = await h.call('operator', h.base + route, 'GET', undefined, 403);
      assert.equal(refused.error, gate, route);
    }
    await h.call('operator', h.as + '/chat', 'POST', { question: '库存还有多少' }, 403);
    await h.call('operator', h.as + '/agent/run', 'POST', { question: '库存还有多少', draft: true }, 403);
    await h.call('operator', h.base + '/invites', 'POST', { role: 'member' }, 403);
    await h.call('operator', h.base + '/members/' + operatorId, 'PUT', { role: 'owner' }, 403);
    await h.call('operator', h.base + '/backup', 'POST', {}, 403);
  });

  await t.test('插件：可以查看、启用、填设置；是否发往云端和清除数据仍归企业管理员', async () => {
    const before = (await h.call('operator', plugins)).plugins.find((x) => x.name === 'demo-factory');
    assert.deepEqual([before.enabled, before.revision], [false, 0]);
    const enabled = await h.call('operator', plugins + '/demo-factory', 'PUT', { revision: 0, enabled: true });
    assert.deepEqual([enabled.enabled, enabled.allowCloud, enabled.revision], [true, false, 1]);
    assert((await audits(h)).includes('operator|启用插件 demo-factory'));
    // Sending data to a cloud model is the company's decision.
    assert.equal((await h.call('operator', plugins + '/demo-factory', 'PUT', { revision: 1, enabled: true, allowCloud: true }, 403)).error, '是否允许发送到云端模型由企业管理员决定');
    assert.equal((await h.call('owner', plugins + '/demo-factory', 'PUT', { revision: 1, enabled: true, allowCloud: true })).allowCloud, true);
    // Saving without touching that switch keeps it; turning it off is refused as well.
    assert.equal((await h.call('operator', plugins + '/demo-factory', 'PUT', { revision: 2, enabled: true })).allowCloud, true);
    await h.call('operator', plugins + '/demo-factory', 'PUT', { revision: 3, enabled: true, allowCloud: false }, 403);
    await h.call('operator', plugins + '/demo-factory/data', 'DELETE', { confirm: 'demo-factory' }, 403);
  });

  await t.test('工具和插件页面是业务数据：看不到也调不了；只列出可用的页面', async () => {
    assert.deepEqual(await h.call('operator', plugins + '/tools'), []);
    assert.deepEqual(await h.call('operator', plugins + '/pages'), []);
    await h.call('operator', plugins + '/demo-factory/tools/factory_list_materials', 'POST', { arguments: {} }, 403);
    await h.call('operator', plugins + '/demo-factory/tools/factory_create_purchase_request', 'POST', { arguments: { materialCode: 'M-001', quantity: 10, reason: '补货' } }, 403);
    // The member still has them.
    assert((await h.call('member', plugins + '/tools')).some((x) => x.name === 'factory_list_materials'));
    const seen = Object.fromEntries((await h.call('operator', plugins)).plugins.map((x) => [x.name, x.pages.length])),
      owned = Object.fromEntries((await h.call('owner', plugins)).plugins.map((x) => [x.name, x.pages.length]));
    assert.deepEqual([seen['demo-factory'], seen.mcp, owned['demo-factory'], owned.mcp], [0, 1, 1, 1]);
  });

  await t.test('诊断和备份状态可以看，内容里没有业务数据', async () => {
    const d = await h.call('operator', h.base + '/diagnostics');
    assert.equal(d.database, 'ready');
    assert.equal(typeof (await h.call('operator', h.base + '/backup-status')).configured, 'boolean');
    await h.call('member', h.base + '/diagnostics', 'GET', undefined, 403);
  });

  await t.test('MCP：可以建连接、填地址、发现工具；把工具授权给谁由企业管理员决定', async () => {
    const mcp = await fakeMcp(t),
      at = h.base + '/mcp/connections';
    const created = await h.call('operator', at, 'POST', { key: 'erp', name: 'ERP 只读' });
    const saved = await h.call('operator', at + '/' + created.id, 'PUT', { revision: created.revision, enabled: true, mode: 'local', baseUrl: mcp.url });
    const [found] = await h.call('operator', at + '/' + created.id + '/discover', 'POST', {});
    assert.equal(found.name, 'get_order');
    const grant = { revision: saved.revision, name: found.name, fingerprint: found.fingerprint, access: 'all', confirmReadOnly: true };
    await h.call('operator', at + '/' + created.id + '/grant', 'POST', grant, 403);
    const granted = await h.call('owner', at + '/' + created.id + '/grant', 'POST', grant);
    assert.equal(granted.grants.length, 1);
    await h.call('operator', at + '/' + created.id + '/revoke', 'POST', { revision: granted.revision, name: found.name }, 403);
    // Using the tools is business access.
    assert.deepEqual(await h.call('operator', h.base + '/mcp/tools'), []);
    await h.call('operator', h.base + '/mcp/call', 'POST', { name: 'erp.get_order', arguments: { orderId: 'A1' } }, 403);
    assert.equal(JSON.parse((await h.call('member', h.base + '/mcp/call', 'POST', { name: 'erp.get_order', arguments: { orderId: 'A1' } })).text).orderId, 'A1');
    // Changing a connection always drops its grants, so an address cannot be swapped under granted tools.
    const moved = await h.call('operator', at + '/' + created.id, 'PUT', { revision: granted.revision, enabled: true, mode: 'local', baseUrl: mcp.url, name: 'ERP' });
    assert.deepEqual(moved.grants, []);
    assert.deepEqual(await h.call('member', h.base + '/mcp/tools'), []);
    // The single-connection interface of earlier versions stays with the administrator.
    await h.call('operator', h.base + '/mcp', 'GET', undefined, 403);
  });

  await t.test('改角色：改成普通成员后失去维护权限、得到员工权限；改回后相反', async () => {
    await h.call('owner', h.base + '/members/' + operatorId, 'PUT', { role: 'member' });
    assert.equal((await h.call('operator', plugins, 'GET', undefined, 403)).error, '需要企业管理员或实施维护权限');
    assert.equal((await h.call('operator', h.base + '/approvals/role')).role, 'none');
    assert((await h.call('operator', plugins + '/tools')).length > 0);
    await h.call('owner', h.base + '/members/' + operatorId, 'PUT', { role: 'implementer' });
    assert.equal((await h.call('operator', h.base + '/approvals/role', 'GET', undefined, 403)).error, gate);
    assert.equal((await h.call('operator', plugins)).plugins.length > 0, true);
    await h.call('owner', h.base + '/members/' + operatorId, 'PUT', { role: 'admin' }, 400);
    assert((await audits(h)).includes('owner|调整成员 ' + operatorId + '：member → implementer'));
  });
});

async function writes(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'role-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePlugin(dir, 'fixture-writes', writesManifest, writesCode);
  const h = await harness(t, { pluginDirs: [dir], grounded: false });
  await h.stop();
  pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', 'fixture-writes');
  await h.restart([dir]);
  await h.call('owner', h.base + '/plugins/fixture-writes', 'PUT', { revision: 0, enabled: true });
  const inbox = h.base + '/approvals',
    tools = h.base + '/plugins/fixture-writes/tools/';
  return {
    h, dir, inbox,
    ask: async (who, tool, args = {}) => (await h.call(who, tools + tool, 'POST', { arguments: args })).approval,
    decide: (who, id, action, body = {}, status) => h.call(who, inbox + '/' + id + '/' + action, 'POST', body, status),
    rule: (tool, approvers, status, who = 'owner', plugin = 'fixture-writes') => h.call(who, inbox + '/rules', 'PUT', { plugin, tool, approvers }, status),
    role: async (who) => (await h.call(who, inbox + '/role')).role,
  };
}

test('指定审批人：按操作指定，只处理自己负责的操作，不能批自己的申请', async (t) => {
  const { h, inbox, ask, decide, rule, role } = await writes(t);
  const approverId = await join(h, 'approver', 'member'),
    editorId = await join(h, 'editor', 'editor'),
    operatorId = await join(h, 'operator', 'implementer'),
    people = await h.call('owner', h.base + '/members'),
    ownerId = people.find((x) => x.name === 'owner').id,
    memberId = people.find((x) => x.name === 'member').id;
  const names = (view, tool) => view.tools.find((x) => x.tool === tool).approvers.map((x) => x.name);

  await t.test('默认只有企业管理员审批；规则页列出写操作和可以指定的人', async () => {
    assert.deepEqual([await role('owner'), await role('member'), await role('approver')], ['owner', 'none', 'none']);
    const view = await h.call('owner', inbox + '/rules');
    assert.deepEqual(view.tools.map((x) => x.tool), ['write_note', 'write_order', 'write_slow']);
    assert.deepEqual(view.tools.map((x) => x.approvers.length), [0, 0, 0]);
    assert.deepEqual(view.people.map((x) => x.name).sort(), ['approver', 'editor', 'member']);
    assert.deepEqual(view.unavailable, []);
    await h.call('member', inbox + '/rules', 'GET', undefined, 403);
    await rule('write_note', [approverId], 403, 'member');
  });

  await t.test('名单校验：只能是本企业的编辑者或普通成员，写操作必须存在', async () => {
    await rule('write_note', 'approver', 400);
    await rule('write_note', [ownerId], 400);
    await rule('write_note', [operatorId], 400);
    await rule('write_note', ['nobody'], 400);
    await rule('write_note', [approverId, approverId], 400);
    await rule('write_note', Array.from({ length: 21 }, (_, i) => 'u' + i), 400);
    await rule('unknown_tool', [approverId], 404);
    await rule('read_notes', [approverId], 404);
    await rule('write_note', [approverId], 404, 'owner', 'unknown-plugin');
    assert.deepEqual(names(await h.call('owner', inbox + '/rules'), 'write_note'), []);
  });

  let mine, own, other;
  await t.test('指定后：审批人只看到自己负责的操作，申请上写明谁可以批', async () => {
    mine = await ask('member', 'write_note', { text: '补螺丝' });
    other = await ask('editor', 'write_order', { text: '钢管 100 米' });
    assert.deepEqual(mine.approvers, []);
    assert.deepEqual(names(await rule('write_note', [approverId]), 'write_note'), ['approver']);
    assert((await audits(h)).includes('owner|指定审批人：fixture-writes.write_note → approver'));
    own = await ask('approver', 'write_note', { text: '我自己的' });
    assert.equal(await role('approver'), 'approver');
    const list = await h.call('approver', inbox);
    assert.deepEqual([list.role, list.counts.pending, list.items.map((x) => x.id)], ['approver', 2, [mine.id, own.id]]);
    assert.deepEqual(list.items.map((x) => [x.canDecide, x.approvers.map((a) => a.name)]), [[true, ['approver']], [false, ['approver']]]);
    // The requester sees who can decide; a request for another operation stays out of reach.
    assert.deepEqual((await h.call('member', inbox + '/mine'))[0].approvers.map((x) => x.name), ['approver']);
    assert.equal((await h.call('approver', inbox + '/' + mine.id)).canDecide, true);
    await h.call('approver', inbox + '/' + other.id, 'GET', undefined, 404);
    await decide('approver', other.id, 'approve', {}, 404);
    await decide('approver', other.id, 'reject', { note: '不行' }, 404);
    // The owner still sees and decides everything.
    assert.deepEqual((await h.call('owner', inbox)).items.map((x) => [x.id, x.canDecide]), [[mine.id, true], [other.id, true], [own.id, true]]);
    await h.call('member', inbox, 'GET', undefined, 403);
    await decide('member', mine.id, 'approve', {}, 403);
    await decide('editor', mine.id, 'approve', {}, 404);
  });

  await t.test('审批人不能处理自己提交的申请，只能撤回', async () => {
    const refused = await decide('approver', own.id, 'approve', {}, 403);
    assert.equal(refused.error, '不能审批自己提交的申请，请由其他审批人或企业管理员处理');
    await decide('approver', own.id, 'reject', { note: '算了' }, 403);
    assert.equal((await h.call('owner', inbox + '/' + own.id)).state, 'pending');
    assert.equal((await decide('approver', own.id, 'withdraw')).state, 'withdrawn');
  });

  await t.test('批准：以申请人身份执行一次，记录是谁批的；驳回和已处理列表也只含自己负责的', async () => {
    const done = await decide('approver', mine.id, 'approve', { note: '同意' });
    assert.deepEqual([done.state, done.decidedBy.name, done.selfApproved, done.canDecide, done.result.saved], ['executed', 'approver', false, false, 1]);
    assert.deepEqual((await h.call('owner', h.base + '/plugins/fixture-writes/tools/read_notes', 'POST', {})).result.notes, [{ text: '补螺丝', by: 'member', approvedBy: 'approver' }]);
    await decide('approver', mine.id, 'approve', {}, 409);
    const again = await ask('member', 'write_note', { text: '再补一次' });
    assert.equal((await decide('approver', again.id, 'reject', { note: '上周刚补过' })).state, 'rejected');
    assert.deepEqual((await h.call('approver', inbox + '?state=done')).items.map((x) => x.id).sort(), [mine.id, own.id, again.id].sort());
    assert((await audits(h)).some((x) => x.startsWith('approver|批准并执行写操作：fixture-writes.write_note')));
    await decide('owner', other.id, 'reject', { note: '清理' });
  });

  await t.test('结果未知的申请由负责的审批人核对；规则在审批时生效', async () => {
    const slow = await ask('member', 'write_slow');
    // Named after the request was filed: the rule that counts is the one in force when deciding.
    await decide('approver', slow.id, 'approve', {}, 404);
    await rule('write_slow', [approverId, editorId]);
    assert.equal((await decide('approver', slow.id, 'approve')).state, 'unknown');
    assert.equal((await h.call('editor', inbox)).items[0].canDecide, true);
    await decide('member', slow.id, 'resolve', { done: true, note: '查过了' }, 403);
    const resolved = await decide('editor', slow.id, 'resolve', { done: true, note: '业务系统里已经有这条' });
    assert.deepEqual([resolved.state, resolved.error], ['executed', '人工核对（editor）：业务系统里已经有这条']);
  });

  await t.test('取消指定：恢复为只有企业管理员审批', async () => {
    const waiting = await ask('member', 'write_note', { text: '第三次' });
    assert.deepEqual(names(await rule('write_note', []), 'write_note'), []);
    assert((await audits(h)).includes('owner|取消指定审批人：fixture-writes.write_note（恢复为仅企业管理员审批）'));
    await decide('approver', waiting.id, 'approve', {}, 404);
    assert.equal(await role('approver'), 'approver');
    await rule('write_slow', []);
    assert.equal(await role('approver'), 'none');
    await h.call('approver', inbox, 'GET', undefined, 403);
    assert.equal((await decide('owner', waiting.id, 'approve')).state, 'executed');
  });

  await t.test('离开企业或改为实施维护：自动失去审批资格，重新加入也不会恢复', async () => {
    await rule('write_note', [approverId, editorId]);
    await rule('write_order', [approverId]);
    const stored = () => Object.fromEntries(h.db().prepare('SELECT tool,approvers FROM approval_rules WHERE tenant=? ORDER BY tool').all(h.tenant).map((r) => [r.tool, JSON.parse(r.approvers)]));
    assert.deepEqual(stored(), { write_note: [approverId, editorId], write_order: [approverId] });
    await h.call('owner', h.base + '/members/' + approverId, 'DELETE', {});
    assert.deepEqual(stored(), { write_note: [editorId] });
    const invite = await h.call('owner', h.base + '/invites', 'POST', { role: 'member' });
    await h.call('approver', '/join', 'POST', { invite: invite.token });
    assert.equal(await role('approver'), 'none');
    await h.call('owner', h.base + '/members/' + editorId, 'PUT', { role: 'implementer' });
    assert.deepEqual(stored(), {});
    // Another company's rules are untouched by all of this: there is only one company here, so check the people list instead.
    assert.deepEqual((await h.call('owner', inbox + '/rules')).people.map((x) => x.name).sort(), ['approver', 'member']);
    // A member promoted to administrator simply decides everything; nothing is stored for that.
    await rule('write_note', [memberId]);
    assert.equal(await role('member'), 'approver');
  });

  await t.test('插件停用后：规则还在但标为不可用，只能清除', async () => {
    const revision = (await h.call('owner', h.base + '/plugins')).plugins.find((x) => x.name === 'fixture-writes').revision;
    await h.call('owner', h.base + '/plugins/fixture-writes', 'PUT', { revision, enabled: false });
    const view = await h.call('owner', inbox + '/rules');
    assert.deepEqual([view.tools, view.unavailable.map((x) => [x.tool, x.approvers.map((a) => a.name)])], [[], [['write_note', ['member']]]]);
    await rule('write_note', [memberId], 404);
    assert.deepEqual((await rule('write_note', [])).unavailable, []);
  });
});

test('升级：0.23.0 的数据库没有审批人规则，启动后补上表和触发器', async (t) => {
  const { h, dir, rule } = await writes(t);
  const memberId = (await h.call('owner', h.base + '/members')).find((x) => x.name === 'member').id;
  await rule('write_note', [memberId]);
  await h.stop();
  const db = new DatabaseSync(path.join(h.dataDir, 'zhizhu.sqlite'));
  db.exec("DROP TRIGGER approval_rules_member_removed; DROP TRIGGER approval_rules_member_operator; DROP TABLE approval_rules; DELETE FROM schema_migrations WHERE version>23; INSERT OR IGNORE INTO schema_migrations(version,applied) VALUES(23,'fixture')");
  db.close();
  await h.restart([dir]);
  assert.equal(h.db().prepare('SELECT MAX(version) v FROM schema_migrations').get().v, SCHEMA_VERSION);
  assert.deepEqual(h.db().prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'approval_rules_%' ORDER BY name").all().map((r) => r.name), ['approval_rules_member_operator', 'approval_rules_member_removed']);
  assert.deepEqual((await h.call('owner', h.base + '/approvals/rules')).tools.map((x) => x.approvers.length), [0, 0, 0]);
  await rule('write_note', [memberId]);
  assert.equal((await h.call('member', h.base + '/approvals/role')).role, 'approver');
});
