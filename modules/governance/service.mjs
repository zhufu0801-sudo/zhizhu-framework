import { withShield } from '../core/shield.mjs';
import { id, now, fail, localDay } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { reasonCode, traceContext } from '../core/diagnostics.mjs';
const defaults = {
  dailyRequests: 1000,
  concurrentRequests: 4,
  modelRequestsPerMinute:30,
  embeddingRequestsPerMinute:60,
  retentionDays: 0,
  storeHistory: true,
};
// Work that runs with nobody at the screen: the privacy gateway refuses what would need a person's confirmation.
const UNATTENDED = new Set(['agent-scheduled', 'wiki']);
export function createGovernance({ db, get, all, run, owner, audit, budget, pluginMetadata = () => ({}) }) {
  db.exec(`CREATE TABLE IF NOT EXISTS governance(tenant TEXT PRIMARY KEY,revision INTEGER NOT NULL,config TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_context(chat TEXT PRIMARY KEY,parent TEXT,version TEXT);
    CREATE TABLE IF NOT EXISTS request_usage(tenant TEXT,day TEXT,requests INTEGER NOT NULL,PRIMARY KEY(tenant,day));
    CREATE TABLE IF NOT EXISTS request_traces(id TEXT PRIMARY KEY,tenant TEXT,user TEXT,assistant TEXT,kind TEXT,status INTEGER,elapsed INTEGER,tokens INTEGER,created TEXT);
    CREATE INDEX IF NOT EXISTS trace_scope ON request_traces(tenant,created);`);
  if (!all('PRAGMA table_info(request_traces)').some((x) => x.name === 'metadata'))
    db.exec("ALTER TABLE request_traces ADD COLUMN metadata TEXT NOT NULL DEFAULT '{}'");
  const active = new Map();
  function settings(t) {
    const row = get('SELECT * FROM governance WHERE tenant=?', t);
    return { ...defaults, ...(row ? JSON.parse(row.config) : {}), revision: row?.revision || 0 };
  }
  function purge(t, days) {
    if (!days) return;
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    run('DELETE FROM chats WHERE tenant=? AND created<?', t, cutoff);
    run('DELETE FROM request_traces WHERE tenant=? AND created<?', t, cutoff);
    run('DELETE FROM chat_context WHERE chat NOT IN (SELECT id FROM chats)');
  }
  const sweep = setInterval(() => {
    for (const row of all('SELECT tenant FROM governance'))
      purge(row.tenant, settings(row.tenant).retentionDays);
  }, 3600000);
  sweep.unref();
  async function track(t, u, aid, kind, work) {
    const conf = settings(t),
      day = localDay();
    if ((active.get(t) || 0) >= conf.concurrentRequests) fail(429, '企业并发额度已满');
    transaction(db, () => {
      const used =
        get('SELECT requests FROM request_usage WHERE tenant=? AND day=?', t, day)?.requests || 0;
      if (used >= conf.dailyRequests) fail(429, '企业当日请求额度已用尽');
      run(
        'INSERT INTO request_usage VALUES(?,?,1) ON CONFLICT(tenant,day) DO UPDATE SET requests=requests+1',
        t,
        day,
      );
    });
    active.set(t, (active.get(t) || 0) + 1);
    const traceId = id(),
      start = Date.now();
    const assistant = get(
      'SELECT revision,release FROM assistants WHERE tenant=? AND id=?',
      t,
      aid,
    );
    const model = JSON.parse(get('SELECT model FROM tenants WHERE id=?', t)?.model || '{}');
    const metadata = {
      timings: {},
      configRevision: assistant?.revision,
      release: assistant?.release,
      model: model.model,
      protocol: model.protocol,
      embeddingRevision: get('SELECT revision FROM embedding_configs WHERE tenant=?', t)?.revision,
      ...pluginMetadata(t),
    };
    let status = 200,
      tokens = 0;
    try {
      // AI 隐私盾: who is asking, for the gateway. One session per person, assistant (or kind of work)
      // and day, so "confirm once per session" means once a day for the same assistant.
      // Unattended work gets a session of its own: it never rides on a confirmation a person gave in the same day.
      const unattended = UNATTENDED.has(kind);
      const shieldIdentity = { tenant: t, user: u, session: (unattended ? kind + ':' : '') + (aid || kind) + ':' + now().slice(0, 10), unattended };
      const result = await withShield(shieldIdentity, () => traceContext.run({timings:metadata.timings}, () => budget ? budget.track(t,kind,work) : work()));
      tokens = Number.isSafeInteger(result?.tokens) && result.tokens >= 0 ? result.tokens : 0;
      metadata.sources = (result?.sources || []).map((s) => ({
        id: s.id,
        version: s.version,
        retrieval: s.retrieval,
      }));
      if (kind === 'mcp' || kind === 'plugin' || kind === 'approval') metadata.tool = result?.tool;
      if (result?.skills?.length) metadata.skills = result.skills.map((skill) => skill.id);
      if (kind === 'agent' || kind === 'agent-evaluation' || kind === 'agent-scheduled') metadata.tools = (result?.steps || []).map((step) => ({ tool: step.tool || step.name, ok: step.ok }));
      return { ...result, traceId };
    } catch (e) {
      status = e.status || 500;
      metadata.reasonCode = reasonCode(e);
      e.traceId = traceId;
      console.error(JSON.stringify({event:'request_failed',traceId,status,reasonCode:metadata.reasonCode,elapsedMs:Date.now()-start}));
      budget?.alert(t,'request_failed');
      throw e;
    } finally {
      active.set(t, active.get(t) - 1);
      run(
        'INSERT INTO request_traces VALUES(?,?,?,?,?,?,?,?,?,?)',
        traceId,
        t,
        u,
        aid,
        kind,
        status,
        Date.now() - start,
        tokens,
        now(),
        JSON.stringify(metadata),
      );
      purge(t, settings(t).retentionDays);
    }
  }
  async function routes({ t, m, u, method, body, p, resource }) {
    owner(m);
    if (resource === 'governance') {
      if (method === 'GET') return settings(t);
      if (method === 'PUT') {
        const previous = settings(t);
        if (body.revision !== previous.revision) fail(409, '设置已变化，请刷新');
        body={...body,modelRequestsPerMinute:body.modelRequestsPerMinute??previous.modelRequestsPerMinute,embeddingRequestsPerMinute:body.embeddingRequestsPerMinute??previous.embeddingRequestsPerMinute};
        for (const [key, min, max] of [
          ['dailyRequests', 1, 100000],
          ['concurrentRequests', 1, 32],
          ['modelRequestsPerMinute',1,10000],
          ['embeddingRequestsPerMinute',1,10000],
          ['retentionDays', 0, 3650],
        ])
          if (!Number.isInteger(body[key]) || body[key] < min || body[key] > max)
            fail(400, '用量或保留设置无效');
        if (typeof body.storeHistory !== 'boolean') fail(400, '历史记录设置无效');
        const config = Object.fromEntries(Object.keys(defaults).map((k) => [k, body[k]]));
        run(
          'INSERT INTO governance VALUES(?,?,?) ON CONFLICT(tenant) DO UPDATE SET revision=excluded.revision,config=excluded.config',
          t,
          previous.revision + 1,
          JSON.stringify(config),
        );
        audit(t, u.id, '更新请求额度与历史保留策略');
        purge(t, config.retentionDays);
        return settings(t);
      }
    }
    if (resource === 'traces' && method === 'GET') {
      purge(t, settings(t).retentionDays);
      const day = localDay();
      return {
        settings: settings(t),
        day,
        used:
          get('SELECT requests FROM request_usage WHERE tenant=? AND day=?', t, day)?.requests || 0,
        active: active.get(t) || 0,
        recent: all(
          'SELECT id,assistant,kind,status,elapsed,tokens,created,metadata FROM request_traces WHERE tenant=? ORDER BY rowid DESC LIMIT 100',
          t,
        ).map((r) => ({ ...r, metadata: JSON.parse(r.metadata) })),
        failures: get(
          'SELECT COUNT(*) n FROM request_traces WHERE tenant=? AND created>=? AND status>=400',
          t,
          // Traces are stored in UTC: from midnight here.
          new Date(new Date().setHours(0, 0, 0, 0)).toISOString(),
        ).n,
      };
    }
    return undefined;
  }
  return { track, settings, routes, close: () => clearInterval(sweep) };
}
