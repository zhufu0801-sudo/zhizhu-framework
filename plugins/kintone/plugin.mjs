// kintone, read only, for the apps the administrator listed. Each app has its own API token;
// several tokens are sent together in one X-Cybozu-API-Token header (comma-separated).
//   GET {base}/k/v1/app.json?id                     app name
//   GET {base}/k/v1/app/form/fields.json?app         fields (code, label, type)
//   GET {base}/k/v1/records.json?app&query&totalCount=true   at most `limit` records
const MAX_LIMIT = 100,
  FIELD_TYPES_SKIPPED = new Set(['GROUP', 'REFERENCE_TABLE', 'LABEL', 'SPACER', 'HR', 'FILE']);

// A record's values in plain form: { 会社名: '…', 金額: '1200', 担当者: ['佐藤'] }.
export function plainRecord(record) {
  const out = {};
  for (const [code, field] of Object.entries(record || {})) {
    if (!field || typeof field !== 'object' || FIELD_TYPES_SKIPPED.has(field.type)) continue;
    const v = field.value;
    if (field.type === 'SUBTABLE') out[code] = (v || []).slice(0, 20).map((row) => plainRecord(row.value));
    else if (Array.isArray(v)) out[code] = v.map((x) => (x && typeof x === 'object' ? x.name || x.code || '' : x));
    else if (v && typeof v === 'object') out[code] = v.name || v.code || '';
    else out[code] = v ?? '';
  }
  return out;
}

export function install(ctx) {
  const { fail } = ctx;
  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    let base = '';
    try { const u = new URL((s.config.baseUrl || '').trim()); if (u.protocol === 'https:' || ctx.core.channelEndpoints?.allowLocal) base = u.origin; } catch {}
    const apps = String(s.config.apps || '').split(/[,\s、，]+/).map((x) => Number(x)).filter((x) => Number.isSafeInteger(x) && x > 0);
    return { base, apps: [...new Set(apps)].slice(0, 30), tokens: String(s.secrets.apiTokens || '').split(/[,\s、，]+/).filter(Boolean).join(',') };
  };
  async function get(tenant, path, params) {
    const c = configOf(tenant);
    if (!c.base || !c.tokens) fail(409, 'kintone 插件还没有填写地址和 API 令牌');
    const response = await fetch(c.base + path + '?' + new URLSearchParams(params), { headers: { 'X-Cybozu-API-Token': c.tokens }, signal: AbortSignal.timeout(25000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) fail(502, 'kintone 返回错误：' + (data.message || data.code || response.status));
    return data;
  }
  const allowed = (tenant, app) => configOf(tenant).apps.includes(app) || fail(403, '这个 kintone 应用不在允许查询的列表里');

  const tools = {
    async kintone_apps({ tenant }) {
      const out = [];
      for (const app of configOf(tenant).apps) {
        try {
          const [info, form] = await Promise.all([get(tenant, '/k/v1/app.json', { id: app }), get(tenant, '/k/v1/app/form/fields.json', { app })]);
          out.push({
            app, name: info.name || '',
            fields: Object.values(form.properties || {}).filter((f) => !FIELD_TYPES_SKIPPED.has(f.type)).map((f) => ({ code: f.code, label: f.label, type: f.type })),
          });
        } catch (error) { out.push({ app, error: error.message }); }
      }
      return { apps: out };
    },
    async kintone_records({ tenant, arguments: args }) {
      allowed(tenant, args.app);
      const limit = Math.min(MAX_LIMIT, args.limit || 20);
      const query = String(args.query || '').trim();
      if (/\b(limit|offset)\b/i.test(query)) fail(400, '查询语句里不要写 limit 或 offset，用 limit 参数');
      const data = await get(tenant, '/k/v1/records.json', { app: args.app, query: (query + ' limit ' + limit).trim(), totalCount: 'true' });
      return { total: Number(data.totalCount || 0), count: (data.records || []).length, records: (data.records || []).map(plainRecord) };
    },
  };

  return {
    tools,
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (!c.base) fail(400, '请填写 https:// 开头的 kintone 地址');
      if (!c.apps.length || !c.tokens) fail(400, '请填写应用 ID 和 API 令牌');
      const names = [];
      for (const app of c.apps) {
        try { names.push((await get(tenant, '/k/v1/app.json', { id: app })).name + '（' + app + '）'); }
        catch (error) { fail(400, '应用 ' + app + ' 无法访问：' + error.message); }
      }
      return { message: '已连接 kintone：' + names.join('、') };
    },
  };
}
