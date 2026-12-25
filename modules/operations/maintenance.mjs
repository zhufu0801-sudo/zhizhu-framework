// Maintenance console: what the person who installs, connects and troubleshoots needs,
// and nothing of the company's business content. Everything here is counts, versions
// and states; no documents, questions, answers, tool arguments or secrets.
import fs from 'node:fs';
import path from 'node:path';
import { fail, now } from '../core/values.mjs';
import { VERSION } from '../core/version.mjs';
import { SCHEMA_VERSION } from '../storage/sqlite.mjs';
import { parseRange } from '../plugins/manifest.mjs';

const FORMAT = 'zhizhu-config',
  FORMAT_VERSION = 1,
  MAX_CONFIG_CHARS = 500000;

export function createMaintenance(context) {
  const { get, all, operate, member, audit, rate, backups, publicOrigin, mailConfigured, dataDir } = context,
    started = now();

  const fileSize = (name) => {
    try { return fs.statSync(path.join(dataDir, name)).size; } catch { return 0; }
  };
  const counts = (sql, ...values) => Object.fromEntries(all(sql, ...values).map((row) => [row.state, row.n]));

  function overview(t) {
    const model = JSON.parse(get('SELECT model FROM tenants WHERE id=?', t).model),
      check = get('SELECT revision,state,checked,reason FROM model_checks WHERE tenant=?', t),
      weekAgo = new Date(Date.now() - 7 * 86400000).toISOString(),
      ledger = context.ledger.verify(t);
    return {
      generated: now(),
      version: VERSION,
      schemaVersion: SCHEMA_VERSION,
      node: process.version,
      platform: process.platform,
      started,
      deployment: publicOrigin ? 'https-proxy' : 'local',
      mailConfigured: !!mailConfigured,
      database: { bytes: fileSize('zhizhu.sqlite'), walBytes: fileSize('zhizhu.sqlite-wal') },
      backup: backups.status(),
      // Whether a model is set up and passed its check. The address and the key are not part of this.
      model: { configured: !!(model.baseUrl && model.model), mode: model.mode || 'local', protocol: model.protocol || 'ollama', check: check?.revision === (model.revision || 0) ? { state: check.state, checked: check.checked, reason: check.reason } : null },
      plugins: context.plugins.overview(t),
      slots: context.plugins.slots(t),
      jobs: {
        imports: counts('SELECT state,COUNT(*) AS n FROM import_jobs WHERE tenant=? GROUP BY state', t),
        wiki: counts('SELECT state,COUNT(*) AS n FROM wiki_jobs WHERE tenant=? GROUP BY state', t),
        toolAcceptance: counts('SELECT state,COUNT(*) AS n FROM agent_evaluations WHERE tenant=? GROUP BY state', t),
      },
      // How many scheduled tasks exist. A paused one may have stopped itself after repeated failures.
      scheduledTasks: counts('SELECT state,COUNT(*) AS n FROM tasks WHERE tenant=? GROUP BY state', t),
      // Requests waiting for a person. "unknown" ones need someone to check the business system.
      approvals: counts("SELECT state,COUNT(*) AS n FROM approvals WHERE tenant=? AND state IN ('pending','executing','unknown') GROUP BY state", t),
      ledger: { ok: ledger.ok, count: ledger.count, problems: ledger.problemCount, unlinked: ledger.unlinked },
      requests: {
        since: weekAgo,
        total: get('SELECT COUNT(*) n FROM request_traces WHERE tenant=? AND created>=?', t, weekAgo).n,
        failures: all('SELECT kind,status,COUNT(*) AS n FROM request_traces WHERE tenant=? AND created>=? AND status>=400 GROUP BY kind,status ORDER BY n DESC,kind,status LIMIT 20', t, weekAgo).map((row) => ({ kind: row.kind, status: row.status, count: row.n })),
      },
    };
  }

  // Would the installed plugins still load after moving the core to another version?
  function upgradeCheck(target) {
    const range = typeof target === 'string' && /^\d+\.\d+\.\d+$/.test(target) ? parseRange(target) : null;
    if (!range) fail(400, '请填写目标版本，例如 0.26.0');
    const [, wanted] = range[0],
      [, current] = parseRange(VERSION)[0],
      order = wanted.findIndex((part, index) => part !== current[index]),
      direction = order < 0 ? 'same' : wanted[order] > current[order] ? 'newer' : 'older';
    return { current: VERSION, target, direction, schemaVersion: SCHEMA_VERSION, backup: backups.status(), plugins: context.plugins.compatibility(target) };
  }

  function readConfig(body) {
    const config = body?.config;
    if (!config || typeof config !== 'object' || Array.isArray(config) || JSON.stringify(config).length > MAX_CONFIG_CHARS) fail(400, '配置文件内容无效');
    if (config.format !== FORMAT) fail(400, '这不是知筑的配置文件');
    if (config.formatVersion !== FORMAT_VERSION) fail(400, '配置文件的格式版本不受支持');
    return config;
  }

  return async function routes({ t, m, u, method, p, body, url }) {
    operate(m);
    const section = p[4],
      action = p[5];
    if (!section && method === 'GET') return overview(t);
    if (section === 'upgrade' && !action && method === 'GET') return upgradeCheck(url.searchParams.get('version'));
    if (section === 'config') {
      if (!action && method === 'GET') {
        rate('config-export:' + t, 10);
        const exported = await context.plugins.configExport(t);
        operate(member(t, u.id));
        audit(t, u.id, '导出配置（不含密钥）');
        return { format: FORMAT, formatVersion: FORMAT_VERSION, exported: now(), coreVersion: VERSION, company: get('SELECT name FROM tenants WHERE id=?', t).name, ...exported };
      }
      if (action === 'preview' && method === 'POST') return context.plugins.configPlan(t, m, readConfig(body));
      if (action === 'apply' && method === 'POST') {
        if (typeof body.plan !== 'string') fail(400, '请先预览再导入');
        rate('config-import:' + t, 5);
        return context.plugins.configApply(t, m, u, readConfig(body), body.plan);
      }
    }
    return undefined;
  };
}
