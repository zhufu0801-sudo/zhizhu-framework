// C4 AI 调用追踪: every answer that looked data up, step by step — which tool, with what arguments, how long it took,
// whether it failed, what came back (shortened), the number check, the data time, the requests it filed and the
// person's mark on it. For administrators and editors to find why an answer went wrong without reading logs.
//   GET /api/workspaces/<t>/ai-traces?days=7&assistant=&only=problems   the list, newest first (at most 200)
//   GET /api/workspaces/<t>/ai-traces/<run id>                         one run in full
// An answer whose sources this viewer may no longer read is shown without its content (as on the asker's page).
import { fail } from '../core/values.mjs';

export function createTraces(context) {
  const { get, all } = context;
  const problemOf = (row) => {
    let steps = [], check = {};
    try { steps = JSON.parse(row.steps || '[]'); } catch {}
    try { check = JSON.parse(row.checks || '{}') || {}; } catch {}
    const out = [];
    if (steps.some((s) => s && !s.ok && !s.pending)) out.push('tool_failed');
    if (check.missing?.length) out.push('unchecked');
    if (['有误', '不全', '过期', '无关'].includes(row.feedback)) out.push('marked');
    return { steps, check, problems: out };
  };
  function list(t, m, q) {
    const days = [1, 7, 30].includes(Number(q.get('days'))) ? Number(q.get('days')) : 7;
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const assistant = q.get('assistant') || '';
    const rows = all('SELECT r.*,u.name AS asker,a.name AS assistant_name FROM agent_runs r LEFT JOIN users u ON u.id=r.user LEFT JOIN assistants a ON a.id=r.assistant WHERE r.tenant=? AND r.created>=?' + (assistant ? ' AND r.assistant=?' : '') + ' ORDER BY r.created DESC LIMIT 500', t, since, ...(assistant ? [assistant] : []));
    const items = rows.map((row) => {
      const { steps, check, problems } = problemOf(row);
      return { id: row.id, created: row.created, assistant: row.assistant, assistantName: row.assistant_name || '', asker: row.asker || '', version: String(row.version).startsWith('draft:') ? 'draft' : 'release',
        question: String(row.question).slice(0, 120), tools: steps.map((s) => ({ title: s.title, tool: s.tool, ok: !!s.ok, ms: s.ms || 0, suggested: !!s.suggested, pending: !!s.pending })),
        tokens: row.tokens, elapsed: row.elapsed, checked: check.checked || 0, unchecked: check.missing?.length || 0, feedback: row.feedback || '', problems };
    });
    const shown = q.get('only') === 'problems' ? items.filter((x) => x.problems.length) : items;
    return {
      days, items: shown.slice(0, 200),
      summary: { runs: items.length, withProblems: items.filter((x) => x.problems.length).length, toolCalls: items.reduce((n, x) => n + x.tools.length, 0), failedCalls: items.reduce((n, x) => n + x.tools.filter((s) => !s.ok && !s.pending).length, 0), tokens: items.reduce((n, x) => n + (x.tokens || 0), 0) },
      assistants: all('SELECT id,name FROM assistants WHERE tenant=? AND deleted=0 ORDER BY name', t),
    };
  }
  function one(t, m, id) {
    const row = get('SELECT * FROM agent_runs WHERE id=? AND tenant=?', String(id || ''), t) || fail(404, '没有这条调用记录');
    const shown = context.agent.visibleRun(row, t, m);
    const approvals = all('SELECT id,state,tool,titles,created,decided FROM approvals WHERE tenant=? AND run=?', t, row.id).map((a) => { let title = a.tool; try { title = JSON.parse(a.titles).tool; } catch {} return { id: a.id, state: a.state, tool: a.tool, title, created: a.created, decided: a.decided }; });
    return { ...shown, asker: get('SELECT name FROM users WHERE id=?', row.user)?.name || '', assistantName: get('SELECT name FROM assistants WHERE id=?', row.assistant)?.name || '', version: row.version, problems: problemOf(row).problems, approvals };
  }
  async function routes({ t, m, u, p, method, url }) {
    if (!['owner', 'editor'].includes(m.role)) fail(403, '只有管理员和编辑者可以查看调用追踪');
    if (method !== 'GET') return undefined;
    return p[4] ? one(t, { ...m, user: u.id }, p[4]) : list(t, m, url?.searchParams || new URLSearchParams());
  }
  return { routes };
}
