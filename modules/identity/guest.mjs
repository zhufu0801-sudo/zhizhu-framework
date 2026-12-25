// 访客入口 (docs/GUEST-ENTRANCE.md): a page anyone can open without signing in, for one company with demo data.
// Every visitor gets a throw-away user of their own. They are never rows in `members`, so member lists, notices
// and approvals do not know them. What they may call is the list in guestMayCall(): everything else is refused,
// a new interface included, until it is added here.
import { id, now, fail } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
const SESSION_HOURS = 12,
  // New visitors: per address in ten minutes, and in total per day.
  PER_ADDRESS = 20,
  PER_DAY = 300,
  // One question can need several model requests (each "confirm sending" of the privacy shield continues it).
  RESUMES_PER_QUESTION = 4;
export const GUEST_REFUSED = '访客只能查看和提问，不能修改数据和设置';
// Pages of the production plugin that only show data. Links to the other systems (link/…) stay closed: whoever may
// read them is let into those systems as an administrator.
const MACHINERY = new Set(['parts', 'suppliers', 'models', 'bom', 'compare', 'ecn', 'common', 'orders', 'mrp', 'pos', 'stock', 'moves', 'service', 'machines', 'prices', 'settings']);
// p: the path split at '/', starting with 'api'. The company itself is checked by the caller.
export function guestMayCall(method, p) {
  const [resource, a, b, c, ...rest] = p.slice(3);
  if (rest.length) return false;
  if (resource === 'portal') {
    if (method === 'GET') return !b || (!c && b === 'chats') || (b === 'agent' && c === 'runs');
    return method === 'POST' && !!a && !c && (b === 'chat' || b === 'agent');
  }
  // The price of a machine with the chosen options is worked out from the price list; nothing is stored, no model is asked.
  if (resource === 'machinery' && method === 'POST') return a === 'prices' && b === 'quote' && !c;
  if (resource === 'machinery') return method === 'GET' && (a === undefined || MACHINERY.has(a));
  return false;
}
const pad = (n) => String(n).padStart(2, '0');
const today = (d = new Date()) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

export function createGuest({ db, get, all, run, audit, rate, clientAddress }) {
  db.exec(`CREATE TABLE IF NOT EXISTS guest_access(tenant TEXT PRIMARY KEY,enabled INTEGER NOT NULL,daily INTEGER NOT NULL,each_visitor INTEGER NOT NULL,updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS guest_visitors(user TEXT PRIMARY KEY,tenant TEXT NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS guest_usage(tenant TEXT NOT NULL,day TEXT NOT NULL,visitor TEXT NOT NULL,questions INTEGER NOT NULL DEFAULT 0,resumes INTEGER NOT NULL DEFAULT 0,visitors INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(tenant,day,visitor));`);
  const open = () => get('SELECT g.*,t.name FROM guest_access g JOIN tenants t ON t.id=g.tenant WHERE g.enabled=1');
  const usage = (t, visitor = '') => get('SELECT questions,resumes,visitors FROM guest_usage WHERE tenant=? AND day=? AND visitor=?', t, today(), visitor) || { questions: 0, resumes: 0, visitors: 0 };
  const add = (t, visitor, column) =>
    run(`INSERT INTO guest_usage(tenant,day,visitor,${column}) VALUES(?,?,?,1) ON CONFLICT(tenant,day,visitor) DO UPDATE SET ${column}=${column}+1`, t, today(), visitor);

  // undefined: an ordinary user. null: a visitor whose entrance is closed. Otherwise the company they may look at.
  function visitorOf(user) {
    const row = get('SELECT tenant FROM guest_visitors WHERE user=?', user);
    if (!row) return undefined;
    return get('SELECT t.id,t.name FROM guest_access g JOIN tenants t ON t.id=g.tenant WHERE g.tenant=? AND g.enabled=1', row.tenant) || null;
  }
  // The same answer an ordinary member of that company gets, never more.
  function memberOf(t, user) {
    const company = visitorOf(user);
    return company?.id === t ? { role: 'member', name: company.name } : null;
  }

  function left(t, visitor) {
    const access = get('SELECT * FROM guest_access WHERE tenant=?', t);
    return Math.max(0, Math.min(access.daily - usage(t).questions, access.each_visitor - usage(t, visitor).questions));
  }
  // Counted before the model is asked and never given back, so neither parallel requests nor failures get around it.
  function spend(t, visitor, resume) {
    transaction(db, () => {
      const access = get('SELECT * FROM guest_access WHERE tenant=? AND enabled=1', t),
        column = resume ? 'resumes' : 'questions',
        times = resume ? RESUMES_PER_QUESTION : 1;
      if (!access) fail(403, '体验入口没有开放');
      if (usage(t, visitor)[column] >= access.each_visitor * times) fail(429, '今天的提问次数用完了，明天可以继续');
      if (usage(t)[column] >= access.daily * times) fail(429, '体验入口今天的提问次数用完了，明天可以继续');
      add(t, visitor, column);
      add(t, '', column);
    });
  }

  // Refuses whatever a visitor may not call and counts what costs a model request. Runs before any handler.
  function check(u, method, p, body) {
    rate('guest:' + u.id, 240);
    if (p[2] !== u.guest || !guestMayCall(method, p)) fail(403, GUEST_REFUSED);
    if (method === 'POST' && p[3] === 'portal' && !(p[5] === 'agent' && body.stop !== undefined)) spend(u.guest, u.id, p[5] === 'agent' && body.resume !== undefined);
  }

  // Visitors whose session is over: the user and everything they asked goes.
  function sweep() {
    for (const { user } of all('SELECT user FROM guest_visitors g WHERE NOT EXISTS(SELECT 1 FROM sessions s WHERE s.user=g.user AND s.expires>?)', Date.now()))
      transaction(db, () => {
        for (const table of ['chats', 'agent_runs', 'agent_pauses', 'sessions']) run(`DELETE FROM ${table} WHERE user=?`, user);
        run('DELETE FROM guest_visitors WHERE user=?', user);
        run('DELETE FROM users WHERE id=?', user);
      });
    run('DELETE FROM guest_usage WHERE day<?', today(new Date(Date.now() - 30 * 86400000)));
  }

  // POST /api/guest {}
  function enter({ req, res, u, issue }) {
    const access = open();
    if (u && !u.guest) return { ok: true, signedIn: true };
    if (!access) fail(404, '体验入口没有开放');
    if (u?.guest === access.tenant) return { ok: true, workspace: access.tenant };
    rate('guest-entry:' + clientAddress(req), PER_ADDRESS, 600000);
    sweep();
    if (usage(access.tenant).visitors >= PER_DAY) fail(429, '今天的体验人数已满，请明天再来');
    const user = id();
    transaction(db, () => {
      // '!' is no password hash: nobody can sign in with this address.
      run('INSERT INTO users VALUES(?,?,?,?)', user, 'guest-' + user + '@guest.invalid', '!', '访客');
      run('INSERT INTO guest_visitors VALUES(?,?,?)', user, access.tenant, Date.now());
      add(access.tenant, '', 'visitors');
    });
    issue(res, user, SESSION_HOURS * 3600);
    return { ok: true, workspace: access.tenant };
  }
  const me = (u) => ({
    user: { id: u.id, name: u.name, guest: true },
    workspaces: [{ id: u.guest, name: visitorOf(u.id).name, role: 'member' }],
    guest: { left: left(u.guest, u.id) },
  });

  // Administrators: GET/PUT /api/workspaces/:t/guest-access
  function routes({ t, m, u, p, method, body }) {
    if (m.role !== 'owner') fail(403, '需要企业管理员权限');
    if (p[4]) return;
    if (method === 'PUT') {
      const whole = (value, max) => (Number.isInteger(value) && value >= 1 && value <= max ? value : fail(400, '每天的提问次数须为整数：全部访客 1 到 1000，每位访客 1 到 100'));
      if (typeof body.enabled !== 'boolean') fail(400, '字段选项无效');
      const daily = whole(body.daily, 1000), each = whole(body.each, 100);
      if (body.enabled && body.confirm !== true) fail(400, '请先确认：开放后，不登录的人也能看到这个企业的内容');
      transaction(db, () => {
        if (body.enabled && get('SELECT 1 FROM guest_access WHERE enabled=1 AND tenant<>?', t)) fail(409, '这台服务器上已有另一个企业开放了体验入口，同时只能开放一个');
        run('INSERT INTO guest_access VALUES(?,?,?,?,?) ON CONFLICT(tenant) DO UPDATE SET enabled=excluded.enabled,daily=excluded.daily,each_visitor=excluded.each_visitor,updated=excluded.updated', t, body.enabled ? 1 : 0, daily, each, now());
        if (!body.enabled) run('DELETE FROM sessions WHERE user IN (SELECT user FROM guest_visitors WHERE tenant=?)', t);
        audit(t, u.id, (body.enabled ? '开放访客入口，每天提问上限 ' : '关闭访客入口，每天提问上限 ') + daily + '，每位访客 ' + each);
      });
      if (!body.enabled) sweep();
    } else if (method !== 'GET') return;
    const row = get('SELECT * FROM guest_access WHERE tenant=?', t), used = usage(t);
    return { enabled: !!row?.enabled, daily: row?.daily ?? 50, each: row?.each_visitor ?? 15, today: { questions: used.questions, visitors: used.visitors }, path: '/guest' };
  }
  return { visitorOf, memberOf, check, enter, me, routes, sweep };
}
