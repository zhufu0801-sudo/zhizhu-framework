// マネーフォワード クラウド会計 (API v3), read only, with an API key from the app portal:
//   POST {auth}/auth/exchange   Authorization: Bearer <API key>  → { access_token, expires_in } (1 hour)
//   GET  {api}/api/v3/accessible_offices                         offices the key can see (code, name)
//   GET  {api}/api/v3/journals?office_code&start_date&end_date&per_page&page
//   GET  {api}/api/v3/reports/trial_balance_pl|trial_balance_bs?office_code&fiscal_year
//   GET  {api}/api/v3/accounts?office_code&available=true
// IDs in responses are already URL-encoded; none are put back into paths here.
const AUTH = 'https://api.biz.moneyforward.com',
  API = 'https://api-accounting.moneyforward.com',
  DATE = /^\d{4}-\d{2}-\d{2}$/,
  MAX_DAYS = 93,
  MAX_ROWS = 200;

// A report row of any shape, reduced to its name and amounts (the report format is not fixed here).
function reportRows(value, out = [], depth = 0) {
  if (out.length >= 300 || depth > 6 || !value || typeof value !== 'object') return out;
  if (Array.isArray(value)) { for (const item of value) reportRows(item, out, depth + 1); return out; }
  const name = value.account_name || value.name || value.account_category_name || value.title;
  const amounts = Object.fromEntries(Object.entries(value).filter(([k, v]) => typeof v === 'number' && /balance|amount|value|debit|credit|closing|opening/i.test(k)));
  if (name && Object.keys(amounts).length) out.push({ name, ...amounts });
  for (const [k, v] of Object.entries(value)) if (v && typeof v === 'object') reportRows(v, out, depth + 1);
  return out;
}

export function install(ctx) {
  const { fail } = ctx,
    core = ctx.core,
    endpoints = core.channelEndpoints || {},
    auth = endpoints.moneyforwardAuth || AUTH,
    api = endpoints.moneyforwardApi || API,
    tokens = new Map();
  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    return { key: s.secrets.apiKey || '', office: (s.config.officeCode || '').trim() };
  };
  async function token(tenant) {
    const c = configOf(tenant),
      cached = tokens.get(tenant);
    if (!c.key) fail(409, 'マネーフォワード插件还没有填写 API 密钥');
    if (cached && cached.key === c.key && cached.until > Date.now()) return cached.value;
    const response = await fetch(auth + '/auth/exchange', { method: 'POST', headers: { Authorization: 'Bearer ' + c.key }, signal: AbortSignal.timeout(15000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) fail(502, 'マネーフォワード拒绝了 API 密钥：' + (data.error_description || data.error || data.message || response.status));
    tokens.set(tenant, { key: c.key, value: data.access_token, until: Date.now() + Math.max(60, Number(data.expires_in || 3600) - 120) * 1000 });
    return data.access_token;
  }
  async function get(tenant, path, params = {}, { office = true } = {}) {
    const c = configOf(tenant);
    if (office && !c.office) fail(409, '请在“插件”页面填写事业者代码');
    const query = new URLSearchParams(Object.entries({ ...(office ? { office_code: c.office } : {}), ...params }).filter(([, v]) => v !== undefined && v !== ''));
    const response = await fetch(api + path + (query.size ? '?' + query : ''), { headers: { Authorization: 'Bearer ' + (await token(tenant)), Accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) tokens.delete(tenant);
    if (!response.ok) fail(502, 'マネーフォワード返回错误：' + (data.errors?.[0]?.message || data.message || data.code || response.status));
    return data;
  }
  const side = (s) => (s ? { account: s.account_name || '', sub: s.sub_account_name || '', amount: s.value, tax: s.tax_long_name || s.tax_name || '' } : null);

  const tools = {
    async mf_journals({ tenant, arguments: args }) {
      if (!DATE.test(args.from) || !DATE.test(args.to)) fail(400, '日期格式应为 YYYY-MM-DD');
      const days = (Date.parse(args.to) - Date.parse(args.from)) / 86400000;
      if (!(days >= 0 && days <= MAX_DAYS)) fail(400, '日期范围应在 0–' + MAX_DAYS + ' 天之间');
      const rows = [];
      let more = false;
      for (let page = 1; page <= 5 && rows.length < MAX_ROWS; page++) {
        const data = await get(tenant, '/api/v3/journals', { start_date: args.from, end_date: args.to, per_page: 100, page });
        for (const j of data.journals || [])
          for (const b of j.branches || []) {
            const debit = side(b.debitor), credit = side(b.creditor);
            const accounts = [debit?.account, debit?.sub, credit?.account, credit?.sub].join(' ');
            if (args.account && !accounts.includes(args.account)) continue;
            if (args.remark && !String(b.remark || '').includes(args.remark)) continue;
            rows.push({ date: j.transaction_date, number: j.number, remark: b.remark || '', debit, credit });
          }
        const pages = data.metadata?.total_pages || 1;
        if (page >= pages) break;
        more = page === 5;
      }
      return { count: Math.min(rows.length, MAX_ROWS), rows: rows.slice(0, MAX_ROWS), more: more || rows.length > MAX_ROWS };
    },
    async mf_trial_balance({ tenant, arguments: args }) {
      const data = await get(tenant, '/api/v3/reports/trial_balance_' + (args.kind === 'bs' ? 'bs' : 'pl'), { fiscal_year: args.fiscalYear });
      return { kind: args.kind, fiscalYear: args.fiscalYear || data.fiscal_year || '', rows: reportRows(data) };
    },
    async mf_accounts({ tenant, arguments: args }) {
      const data = await get(tenant, '/api/v3/accounts', { available: 'true' });
      const list = (data.accounts || data || []).map?.((a) => a.name || a.account_name).filter(Boolean) || [];
      return { accounts: list.filter((n) => !args.keyword || n.includes(args.keyword)).slice(0, 300) };
    },
  };

  return {
    tools,
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (!c.key) fail(400, '请先填写 API 密钥');
      tokens.delete(tenant);
      const offices = (await get(tenant, '/api/v3/accessible_offices', {}, { office: false })).accessible_offices || [];
      const list = offices.map((o) => o.name + '（' + o.code + '）').join('、');
      if (!c.office) return { message: offices.length ? 'API 密钥有效。请把要查询的事业者代码填进“事业者代码”：' + list : 'API 密钥有效，但看不到任何事业者' };
      const office = offices.find((o) => o.code === c.office);
      if (!office) fail(400, '这个 API 密钥看不到事业者 ' + c.office + '。可选：' + (list || '无'));
      return { message: '已连接マネーフォワード：' + office.name };
    },
  };
}
