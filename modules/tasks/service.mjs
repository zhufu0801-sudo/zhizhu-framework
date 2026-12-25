// Scheduled and event-triggered tasks.
//
// A task is a question put to a published assistant when nobody is waiting: at a
// time of day, at an interval, or when an enabled plugin signals an event. It
// belongs to one person and runs as that person: with their role, their
// document access and their tools, checked again at every run. The answer goes
// to that person's results list and to nobody else.
//
// It goes through the same runtime as a question asked by hand, so quotas,
// budget, request traces, the usage ceiling and approval of write operations
// all apply. Nothing here executes a write: a write tool called during a task
// becomes a request in the approval inbox, as always.
import { id, now, fail, str, enumOf } from '../core/values.mjs';

export const MAX_PER_PERSON = 5,
  MAX_PER_COMPANY = 100,
  MAX_FAILURES = 3;
const EVENT = /^plugin:[a-z](?:-?[a-z0-9]){1,39}:[a-z][a-z0-9_]{1,63}$/,
  TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function installTaskSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,user TEXT NOT NULL,assistant TEXT NOT NULL,name TEXT NOT NULL,question TEXT NOT NULL,kind TEXT NOT NULL,schedule TEXT NOT NULL,state TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',next_run TEXT,last_run TEXT,failures INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 1,created TEXT NOT NULL,updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS tasks_due ON tasks(state,next_run);
    CREATE INDEX IF NOT EXISTS tasks_owner ON tasks(tenant,user);
    CREATE TABLE IF NOT EXISTS task_runs(id TEXT PRIMARY KEY,task TEXT NOT NULL,tenant TEXT NOT NULL,user TEXT NOT NULL,assistant TEXT NOT NULL,name TEXT NOT NULL,cause TEXT NOT NULL,state TEXT NOT NULL,run TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT '',tokens INTEGER NOT NULL DEFAULT 0,approvals INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL,finished TEXT,seen INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS task_runs_owner ON task_runs(tenant,user,created);
    CREATE TABLE IF NOT EXISTS task_settings(tenant TEXT PRIMARY KEY,member_tasks INTEGER NOT NULL DEFAULT 0);
    CREATE TRIGGER IF NOT EXISTS tasks_member_removed AFTER DELETE ON members BEGIN
      UPDATE tasks SET state='paused',reason='所有人已不在本企业，任务已暂停',next_run=NULL WHERE tenant=OLD.tenant AND user=OLD.user AND state='active'; END;
    CREATE TRIGGER IF NOT EXISTS tasks_member_operator AFTER UPDATE OF role ON members WHEN NEW.role='implementer' BEGIN
      UPDATE tasks SET state='paused',reason='所有人已改为实施维护，任务已暂停',next_run=NULL WHERE tenant=NEW.tenant AND user=NEW.user AND state='active'; END;`);
  // 0.32.0: where a result is also sent: { me: to the owner in the chat apps they linked, groups: [chat apps whose company group gets it] }.
  if (!db.prepare('PRAGMA table_info(tasks)').all().some((column) => column.name === 'notify'))
    db.exec("ALTER TABLE tasks ADD COLUMN notify TEXT NOT NULL DEFAULT '{}'");
  // A5: what a task is granted. grant_tools: JSON list of tool ids ('' = every read tool of the assistant);
  // grant_writes: whether it may file write requests at all. Tasks made before this get read tools only.
  const present = db.prepare('PRAGMA table_info(tasks)').all().map((column) => column.name);
  if (!present.includes('grant_tools')) db.exec("ALTER TABLE tasks ADD COLUMN grant_tools TEXT NOT NULL DEFAULT ''");
  if (!present.includes('grant_writes')) db.exec('ALTER TABLE tasks ADD COLUMN grant_writes INTEGER NOT NULL DEFAULT 0');
}

// Wall-clock parts of an instant in a time zone.
function partsAt(ms, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday) + 1 };
}
// The instant at which a time zone's clock shows the given date and time.
function zonedToUtc(year, month, day, hour, minute, timeZone) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const p = partsAt(guess, timeZone);
    guess = wall - (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - guess);
  }
  return guess;
}
// When a time-based task is due next, strictly after `from`. Event tasks have no next time.
export function nextRun(kind, schedule, from = Date.now()) {
  if (kind === 'interval') return new Date(from + schedule.hours * 3600000).toISOString();
  if (kind !== 'daily') return null;
  const [hour, minute] = schedule.time.split(':').map(Number);
  for (let offset = 0; offset < 9; offset++) {
    const day = partsAt(from + offset * 86400000, schedule.timeZone),
      at = zonedToUtc(day.year, day.month, day.day, hour, minute, schedule.timeZone);
    // The weekday is taken from the result: around a clock change the candidate can land on the neighbouring day.
    if (at > from && schedule.days.includes(partsAt(at, schedule.timeZone).weekday)) return new Date(at).toISOString();
  }
  return null;
}

export function createTasks(context, { intervalMs = 30000 } = {}) {
  const { db, get, all, run, member, owner, audit, rate } = context;
  installTaskSchema(db);
  // A run that was in progress when the service stopped has no result. It is not repeated: the next scheduled time applies.
  run("UPDATE task_runs SET state='interrupted',finished=?,error='服务在执行期间停止，这次没有结果' WHERE state='running'", now());

  const queue = [];
  let stopping = false,
    draining = null;

  const settings = (t) => ({ memberTasks: !!get('SELECT member_tasks FROM task_settings WHERE tenant=?', t)?.member_tasks });
  // Unattended runs cost tokens: administrators and editors may have tasks, ordinary members only if the company allows it.
  const mayOwn = (t, m) => m.role === 'owner' || m.role === 'editor' || (m.role === 'member' && settings(t).memberTasks);
  const nameOf = (userId) => get('SELECT name FROM users WHERE id=?', userId)?.name || '';

  // Assistants a task can use: published, with tool use switched on in the published version.
  function usable(t, aid) {
    const a = get('SELECT * FROM assistants WHERE id=? AND tenant=? AND deleted=0', aid, t),
      release = a?.release && get('SELECT snapshot FROM releases WHERE id=? AND tenant=? AND assistant=?', a.release, t, a.id);
    return release && JSON.parse(release.snapshot).config.agent?.enabled ? a : null;
  }
  const snapshotOf = (t, a) => JSON.parse(get('SELECT snapshot FROM releases WHERE id=? AND tenant=? AND assistant=?', a.release, t, a.id).snapshot);
  // With the tools of each published version that this person could grant.
  const assistants = (t, m) => all('SELECT id,name FROM assistants WHERE tenant=? AND deleted=0 ORDER BY name', t).map((row) => usable(t, row.id)).filter(Boolean)
    .map((a) => ({ id: a.id, name: a.name, ...(m ? { tools: context.agent.toolsOf(t, m, snapshotOf(t, a)) } : {}) }));
  // A5: the grant of a task. No list = every read tool; writes only when asked for and a write tool is in reach.
  function readGrant(t, m, a, body) {
    const offered = context.agent.toolsOf(t, m, snapshotOf(t, a));
    let tools = null;
    if (body.tools !== undefined && body.tools !== null) {
      if (!Array.isArray(body.tools) || body.tools.length > 50 || body.tools.some((x) => typeof x !== 'string') || new Set(body.tools).size !== body.tools.length) fail(400, '工具列表无效');
      if (body.tools.some((x) => !offered.some((tool) => tool.id === x))) fail(400, '所选工具不在这个助手的已发布版本里，或你没有权限使用');
      if (!body.tools.length) fail(400, '请至少选择一个工具，或不选（表示全部只读工具）');
      tools = body.tools;
    }
    if (body.writes !== undefined && typeof body.writes !== 'boolean') fail(400, '“允许提交写操作申请”只能是开或关');
    const writes = body.writes === true;
    if (writes && !offered.some((tool) => !tool.readOnly && (!tools || tools.includes(tool.id)))) fail(400, '所选工具里没有写操作，不需要允许提交申请');
    return { tools, writes };
  }
  const grantOf = (task) => ({ tools: task.grant_tools ? JSON.parse(task.grant_tools) : null, writes: !!task.grant_writes });

  function readSchedule(t, body) {
    const kind = enumOf(body.kind, ['daily', 'interval', 'event']),
      input = body.schedule && typeof body.schedule === 'object' && !Array.isArray(body.schedule) ? body.schedule : fail(400, '触发方式无效');
    if (kind === 'daily') {
      const days = input.days === undefined ? [1, 2, 3, 4, 5, 6, 7] : input.days;
      if (typeof input.time !== 'string' || !TIME.test(input.time)) fail(400, '时间须为 HH:MM');
      if (!Array.isArray(days) || !days.length || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7) || new Set(days).size !== days.length) fail(400, '请至少选择一天');
      if (typeof input.timeZone !== 'string' || input.timeZone.length > 60) fail(400, '时区无效');
      try { new Intl.DateTimeFormat('en-US', { timeZone: input.timeZone }); } catch { fail(400, '时区无效'); }
      return { kind, schedule: { time: input.time, days: [...days].sort(), timeZone: input.timeZone } };
    }
    if (kind === 'interval') {
      if (!Number.isInteger(input.hours) || input.hours < 1 || input.hours > 168) fail(400, '间隔须为 1–168 小时');
      return { kind, schedule: { hours: input.hours } };
    }
    const minGapMinutes = input.minGapMinutes ?? 60;
    if (typeof input.event !== 'string' || !EVENT.test(input.event) || !context.plugins.events(t).some((e) => e.id === input.event)) fail(400, '所选事件不存在或插件未启用');
    if (!Number.isInteger(minGapMinutes) || minGapMinutes < 10 || minGapMinutes > 1440) fail(400, '最短间隔须为 10–1440 分钟');
    return { kind, schedule: { event: input.event, minGapMinutes } };
  }
  // Only the company administrator may send results to a group: everyone in it reads them.
  function readNotify(t, m, body) {
    const input = body.notify === undefined ? {} : body.notify;
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, '推送设置无效');
    const groups = input.groups === undefined ? [] : input.groups;
    if (typeof (input.me ?? false) !== 'boolean' || !Array.isArray(groups) || groups.length > 5 || groups.some((g) => typeof g !== 'string') || new Set(groups).size !== groups.length) fail(400, '推送设置无效');
    if (groups.length && m.role !== 'owner') fail(403, '只有企业管理员可以把结果推送到群');
    const available = context.channels?.enabled(t) || [];
    if (groups.some((g) => !available.includes(g))) fail(400, '所选聊天软件未启用');
    return { me: input.me === true, groups };
  }
  const grantText = (grant) => (grant.tools ? '可用工具 ' + grant.tools.length + ' 个' : '可用全部只读工具') + (grant.writes ? '，可提交写操作申请' : '，不能提交写操作申请');
  function describe(kind, schedule) {
    if (kind === 'daily') return '每天 ' + schedule.time + (schedule.days.length === 7 ? '' : '（周 ' + schedule.days.join('、') + '）');
    return kind === 'interval' ? '每 ' + schedule.hours + ' 小时' : '事件 ' + schedule.event;
  }

  function view(task, withOwner) {
    return {
      id: task.id, name: task.name, question: task.question,
      assistant: { id: task.assistant, name: get('SELECT name FROM assistants WHERE id=? AND tenant=?', task.assistant, task.tenant)?.name || '' },
      kind: task.kind, schedule: JSON.parse(task.schedule), state: task.state, reason: task.reason, notify: { me: false, groups: [], ...JSON.parse(task.notify || '{}') }, grant: grantOf(task),
      nextRun: task.next_run, lastRun: task.last_run, failures: task.failures, revision: task.revision, created: task.created,
      ...(withOwner ? { owner: { id: task.user, name: nameOf(task.user) } } : {}),
    };
  }
  // One finished or failed run, with the answer if it was kept and the person may still see it.
  function resultView(t, m, row) {
    const stored = row.run ? context.agent.stored(t, m, row.run) : null;
    return {
      id: row.id, task: row.task, name: row.name, cause: row.cause, state: row.state, error: row.error, created: row.created, finished: row.finished, seen: !!row.seen, approvals: row.approvals,
      ...(stored ? { answer: stored.answer, hidden: !!stored.hidden, steps: stored.steps.map((step) => ({ tool: step.tool || step.name, title: step.title || null, ok: !!step.ok })) } : row.run ? { cleared: true } : {}),
    };
  }

  async function perform(task, cause) {
    const runId = id();
    run('INSERT INTO task_runs(id,task,tenant,user,assistant,name,cause,state,created) VALUES(?,?,?,?,?,?,?,?,?)', runId, task.id, task.tenant, task.user, task.assistant, task.name, cause, 'running', now());
    let state = 'done',
      error = '',
      answer = '',
      stored = '',
      tokens = 0,
      approvals = 0;
    try {
      // Everything is looked up now, not when the task was created: roles, assistants and releases change.
      const m = member(task.tenant, task.user);
      if (!mayOwn(task.tenant, m)) fail(403, '企业没有允许这个角色使用定时任务');
      const user = get('SELECT id,email,name FROM users WHERE id=?', task.user),
        a = usable(task.tenant, task.assistant);
      if (!a) fail(409, '助手已删除、未发布，或已发布版本没有开启工具调用');
      if (!context.governance.settings(task.tenant).storeHistory) fail(409, '企业关闭了历史保存，定时任务的结果无处存放');
      const result = await context.agent.run(task.tenant, user, m, a, { question: task.question }, { scheduled: true, grant: grantOf(task) });
      tokens = result.totalTokens || 0;
      if (result.paused) {
        // Nobody is there to confirm going past the usage ceiling: the saved state is dropped and the run ends.
        await context.agent.ask(task.tenant, user, m, a, { stop: result.pause.id });
        state = 'stopped';
        error = '超出单次任务用量上限，没有人确认继续，已停止';
      } else {
        approvals = result.approvals.length;
        if (result.historyStored) { stored = result.id; answer = result.answer; }
        else error = '这次的回答没有保存：回答用到了实时个人记录，这类内容不留存';
      }
    } catch (failure) {
      state = 'failed';
      error = Number.isInteger(failure?.status) ? String(failure.message).slice(0, 300) : '执行出错';
      if (!Number.isInteger(failure?.status)) console.error(JSON.stringify({ event: 'task_failed', task: task.id, error: String(failure?.message || failure).slice(0, 300) }));
    }
    run('UPDATE task_runs SET state=?,run=?,error=?,tokens=?,approvals=?,finished=? WHERE id=?', state, stored, error, tokens, approvals, now(), runId);
    // An answer goes to a chat app only when it was kept for the owner: live personal records never leave this way.
    context.channels?.taskFinished(task, { state: state === 'done' && !stored ? 'kept_back' : state, answer, error });
    if (state === 'done') run('UPDATE tasks SET failures=0 WHERE id=?', task.id);
    else {
      // A task that keeps failing stops itself instead of spending quota every time it is due.
      const failures = (get('SELECT failures FROM tasks WHERE id=?', task.id)?.failures ?? 0) + 1;
      if (failures >= MAX_FAILURES) run("UPDATE tasks SET failures=?,state='paused',next_run=NULL,reason=? WHERE id=? AND state='active'", failures, '连续 ' + MAX_FAILURES + ' 次没有成功，已自动暂停。最近一次：' + error, task.id);
      else run('UPDATE tasks SET failures=? WHERE id=?', failures, task.id);
    }
  }
  // Runs every task that is due, one after another.
  async function due() {
    for (;;) {
      if (stopping) return;
      const task = get("SELECT * FROM tasks WHERE state='active' AND next_run IS NOT NULL AND next_run<=? ORDER BY next_run,id LIMIT 1", now());
      if (!task) return;
      // The next time is stored before the run starts, so a crash cannot make a task run in a loop,
      // and however long the service was down a task is caught up once, not once per missed time.
      if (!run("UPDATE tasks SET next_run=?,last_run=? WHERE id=? AND state='active' AND next_run=?", nextRun(task.kind, JSON.parse(task.schedule)), now(), task.id, task.next_run).changes) continue;
      await perform(task, task.kind === 'event' ? 'event' : 'schedule');
    }
  }
  function drain() {
    if (draining || stopping) return draining;
    draining = (async () => {
      while (queue.length && !stopping) {
        try { await queue.shift()(); }
        catch (failure) { console.error(JSON.stringify({ event: 'task_queue_failed', error: String(failure?.message || failure).slice(0, 300) })); }
      }
    })().finally(() => {
      draining = null;
      if (queue.length && !stopping) drain();
    });
    return draining;
  }
  const kick = (work = due) => {
    queue.push(work);
    return drain();
  };
  const timer = setInterval(() => kick(), Math.max(20, intervalMs));
  timer.unref();

  // An enabled plugin reports that something happened. No data comes with it: the task's own
  // question decides what to look up, so an event cannot carry instructions to the model.
  function signal(t, event) {
    const at = now();
    let started = 0;
    for (const task of all("SELECT * FROM tasks WHERE tenant=? AND kind='event' AND state='active' AND next_run IS NULL", t)) {
      const schedule = JSON.parse(task.schedule);
      if (schedule.event !== event) continue;
      if (task.last_run && Date.parse(at) - Date.parse(task.last_run) < schedule.minGapMinutes * 60000) continue;
      started += Number(run('UPDATE tasks SET next_run=? WHERE id=? AND next_run IS NULL', at, task.id).changes);
    }
    if (started) kick();
    return started;
  }

  function create(t, u, m, body) {
    if (!mayOwn(t, m)) fail(403, '企业没有允许普通成员使用定时任务');
    if (!context.governance.settings(t).storeHistory) fail(409, '企业关闭了历史保存，定时任务的结果无处存放');
    const name = str(body.name, 60),
      question = str(body.question, 2000),
      a = usable(t, str(body.assistant, 100)) || fail(409, '助手不存在、未发布，或已发布版本没有开启工具调用'),
      { kind, schedule } = readSchedule(t, body),
      notify = readNotify(t, m, body),
      grant = readGrant(t, m, a, body);
    if (get('SELECT COUNT(*) n FROM tasks WHERE tenant=? AND user=?', t, u.id).n >= MAX_PER_PERSON) fail(409, '每人最多 ' + MAX_PER_PERSON + ' 个定时任务');
    if (get('SELECT COUNT(*) n FROM tasks WHERE tenant=?', t).n >= MAX_PER_COMPANY) fail(409, '本企业的定时任务数量已达上限');
    rate('task-change:' + u.id, 20);
    const taskId = id(),
      at = now();
    run('INSERT INTO tasks(id,tenant,user,assistant,name,question,kind,schedule,state,next_run,created,updated,notify,grant_tools,grant_writes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      taskId, t, u.id, a.id, name, question, kind, JSON.stringify(schedule), 'active', nextRun(kind, schedule), at, at, JSON.stringify(notify), grant.tools ? JSON.stringify(grant.tools) : '', grant.writes ? 1 : 0);
    audit(t, u.id, '创建定时任务：' + name + '（助手 ' + a.name + '，' + describe(kind, schedule) + '；' + grantText(grant) + '）');
    return view(get('SELECT * FROM tasks WHERE id=?', taskId));
  }
  function update(t, u, m, task, body) {
    if (!mayOwn(t, m)) fail(403, '企业没有允许普通成员使用定时任务');
    if (body.revision !== task.revision) fail(409, '任务已变化，请刷新');
    const name = str(body.name, 60),
      question = str(body.question, 2000),
      a = usable(t, str(body.assistant, 100)) || fail(409, '助手不存在、未发布，或已发布版本没有开启工具调用'),
      { kind, schedule } = readSchedule(t, body),
      notify = readNotify(t, m, body),
      grant = readGrant(t, m, a, body);
    rate('task-change:' + u.id, 20);
    run('UPDATE tasks SET assistant=?,name=?,question=?,kind=?,schedule=?,notify=?,grant_tools=?,grant_writes=?,next_run=?,revision=revision+1,updated=? WHERE id=? AND revision=?',
      a.id, name, question, kind, JSON.stringify(schedule), JSON.stringify(notify), grant.tools ? JSON.stringify(grant.tools) : '', grant.writes ? 1 : 0, task.state === 'active' ? nextRun(kind, schedule) : null, now(), task.id, task.revision);
    audit(t, u.id, '修改定时任务：' + name + '（助手 ' + a.name + '，' + describe(kind, schedule) + '；' + grantText(grant) + '）');
    return view(get('SELECT * FROM tasks WHERE id=?', task.id));
  }

  async function routes({ t, m, u, p, method, body }) {
    const target = p[4],
      action = p[5];
    if (!target) {
      if (method === 'GET') {
        const mine = all('SELECT * FROM tasks WHERE tenant=? AND user=? ORDER BY created,id', t, u.id);
        return {
          settings: settings(t),
          canCreate: mayOwn(t, m),
          limits: { perPerson: MAX_PER_PERSON, failures: MAX_FAILURES },
          tasks: mine.map((task) => view(task)),
          unseen: get("SELECT COUNT(*) n FROM task_runs WHERE tenant=? AND user=? AND seen=0 AND state<>'running'", t, u.id).n,
          assistants: assistants(t, m),
          events: context.plugins.events(t),
          channels: (context.channels?.enabled(t) || []),
          // The administrator sees that tasks exist and can stop them; what they answered stays with their owners.
          ...(m.role === 'owner' ? { all: all('SELECT * FROM tasks WHERE tenant=? ORDER BY created,id', t).map((task) => view(task, true)) } : {}),
        };
      }
      if (method === 'POST') return create(t, u, m, body);
      return undefined;
    }
    if (target === 'settings' && !action && method === 'PUT') {
      owner(m);
      if (typeof body.memberTasks !== 'boolean') fail(400, '设置无效');
      run('INSERT INTO task_settings(tenant,member_tasks) VALUES(?,?) ON CONFLICT(tenant) DO UPDATE SET member_tasks=excluded.member_tasks', t, body.memberTasks ? 1 : 0);
      audit(t, u.id, (body.memberTasks ? '允许' : '不再允许') + '普通成员使用定时任务');
      return settings(t);
    }
    if (target === 'results') {
      if (!action && method === 'GET') return all('SELECT * FROM task_runs WHERE tenant=? AND user=? ORDER BY created DESC,rowid DESC LIMIT 50', t, u.id).map((row) => resultView(t, m, row));
      if (action === 'seen' && method === 'POST') {
        run("UPDATE task_runs SET seen=1 WHERE tenant=? AND user=? AND state<>'running'", t, u.id);
        return { unseen: 0 };
      }
      return undefined;
    }
    const task = get('SELECT * FROM tasks WHERE id=? AND tenant=?', target, t);
    // Other people's tasks exist only for the administrator, and only to pause or delete them.
    if (!task || (task.user !== u.id && m.role !== 'owner')) fail(404, '任务不存在');
    const mine = task.user === u.id;
    if (!action && method === 'PUT' && mine) return update(t, u, m, task, body);
    if (!action && method === 'DELETE') {
      run('DELETE FROM tasks WHERE id=?', task.id);
      audit(t, u.id, '删除定时任务：' + task.name + (mine ? '' : '（所有人 ' + nameOf(task.user) + '）'));
      return { ok: true };
    }
    if (method !== 'POST') return undefined;
    if (action === 'pause') {
      if (run("UPDATE tasks SET state='paused',next_run=NULL,reason=?,updated=? WHERE id=? AND state='active'", mine ? '' : '已由企业管理员暂停', now(), task.id).changes)
        audit(t, u.id, '暂停定时任务：' + task.name + (mine ? '' : '（所有人 ' + nameOf(task.user) + '）'));
      return view(get('SELECT * FROM tasks WHERE id=?', task.id), !mine);
    }
    if (action === 'resume' && mine) {
      if (!mayOwn(t, m)) fail(403, '企业没有允许普通成员使用定时任务');
      if (run("UPDATE tasks SET state='active',failures=0,reason='',next_run=?,updated=? WHERE id=? AND state='paused'", nextRun(task.kind, JSON.parse(task.schedule)), now(), task.id).changes)
        audit(t, u.id, '恢复定时任务：' + task.name);
      return view(get('SELECT * FROM tasks WHERE id=?', task.id));
    }
    if (action === 'run' && mine) {
      // Asked for by hand, executed by the same queue: tasks never run side by side.
      if (!mayOwn(t, m)) fail(403, '企业没有允许普通成员使用定时任务');
      rate('task-run:' + u.id, 5);
      if (get("SELECT 1 FROM task_runs WHERE task=? AND state='running'", task.id)) fail(409, '这个任务正在执行');
      run('UPDATE tasks SET last_run=? WHERE id=?', now(), task.id);
      kick(() => perform(get('SELECT * FROM tasks WHERE id=?', task.id) || task, 'manual'));
      return { queued: true };
    }
    return undefined;
  }

  return {
    routes,
    signal,
    close: async () => {
      stopping = true;
      clearInterval(timer);
      await draining;
    },
  };
}
