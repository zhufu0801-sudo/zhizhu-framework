// A3: 我的工作台 — one page of what is waiting for this person, from what already exists (nothing stored here):
// requests to decide, own requests on their way, documents read by photo waiting to be confirmed, follow-ups,
// unread notices, scheduled tasks, recent questions to the assistants. Every part is read with this person's
// own rights; a part they have no access to is simply empty.
//   GET /api/workspaces/<t>/my-day
import { fail } from '../core/values.mjs';
export function createWorkbench(context) {
  const { get, all } = context;
  async function safe(work, empty) { try { return await work(); } catch (error) { if (Number.isInteger(error?.status)) return empty; throw error; } }
  async function myDay(t, m, u) {
    const url = new URL('http://internal/');
    const inbox = await safe(() => context.approvals.routes({ t, m, u, p: ['api', 'workspaces', t, 'approvals'], method: 'GET', body: {}, url }), { items: [] });
    const toDecide = (inbox.items || []).filter((a) => a.canDecide && a.state === 'pending').slice(0, 10)
      .map((a) => ({ id: a.id, title: a.toolTitle, requester: a.requester?.name || '', created: a.created, stage: a.route ? a.route.stages[a.route.current]?.name || '' : '' }));
    const mine = all("SELECT id,titles,state,created FROM approvals WHERE tenant=? AND requester=? AND state IN ('pending','executing','unknown') ORDER BY created DESC LIMIT 10", t, u.id)
      .map((r) => ({ id: r.id, title: JSON.parse(r.titles).tool, state: r.state, created: r.created }));
    const captures = all("SELECT id,kind,created FROM captures WHERE tenant=? AND user=? AND state='pending' ORDER BY created DESC LIMIT 10", t, u.id);
    const followups = context.followups ? context.followups.mineOpen(t, u.id).map((f) => ({ id: f.id, title: f.title, state: f.state, nextCheck: f.nextCheck, deadline: f.deadline, target: f.target })) : [];
    const unread = get('SELECT COUNT(*) n FROM notifications WHERE tenant=? AND user=? AND read_at IS NULL', t, u.id).n;
    const notices = all('SELECT id,kind,title,link,created,count FROM notifications WHERE tenant=? AND user=? AND read_at IS NULL ORDER BY created DESC LIMIT 5', t, u.id)
      .map((n) => ({ id: n.id, kind: n.kind, title: JSON.parse(n.title), link: n.link, created: n.created, count: n.count }));
    const tasks = all('SELECT id,name,state,next_run FROM tasks WHERE tenant=? AND user=? ORDER BY name LIMIT 10', t, u.id).map((x) => ({ id: x.id, name: x.name, state: x.state, nextRun: x.next_run || '' }));
    const questions = all('SELECT id,question,created FROM agent_runs WHERE tenant=? AND user=? ORDER BY created DESC LIMIT 5', t, u.id);
    return {
      role: m.role, name: u.name || '',
      counts: { toDecide: toDecide.length, mine: mine.length, captures: captures.length, followups: followups.length, unread },
      toDecide, mine, captures, followups, notices, tasks, questions,
    };
  }
  async function routes({ t, m, u, method }) {
    if (m.role === 'implementer') fail(403, '实施维护账号没有个人工作台');
    if (method === 'GET') return myDay(t, m, u);
    return undefined;
  }
  return { routes, myDay };
}
