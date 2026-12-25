// 到期与更新 — one place for the things that run out or go stale, and a notice before they do:
//   quota     the company's own daily model budget (a notice at a chosen share of it, before it is used up) and,
//             where the provider can be asked (DeepSeek), the balance left on the account
//   expiry    things with a date: an API key, the server, the domain, a trial, a contract. The website's certificate
//             is read by itself.
//   refresh   content with a "last checked" date and an interval: a price list copied from a website, a tax table.
//             A plugin may register its own (the hook `renewals`), so what it brought does not go stale unnoticed.
// A notice goes to the company's administrators once per stage (30, 7, 1 days before; on the day; once after).
//   /api/workspaces/<t>/renewals           GET · POST { kind, category, name, note?, due | checked+everyDays, leads? }
//   /api/workspaces/<t>/renewals/<id>      PUT { revision, … } · DELETE · POST …/<id>/done { due? }   (renewed / checked today)
//   /api/workspaces/<t>/renewals/settings  PUT { revision, budgetWarnPercent, balanceWarn, balanceCurrency, balanceWarnPercent? }
//   /api/workspaces/<t>/renewals/check     POST   (ask the provider and read the certificate now)
import tls from 'node:tls';
import crypto from 'node:crypto';
import { id as newId, fail, str, now, localDay as dayOf } from '../core/values.mjs';

export const KINDS = Object.freeze(['expiry', 'refresh']);
export const CATEGORIES = Object.freeze(['api_key', 'server', 'domain', 'certificate', 'subscription', 'data', 'other']);
export const DEFAULT_LEADS = Object.freeze([30, 7, 1]);
const MAX_ITEMS = 200, DAY = 86400000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const L3 = (zh, ja, en) => ({ 'zh-CN': zh, ja, en });

// The server's own calendar day (the day people in the office see), not the UTC one.
export const localDay = (d = new Date()) => dayOf(0, d);
const isDate = (v) => typeof v === 'string' && DATE.test(v) && Number.isFinite(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY);
// When an item is due: an expiry on its date, content that is refreshed a set number of days after it was last checked.
export const dueOf = (item) => (item.kind === 'refresh' ? (isDate(item.checked) && item.everyDays > 0 ? addDays(item.checked, item.everyDays) : '') : item.due || '');
// Which notice an item has reached: the nearest lead time not yet passed, 0 on the day, -1 once it is over. null: not yet.
export function stageFor(daysLeft, leads = DEFAULT_LEADS) {
  if (daysLeft < 0) return -1;
  if (daysLeft === 0) return 0;
  const reached = leads.filter((lead) => daysLeft <= lead);
  return reached.length ? Math.min(...reached) : null;
}
export const levelOf = (daysLeft) => (daysLeft === null ? 'unknown' : daysLeft < 0 ? 'overdue' : daysLeft <= 7 ? 'soon' : daysLeft <= 30 ? 'near' : 'ok');

// The provider's account balance. Only where the provider documents a way to ask, and only at its own address:
// DeepSeek, GET /user/balance with the same key the model calls use.
const BALANCE_HOSTS = Object.freeze({ 'api.deepseek.com': 'https://api.deepseek.com/user/balance' });
async function askBalance(host, key) {
  const response = await fetch(BALANCE_HOSTS[host], { headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' }, signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!response.ok) throw Error('HTTP ' + response.status);
  return response.json();
}
// The day a site's certificate ends, read from the TLS handshake.
function readCertificate(host, port = 443) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host, timeout: 8000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      const end = Date.parse(cert?.valid_to || '');
      if (!Number.isFinite(end)) reject(Error('no certificate')); else resolve(new Date(end).toISOString().slice(0, 10));
    });
    socket.on('timeout', () => { socket.destroy(); reject(Error('timeout')); });
    socket.on('error', reject);
  });
}

export function createRenewals(context, { intervalMs = 300000, fetchBalance = askBalance, certificate = readCertificate, origin } = {}) {
  const { db, get, all, run, audit, owner, vault } = context;
  db.exec(`CREATE TABLE IF NOT EXISTS renewals(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,kind TEXT NOT NULL,category TEXT NOT NULL,name TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',due TEXT NOT NULL DEFAULT '',checked TEXT NOT NULL DEFAULT '',every_days INTEGER NOT NULL DEFAULT 0,leads TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,created TEXT NOT NULL,created_by TEXT NOT NULL,updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS renewals_tenant ON renewals(tenant);
    CREATE TABLE IF NOT EXISTS renewal_notices(tenant TEXT NOT NULL,item TEXT NOT NULL,due TEXT NOT NULL,stage INTEGER NOT NULL,sent TEXT NOT NULL,PRIMARY KEY(tenant,item,due,stage));
    CREATE TABLE IF NOT EXISTS renewal_settings(tenant TEXT PRIMARY KEY,revision INTEGER NOT NULL,config TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS renewal_checked(tenant TEXT NOT NULL,item TEXT NOT NULL,checked TEXT NOT NULL,by TEXT NOT NULL,PRIMARY KEY(tenant,item));
    CREATE TABLE IF NOT EXISTS renewal_balance_ref(tenant TEXT NOT NULL,currency TEXT NOT NULL,account TEXT NOT NULL,reference REAL NOT NULL,last REAL NOT NULL,since TEXT NOT NULL,PRIMARY KEY(tenant,currency));`);
  const owners = (t) => all("SELECT user FROM members WHERE tenant=? AND role='owner'", t).map((x) => x.user);
  // balanceWarn: a line the company set itself. Without one, balanceWarnPercent applies: a notice once that share
  // of the balance is used, counted from the amount the account held when it was first read or last topped up.
  const DEFAULTS = { budgetWarnPercent: 80, balanceWarn: null, balanceCurrency: '', balanceWarnPercent: 80 };
  const settings = (t) => { const r = get('SELECT * FROM renewal_settings WHERE tenant=?', t); return { ...DEFAULTS, ...(r ? JSON.parse(r.config) : {}), revision: r?.revision || 0 }; };

  // ---- what there is to watch ----
  const view = (r) => ({ id: r.id, source: 'own', kind: r.kind, category: r.category, name: r.name, note: r.note, due: r.due, checked: r.checked, everyDays: r.every_days, leads: JSON.parse(r.leads), revision: r.revision, updated: r.updated });
  // What the enabled plugins say goes stale: a title, when it was last checked, how often it should be. A plugin's
  // answer is data from outside the core: anything that is not exactly that is left out.
  function fromPlugins(t) {
    const out = [];
    for (const entry of context.plugins?.renewals?.(t) || []) {
      for (const raw of Array.isArray(entry.items) ? entry.items.slice(0, 20) : []) {
        if (!raw || typeof raw.id !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(raw.id) || !isDate(raw.checked) || !Number.isInteger(raw.everyDays) || raw.everyDays < 1 || raw.everyDays > 3650) continue;
        const text = (v) => (v && typeof v === 'object' ? Object.fromEntries(['zh-CN', 'ja', 'en'].map((l) => [l, String(v[l] ?? v['zh-CN'] ?? '').slice(0, 300)])) : L3(String(v || '').slice(0, 300), String(v || '').slice(0, 300), String(v || '').slice(0, 300)));
        const key = 'plugin:' + entry.plugin + ':' + raw.id;
        // "Checked again today" on the page is remembered here; the plugin's own date wins once it is newer.
        const marked = get('SELECT checked FROM renewal_checked WHERE tenant=? AND item=?', t, key)?.checked || '';
        out.push({ id: key, source: 'plugin', plugin: entry.plugin, pluginTitle: entry.title, kind: 'refresh', category: 'data', name: text(raw.title), note: text(raw.note), due: '', checked: marked > raw.checked ? marked : raw.checked, everyDays: raw.everyDays, leads: [...DEFAULT_LEADS], link: typeof raw.link === 'string' && /^\/plugins\/[\w./#?=&-]{1,200}$/.test(raw.link) ? raw.link : '' });
      }
    }
    return out;
  }
  // The certificate of the address people open: read at most once an hour, and kept when a later read fails.
  const certs = new Map();
  async function certificateItem(force = false) {
    let url;
    try { url = new URL(origin || context.publicOrigin || ''); } catch { return null; }
    if (url.protocol !== 'https:') return null;
    const cached = certs.get(url.host);
    if (force || !cached || Date.now() - cached.at > 3600000) {
      try { certs.set(url.host, { at: Date.now(), due: await certificate(url.hostname, Number(url.port) || 443), problem: '' }); }
      catch (error) { certs.set(url.host, { at: Date.now(), due: cached?.due || '', problem: String(error?.message || error).slice(0, 120) }); }
    }
    const state = certs.get(url.host);
    return { id: 'auto:certificate', source: 'auto', kind: 'expiry', category: 'certificate', name: L3('网站证书 ' + url.host, 'サイト証明書 ' + url.host, 'Site certificate ' + url.host), note: L3('自动读取，不用登记。通常由服务器自动续期；到期前还没续上就要去看。', '自動で読み取ります。通常はサーバーが自動更新します。期限前に更新されていなければ確認が必要です。', 'Read automatically. It is normally renewed by the server; if it has not been shortly before it ends, someone has to look.'), due: state.due, checked: '', everyDays: 0, leads: [14, 7, 1], problem: state.problem, readAt: new Date(state.at).toISOString() };
  }
  async function itemsOf(t, force = false) {
    const today = localDay();
    const list = [...all('SELECT * FROM renewals WHERE tenant=? ORDER BY created', t).map(view), ...fromPlugins(t)];
    const cert = await certificateItem(force);
    if (cert) list.push(cert);
    return list.map((item) => {
      const due = dueOf(item), daysLeft = due ? daysBetween(today, due) : null;
      return { ...item, nextDue: due, daysLeft, level: levelOf(daysLeft) };
    }).sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
  }

  // ---- quota ----
  function budgetOf(t) {
    const row = get('SELECT config FROM budget_policy WHERE tenant=?', t);
    let policy = null;
    try { policy = row ? JSON.parse(row.config) : null; } catch { /* reads as not set */ }
    if (!policy?.enabled) return { enabled: false };
    const used = get('SELECT COALESCE(SUM(tokens),0) tokens,COALESCE(SUM(micros),0) micros FROM budget_holds WHERE tenant=? AND day=?', t, localDay());
    const percent = Math.max(policy.dailyTokens ? used.tokens / policy.dailyTokens : 0, policy.dailyMicros ? used.micros / policy.dailyMicros : 0) * 100;
    return { enabled: true, usedTokens: used.tokens, dailyTokens: policy.dailyTokens, usedMicros: used.micros, dailyMicros: policy.dailyMicros, percent: Math.min(999, Math.floor(percent)), day: localDay() };
  }
  const balances = new Map();
  async function balanceOf(t, force = false) {
    let conf = {};
    try { conf = JSON.parse(get('SELECT model FROM tenants WHERE id=?', t)?.model || '{}') || {}; } catch { /* not set up */ }
    let host = '';
    try { host = new URL(conf.baseUrl).host; } catch { /* no address */ }
    if (!host) return { state: 'no_model' };
    if (!BALANCE_HOSTS[host]) return { state: 'unsupported', host };
    if (!conf.secret) return { state: 'no_key', host };
    const cached = balances.get(t);
    if (!force && cached && cached.host === host && Date.now() - cached.at < 3600000) return cached.value;
    let value;
    try {
      const answer = await fetchBalance(host, vault.open(conf.secret));
      const infos = (Array.isArray(answer?.balance_infos) ? answer.balance_infos : []).slice(0, 5)
        .map((b) => ({ currency: String(b?.currency || '').slice(0, 8), total: Number(b?.total_balance) }))
        .filter((b) => b.currency && Number.isFinite(b.total));
      value = { state: 'ok', host, available: answer?.is_available !== false, balances: infos, readAt: now() };
      remember(t, host + ':' + crypto.createHash('sha256').update(String(conf.secret)).digest('hex').slice(0, 16), infos);
    } catch (error) {
      // The key is never part of what is kept or shown; the reason is the status only.
      value = { state: 'failed', host, problem: /^HTTP \d{3}$/.test(error?.message) ? error.message : 'unreachable', readAt: now() };
    }
    balances.set(t, { at: Date.now(), host, value });
    return value;
  }
  // The amount "used" is counted from: what the account held when it was first read, and again from the new
  // amount whenever the balance goes up (a top-up) or another account (address or key) is put in.
  function remember(t, account, infos) {
    for (const b of infos) {
      const row = get('SELECT * FROM renewal_balance_ref WHERE tenant=? AND currency=?', t, b.currency);
      if (!row || row.account !== account || b.total > row.last + 1e-9)
        run('INSERT INTO renewal_balance_ref(tenant,currency,account,reference,last,since) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,currency) DO UPDATE SET account=excluded.account,reference=excluded.reference,last=excluded.last,since=excluded.since', t, b.currency, account, b.total, b.total, now());
      else if (b.total !== row.last) run('UPDATE renewal_balance_ref SET last=? WHERE tenant=? AND currency=?', b.total, t, b.currency);
    }
  }
  const round2 = (n) => Math.round(n * 100) / 100;
  // Which of the provider's balances counts: the currency the company chose, else the first that holds anything
  // (a provider may list an empty balance in another currency first).
  const pickBalance = (balance, s) => balance.balances.find((b) => b.currency === s.balanceCurrency) || balance.balances.find((b) => b.total > 0) || balance.balances[0];
  // The line in force: { mode: 'line' | 'percent' | 'off', currency, line, ... }.
  function lineOf(t, balance, s) {
    if (balance.state !== 'ok') return { mode: 'unknown' };
    const pick = pickBalance(balance, s);
    if (!pick) return { mode: 'unknown' };
    if (typeof s.balanceWarn === 'number') return { mode: 'line', currency: pick.currency, total: pick.total, line: s.balanceWarn };
    if (!(s.balanceWarnPercent > 0)) return { mode: 'off', currency: pick.currency, total: pick.total };
    const ref = get('SELECT reference,since FROM renewal_balance_ref WHERE tenant=? AND currency=?', t, pick.currency);
    if (!ref || !(ref.reference > 0)) return { mode: 'off', currency: pick.currency, total: pick.total };
    return { mode: 'percent', currency: pick.currency, total: pick.total, percent: s.balanceWarnPercent, reference: ref.reference, since: ref.since, line: round2(ref.reference * (100 - s.balanceWarnPercent) / 100) };
  }
  const lowBalance = (t, balance, s) => {
    if (balance.state !== 'ok') return null;
    if (!balance.available) return { kind: 'unavailable' };
    const at = lineOf(t, balance, s);
    if (at.mode === 'line') return at.total < at.line ? { kind: 'low', currency: at.currency, total: at.total } : null;
    if (at.mode === 'percent') return at.total <= at.line ? { kind: 'low', currency: at.currency, total: at.total, percent: at.percent, reference: at.reference } : null;
    return null;
  };

  // ---- notices: once per item, due date and stage ----
  const send = (t, what, title, body, urgent = false) => { try { context.notifications?.notify(t, owners(t), { kind: 'alert', link: '/renewals', matter: 'renewal:' + what, title, body, urgent }); } catch { /* best effort */ } };
  const once = (t, item, due, stage) => run('INSERT OR IGNORE INTO renewal_notices(tenant,item,due,stage,sent) VALUES(?,?,?,?,?)', t, item, due, stage, now()).changes > 0;
  const nameOf = (item, lang) => (typeof item.name === 'string' ? item.name : item.name[lang] || item.name['zh-CN']);
  async function announce(t) {
    let sent = 0;
    for (const item of await itemsOf(t)) {
      if (item.daysLeft === null) continue;
      const stage = stageFor(item.daysLeft, item.leads);
      if (stage === null || !once(t, item.id, item.nextDue, stage)) continue;
      const refresh = item.kind === 'refresh', n = item.daysLeft;
      const title = n < 0
        ? L3((refresh ? '该更新了：' : '已过期：') + nameOf(item, 'zh-CN'), (refresh ? '更新時期を過ぎています：' : '期限切れ：') + nameOf(item, 'ja'), (refresh ? 'Overdue for an update: ' : 'Expired: ') + nameOf(item, 'en'))
        : n === 0
          ? L3((refresh ? '今天该更新：' : '今天到期：') + nameOf(item, 'zh-CN'), (refresh ? '本日が更新時期：' : '本日が期限：') + nameOf(item, 'ja'), (refresh ? 'Due for an update today: ' : 'Expires today: ') + nameOf(item, 'en'))
          : L3('还有 ' + n + ' 天' + (refresh ? '该更新：' : '到期：') + nameOf(item, 'zh-CN'), 'あと ' + n + ' 日で' + (refresh ? '更新時期：' : '期限：') + nameOf(item, 'ja'), n + ' day' + (n === 1 ? '' : 's') + (refresh ? ' until an update is due: ' : ' left: ') + nameOf(item, 'en'));
      send(t, item.id, title, item.nextDue, n <= 1);
      sent++;
    }
    const s = settings(t), budget = budgetOf(t);
    if (budget.enabled && s.budgetWarnPercent > 0 && budget.percent >= s.budgetWarnPercent && budget.percent < 100 && once(t, 'quota:budget', budget.day, s.budgetWarnPercent)) {
      send(t, 'budget', L3('今天的模型用量预算已用到 ' + budget.percent + '%', '本日のモデル利用予算の ' + budget.percent + '% を使用しました', budget.percent + '% of today’s model budget is used'), budget.day);
      sent++;
    }
    const low = lowBalance(t, await balanceOf(t), s);
    if (low && once(t, 'quota:balance:' + low.kind, localDay(), 0)) {
      send(t, 'balance', low.kind === 'unavailable'
        ? L3('模型服务商的账户余额不足，已不能调用', 'モデル提供元の残高が不足し、呼び出せません', 'The model provider’s balance is too low to make calls')
        : low.percent
          ? L3('模型服务商的账户余额已用掉 ' + low.percent + '%：还剩 ' + low.total + ' ' + low.currency + '（从 ' + low.reference + ' 起算）', 'モデル提供元の残高の ' + low.percent + '% を使いました：残り ' + low.total + ' ' + low.currency + '（' + low.reference + ' から計算）', low.percent + '% of the model provider’s balance is used: ' + low.total + ' ' + low.currency + ' left (counted from ' + low.reference + ')')
          : L3('模型服务商的账户余额低于提醒线：' + low.total + ' ' + low.currency, 'モデル提供元の残高が通知ラインを下回りました：' + low.total + ' ' + low.currency, 'The model provider’s balance is below the line you set: ' + low.total + ' ' + low.currency), '', true);
      sent++;
    }
    return sent;
  }
  let running = false;
  async function tick() {
    if (running) return 0;
    running = true;
    let sent = 0;
    try { for (const row of all('SELECT id FROM tenants')) sent += await announce(row.id).catch(() => 0); }
    finally { running = false; }
    run('DELETE FROM renewal_notices WHERE sent<?', new Date(Date.now() - 400 * DAY).toISOString());
    return sent;
  }
  const timer = setInterval(() => { tick().catch(() => {}); }, intervalMs);
  timer.unref?.();
  const first = setTimeout(() => { tick().catch(() => {}); }, Math.min(60000, intervalMs));
  first.unref?.();

  // ---- the interface ----
  function read(body, base = {}) {
    const kind = KINDS.includes(body.kind) ? body.kind : fail(400, '类型无效'),
      category = CATEGORIES.includes(body.category) ? body.category : fail(400, '类别无效'),
      name = str(body.name, 120), note = str(body.note ?? '', 500, false);
    const leads = body.leads === undefined ? base.leads || [...DEFAULT_LEADS] : body.leads;
    if (!Array.isArray(leads) || !leads.length || leads.length > 5 || leads.some((d) => !Number.isInteger(d) || d < 1 || d > 365) || new Set(leads).size !== leads.length) fail(400, '提前几天提醒须为 1–365 的整数，最多 5 个');
    if (kind === 'expiry') {
      if (!isDate(body.due)) fail(400, '到期日须为 YYYY-MM-DD');
      return { kind, category, name, note, due: body.due, checked: '', everyDays: 0, leads: [...leads].sort((a, b) => b - a) };
    }
    if (!isDate(body.checked)) fail(400, '上次核对日期须为 YYYY-MM-DD');
    if (body.checked > localDay()) fail(400, '上次核对日期不能晚于今天');
    if (!Number.isInteger(body.everyDays) || body.everyDays < 1 || body.everyDays > 3650) fail(400, '更新间隔须为 1–3650 天');
    return { kind, category, name, note, due: '', checked: body.checked, everyDays: body.everyDays, leads: [...leads].sort((a, b) => b - a) };
  }
  async function routes({ t, m, u, p, method, body }) {
    owner(m);
    const target = p[4], action = p[5];
    if (!target && method === 'GET')
      { const balance = await balanceOf(t); return { today: localDay(), items: await itemsOf(t), budget: budgetOf(t), balance, balanceLine: lineOf(t, balance, settings(t)), settings: settings(t), categories: CATEGORIES }; }
    if (target === 'check' && method === 'POST') {
      context.rate('renewals-check:' + t, 20);
      const [balance, items] = [await balanceOf(t, true), await itemsOf(t, true)];
      await announce(t);
      return { today: localDay(), items, budget: budgetOf(t), balance, balanceLine: lineOf(t, balance, settings(t)), settings: settings(t), categories: CATEGORIES };
    }
    if (target === 'settings' && method === 'PUT') {
      const prev = settings(t);
      if (body.revision !== prev.revision) fail(409, '设置已变化，请刷新');
      if (!Number.isInteger(body.budgetWarnPercent) || body.budgetWarnPercent < 0 || body.budgetWarnPercent > 99) fail(400, '预算提醒比例须为 0–99（0 表示不提醒）');
      const warn = body.balanceWarn === null || body.balanceWarn === '' || body.balanceWarn === undefined ? null : body.balanceWarn;
      if (warn !== null && (typeof warn !== 'number' || !Number.isFinite(warn) || warn < 0 || warn > 1e9)) fail(400, '余额提醒线须为不小于 0 的数字');
      const share = body.balanceWarnPercent === undefined ? prev.balanceWarnPercent : body.balanceWarnPercent;
      if (!Number.isInteger(share) || share < 0 || share > 99) fail(400, '余额提醒比例须为 0–99（0 表示不提醒）');
      const config = { budgetWarnPercent: body.budgetWarnPercent, balanceWarn: warn, balanceCurrency: str(body.balanceCurrency ?? '', 8, false).toUpperCase(), balanceWarnPercent: share };
      run('INSERT INTO renewal_settings VALUES(?,?,?) ON CONFLICT(tenant) DO UPDATE SET revision=excluded.revision,config=excluded.config', t, prev.revision + 1, JSON.stringify(config));
      audit(t, u.id, '更新额度提醒设置：预算 ' + (config.budgetWarnPercent ? config.budgetWarnPercent + '%' : '不提醒') + '，余额 ' + (warn === null ? (share ? '用掉 ' + share + '% 时提醒' : '不提醒') : '低于 ' + warn + (config.balanceCurrency ? ' ' + config.balanceCurrency : '')));
      return settings(t);
    }
    if (!target && method === 'POST') {
      if (get('SELECT COUNT(*) AS n FROM renewals WHERE tenant=?', t).n >= MAX_ITEMS) fail(400, '登记的项目已达上限');
      const item = read(body), rid = newId(), at = now();
      run('INSERT INTO renewals(id,tenant,kind,category,name,note,due,checked,every_days,leads,revision,created,created_by,updated) VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?,?)', rid, t, item.kind, item.category, item.name, item.note, item.due, item.checked, item.everyDays, JSON.stringify(item.leads), at, u.id, at);
      audit(t, u.id, '登记到期与更新项目：' + item.name + '（' + (item.kind === 'expiry' ? '到期日 ' + item.due : '每 ' + item.everyDays + ' 天更新，上次 ' + item.checked) + '）');
      return { id: rid };
    }
    // "Checked again today" for what a plugin registered: only the date is kept, the plugin's item is not changed.
    if (target && target.startsWith('plugin:') && action === 'done' && method === 'POST') {
      const item = fromPlugins(t).find((x) => x.id === target) || fail(404, '项目不存在');
      run('INSERT INTO renewal_checked(tenant,item,checked,by) VALUES(?,?,?,?) ON CONFLICT(tenant,item) DO UPDATE SET checked=excluded.checked,by=excluded.by', t, item.id, localDay(), u.id);
      audit(t, u.id, '标记已核对：' + nameOf(item, 'zh-CN'));
      return { ok: true };
    }
    const row = target && get('SELECT * FROM renewals WHERE id=? AND tenant=?', target, t);
    if (!row) return target ? fail(404, '项目不存在') : undefined;
    if (!action && method === 'PUT') {
      if (body.revision !== row.revision) fail(409, '项目已变化，请刷新');
      const item = read(body, view(row));
      run('UPDATE renewals SET kind=?,category=?,name=?,note=?,due=?,checked=?,every_days=?,leads=?,revision=revision+1,updated=? WHERE id=? AND tenant=?', item.kind, item.category, item.name, item.note, item.due, item.checked, item.everyDays, JSON.stringify(item.leads), now(), row.id, t);
      audit(t, u.id, '修改到期与更新项目：' + item.name);
      return { ok: true };
    }
    // Renewed (a new date is given) or checked again (today becomes the date it was last checked).
    if (action === 'done' && method === 'POST') {
      if (row.kind === 'expiry') {
        if (!isDate(body.due) || body.due <= row.due) fail(400, '请填写新的到期日，须晚于原来的到期日');
        run('UPDATE renewals SET due=?,revision=revision+1,updated=? WHERE id=? AND tenant=?', body.due, now(), row.id, t);
        audit(t, u.id, '已续期：' + row.name + '（' + row.due + ' → ' + body.due + '）');
      } else {
        run('UPDATE renewals SET checked=?,revision=revision+1,updated=? WHERE id=? AND tenant=?', localDay(), now(), row.id, t);
        audit(t, u.id, '已更新：' + row.name + '（上次 ' + row.checked + '，这次 ' + localDay() + '）');
      }
      return { ok: true };
    }
    if (!action && method === 'DELETE') {
      run('DELETE FROM renewals WHERE id=? AND tenant=?', row.id, t);
      run('DELETE FROM renewal_notices WHERE tenant=? AND item=?', t, row.id);
      audit(t, u.id, '删除到期与更新项目：' + row.name);
      return { ok: true };
    }
    return undefined;
  }
  // For the status page: what needs attention now.
  async function attention(t) {
    const items = (await itemsOf(t)).filter((x) => x.daysLeft !== null && x.daysLeft <= 7).map((x) => ({ name: x.name, daysLeft: x.daysLeft, kind: x.kind }));
    const budget = budgetOf(t), s = settings(t);
    // Only what was last read: the status page never waits on the provider.
    return { items, budgetNear: budget.enabled && s.budgetWarnPercent > 0 && budget.percent >= s.budgetWarnPercent ? budget.percent : 0, balance: lowBalance(t, balances.get(t)?.value || { state: 'unknown' }, s) };
  }
  return { routes, tick, attention, close: () => { clearInterval(timer); clearTimeout(first); } };
}
