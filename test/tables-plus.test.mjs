// Data tables, second part: multi-choice, links between tables, attachments, formulas, saved views
// (board and calendar), record history and date reminders; and flows built on them. Fictional data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFormula } from '../plugins/tables/formula.mjs';
import { harness, until } from './helpers/agent.mjs';

test('公式：四则运算、日期相减和加天数、IF、文字拼接；算不出来的为空；不能执行代码', () => {
  const fields = [{ id: 'f1', name: '单价', type: 'number' }, { id: 'f2', name: '数量', type: 'number' }, { id: 'f3', name: '交期', type: 'date' }, { id: 'f4', name: '名称', type: 'text' }];
  const run = (expr, values) => compileFormula(expr, fields).run(values, '2026-12-09');
  assert.equal(run('{单价} * {数量}', { f1: 12.5, f2: 4 }), 50);
  assert.equal(run('DAYS({交期}, TODAY())', { f3: '2026-12-19' }), 10);
  assert.equal(run('{交期} + 30', { f3: '2026-12-19' }), '2027-01-18');
  assert.equal(run('IF({数量} < 5, "补货", "正常")', { f2: 3 }), '补货');
  assert.equal(run('{名称} & "-" & ROUND({单价} / 3, 2)', { f4: '钢管', f1: 10 }), '钢管-3.33');
  assert.equal(run('{单价} * {数量}', { f1: 2 }), undefined);
  assert.throws(() => compileFormula('{不存在} + 1', fields), /字段不存在/);
  assert.throws(() => compileFormula('process.exit(1)', fields), /函数|写法|字符/);
});

async function company(t) {
  const h = await harness(t, { grounded: false, app: { flowIntervalMs: 100, timing: { tableSyncIntervalMs: 50, tableReminderMs: 0 } } });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  return { h, at: h.base + '/tables' };
}

test('数据表加强：多选、关联、附件、公式、保存视图、修改历史、到期提醒', async (t) => {
  const { h, at } = await company(t);
  const customers = await h.call('owner', at, 'POST', { name: '客户', fields: [{ name: '客户名', type: 'text' }] });
  const c1 = (await h.call('owner', at + '/' + customers.id + '/rows', 'POST', { values: { f1: '青葉板金（架空）' } })).row;
  await h.call('owner', at, 'POST', { name: '订单', fields: [{ name: '客户', type: 'link', table: 'nope' }] }, 400);
  let orders = await h.call('owner', at, 'POST', { name: '订单', fields: [
    { name: '品名', type: 'text' }, { name: '单价', type: 'number' }, { name: '数量', type: 'number' }, { name: '交期', type: 'date' },
    { name: '状态', type: 'select', options: ['新', '进行中', '完成'] }, { name: '标签', type: 'multi', options: ['急', '海外', '样品'] },
    { name: '客户', type: 'link', table: customers.id }, { name: '图纸', type: 'file' },
    { name: '金额', type: 'formula', expr: '{单价} * {数量}' }, { name: '剩余天数', type: 'formula', expr: 'DAYS({交期}, TODAY())' },
  ] });
  const f = Object.fromEntries(orders.fields.map((x) => [x.name, x.id]));
  const route = at + '/' + orders.id;
  const local = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const today = local(new Date()), plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return local(d); };
  const file = await h.call('owner', route + '/files', 'POST', { file: { name: 'drawing.pdf', type: 'application/pdf', base64: Buffer.from('%PDF-1.4 fictional').toString('base64') } });
  const added = await h.call('owner', route + '/rows', 'POST', { values: { [f['品名']]: '钢板', [f['单价']]: 1200, [f['数量']]: 3, [f['交期']]: plus(2), [f['状态']]: '新', [f['标签']]: '急、海外', [f['客户']]: [c1.id], [f['图纸']]: [file.id] } });
  assert.deepEqual([added.row.values[f['金额']], added.row.values[f['剩余天数']], added.row.values[f['标签']]], [3600, 2, ['急', '海外']]);
  assert.deepEqual([added.row.labels[f['客户']][0].label, added.row.labels[f['图纸']][0].name], ['青葉板金（架空）', 'drawing.pdf']);
  await h.call('owner', route + '/rows', 'POST', { values: { [f['金额']]: 5 } }, 400);
  await h.call('owner', route + '/rows', 'POST', { values: { [f['标签']]: '不存在' } }, 400);
  await h.call('owner', route + '/rows', 'POST', { values: { [f['客户']]: ['no-such-row'] } }, 400);
  await h.call('owner', route + '/rows', 'POST', { values: { [f['品名']]: '螺丝', [f['单价']]: 10, [f['数量']]: 100, [f['交期']]: plus(40), [f['状态']]: '进行中' } });
  assert.equal(Buffer.from((await h.call('owner', route + '/files/' + file.id)).base64, 'base64').toString(), '%PDF-1.4 fictional');

  // Filters on the new kinds: a formula compares as a number, a link by the name of what it points to.
  const rows = (filters) => h.call('owner', route + '/rows?' + new URLSearchParams({ filters: JSON.stringify(filters) }));
  assert.equal((await rows([{ field: f['金额'], op: 'gt', value: '2000' }])).matched, 1);
  assert.equal((await rows([{ field: f['客户'], op: 'contains', value: '青葉' }])).matched, 1);
  assert.equal((await rows([{ field: f['标签'], op: 'eq', value: '海外' }])).matched, 1);

  // A renamed field is renamed in the formulas; a field a formula uses cannot be deleted.
  orders = await h.call('owner', route + '/fields/' + f['数量'], 'PUT', { revision: orders.revision, name: '台数' });
  assert.equal(orders.fields.find((x) => x.id === f['金额']).expr, '{单价} * {台数}');
  assert.match((await h.call('owner', route + '/fields/' + f['单价'], 'DELETE', { revision: orders.revision }, 409)).error, /金额/);

  // Saved views: a board by status and a calendar by due date, kept with the table.
  await h.call('owner', route + '/views', 'PUT', { views: [{ name: '看板', kind: 'board', filters: [] }] }, 400);
  const withViews = await h.call('owner', route + '/views', 'PUT', { views: [
    { name: '按状态', kind: 'board', group: f['状态'], filters: [], hidden: [f['图纸']] },
    { name: '交期日历', kind: 'calendar', date: f['交期'], filters: [{ field: f['状态'], op: 'ne', value: '完成' }], sort: f['交期'] },
  ] });
  assert.deepEqual(withViews.views.map((v) => [v.name, v.kind]), [['按状态', 'board'], ['交期日历', 'calendar']]);

  // History: who changed what; a file that is let go of is gone.
  await h.call('owner', route + '/rows/' + added.row.id, 'PUT', { values: { [f['状态']]: '进行中', [f['图纸']]: [] } });
  const history = (await h.call('owner', route + '/rows/' + added.row.id + '/history')).history;
  assert.deepEqual(history.map((x) => x.action), ['update', 'create']);
  assert.deepEqual(history[0].changes.map((c) => [c.name, c.before, c.after]), [['状态', '新', '进行中'], ['图纸', ['drawing.pdf'], null]]);
  await h.call('owner', route + '/files/' + file.id, 'GET', undefined, 404);
  const stored = h.db().prepare("SELECT data FROM plg_tables__history LIMIT 1").get().data;
  assert.equal(stored.includes('进行中'), false);

  // Reminders: two days before the due date, once, to administrators and editors, in the bell.
  await h.call('owner', route + '/reminders', 'PUT', { reminders: [{ field: f['品名'], days: 3 }] }, 400);
  await h.call('owner', route + '/reminders', 'PUT', { reminders: [{ field: f['交期'], days: 3, label: '交期快到了' }] });
  const bell = await until(async () => { const v = await h.call('owner', h.base + '/notifications'); return v.unread ? v : null; });
  assert.match(bell.items[0].title['zh-CN'], /^数据表提醒：订单 · 交期快到了（1 条）$/);
  assert.match(bell.items[0].body['zh-CN'], /#1 钢板 · 交期 \d{4}-\d\d-\d\d（\d+ 天后）/);
  assert.match(bell.items[0].body.ja, /（\d+ 日後）/); assert.match(bell.items[0].body.en, / \(in \d+ days\)/);
  // Once only.
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await h.call('owner', h.base + '/notifications')).items.length, 1);
  void today;
});
