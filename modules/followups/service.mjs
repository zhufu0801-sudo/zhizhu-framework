// C3: 跟进 — a task that runs over days: "until the supplier gives a delivery date", "until the customer pays".
// It watches one field of one record of a data table, checked every few hours as the person who set it up:
//   filled   the field has something in it (a delivery date is entered)
//   equals   the field is a given value (状态 = 已付款)
//   changed  the field is no longer what it was when the follow-up started
// Each check is written down; while it waits it reminds the owner at the chosen interval; past the deadline it is
// marked overdue and the company administrators hear of it once; when the condition is met the owner hears of it.
// Everything is in the database: after a restart the next due check simply runs (nothing kept in memory).
//   /api/workspaces/<t>/followups            GET (mine; administrators: all) · POST { title, table, row, field, op, value?, everyHours, remindHours, deadline? }
//   /api/workspaces/<t>/followups/<id>       PUT { action: 'cancel' | 'done', note } · POST …/<id>/check (now)
import { id as newId, fail, str, now, localDay, localTime } from '../core/values.mjs';

export const OPS = Object.freeze(['filled', 'equals', 'changed']);
const LOG_MAX = 100, MAX_OPEN = 50;
const L3 = (zh, ja, en) => ({ 'zh-CN': zh, ja, en });
const show = (v) => (v === undefined || v === null ? '' : Array.isArray(v) ? v.join('、') : String(v));
// Whether the condition is met for this value (pure: tested on its own).
export function met(op, value, wanted, base) {
  const v = show(value).trim();
  if (op === 'filled') return v !== '';
  if (op === 'equals') return v === String(wanted ?? '').trim();
  if (op === 'changed') return v !== show(base).trim();
  return false;
}

export function createFollowups(context, { intervalMs = 60000 } = {}) {
  const { db, get, all, run, audit } = context;
  db.exec(`CREATE TABLE IF NOT EXISTS followups(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,owner TEXT NOT NULL,title TEXT NOT NULL,target TEXT NOT NULL,every_hours INTEGER NOT NULL,remind_hours INTEGER NOT NULL,deadline TEXT NOT NULL DEFAULT '',state TEXT NOT NULL,next_check TEXT NOT NULL,last_remind TEXT NOT NULL,log TEXT NOT NULL DEFAULT '[]',created TEXT NOT NULL,finished TEXT NOT NULL DEFAULT '',note TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS followups_due ON followups(state,next_check);`);
  const userOf = (userId) => get('SELECT id,name FROM users WHERE id=?', userId);
  const owners = (t) => all("SELECT user FROM members WHERE tenant=? AND role='owner'", t).map((x) => x.user);
  const later = (hours, from = Date.now()) => new Date(from + hours * 3600000).toISOString();
  const view = (r) => ({ id: r.id, title: r.title, target: JSON.parse(r.target), everyHours: r.every_hours, remindHours: r.remind_hours, deadline: r.deadline, state: r.state, nextCheck: r.next_check, created: r.created, finished: r.finished, note: r.note, owner: { id: r.owner, name: userOf(r.owner)?.name || '' }, log: JSON.parse(r.log).slice(-20).reverse() });
  const notify = (t, r, users, title, body, urgent = false) => { try { context.notifications.notify(t, users, { kind: 'task', title, body, link: '/me', urgent, matter: 'followup:' + r.id }); } catch { /* best effort */ } };

  async function read(t, r) {
    const target = JSON.parse(r.target), user = userOf(r.owner);
    if (!user) throw Object.assign(Error('跟进的建立人已不在'), { status: 409 });
    const out = await context.plugins.call(t, user, 'tables', 'GET', [target.table, 'rows', target.row]);
    return out.row.values?.[target.field];
  }
  // One check: write it down, and decide what follows. Returns the follow-up as it stands after.
  async function check(t, r, manual = false) {
    const target = JSON.parse(r.target), at = now(), log = JSON.parse(r.log);
    let result, value;
    try {
      value = await read(t, r);
      result = met(target.op, value, target.value, target.base) ? 'met' : 'waiting';
    } catch (error) {
      result = 'error';
      value = String(error?.message || error).slice(0, 200);
    }
    log.push({ at, result, value: show(value).slice(0, 200), ...(manual ? { manual: true } : {}) });
    const keep = JSON.stringify(log.slice(-LOG_MAX));
    if (result === 'met') {
      run("UPDATE followups SET state='done',finished=?,log=?,next_check='' WHERE id=? AND state IN ('waiting','overdue')", at, keep, r.id);
      notify(t, r, [r.owner], L3('跟进完成：' + r.title, 'フォロー完了：' + r.title, 'Follow-up done: ' + r.title), L3('“' + target.fieldName + '”现在是：' + show(value), '「' + target.fieldName + '」は現在：' + show(value), ' + target.fieldName +  is now: ' + show(value)));
      audit(t, r.owner, '跟进完成：' + r.title);
      return view(get('SELECT * FROM followups WHERE id=?', r.id));
    }
    const overdue = r.state === 'waiting' && r.deadline && localDay(0, at) > r.deadline;
    const remind = !overdue && Date.parse(at) - Date.parse(r.last_remind) >= r.remind_hours * 3600000;
    run('UPDATE followups SET log=?,next_check=?' + (overdue ? ",state='overdue'" : '') + (remind ? ',last_remind=?' : '') + ' WHERE id=?', keep, later(r.every_hours), ...(remind ? [at] : []), r.id);
    const days = Math.max(1, Math.round((Date.now() - Date.parse(r.created)) / 86400000));
    if (overdue) notify(t, r, [...new Set([r.owner, ...owners(t)])], L3('跟进已过期限：' + r.title, 'フォローが期限を過ぎました：' + r.title, 'Follow-up overdue: ' + r.title), L3(
      '期限 ' + r.deadline + '，“' + target.fieldName + '”还没有' + (target.op === 'equals' ? '变成“' + target.value + '”' : target.op === 'filled' ? '填上' : '变化'),
      '期限 ' + r.deadline + '。「' + target.fieldName + '」はまだ' + (target.op === 'equals' ? '「' + target.value + '」になっていません' : target.op === 'filled' ? '入力されていません' : '変わっていません'),
      'Due ' + r.deadline + '; "' + target.fieldName + '" ' + (target.op === 'equals' ? 'is not "' + target.value + '" yet' : target.op === 'filled' ? 'is still empty' : 'has not changed yet')), true);
    else if (remind && result === 'waiting') notify(t, r, [r.owner], L3('还在等：' + r.title, 'まだ待っています：' + r.title, 'Still waiting: ' + r.title), ((next) => L3('已等 ' + days + ' 天，下次检查 ' + next, days + ' 日経過。次の確認 ' + next, days + ' day(s) so far; next check ' + next))(localTime(later(r.every_hours))));
    else if (result === 'error' && remind) notify(t, r, [r.owner], L3('跟进检查出错：' + r.title, 'フォローの確認でエラー：' + r.title, 'Follow-up check failed: ' + r.title), show(value));
    return view(get('SELECT * FROM followups WHERE id=?', r.id));
  }
  let ticking = false;
  async function tick() {
    if (ticking) return 0;
    ticking = true;
    try {
      const due = all("SELECT * FROM followups WHERE state IN ('waiting','overdue') AND next_check<=? ORDER BY next_check LIMIT 50", now());
      for (const r of due) await check(r.tenant, r).catch((error) => console.error(JSON.stringify({ event: 'followup_failed', id: r.id, error: String(error?.message || error).slice(0, 200) })));
      return due.length;
    } finally { ticking = false; }
  }
  const timer = setInterval(() => { tick().catch(() => {}); }, intervalMs);
  timer.unref?.();

  async function create(t, u, b) {
    if (get("SELECT COUNT(*) n FROM followups WHERE tenant=? AND owner=? AND state IN ('waiting','overdue')", t, u.id).n >= MAX_OPEN) fail(409, '你进行中的跟进已经有 ' + MAX_OPEN + ' 个，请先结束一些');
    const title = str(b.title, 80);
    const op = OPS.includes(b.op) ? b.op : fail(400, '条件只能是：填上了、等于某个值、有变化');
    const everyHours = Number(b.everyHours ?? 6), remindHours = Number(b.remindHours ?? 24);
    if (!Number.isInteger(everyHours) || everyHours < 1 || everyHours > 72) fail(400, '检查间隔为 1 到 72 小时');
    if (!Number.isInteger(remindHours) || remindHours < everyHours || remindHours > 24 * 14) fail(400, '提醒间隔不能短于检查间隔，最长 14 天');
    const deadline = b.deadline ? (/^\d{4}-\d{2}-\d{2}$/.test(String(b.deadline)) && String(b.deadline) >= localDay() ? String(b.deadline) : fail(400, '期限要是今天或以后的日期')) : '';
    // Read once as this person: the record must exist and the field must be visible to them.
    const table = await context.plugins.call(t, u, 'tables', 'GET', [String(b.table || '')]);
    const field = table.fields.find((f) => f.id === b.field || f.name === b.field) || fail(400, '这张表没有这个字段（或你看不到它）');
    const rowId = String(b.row || '').trim();
    const rows = /^\d+$/.test(rowId) ? (await context.plugins.call(t, u, 'tables', 'GET', [table.id, 'rows'], undefined, { limit: 1000 })).rows.filter((x) => String(x.no) === rowId) : [];
    const row = rows[0] || (await context.plugins.call(t, u, 'tables', 'GET', [table.id, 'rows', rowId]).then((x) => x.row).catch(() => null)) || fail(404, '没有这条记录（可以填记录编号）');
    const base = row.values[field.id];
    if (op === 'equals' && !String(b.value ?? '').trim()) fail(400, '“等于”要写出要等的值');
    if (op !== 'changed' && met(op, base, b.value, base)) fail(409, '这个条件现在已经满足了，不需要跟进');
    const target = { table: table.id, tableName: table.name, row: row.id, no: row.no, field: field.id, fieldName: field.name, op, ...(op === 'equals' ? { value: String(b.value).trim().slice(0, 200) } : {}), ...(op === 'changed' ? { base: show(base) } : {}) };
    const followupId = newId(), at = now();
    run('INSERT INTO followups(id,tenant,owner,title,target,every_hours,remind_hours,deadline,state,next_check,last_remind,log,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      followupId, t, u.id, title, JSON.stringify(target), everyHours, remindHours, deadline, 'waiting', later(everyHours), at, JSON.stringify([{ at, result: 'start', value: show(base).slice(0, 200) }]), at);
    audit(t, u.id, '开始跟进：' + title + '（' + table.name + ' #' + row.no + ' · ' + field.name + '）');
    return view(get('SELECT * FROM followups WHERE id=?', followupId));
  }
  async function routes({ t, m, u, p, method, body = {} }) {
    if (m.role === 'implementer') fail(403, '实施维护账号不能使用跟进');
    const fid = p[4], action = p[5];
    const mine = (r) => r && r.tenant === t && (r.owner === u.id || m.role === 'owner');
    if (!fid && method === 'GET')
      return { items: (m.role === 'owner' ? all('SELECT * FROM followups WHERE tenant=? ORDER BY created DESC LIMIT 200', t) : all('SELECT * FROM followups WHERE tenant=? AND owner=? ORDER BY created DESC LIMIT 200', t, u.id)).map(view) };
    if (!fid && method === 'POST') return create(t, u, body);
    const r = get('SELECT * FROM followups WHERE id=?', String(fid));
    if (!mine(r)) fail(404, '跟进不存在');
    if (action === 'check' && method === 'POST') {
      if (!['waiting', 'overdue'].includes(r.state)) fail(409, '这个跟进已经结束');
      return check(t, r, true);
    }
    if (!action && method === 'PUT') {
      if (!['waiting', 'overdue'].includes(r.state)) fail(409, '这个跟进已经结束');
      const to = body.action === 'cancel' ? 'cancelled' : body.action === 'done' ? 'done' : fail(400, '只能取消或标记完成');
      const note = str(body.note ?? '', 200, false);
      if (to === 'done' && !note) fail(400, '手动标记完成时请写一句原因');
      const log = JSON.parse(r.log);
      log.push({ at: now(), result: to, value: note, by: u.name || '' });
      run("UPDATE followups SET state=?,finished=?,note=?,log=?,next_check='' WHERE id=?", to, now(), note, JSON.stringify(log.slice(-LOG_MAX)), r.id);
      audit(t, u.id, (to === 'done' ? '手动结束跟进：' : '取消跟进：') + r.title + (note ? '（' + note + '）' : ''));
      return view(get('SELECT * FROM followups WHERE id=?', r.id));
    }
    return undefined;
  }
  return { routes, tick, close: () => clearInterval(timer), mineOpen: (t, userId) => all("SELECT * FROM followups WHERE tenant=? AND owner=? AND state IN ('waiting','overdue') ORDER BY next_check LIMIT 20", t, userId).map(view) };
}
