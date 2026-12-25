// freee 会計, read only. OAuth 2.0 authorization code with the out-of-band redirect, so no
// callback address is needed: the administrator opens
//   {accounts}/public_api/authorize?client_id&redirect_uri=urn:ietf:wg:oauth:2.0:oob&response_type=code&prompt=select_company
// approves for one company and pastes the code; it is exchanged at {accounts}/public_api/token
// for an access token (6 hours) and a refresh token (90 days, single use: every refresh returns a
// new one, which replaces the old one at once). The response names the company (company_id).
// Tokens are kept sealed in the plugin table freee_tokens. Data is read from {api}/api/1/…:
// deals, reports/trial_pl, reports/trial_bs, partners, account_items, companies/{id}.
const ACCOUNTS = 'https://accounts.secure.freee.co.jp',
  API = 'https://api.freee.co.jp',
  OOB = 'urn:ietf:wg:oauth:2.0:oob',
  DATE = /^\d{4}-\d{2}-\d{2}$/;

export function install(ctx) {
  const { store, fail } = ctx,
    core = ctx.core,
    vault = core.vault,
    endpoints = core.channelEndpoints || {},
    accounts = endpoints.freeeAccounts || ACCOUNTS,
    api = endpoints.freeeApi || API,
    refreshing = new Map(),
    names = new Map();
  let declared = false;
  const ensure = () => {
    if (declared) return;
    store.define('tokens', { tenant: 'TEXT', data: 'TEXT', updated: 'TEXT' }, { primaryKey: ['tenant'] });
    declared = true;
  };
  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    return { clientId: (s.config.clientId || '').trim(), secret: s.secrets.clientSecret || '', code: (s.secrets.authCode || '').trim() };
  };
  const saved = (tenant) => {
    ensure();
    const row = store.get('tokens', { tenant });
    return row ? JSON.parse(vault.open(row.data)) : null;
  };
  const save = (tenant, value) => { ensure(); store.upsert('tokens', { tenant, data: vault.seal(JSON.stringify(value)), updated: ctx.now() }); };
  const authorizeUrl = (c) => accounts + '/public_api/authorize?' + new URLSearchParams({ client_id: c.clientId, redirect_uri: OOB, response_type: 'code', prompt: 'select_company' });

  async function tokenRequest(c, params) {
    const response = await fetch(accounts + '/public_api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: c.clientId, client_secret: c.secret, ...params }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) throw Error('freee 拒绝了授权：' + (data.error_description || data.error || response.status));
    return data;
  }
  const keep = (c, data, before = {}) => ({ clientId: c.clientId, code: before.code, access: data.access_token, refresh: data.refresh_token, until: Date.now() + Math.max(0, Number(data.expires_in || 21600) - 600) * 1000, company: data.company_id || before.company });

  // A valid access token. A pasted code that was not used yet replaces the connection.
  async function access(tenant) {
    const c = configOf(tenant);
    if (!c.clientId || !c.secret) fail(409, 'freee 插件还没有填写 Client ID 和 Secret');
    let t = saved(tenant);
    if (c.code && (!t || t.code !== c.code || t.clientId !== c.clientId)) {
      const data = await tokenRequest(c, { grant_type: 'authorization_code', code: c.code, redirect_uri: OOB });
      t = keep(c, data, { code: c.code });
      save(tenant, t);
      names.delete(tenant);
    }
    if (!t || t.clientId !== c.clientId) fail(409, 'freee 还没有授权：请在“插件”页面点“测试连接”，按提示粘贴授权码');
    if (t.until > Date.now()) return t;
    // One refresh at a time: the refresh token works only once.
    if (!refreshing.has(tenant))
      refreshing.set(tenant, tokenRequest(c, { grant_type: 'refresh_token', refresh_token: t.refresh })
        .then((data) => { const next = keep(c, data, t); save(tenant, next); return next; })
        .finally(() => refreshing.delete(tenant)));
    return refreshing.get(tenant);
  }
  async function get(tenant, path, params = {}, { company = true } = {}) {
    const t = await access(tenant);
    const query = new URLSearchParams(Object.entries({ ...(company ? { company_id: t.company } : {}), ...params }).filter(([, v]) => v !== undefined && v !== ''));
    const response = await fetch(api + path + '?' + query, { headers: { Authorization: 'Bearer ' + t.access, Accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) { const s = saved(tenant); if (s) save(tenant, { ...s, until: 0 }); }
    if (!response.ok) fail(502, 'freee 返回错误：' + ((data.errors || []).flatMap((e) => e.messages || []).join(' ') || data.message || response.status));
    return data;
  }
  // Names for the IDs in deals, read once per connection and kept for ten minutes.
  async function lookups(tenant) {
    const cached = names.get(tenant);
    if (cached && cached.until > Date.now()) return cached;
    const [partners, items] = await Promise.all([get(tenant, '/api/1/partners', { limit: 3000 }), get(tenant, '/api/1/account_items')]);
    const value = {
      partners: new Map((partners.partners || []).map((p) => [p.id, p.name])),
      items: new Map((items.account_items || []).map((i) => [i.id, i.name])),
      until: Date.now() + 600000,
    };
    names.set(tenant, value);
    return value;
  }
  const day = (value) => {
    if (value === undefined || value === '') return undefined;
    if (!DATE.test(value)) fail(400, '日期格式应为 YYYY-MM-DD');
    return value;
  };

  const tools = {
    async freee_deals({ tenant, arguments: args }) {
      const n = await lookups(tenant);
      let partnerIds = null;
      if (args.partner) {
        partnerIds = new Set([...n.partners].filter(([, name]) => String(name).includes(args.partner)).map(([id]) => id));
        if (!partnerIds.size) return { count: 0, deals: [], note: '没有名称包含“' + args.partner + '”的往来单位' };
      }
      const data = await get(tenant, '/api/1/deals', { type: args.type, status: args.status, start_issue_date: day(args.from), end_issue_date: day(args.to), limit: 100, ...(partnerIds?.size === 1 ? { partner_id: [...partnerIds][0] } : {}) });
      const deals = (data.deals || []).filter((d) => !partnerIds || partnerIds.has(d.partner_id)).map((d) => ({
        issueDate: d.issue_date, dueDate: d.due_date || '', type: d.type, status: d.status, amount: d.amount, unpaid: d.due_amount,
        partner: n.partners.get(d.partner_id) || '', ref: d.ref_number || '',
        lines: (d.details || []).map((x) => ({ account: n.items.get(x.account_item_id) || '', amount: x.amount, description: x.description || '' })),
      }));
      return { count: deals.length, deals, more: (data.meta?.total_count || 0) > 100 };
    },
    async freee_trial_balance({ tenant, arguments: args }) {
      const data = await get(tenant, '/api/1/reports/trial_' + (args.kind === 'bs' ? 'bs' : 'pl'), { fiscal_year: args.fiscalYear, start_month: args.startMonth, end_month: args.endMonth });
      const report = data.trial_pl || data.trial_bs || {};
      return {
        fiscalYear: report.fiscal_year, startMonth: report.start_month, endMonth: report.end_month,
        rows: (report.balances || []).filter((b) => b.closing_balance || b.debit_amount || b.credit_amount || b.total_line).slice(0, 300).map((b) => ({
          account: b.account_item_name || b.account_category_name || '', category: b.account_category_name || '', level: b.hierarchy_level,
          opening: b.opening_balance, debit: b.debit_amount, credit: b.credit_amount, closing: b.closing_balance, total: b.total_line === true,
        })),
      };
    },
    async freee_partners({ tenant, arguments: args }) {
      const data = await get(tenant, '/api/1/partners', { keyword: args.keyword, limit: 50 });
      return { partners: (data.partners || []).map((p) => ({ name: p.name, code: p.code || '', shortcut: p.shortcut1 || '' })) };
    },
  };

  return {
    tools,
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (!c.clientId || !c.secret) fail(400, '请先填写 Client ID 和 Client Secret');
      const t = saved(tenant);
      if (!c.code && (!t || t.clientId !== c.clientId))
        return { message: '还没有授权。请打开下面的网址，选择事业所并同意，把显示的授权码粘贴到“授权码”里保存，再点一次测试连接：' + authorizeUrl(c) };
      try {
        const current = await access(tenant);
        const company = await get(tenant, '/api/1/companies/' + encodeURIComponent(current.company), {}, { company: false });
        return { message: '已连接 freee：' + (company.company?.display_name || company.company?.name || current.company) };
      } catch (error) {
        fail(400, error.message + '。如需重新授权，请打开：' + authorizeUrl(c));
      }
    },
    purgeTenant({ tenant }) { ensure(); store.remove('tokens', { tenant }); },
  };
}
