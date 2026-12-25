// C3 跟进 (a task over days, kept in the database) and A3 我的工作台. Fictional data in temporary companies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers/agent.mjs';
import { met } from '../modules/followups/service.mjs';

test('跟进的条件：填上了、等于、有变化', () => {
  assert.equal(met('filled', '', null, ''), false);
  assert.equal(met('filled', '2026-12-20', null, ''), true);
  assert.equal(met('equals', '已付款', '已付款', ''), true);
  assert.equal(met('equals', '未付款', '已付款', ''), false);
  assert.equal(met('changed', '生产中', null, '已批准'), true);
  assert.equal(met('changed', ['A', 'B'], null, 'A、B'), false);
});

async function company(t) {
  const h = await harness(t, { grounded: false, app: { followupIntervalMs: 20 } });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  const table = await h.call('owner', h.base + '/tables', 'POST', { name: '采购跟踪（架空）', editAccess: 'all', fields: [{ name: '单号', type: 'text' }, { name: '供应商', type: 'text' }, { name: '回复交期', type: 'date' }, { name: '状态', type: 'select', options: ['已下单', '已回复', '已到货'] }] });
  const route = h.base + '/tables/' + table.id;
  const row = (await h.call('owner', route + '/rows', 'POST', { values: { f1: 'PO-0012', f2: '华纺面料（架空）', f4: '已下单' } })).row;
  return { h, table, route, row };
}

test('跟进：每次检查都记下；没满足就按间隔提醒；过期限通知管理员；满足后自动完成；重启后照样继续；只看自己的；越权和边界', async (t) => {
  const { h, table, route, row } = await company(t);
  const F = h.base + '/followups';
  // Edge: bad intervals; the condition already met; an unknown record.
  await h.call('member', F, 'POST', { title: 'x', table: table.id, row: String(row.no), field: 'f3', op: 'filled', everyHours: 0 }, 400);
  await h.call('member', F, 'POST', { title: 'x', table: table.id, row: String(row.no), field: 'f3', op: 'filled', everyHours: 6, remindHours: 2 }, 400);
  assert.match((await h.call('member', F, 'POST', { title: 'x', table: table.id, row: String(row.no), field: 'f4', op: 'equals', value: '已下单' }, 409)).error, /已经满足/);
  await h.call('member', F, 'POST', { title: 'x', table: table.id, row: '999', field: 'f3', op: 'filled' }, 404);
  // Normal.
  const f = await h.call('member', F, 'POST', { title: '催华纺回复交期', table: table.id, row: String(row.no), field: '回复交期', op: 'filled', everyHours: 1, remindHours: 1, deadline: '2099-01-01' });
  assert.deepEqual([f.state, f.target.fieldName, f.target.no], ['waiting', '回复交期', row.no]);
  // Another person does not see it; the administrator does.
  const invite = await h.call('owner', h.base + '/invites', 'POST', { role: 'editor' });
  await h.call('other', '/register', 'POST', { email: 'other@agent.test', password: 'test-password-123', name: 'other', invite: invite.token });
  assert.equal((await h.call('other', F)).items.length, 0);
  await h.call('other', F + '/' + f.id + '/check', 'POST', {}, 404);
  await h.call('owner', F + '/' + f.id + '/check', 'POST', {});
  assert.equal((await h.call('owner', F)).items.length, 1);
  // A check that is not yet met is logged.
  const db = h.db();
  db.prepare("UPDATE followups SET next_check='2000-01-01T00:00:00.000Z', last_remind='2000-01-01T00:00:00.000Z' WHERE id=?").run(f.id);
  // Nothing is kept in memory: the timer picks up what is due in the database.
  const before = db.prepare('SELECT COUNT(*) n FROM notifications').get().n;
  await waitTick(h, f.id, 3);
  const after = db.prepare('SELECT * FROM followups WHERE id=?').get(f.id);
  assert.equal(JSON.parse(after.log).filter((x) => x.result === 'waiting').length >= 1, true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notifications').get().n > before, true, 'reminded');
  // The reminder names the next check in the company's time, not in UTC.
  const said = db.prepare("SELECT body FROM notifications WHERE title LIKE '%还在等%' ORDER BY rowid DESC LIMIT 1").get().body;
  const next = /下次检查 (\d{4}-\d\d-\d\d \d\d:\d\d)/.exec(said)[1];
  assert(Math.abs(new Date(next.replace(' ', 'T')).getTime() - Date.now() - 3600000) < 120000, next);
  // Overdue: the deadline is past → administrators hear of it.
  db.prepare("UPDATE followups SET deadline='2000-01-01', next_check='2000-01-01T00:00:00.000Z' WHERE id=?").run(f.id);
  await waitTick(h, f.id, 4);
  assert.equal(db.prepare('SELECT state FROM followups WHERE id=?').get(f.id).state, 'overdue');
  const ownerId = (await h.call('owner', '/me')).user.id;
  assert(db.prepare("SELECT title FROM notifications WHERE user=? AND title LIKE '%跟进已过期限%'").all(ownerId).length >= 1);
  // The supplier answers: the date is entered → done at the next check (also by "check now").
  await h.call('member', route + '/rows/' + row.id, 'PUT', { values: { f3: '2026-12-28' } });
  const done = await h.call('member', F + '/' + f.id + '/check', 'POST', {});
  assert.equal(done.state, 'done');
  assert.equal(done.log[0].result, 'met');
  await h.call('member', F + '/' + f.id + '/check', 'POST', {}, 409);
  // Marking done by hand needs a reason.
  const g = await h.call('member', F, 'POST', { title: '等到货', table: table.id, row: String(row.no), field: 'f4', op: 'equals', value: '已到货' });
  await h.call('member', F + '/' + g.id, 'PUT', { action: 'done' }, 400);
  assert.equal((await h.call('member', F + '/' + g.id, 'PUT', { action: 'done', note: '电话确认已到' })).state, 'done');
  // The workbench shows what waits for this person.
  const day = await h.call('member', h.base + '/my-day');
  assert.deepEqual(Object.keys(day.counts).sort(), ['captures', 'followups', 'mine', 'toDecide', 'unread']);
  assert(day.counts.unread >= 1);
  assert.equal(day.followups.length, 0);
});

async function waitTick(h, id, minLog) {
  for (let i = 0; i < 100; i++) {
    const r = h.db().prepare('SELECT log FROM followups WHERE id=?').get(id);
    if (JSON.parse(r.log).length >= minLog) return;
    await new Promise((res) => setTimeout(res, 30));
  }
  throw Error('no tick');
}

test('工作台：等我审批的申请和我的申请；没有审批权限的人看不到别人的申请', async (t) => {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/inventory/products', 'POST', { code: 'P-1', name: '钢管（架空）', unit: '根', opening: 0, safety: 0, price: 100 });
  await h.call('member', h.base + '/plugins/inventory/tools/inventory_create_order', 'POST', { arguments: { kind: 'purchase', lines: JSON.stringify([{ code: 'P-1', qty: 3 }]) } });
  assert.equal((await h.call('owner', h.base + '/my-day')).counts.toDecide, 1);
  const mine = await h.call('member', h.base + '/my-day');
  assert.deepEqual([mine.counts.mine, mine.counts.toDecide], [1, 0]);
});
