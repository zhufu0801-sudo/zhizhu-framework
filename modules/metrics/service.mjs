// The company's metric definitions (指标口径): for each figure people ask about — available stock, shortage,
// overdue orders — how it is worked out, which source counts, who answers for it, and its version. The assistant
// is told them with every question that may use tools, so its numbers follow the same definition as everyone's.
//   GET  /api/workspaces/<t>/metrics   the list and the suggested defaults (administrators and editors)
//   PUT  /api/workspaces/<t>/metrics   { metrics: [{ name, formula, source, owner }] } replaces the list
import { fail, str, now } from '../core/values.mjs';

export const DEFAULT_METRICS = [
  { name: '可用库存', formula: '现有库存 − 已分配或锁定的数量', source: 'ERP（没接 ERP 时用进销存或数据表）' },
  { name: '缺料', formula: '可用库存低于安全库存的物料；缺口 = 安全库存 − 可用库存', source: 'ERP 的库存和物料主数据' },
  { name: '逾期订单', formula: '交期早于今天、状态不是已发货或已完成的订单', source: '订单所在的数据表或 ERP' },
  { name: '临近交期订单', formula: '3 天内到交期、还没发货的订单', source: '订单所在的数据表或 ERP' },
];
const LIMIT = 30;

export function createMetrics({ db, get, all, run, edit, audit }) {
  db.exec('CREATE TABLE IF NOT EXISTS metric_defs(tenant TEXT NOT NULL,seq INTEGER NOT NULL,name TEXT NOT NULL,formula TEXT NOT NULL,source TEXT NOT NULL,owner TEXT NOT NULL,version INTEGER NOT NULL,updated TEXT NOT NULL,PRIMARY KEY(tenant,name))');
  const list = (t) => all('SELECT name,formula,source,owner,version,updated FROM metric_defs WHERE tenant=? ORDER BY seq', t);
  // The lines the assistant gets; '' when the company has none.
  function prompt(t) {
    const rows = list(t);
    if (!rows.length) return '';
    return '指标口径（回答这些指标时必须按这里的算法和数据来源，并在结论里说明以哪里为准；不同来源数字不一致时列出双方，不要自己换算法）：\n'
      + rows.map((m) => '- ' + m.name + '：' + m.formula + '。以 ' + m.source + ' 为准' + (m.owner ? '，负责人 ' + m.owner : '') + '（第 ' + m.version + ' 版）').join('\n');
  }
  function save(t, u, body) {
    if (!Array.isArray(body.metrics) || body.metrics.length > LIMIT) fail(400, '最多 ' + LIMIT + ' 个指标');
    const items = body.metrics.map((m) => ({ name: str(m?.name, 40), formula: str(m?.formula, 300), source: str(m?.source, 120), owner: str(m?.owner ?? '', 40, false) }));
    if (new Set(items.map((m) => m.name)).size !== items.length) fail(400, '指标名称不能重复');
    const before = new Map(list(t).map((m) => [m.name, m]));
    db.exec('BEGIN');
    try {
      run('DELETE FROM metric_defs WHERE tenant=?', t);
      items.forEach((m, i) => {
        const old = before.get(m.name), same = old && old.formula === m.formula && old.source === m.source && old.owner === m.owner;
        run('INSERT INTO metric_defs VALUES(?,?,?,?,?,?,?,?)', t, i, m.name, m.formula, m.source, m.owner, old ? old.version + (same ? 0 : 1) : 1, same ? old.updated : now());
      });
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    audit(t, u.id, '更新指标口径表：' + items.length + ' 个指标');
    return { metrics: list(t) };
  }
  async function routes({ t, m, u, method, body = {} }) {
    edit(m);
    if (method === 'GET') return { metrics: list(t), defaults: DEFAULT_METRICS };
    if (method === 'PUT') return save(t, u, body);
    return undefined;
  }
  return { routes, list, prompt };
}
