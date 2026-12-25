// 记账 (simple bookkeeping) for small companies: income, expenses, transfers between accounts,
// and what customers still owe (应收) or the company still has to pay (应付).
// Cash basis: an entry counts in the month it was paid. Amounts, parties and notes are kept
// encrypted; dates, kinds, states and categories are plain so entries can be listed by month.
// Only the company administrator sees the books by default; editors can be allowed.
// The assistant reads through tools; recording an entry or marking one as paid needs approval.

import { COUNTRIES, TYPES, ENTITIES, RATES, DEFAULT_RATE, lineTax, taxIdProblem, normalTaxId, periodSummary, deadlines, textOf } from './public/tax.js';

export const LIMITS = Object.freeze({ amount: 1e12, text: 200, note: 1000, accounts: 30, categories: 40 });
// The currency all amounts are in (one per company; ISO 4217). Empty until the company chooses one.
export const CURRENCIES = Object.freeze(['CNY', 'JPY', 'USD', 'EUR', 'GBP', 'HKD', 'TWD', 'KRW', 'SGD']);
export const ACCOUNT_KINDS = Object.freeze(['cash', 'bank', 'wechat', 'alipay', 'other']);
export const DEFAULT_CATEGORIES = Object.freeze({
  income: ['销售收入', '服务收入', '其他收入'],
  expense: ['采购', '工资', '房租', '水电', '运费', '办公', '税费', '其他支出'],
});
export const MESSAGES = Object.freeze({
  view: '只有企业管理员（以及被允许的编辑者）可以查看账目',
  owner: '只有企业管理员可以修改记账设置',
  amount: '金额须为大于 0 的数字',
  kind: '收支类型无效',
  date: '日期须为 YYYY-MM-DD',
  month: '月份须为 YYYY-MM',
  account: '没有这个账户',
  accountName: '账户名称应为 1–30 个字',
  accountDuplicate: '已有同名账户',
  accountLimit: '账户数量已达上限（30 个）',
  accountUsed: '这个账户已有记录，不能删除',
  category: '分类应为 1–20 个字',
  currency: '币种无效',
  text: '文字内容过长',
  noEntry: '没有这条记录',
  changed: '数据已变化，请刷新后重试',
  settled: '这条记录已经收付过了',
  transfer: '转账需要两个不同的账户',
  paidAccount: '已收付的记录需要选择账户',
  tax: '税务设置无效',
  taxRate: '税率不在这个国家可用的税率里',
  taxId: '对方的税号或登录号格式不对',
  period: '期间须为 YYYY-MM 或 YYYY-Q1…Q4',
});
const M = MESSAGES;
const DATE = /^\d{4}-\d{2}-\d{2}$/,
  MONTH = /^\d{4}-\d{2}$/;
const EXPORT_WORDS = {
  'zh-CN': { file: '账目-', head: ['日期', '类型', '状态', '分类', '金额', '账户', '对方', '备注', '到期日', '收付日'], tax: ['税率%', '税额', '不含税金额', '含税', '发票号', '对方税号/登记号'], kind: { income: '收入', expense: '支出', transfer: '转账' }, paid: '已收付', open: '未收付', yes: '是', no: '否' },
  ja: { file: '記帳-', head: ['日付', '種類', '状態', '分類', '金額', '口座', '取引先', '備考', '期日', '入出金日'], tax: ['税率%', '税額', '税抜金額', '税込', '請求書番号', '相手先の登録番号'], kind: { income: '収入', expense: '支出', transfer: '振替' }, paid: '入出金済み', open: '未入出金', yes: 'はい', no: 'いいえ' },
  en: { file: 'entries-', head: ['Date', 'Type', 'State', 'Category', 'Amount', 'Account', 'Party', 'Note', 'Due', 'Settled'], tax: ['Tax rate %', 'Tax', 'Net amount', 'Tax included', 'Invoice no.', 'Party tax or registration no.'], kind: { income: 'income', expense: 'expense', transfer: 'transfer' }, paid: 'settled', open: 'open', yes: 'yes', no: 'no' },
};
const today = () => new Date().toLocaleDateString('sv-SE');
const round = (n) => Math.round(n * 100) / 100;
const amountOf = (value) => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.replace(/[,，\s]/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 && n <= LIMITS.amount ? round(n) : null;
};

export function install(ctx) {
  const { store, fail } = ctx,
    core = ctx.core,
    vault = core.vault;
  const seal = (value) => vault.seal(JSON.stringify(value));
  const open = (data) => (data ? JSON.parse(vault.open(data)) : {});

  let declared = false;
  function ensure() {
    if (declared) return;
    store.define('accounts', { id: 'TEXT', tenant: 'TEXT', name: 'TEXT', kind: 'TEXT', data: 'TEXT', created: 'TEXT' }, { primaryKey: ['id'], notNull: ['tenant', 'name', 'kind'], indexes: [['tenant']] });
    store.define('entries', { id: 'TEXT', tenant: 'TEXT', day: 'TEXT', kind: 'TEXT', status: 'TEXT', due: 'TEXT', paid_day: 'TEXT', account: 'TEXT', category: 'TEXT', data: 'TEXT', revision: 'INTEGER', created: 'TEXT', created_by: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'day', 'kind', 'status'], indexes: [['tenant', 'status'], ['tenant', 'paid_day']] });
    store.define('settings', { tenant: 'TEXT', editors: 'INTEGER', categories: 'TEXT', currency: 'TEXT', tax: 'TEXT' }, { primaryKey: ['tenant'] });
    // Filing reminders already sent: one per deadline and stage (a week before, the day before).
    store.define('reminded', { id: 'TEXT', tenant: 'TEXT', created: 'TEXT' }, { primaryKey: ['id'], indexes: [['tenant']] });
    store.define('applied', { id: 'TEXT', tenant: 'TEXT', result: 'TEXT', created: 'TEXT' }, { primaryKey: ['id'] });
    declared = true;
  }
  function settings(tenant) {
    const row = store.get('settings', { tenant });
    return { editors: row?.editors === 1, categories: row?.categories ? JSON.parse(row.categories) : DEFAULT_CATEGORIES, currency: CURRENCIES.includes(row?.currency) ? row.currency : '', tax: taxOf(row?.tax) };
  }
  // Tax settings: off (country '') until the owner picks China or Japan.
  function taxOf(text) {
    let t = {};
    try { t = JSON.parse(text || '{}') || {}; } catch {}
    const country = COUNTRIES.includes(t.country) ? t.country : '';
    if (!country) return { country: '' };
    return {
      country, type: TYPES[country].includes(t.type) ? t.type : TYPES[country][0], entity: ENTITIES.includes(t.entity) ? t.entity : 'company',
      fiscalEnd: Number.isInteger(t.fiscalEnd) && t.fiscalEnd >= 1 && t.fiscalEnd <= 12 ? t.fiscalEnd : country === 'JP' ? 3 : 12,
      payroll: t.payroll === true, withholdingSpecial: t.withholdingSpecial === true, period: t.period === 'quarter' ? 'quarter' : 'month',
      remindDays: Number.isInteger(t.remindDays) && t.remindDays >= 0 && t.remindDays <= 30 ? t.remindDays : 7,
    };
  }
  function cleanTax(body) {
    if (body === null || body?.country === '') return { country: '' };
    if (typeof body !== 'object' || !COUNTRIES.includes(body.country)) fail(400, M.tax);
    const t = taxOf(JSON.stringify(body));
    for (const [key, ok] of [['type', TYPES[body.country]], ['entity', ENTITIES]]) if (body[key] !== undefined && !ok.includes(body[key])) fail(400, M.tax);
    if (body.fiscalEnd !== undefined && t.fiscalEnd !== body.fiscalEnd) fail(400, M.tax);
    return t;
  }
  // The tax part of an entry, as recorded: rate (a rate of the company's country), whether the amount includes it,
  // the invoice number and the other side's tax number, whether the invoice allows deduction (CN).
  function readTax(tenant, kind, body) {
    const t = settings(tenant).tax;
    if (!t.country || kind === 'transfer' || body === undefined || body === null) return undefined;
    if (typeof body !== 'object') fail(400, M.taxRate);
    const rate = body.rate === undefined || body.rate === '' ? DEFAULT_RATE[t.country][t.type] : Number(body.rate);
    if (!RATES[t.country].includes(rate)) fail(400, M.taxRate);
    const partyTaxId = normalTaxId(text(body.partyTaxId, 40));
    if (partyTaxId && taxIdProblem(t.country, partyTaxId)) fail(400, M.taxId);
    return { rate, included: body.included !== false, invoiceNo: text(body.invoiceNo, 60), partyTaxId, ...(t.country === 'CN' && kind === 'expense' ? { deductible: body.deductible !== false } : {}) };
  }
  const currencyOf = (tenant) => { const currency = settings(tenant).currency; return currency ? { currency } : {}; };
  const mayView = (tenant, role) => role === 'owner' || (role === 'editor' && settings(tenant).editors);
  const guard = (tenant, role) => mayView(tenant, role) || fail(403, M.view);
  const text = (value, max = LIMITS.text) => {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string' || value.length > max) fail(400, M.text);
    return value.trim();
  };
  const dayOf = (value, fallback = today()) => {
    if (value === undefined || value === '' || value === null) return fallback;
    if (typeof value !== 'string' || !DATE.test(value) || Number.isNaN(Date.parse(value))) fail(400, M.date);
    return value;
  };
  const accountRow = (tenant, id) => store.get('accounts', { tenant, id: String(id || '') }) || fail(404, M.account);

  function allEntries(tenant, where = {}) {
    const out = [];
    for (let offset = 0; ; offset += 1000) {
      const page = store.find('entries', { tenant, ...where }, { orderBy: ['day', 'created'], desc: true, limit: 1000, offset });
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }
  function entryView(row, accounts) {
    const data = open(row.data);
    return {
      id: row.id, day: row.day, kind: row.kind, status: row.status, due: row.due || '', paidDay: row.paid_day || '', category: row.category || '', revision: row.revision,
      account: row.account ? accounts.get(row.account) || null : null, to: data.to ? accounts.get(data.to) || null : null,
      amount: data.amount, party: data.party || '', note: data.note || '', ref: data.ref || '', by: row.created_by || '',
      ...(data.tax ? { tax: { ...data.tax, ...lineTax(data.taxCountry || 'CN', data.amount, data.tax.rate, data.tax.included) } } : {}),
      overdue: row.status === 'unpaid' && !!row.due && row.due < today(),
    };
  }
  const accountMap = (tenant) => new Map(store.find('accounts', { tenant }, { orderBy: 'created', limit: 100 }).map((a) => [a.id, { id: a.id, name: a.name, kind: a.kind }]));

  function balances(tenant) {
    const accounts = store.find('accounts', { tenant }, { orderBy: 'created', limit: 100 }),
      totals = new Map(accounts.map((a) => [a.id, open(a.data).opening || 0]));
    for (const row of allEntries(tenant, { status: 'paid' })) {
      const data = open(row.data);
      if (row.kind === 'income') totals.set(row.account, (totals.get(row.account) || 0) + data.amount);
      if (row.kind === 'expense') totals.set(row.account, (totals.get(row.account) || 0) - data.amount);
      if (row.kind === 'transfer') {
        totals.set(row.account, (totals.get(row.account) || 0) - data.amount);
        totals.set(data.to, (totals.get(data.to) || 0) + data.amount);
      }
    }
    return accounts.map((a) => ({ id: a.id, name: a.name, kind: a.kind, opening: open(a.data).opening || 0, balance: round(totals.get(a.id) || 0) }));
  }
  // One month on a cash basis, and what is still open.
  function summary(tenant, month) {
    if (!MONTH.test(month)) fail(400, M.month);
    let income = 0, expense = 0;
    const byCategory = new Map();
    for (const row of allEntries(tenant, { status: 'paid' })) {
      if (!(row.paid_day || row.day).startsWith(month) || row.kind === 'transfer') continue;
      const amount = open(row.data).amount;
      if (row.kind === 'income') income += amount; else expense += amount;
      const key = row.kind + '\n' + (row.category || '');
      byCategory.set(key, (byCategory.get(key) || 0) + amount);
    }
    const open_ = { receivable: 0, payable: 0, overdueReceivable: 0, overduePayable: 0 };
    for (const row of allEntries(tenant, { status: 'unpaid' })) {
      const amount = open(row.data).amount,
        late = !!row.due && row.due < today();
      if (row.kind === 'income') { open_.receivable += amount; if (late) open_.overdueReceivable += amount; }
      if (row.kind === 'expense') { open_.payable += amount; if (late) open_.overduePayable += amount; }
    }
    return {
      month, income: round(income), expense: round(expense), net: round(income - expense),
      categories: [...byCategory].map(([key, amount]) => { const [kind, category] = key.split('\n'); return { kind, category, amount: round(amount) }; }).sort((a, b) => b.amount - a.amount),
      ...Object.fromEntries(Object.entries(open_).map(([k, v]) => [k, round(v)])),
    };
  }
  function monthly(tenant, count = 6) {
    const months = Array.from({ length: count }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - (count - 1 - i)); return d.toLocaleDateString('sv-SE').slice(0, 7); });
    const totals = new Map(months.map((m) => [m, { income: 0, expense: 0 }]));
    for (const row of allEntries(tenant, { status: 'paid' })) {
      const t = totals.get((row.paid_day || row.day).slice(0, 7));
      if (!t || row.kind === 'transfer') continue;
      t[row.kind] += open(row.data).amount;
    }
    return months.map((m) => ({ month: m, income: round(totals.get(m).income), expense: round(totals.get(m).expense) }));
  }

  function readEntry(tenant, body) {
    const kind = body.kind;
    if (!['income', 'expense', 'transfer'].includes(kind)) fail(400, M.kind);
    const amount = amountOf(body.amount) ?? fail(400, M.amount);
    const paid = kind === 'transfer' || body.paid !== false;
    const account = paid ? accountRow(tenant, body.account).id : '';
    let to = '';
    if (kind === 'transfer') {
      to = accountRow(tenant, body.to).id;
      if (to === account) fail(400, M.transfer);
    }
    const category = kind === 'transfer' ? '' : text(body.category, 20);
    if (kind !== 'transfer' && !category) fail(400, M.category);
    const day = dayOf(body.day);
    const tax = readTax(tenant, kind, body.tax), country = settings(tenant).tax.country;
    return {
      day, kind, status: paid ? 'paid' : 'unpaid', due: paid ? '' : dayOf(body.due, ''), paid_day: paid ? day : '', account, category,
      data: { amount, party: text(body.party, 80), note: text(body.note, LIMITS.note), ref: text(body.ref, 40), ...(to ? { to } : {}), ...(tax ? { tax, taxCountry: country } : {}) },
    };
  }
  function addEntry(tenant, body, userName) {
    ensure();
    const entry = readEntry(tenant, body),
      id = ctx.id();
    store.insert('entries', { id, tenant, ...entry, data: seal(entry.data), revision: 1, created: ctx.now(), created_by: userName });
    return entryView(store.get('entries', { tenant, id }), accountMap(tenant));
  }
  function settle(tenant, id, body, revision) {
    ensure();
    return store.transaction(() => {
      const row = store.get('entries', { tenant, id }) || fail(404, M.noEntry);
      if (revision !== undefined && revision !== row.revision) fail(409, M.changed);
      if (row.status !== 'unpaid') fail(409, M.settled);
      const account = accountRow(tenant, body.account).id;
      store.update('entries', { status: 'paid', account, paid_day: dayOf(body.day), revision: row.revision + 1 }, { tenant, id });
      return entryView(store.get('entries', { tenant, id }), accountMap(tenant));
    });
  }
  // Tax for a month (YYYY-MM) or quarter (YYYY-Q1…4): what was recorded with tax, worked out; and the dates coming up.
  function periodRange(period) {
    let m;
    if ((m = /^(\d{4})-(\d{2})$/.exec(period)) && +m[2] >= 1 && +m[2] <= 12) return [period + '-01', period + '-31'];
    if ((m = /^(\d{4})-Q([1-4])$/.exec(period))) { const first = (+m[2] - 1) * 3 + 1; return [m[1] + '-' + String(first).padStart(2, '0') + '-01', m[1] + '-' + String(first + 2).padStart(2, '0') + '-31']; }
    fail(400, M.period);
  }
  function taxView(tenant, period) {
    const t = settings(tenant).tax;
    if (!t.country) return { settings: t, summary: null, deadlines: [] };
    const [from, to] = periodRange(period);
    const entries = allEntries(tenant).map((row) => ({ row, data: open(row.data) })).filter((x) => x.data.tax && x.data.taxCountry === t.country)
      .map((x) => ({ id: x.row.id, kind: x.row.kind, day: x.row.day, amount: x.data.amount, party: x.data.party || '', tax: x.data.tax }));
    const summary = periodSummary(t, entries, from, to);
    const named = new Map(entries.map((e) => [e.id, e]));
    summary.problems = summary.problems.map((p) => ({ ...p, party: named.get(p.id)?.party || '', amount: named.get(p.id)?.amount }));
    // Entries of the period recorded without any tax, so the estimate is not mistaken for complete.
    summary.untaxed = allEntries(tenant).filter((row) => row.kind !== 'transfer' && row.day >= from && row.day <= to && !open(row.data).tax).length;
    return { settings: t, period, summary, deadlines: deadlines(t, today(), 120) };
  }
  function view(tenant, member, month = today().slice(0, 7)) {
    ensure();
    guard(tenant, member.role);
    const accounts = accountMap(tenant);
    return {
      month, settings: settings(tenant), isOwner: member.role === 'owner',
      accounts: balances(tenant),
      summary: summary(tenant, month),
      monthly: monthly(tenant),
      entries: allEntries(tenant).filter((row) => (row.paid_day || row.day).startsWith(month) || row.status === 'unpaid').slice(0, 500).map((row) => entryView(row, accounts)),
    };
  }

  const changedAll = (tenant) => { for (const t of ['entries', 'balances']) { try { core.sync?.changed(tenant, 'finance:' + t); } catch {} } };
  async function route(request) {
    const out = await answer(request);
    if (request.method !== 'GET') changedAll(request.tenant);
    return out;
  }
  async function answer(request) {
    ensure();
    const { tenant, method, body, query, member, user } = request,
      [section, id, action] = request.path;
    if (!section && method === 'GET') return view(tenant, member, MONTH.test(query.month || '') ? query.month : undefined);
    guard(tenant, member.role);
    if (section === 'settings' && method === 'PUT') {
      if (member.role !== 'owner') fail(403, M.owner);
      const current = settings(tenant);
      const categories = body.categories === undefined ? current.categories : body.categories;
      for (const kind of ['income', 'expense'])
        if (!Array.isArray(categories?.[kind]) || !categories[kind].length || categories[kind].length > LIMITS.categories || categories[kind].some((c) => typeof c !== 'string' || !c.trim() || c.length > 20)) fail(400, M.category);
      const editors = typeof body.editors === 'boolean' ? body.editors : current.editors;
      const currency = body.currency === undefined ? current.currency : body.currency === '' || CURRENCIES.includes(body.currency) ? body.currency : fail(400, M.currency);
      const tax = body.tax === undefined ? current.tax : cleanTax(body.tax);
      store.upsert('settings', { tenant, editors: editors ? 1 : 0, categories: JSON.stringify({ income: categories.income.map((c) => c.trim()), expense: categories.expense.map((c) => c.trim()) }), currency, tax: JSON.stringify(tax) });
      ctx.audit(tenant, user.id, '修改记账设置（编辑者' + (editors ? '可以' : '不能') + '查看账目' + (currency ? '，币种 ' + currency : '') + (tax.country ? '，税务：' + { CN: '中国', JP: '日本' }[tax.country] + ' ' + tax.type : '，不算税') + '）');
      return settings(tenant);
    }
    if (section === 'accounts') {
      if (!id && method === 'POST') {
        const name = text(body.name, 30);
        if (!name) fail(400, M.accountName);
        if (store.get('accounts', { tenant, name })) fail(409, M.accountDuplicate);
        if (store.count('accounts', { tenant }) >= LIMITS.accounts) fail(409, M.accountLimit);
        const opening = body.opening === undefined || body.opening === '' || body.opening === null ? 0 : Number(String(body.opening).replace(/[,，\s]/g, ''));
        if (!Number.isFinite(opening) || Math.abs(opening) > LIMITS.amount) fail(400, M.amount);
        store.insert('accounts', { id: ctx.id(), tenant, name, kind: ACCOUNT_KINDS.includes(body.kind) ? body.kind : 'other', data: seal({ opening: round(opening) }), created: ctx.now() });
        ctx.audit(tenant, user.id, '新增账户 ' + name);
        return balances(tenant);
      }
      if (id && method === 'DELETE') {
        const row = accountRow(tenant, id);
        if (store.count('entries', { tenant, account: row.id }) || allEntries(tenant, { kind: 'transfer' }).some((e) => open(e.data).to === row.id)) fail(409, M.accountUsed);
        store.remove('accounts', { tenant, id: row.id });
        ctx.audit(tenant, user.id, '删除账户 ' + row.name);
        return balances(tenant);
      }
    }
    if (section === 'entries') {
      if (!id && method === 'POST') {
        const entry = addEntry(tenant, body, user.name);
        ctx.audit(tenant, user.id, '记账：' + { income: '收入', expense: '支出', transfer: '转账' }[entry.kind] + (entry.status === 'unpaid' ? '（未收付）' : ''));
        return entry;
      }
      if (id && action === 'settle' && method === 'POST') {
        const entry = settle(tenant, id, body, body.revision);
        ctx.audit(tenant, user.id, '登记收付：' + (entry.kind === 'income' ? '收款' : '付款'));
        return entry;
      }
      if (id && !action && method === 'DELETE') {
        const row = store.get('entries', { tenant, id }) || fail(404, M.noEntry);
        if (body.revision !== row.revision) fail(409, M.changed);
        store.remove('entries', { tenant, id });
        ctx.audit(tenant, user.id, '删除一条账目（' + row.day + '）');
        return { ok: true };
      }
    }
    if (section === 'tax' && method === 'GET') return taxView(tenant, String(query.period || today().slice(0, 7)));
    if (section === 'export' && method === 'GET') {
      const month = MONTH.test(query.month || '') ? query.month : today().slice(0, 7);
      const accounts = accountMap(tenant);
      const cell = (value) => { const s = String(value ?? ''); const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe; };
      const currency = settings(tenant).currency;
      const taxed = !!settings(tenant).tax.country;
      // The file goes to an accountant: headings and fixed words in the language of the page it was exported from.
      const w = EXPORT_WORDS[['ja', 'en'].includes(query.lang) ? query.lang : 'zh-CN'];
      const lines = [[...w.head.slice(0, 4), currency ? w.head[4] + (query.lang === 'en' ? ' (' + currency + ')' : '（' + currency + '）') : w.head[4], ...w.head.slice(5), ...(taxed ? w.tax : [])].map(cell).join(',')];
      for (const row of allEntries(tenant).filter((r) => (r.paid_day || r.day).startsWith(month))) {
        const e = entryView(row, accounts);
        lines.push([e.day, w.kind[e.kind], e.status === 'paid' ? w.paid : w.open, e.category, e.amount, e.account?.name || '', e.party, e.note, e.due, e.paidDay, ...(taxed ? (e.tax ? [e.tax.rate, e.tax.tax, e.tax.net, e.tax.included ? w.yes : w.no, e.tax.invoiceNo, e.tax.partyTaxId] : ['', '', '', '', '', '']) : [])].map(cell).join(','));
      }
      return { filename: w.file + month + '.csv', csv: lines.join('\r\n') };
    }
    fail(404, '接口不存在');
  }

  function once(tenant, approval, work) {
    ensure();
    const key = tenant + ':' + approval.id;
    return store.transaction(() => {
      const before = store.get('applied', { id: key });
      if (before) return { ...JSON.parse(before.result), alreadyApplied: true };
      const result = work();
      store.insert('applied', { id: key, tenant, result: JSON.stringify(result), created: ctx.now() });
      changedAll(tenant);
      return result;
    });
  }

  // ---- The books as tables data sync can read (never write: entries are made here or approved). Only someone who
  // may see the books sees these tables, and a rule reads them as its owner: when the owner loses access, the rule
  // stops. Where the copy goes, and who can see it there, is up to whoever makes the rule. ----
  const roleOf = (tenant, userId) => core.all('SELECT role FROM members WHERE tenant=? AND user=?', tenant, String(userId || ''))[0]?.role || '';
  const KIND = { income: '收入', expense: '支出', transfer: '转账' };
  const ENTRY_FIELDS = [['id', '编号'], ['day', '日期'], ['kind', '类型'], ['category', '分类'], ['amount', '金额'], ['party', '往来单位'], ['account', '账户'], ['status', '状态'], ['due', '到期日'], ['paidDay', '收付日'], ['ref', '单据号'], ['note', '备注']];
  core.sync?.provideSource('finance', '记账', {
    tables(tenant, userId) {
      if (!ctx.settings(tenant).enabled || !mayView(tenant, roleOf(tenant, userId))) return [];
      return [
        { id: 'entries', name: '收支记录', readOnly: true, fields: ENTRY_FIELDS.map(([id, name]) => ({ id, name, type: id === 'amount' ? 'number' : 'text' })) },
        { id: 'balances', name: '账户余额', readOnly: true, fields: [['name', '账户'], ['kind', '类型'], ['balance', '余额']].map(([id, name]) => ({ id, name, type: id === 'balance' ? 'number' : 'text' })) },
      ];
    },
    rows(tenant, tableId, userId) {
      ensure();
      if (!ctx.settings(tenant).enabled) fail(409, '记账插件未启用');
      guard(tenant, roleOf(tenant, userId));
      if (tableId === 'balances') return balances(tenant).map((a) => ({ id: a.id, values: { name: a.name, kind: a.kind, balance: a.balance } }));
      if (tableId !== 'entries') fail(404, '没有这张表');
      const accounts = accountMap(tenant);
      return allEntries(tenant).slice(0, 5000).map((row) => { const e = entryView(row, accounts); return { id: e.id, values: { id: e.id, day: e.day, kind: KIND[e.kind] || e.kind, category: e.category, amount: e.amount, party: e.party, account: (e.account?.name || '') + (e.to ? ' → ' + e.to.name : ''), status: e.status === 'paid' ? '已收付' : e.overdue ? '逾期' : '未收付', due: e.due, paidDay: e.paidDay, ref: e.ref, note: e.note } }; });
    },
  });
  const findAccount = (tenant, name) => store.find('accounts', { tenant }, { limit: 100 }).find((a) => a.name === String(name || '').trim()) || fail(404, M.account + '：' + String(name || '').slice(0, 30));
  const tools = {
    finance_summary({ tenant, member, arguments: args }) {
      guard(tenant, member.role);
      ensure();
      const month = args.month || today().slice(0, 7);
      // The currency is stated so the model does not guess one from the language of the question.
      return { ...summary(tenant, month), ...currencyOf(tenant), accounts: balances(tenant).map(({ id, ...a }) => a) };
    },
    // Tax for a month or quarter, worked out by the program from what was recorded, with the dates coming up.
    // An estimate for the accountant, not a return: the answer says so.
    finance_tax({ tenant, member, arguments: args }) {
      guard(tenant, member.role);
      ensure();
      const v = taxView(tenant, String(args.period || today().slice(0, 7)));
      if (!v.settings.country) return { enabled: false, note: '这家公司在记账设置里还没有打开税务（没选中国或日本），没有税额数据。' };
      const s = v.summary;
      return {
        enabled: true, ...currencyOf(tenant), country: v.settings.country, taxpayerType: v.settings.type, period: v.period,
        sales: s.sales, outputTax: s.salesTax, purchases: s.purchases, inputTax: s.inputTax, deductibleInputTax: s.deductible, estimatedTaxDue: s.estimate,
        byRate: s.rates, notes: s.notes.map((c) => textOf(c)), entriesWithoutTax: s.untaxed,
        problems: s.problems.slice(0, 20).map((p) => ({ day: p.day, party: p.party, problem: textOf(p.code) + (p.share !== undefined ? '（' + p.share + '%）' : '') })),
        upcomingDeadlines: v.deadlines.slice(0, 8).map((d) => ({ date: d.day, what: textOf(d.code), period: d.period })),
        caution: '这是按记账数据由程序算出的估算，不是纳税申报表；简易计税/簡易課税、2割・3割特例、免税项目等没有计算。申报以会计或税理士核对后的数字为准；中国的申报截止日遇节假日按当地税务局公布的日期顺延。',
      };
    },
    finance_entries({ tenant, member, arguments: args }) {
      guard(tenant, member.role);
      ensure();
      const accounts = accountMap(tenant),
        month = args.month || today().slice(0, 7);
      if (!MONTH.test(month)) fail(400, M.month);
      const party = String(args.party || '').trim();
      const list = allEntries(tenant).map((row) => entryView(row, accounts)).filter((e) =>
        (args.openOnly ? e.status === 'unpaid' : (e.paidDay || e.day).startsWith(month)) && (!args.kind || e.kind === args.kind) && (!args.category || e.category === args.category) && (!party || e.party.includes(party)));
      return { ...currencyOf(tenant), count: list.length, entries: list.slice(0, 100).map(({ revision, account, to, ...e }) => ({ ...e, account: account?.name || '', ...(to ? { to: to.name } : {}) })), truncated: list.length > 100 };
    },
    finance_record_entry({ tenant, member, user, arguments: args, approval }) {
      guard(tenant, member.role);
      ensure();
      const paid = args.paid !== false;
      return once(tenant, approval, () => addEntry(tenant, { kind: args.kind, amount: args.amount, category: args.category, party: args.party, note: args.note, day: args.day, due: args.due, paid, account: paid ? findAccount(tenant, args.account).id : '' }, user.name));
    },
    finance_settle({ tenant, member, arguments: args, approval }) {
      guard(tenant, member.role);
      ensure();
      return once(tenant, approval, () => settle(tenant, String(args.entryId), { account: findAccount(tenant, args.account).id, day: args.day }));
    },
  };

  // ---- Filing reminders: a week (remindDays) before a date and the day before, to whoever may see the books. ----
  let timer = null;
  function remindAll(force = false) {
    ensure();
    const notify = core.notifications?.notify;
    if (!notify) return 0;
    let sent = 0;
    const day = today();
    for (const row of store.find('settings', {}, { limit: 1000 })) {
      const t = taxOf(row.tax);
      if (!t.country || !ctx.settings(row.tenant).enabled) continue;
      const people = core.all("SELECT user, role FROM members WHERE tenant=? AND role IN ('owner','editor')", row.tenant).filter((m) => m.role === 'owner' || row.editors === 1).map((m) => m.user);
      if (!people.length) continue;
      for (const d of deadlines(t, day, Math.max(1, t.remindDays))) {
        const left = Math.round((Date.parse(d.day) - Date.parse(day)) / 86400000);
        const stage = left <= 1 ? 'day' : 'week';
        const id = row.tenant + ':' + d.code + ':' + d.period + ':' + stage;
        if (store.get('reminded', { id })) continue;
        store.insert('reminded', { id, tenant: row.tenant, created: ctx.now() });
        const when = { 'zh-CN': left <= 0 ? '今天' : left + ' 天后（' + d.day + '）', ja: left <= 0 ? '今日' : left + ' 日後（' + d.day + '）', en: left <= 0 ? 'today' : 'in ' + left + ' days (' + d.day + ')' };
        notify(row.tenant, people, {
          kind: 'plugin', link: '/plugins/finance/index.html#tax', matter: 'tax:' + d.code + ':' + d.period,
          title: Object.fromEntries(['zh-CN', 'ja', 'en'].map((l) => [l, textOf(d.code, l) + ' · ' + when[l]])),
          body: {
            'zh-CN': '期间：' + d.period + '。' + (t.country === 'CN' ? '遇节假日按当地税务局公布的日期顺延。' : '') + '数字请在记账的“税务”里核对，并和会计或税理士确认。',
            ja: '対象期間：' + d.period + '。' + (t.country === 'CN' ? '祝休日の場合は現地税務局の公表日に従って順延されます。' : '') + '金額は記帳の「税務」で確認し、会計担当または税理士にも確認してください。',
            en: 'Period: ' + d.period + '. ' + (t.country === 'CN' ? 'On public holidays the date moves as the local tax office announces. ' : '') + 'Check the figures under Tax in bookkeeping and confirm them with your accountant.',
          },
        });
        sent++;
      }
    }
    return sent;
  }

  return {
    start() {
      clearInterval(timer);
      timer = setInterval(() => { try { remindAll(); } catch (error) { ctx.log('finance_remind_failed', String(error?.message || error)); } }, core.financeRemindMs || 3600000);
      timer.unref?.();
      setTimeout(() => { try { remindAll(); } catch {} }, 60000).unref?.();
    },
    close() { clearInterval(timer); },
    testing: { remind: () => remindAll(true) },
    routes: { finance: route },
    tools,
    // Switched on from a Chinese page: yuan; from a Japanese page: yen; English: no guess. Only while no
    // currency has been chosen; the administrator can change it under Settings.
    onEnable({ tenant, lang }) {
      ensure();
      const currency = { 'zh-CN': 'CNY', ja: 'JPY' }[lang];
      const row = store.get('settings', { tenant });
      if (!currency || CURRENCIES.includes(row?.currency)) return;
      store.upsert('settings', { tenant, editors: row?.editors === 1 ? 1 : 0, categories: row?.categories || JSON.stringify(DEFAULT_CATEGORIES), currency });
    },
    metrics({ tenant, member }) {
      ensure();
      if (!mayView(tenant, member.role)) return [];
      const month = today().slice(0, 7),
        s = summary(tenant, month),
        trend = monthly(tenant),
        currency = settings(tenant).currency,
        unit = currency ? { unit: { 'zh-CN': currency, ja: currency, en: currency } } : {};
      return [
        { id: 'finance:net', title: { 'zh-CN': '本月收支结余', ja: '今月の収支', en: 'Net this month' }, value: s.net, format: 'money', ...unit, tone: s.net < 0 ? 'bad' : 'good',
          detail: { 'zh-CN': `收入 ${s.income} · 支出 ${s.expense}`, ja: `収入 ${s.income}・支出 ${s.expense}`, en: `income ${s.income} · expenses ${s.expense}` }, link: '/plugins/finance/index.html' },
        { id: 'finance:receivable', title: { 'zh-CN': '应收未收', ja: '未回収の売掛金', en: 'Receivables open' }, value: s.receivable, format: 'money', ...unit, tone: s.overdueReceivable ? 'warn' : undefined,
          detail: { 'zh-CN': `其中逾期 ${s.overdueReceivable}`, ja: `うち期限超過 ${s.overdueReceivable}`, en: `${s.overdueReceivable} overdue` } },
        { id: 'finance:payable', title: { 'zh-CN': '应付未付', ja: '未払いの買掛金', en: 'Payables open' }, value: s.payable, format: 'money', ...unit, tone: s.overduePayable ? 'warn' : undefined,
          detail: { 'zh-CN': `其中逾期 ${s.overduePayable}`, ja: `うち期限超過 ${s.overduePayable}`, en: `${s.overduePayable} overdue` } },
        { id: 'finance:trend', title: { 'zh-CN': '近 6 个月收入与支出', ja: '直近 6 か月の収入と支出', en: 'Income and expenses, last 6 months' }, kind: 'bar', format: 'money',
          series: [
            { name: { 'zh-CN': '收入', ja: '収入', en: 'Income' }, points: trend.map((m) => ({ label: m.month.slice(2), value: m.income })) },
            { name: { 'zh-CN': '支出', ja: '支出', en: 'Expenses' }, points: trend.map((m) => ({ label: m.month.slice(2), value: m.expense })) },
          ] },
      ];
    },
    purgeTenant({ tenant }) {
      ensure();
      for (const name of ['entries', 'accounts', 'settings', 'applied', 'reminded']) store.remove(name, { tenant });
    },
  };
}
