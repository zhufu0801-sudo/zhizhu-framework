import { shieldAs } from '../core/shield.mjs';
// C2 数据表的 AI 列: a text field the model fills, row by row, from a prompt that names other fields ({客户名}、{备注}).
// "填空白格" fills the empty cells of that field (at most 20 rows a click); each value is written through the data
// table as the person who pressed the button, so permissions, history and flows behave as for typing. The values are
// ordinary text afterwards: anyone may correct them. A cloud model is used only if the company allows the tables'
// data to go to the cloud (the same switch as for the assistant's tools).
//   GET    /api/workspaces/<t>/ai-columns?table=<id>          the AI columns of a table
//   PUT    /api/workspaces/<t>/ai-columns                     { table, field, prompt } (administrators and editors)
//   DELETE /api/workspaces/<t>/ai-columns                     { table, field }
//   POST   /api/workspaces/<t>/ai-columns/run                 { table, field, overwrite? } → { filled, skipped, failed }
import { fail, str, now } from '../core/values.mjs';
import { chatWithTools } from '../models/provider.mjs';

const BATCH = 20;
// {字段名} → that field's value in the row, as text.
export function fillPrompt(prompt, fields, values) {
  return String(prompt).replace(/\{([^{}]{1,40})\}/g, (all, name) => {
    const f = fields.find((x) => x.name === name.trim());
    if (!f) return all;
    const v = values?.[f.id];
    return v === undefined || v === null ? '' : Array.isArray(v) ? v.join('、') : String(v);
  });
}

export function createTablesAi(context) {
  const { db, get, all, run, audit, vault, rate } = context;
  db.exec('CREATE TABLE IF NOT EXISTS ai_columns(tenant TEXT NOT NULL,table_id TEXT NOT NULL,field TEXT NOT NULL,prompt TEXT NOT NULL,updated TEXT NOT NULL,updated_by TEXT NOT NULL,PRIMARY KEY(tenant,table_id,field))');
  const editor = (m) => ['owner', 'editor'].includes(m.role) || fail(403, '只有管理员和编辑者可以设置 AI 列');
  const call = (t, u, method, path, body, query) => context.plugins.call(t, u, 'tables', method, path, body, query);
  const modelOf = (t) => { try { return JSON.parse(get('SELECT model FROM tenants WHERE id=?', t)?.model || '{}'); } catch { return {}; } };
  const list = (t, table) => all('SELECT field,prompt,updated,updated_by FROM ai_columns WHERE tenant=? AND table_id=?', t, table).map((r) => ({ field: r.field, prompt: r.prompt, updated: r.updated, by: r.updated_by }));

  async function save(t, u, b) {
    const table = await call(t, u, 'GET', [str(String(b.table || ''), 80)]);
    const field = table.fields.find((f) => f.id === b.field) || fail(400, '没有这个字段');
    if (field.type !== 'text') fail(400, 'AI 列只能是文字字段');
    const prompt = str(String(b.prompt || ''), 1000);
    if (!/\{[^{}]+\}/.test(prompt)) fail(400, '提示里要用 {字段名} 写上要参考的字段，例如：根据{备注}判断紧急程度');
    const unknown = [...prompt.matchAll(/\{([^{}]{1,40})\}/g)].map((m) => m[1].trim()).filter((n) => !table.fields.some((f) => f.name === n));
    if (unknown.length) fail(400, '提示里有这张表没有的字段：' + unknown.join('、'));
    if (prompt.includes('{' + field.name + '}')) fail(400, 'AI 列不能参考它自己');
    run('INSERT INTO ai_columns VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,table_id,field) DO UPDATE SET prompt=excluded.prompt,updated=excluded.updated,updated_by=excluded.updated_by', t, table.id, field.id, prompt, now(), u.name || '');
    audit(t, u.id, '把数据表「' + table.name + '」的「' + field.name + '」设为 AI 列');
    return list(t, table.id);
  }
  async function fill(t, u, b) {
    const row = get('SELECT * FROM ai_columns WHERE tenant=? AND table_id=? AND field=?', t, String(b.table || ''), String(b.field || '')) || fail(404, '这一列不是 AI 列');
    const conf = modelOf(t);
    if (!conf.baseUrl || !conf.model) fail(409, '尚未配置模型');
    if (conf.mode === 'cloud' && !get('SELECT allow_cloud FROM plugin_settings WHERE tenant=? AND plugin=?', t, 'tables')?.allow_cloud) fail(409, '模型在云端，而企业没有允许把数据表的数据发送到云端模型（插件页“数据表”里设置）');
    rate('ai-column:' + t, 10);
    const table = await call(t, u, 'GET', [row.table_id]);
    const field = table.fields.find((f) => f.id === row.field) || fail(409, '这个字段已被删除');
    const rows = [];
    for (let offset = 0; offset < 20000; offset += 1000) {
      const page = await call(t, u, 'GET', [table.id, 'rows'], undefined, { limit: 1000, offset });
      rows.push(...page.rows);
      if (page.rows.length < 1000) break;
    }
    const todo = rows.filter((r) => b.overwrite === true || !String(r.values?.[field.id] ?? '').trim());
    const secret = conf.secret ? vault.open(conf.secret) : '';
    let filled = 0, failed = 0;
    const problems = [];
    for (const r of todo.slice(0, BATCH)) {
      try {
        rate('model:' + t, context.governance?.settings?.(t)?.modelRequestsPerMinute || 30);
        const ask = fillPrompt(row.prompt, table.fields, r.values);
        const reply = await shieldAs(t, u.id, 'ai-column', () => chatWithTools(conf, secret, [{ role: 'system', content: '你在填写数据表的一个格子。只输出要填进去的内容（不超过 200 字），不要解释、不要加引号或标记。' }, { role: 'user', content: ask }], [], {}));
        const value = String(reply.content || '').replace(/^["“「]|["”」]$/g, '').trim().slice(0, 2000);
        if (!value) throw Object.assign(Error('模型没有给出内容'), { status: 502 });
        await call(t, u, 'PUT', [table.id, 'rows', r.id], { values: { [field.id]: value } });
        filled++;
      } catch (error) {
        if (!Number.isInteger(error?.status)) throw error;
        failed++;
        if (problems.length < 5) problems.push('#' + r.no + '：' + String(error.message).slice(0, 80));
        if (error.status === 429) break;
      }
    }
    audit(t, u.id, '用 AI 填写数据表「' + table.name + '」的「' + field.name + '」：' + filled + ' 格');
    return { filled, failed, problems, skipped: rows.length - todo.length, remaining: Math.max(0, todo.length - BATCH) };
  }
  async function routes({ t, m, u, p, method, body = {}, url }) {
    if (m.role === 'implementer') fail(403, '实施维护账号不能使用 AI 列');
    if (p[4] === 'run' && method === 'POST') { editor(m); return fill(t, u, body); }
    if (method === 'GET') return { columns: list(t, String(url?.searchParams.get('table') || '')) };
    editor(m);
    if (method === 'PUT') return save(t, u, body);
    if (method === 'DELETE') {
      if (!run('DELETE FROM ai_columns WHERE tenant=? AND table_id=? AND field=?', t, String(body.table || ''), String(body.field || '')).changes) fail(404, '这一列不是 AI 列');
      audit(t, u.id, '取消一个 AI 列');
      return { removed: true };
    }
    return undefined;
  }
  return { routes };
}
