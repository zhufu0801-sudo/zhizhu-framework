// How each answer read the knowledge, kept so the quality page can say which way is used how often and which way
// most often ends in "no basis" or in a "wrong" or "incomplete" mark: then it is clear whether to add documents or
// change the rules. Only the choice is kept (way, reason, who chose, fallbacks), never the question or the answer.

const FLAGGED = ['有误', '不全', '过期', '无关', '需要修改'];

export function installRouteStats(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS answer_routes(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,kind TEXT NOT NULL,mode TEXT NOT NULL,reason TEXT NOT NULL,via TEXT NOT NULL,fallback TEXT NOT NULL,rewritten INTEGER NOT NULL,parts INTEGER NOT NULL,no_answer INTEGER NOT NULL,created TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS answer_routes_scope ON answer_routes(tenant,assistant,created);`);
}

// One answer (`id`: the chat or the tool-use run, so a later feedback mark can be found).
export function recordRoute(run, { id, tenant, assistant, kind, route, noAnswer = false }) {
  if (!route?.mode || !id) return;
  try {
    run('INSERT OR IGNORE INTO answer_routes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', id, tenant, assistant, kind, String(route.mode).slice(0, 20),
      String(route.reason || '').slice(0, 20), String(route.via || '').slice(0, 10), String(route.fallback || '').slice(0, 20),
      route.asked ? 1 : 0, Array.isArray(route.parts) ? route.parts.length : 0, noAnswer ? 1 : 0, new Date().toISOString());
  } catch { /* statistics never stop an answer */ }
}

// The last `days` days, by way of reading.
export function routeSummary(all, tenant, assistant, days = 30) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const rows = all(`SELECT r.mode,r.via,r.fallback,r.rewritten,r.parts,r.no_answer,COALESCE(c.feedback,a.feedback,'') feedback FROM answer_routes r
    LEFT JOIN chats c ON c.id=r.id LEFT JOIN agent_runs a ON a.id=r.id WHERE r.tenant=? AND r.assistant=? AND r.created>=?`, tenant, assistant, since);
  const by = new Map();
  for (const r of rows) {
    const s = by.get(r.mode) || { mode: r.mode, answers: 0, byModel: 0, fellBack: 0, rewritten: 0, split: 0, noAnswer: 0, flagged: 0 };
    s.answers++;
    if (r.via === 'model') s.byModel++;
    if (r.fallback) s.fellBack++;
    if (r.rewritten) s.rewritten++;
    if (r.parts) s.split++;
    if (r.no_answer) s.noAnswer++;
    if (FLAGGED.includes(r.feedback)) s.flagged++;
    by.set(r.mode, s);
  }
  return { days, total: rows.length, modes: [...by.values()].sort((a, b) => b.answers - a.answers) };
}
