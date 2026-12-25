// 经营看板 and the daily brief.
//
// The board shows the key figures every enabled plugin reports (stock, orders, money …) as the
// person looking may see them, the company's own figures (approvals waiting, questions asked),
// and charts the company defines over its data tables (counted in the browser, with the
// person's own access to those tables).
// The daily brief is the same figures as a short message, sent at a set time to the company
// administrators' linked chat apps and, if chosen, to a company group. It uses no model.
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/,
  ID = /^[A-Za-z0-9-]{1,64}$/;
export const MESSAGES = Object.freeze({
  manage: '只有管理员和编辑者可以管理看板',
  owner: '只有企业管理员可以设置每日简报',
  title: '图表名称应为 1–40 个字',
  chart: '图表设置无效',
  limit: '图表数量已达上限（12 个）',
  time: '时间须为 HH:MM',
  zone: '时区无效',
  noChart: '没有这个图表',
  nothing: '没有发出去：请先在“聊天软件”里绑定自己的账号，或选择一个公司群',
});
const M = MESSAGES;

// Wall-clock date and time of an instant in a time zone.
export function clock(ms, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return { day: parts.year + '-' + parts.month + '-' + parts.day, time: parts.hour + ':' + parts.minute };
}

// The brief as markdown, from the same figures the board shows.
export function briefText(day, metrics, extra) {
  const lines = ['**知筑每日简报 ' + day + '**', ''];
  const zh = (value) => (value && typeof value === 'object' ? value['zh-CN'] || '' : String(value ?? ''));
  const value = (item) => (item.format === 'money' ? Number(item.value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(item.value));
  for (const item of metrics) {
    if (item.error || item.series || item.value === undefined || item.value === null) continue;
    lines.push('- ' + zh(item.title) + '：' + value(item) + (item.unit ? ' ' + zh(item.unit) : '') + (item.detail ? '（' + zh(item.detail) + '）' : ''));
    for (const entry of (item.list || []).slice(0, 5)) lines.push('  - ' + entry.label + '：' + entry.value);
  }
  if (extra) lines.push(...extra);
  return lines.join('\n');
}

export function install(ctx) {
  const { store, fail } = ctx,
    core = ctx.core;
  let declared = false;
  function ensure() {
    if (declared) return;
    store.define('charts', { id: 'TEXT', tenant: 'TEXT', title: 'TEXT', source: 'TEXT', table_id: 'TEXT', group_by: 'TEXT', value_field: 'TEXT', agg: 'TEXT', created: 'TEXT' }, { primaryKey: ['id'], notNull: ['tenant', 'title'], indexes: [['tenant']] });
    store.define('brief', { tenant: 'TEXT', enabled: 'INTEGER', time: 'TEXT', zone: 'TEXT', owners: 'INTEGER', groups: 'TEXT', last_day: 'TEXT', updated: 'TEXT' }, { primaryKey: ['tenant'] });
    declared = true;
  }
  const isAdmin = (role) => role === 'owner' || role === 'editor';
  function briefSettings(tenant) {
    ensure();
    const row = store.get('brief', { tenant });
    return { enabled: row?.enabled === 1, time: row?.time || '08:30', timeZone: row?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai', owners: (row?.owners ?? 1) === 1, groups: row?.groups ? JSON.parse(row.groups) : [], lastDay: row?.last_day || '' };
  }

  // Figures that belong to the company rather than to a plugin.
  function companyMetrics(tenant, member) {
    const out = [];
    const approvals = core.get("SELECT COUNT(*) AS n FROM approvals WHERE tenant=? AND state='pending'", tenant)?.n ?? 0;
    if (member.role === 'owner') out.push({ id: 'core:approvals', title: { 'zh-CN': '待审批', ja: '承認待ち', en: 'Waiting for approval' }, value: approvals, unit: { 'zh-CN': '条', ja: '件', en: '' }, tone: approvals ? 'warn' : 'good', link: '/approvals' });
    if (isAdmin(member.role)) {
      // Days as this company counts them (the server's local day); chats are stored in UTC, so they are sorted into days here.
      const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - 6);
      const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return d.toLocaleDateString('sv-SE'); });
      const perDay = new Map();
      for (const r of core.all('SELECT created FROM chats WHERE tenant=? AND created>=?', tenant, start.toISOString())) { const day = new Date(r.created).toLocaleDateString('sv-SE'); perDay.set(day, (perDay.get(day) || 0) + 1); }
      out.push({ id: 'core:questions', title: { 'zh-CN': '近 7 天员工提问', ja: '直近 7 日の質問数', en: 'Questions, last 7 days' }, kind: 'bar', series: [{ name: { 'zh-CN': '提问', ja: '質問', en: 'Questions' }, points: days.map((day) => ({ label: day.slice(5), value: perDay.get(day) || 0 })) }] });
    }
    return out;
  }
  async function figures(tenant, member) {
    const fromPlugins = await core.plugins.metrics(tenant, member);
    return [...companyMetrics(tenant, member), ...fromPlugins.filter((m) => m.plugin !== 'dashboard')];
  }

  function readChart(body) {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title || title.length > 40) fail(400, M.title);
    if (body.source !== 'tables' || typeof body.table !== 'string' || !ID.test(body.table) || typeof body.groupBy !== 'string' || !ID.test(body.groupBy)) fail(400, M.chart);
    const agg = body.agg === 'sum' ? 'sum' : 'count';
    if (agg === 'sum' && (typeof body.valueField !== 'string' || !ID.test(body.valueField))) fail(400, M.chart);
    return { title, source: 'tables', table_id: body.table, group_by: body.groupBy, value_field: agg === 'sum' ? body.valueField : '', agg };
  }
  const chartView = (row) => ({ id: row.id, title: row.title, source: row.source, table: row.table_id, groupBy: row.group_by, valueField: row.value_field || '', agg: row.agg });

  // Owners who get the brief, and the groups.
  async function sendBrief(tenant, settings) {
    const owner = core.get("SELECT user FROM members WHERE tenant=? AND role='owner' LIMIT 1", tenant)?.user;
    if (!owner) return 0;
    const metrics = await figures(tenant, { role: 'owner', user: owner });
    const day = clock(Date.now(), settings.timeZone).day;
    const failed = core.get("SELECT COUNT(*) AS n FROM task_runs WHERE tenant=? AND state IN ('failed','stopped') AND created>=?", tenant, new Date(Date.now() - 86400000).toISOString())?.n ?? 0;
    const text = briefText(day, metrics, failed ? ['- 过去 24 小时定时任务没有完成：' + failed + ' 次'] : []) + (core.publicOrigin ? '\n\n' + core.publicOrigin + '/plugins/dashboard/index.html' : '');
    let sent = 0;
    if (settings.owners)
      for (const row of core.all("SELECT user FROM members WHERE tenant=? AND role='owner'", tenant)) sent += await core.channels.notifyUser(tenant, row.user, text);
    if (settings.groups.length) sent += await core.channels.notifyGroups(tenant, settings.groups, text);
    return sent;
  }
  let timer = null,
    sending = false;
  async function tick() {
    if (sending) return;
    sending = true;
    try {
      ensure();
      for (const row of store.find('brief', { enabled: 1 }, { limit: 1000 })) {
        if (!ctx.settings(row.tenant).enabled) continue;
        const now = clock(Date.now(), row.zone || 'UTC');
        if (now.time < row.time || row.last_day === now.day) continue;
        // Marked first, so a failure or a restart never sends the same day twice.
        store.update('brief', { last_day: now.day }, { tenant: row.tenant });
        try { await sendBrief(row.tenant, briefSettings(row.tenant)); }
        catch (error) { ctx.log('brief_failed', String(error?.message || error)); }
      }
    } finally { sending = false; }
  }

  async function route(request) {
    ensure();
    const { tenant, method, body, member, user } = request,
      [section, id, action] = request.path;
    if (member.role === 'implementer') fail(403, M.manage);
    if (!section && method === 'GET')
      return {
        metrics: await figures(tenant, member),
        charts: store.find('charts', { tenant }, { orderBy: 'created', limit: 50 }).map(chartView),
        canManage: isAdmin(member.role),
        ...(member.role === 'owner' ? { brief: briefSettings(tenant), channels: core.channels.enabled(tenant) } : {}),
      };
    if (section === 'charts') {
      if (!isAdmin(member.role)) fail(403, M.manage);
      if (!id && method === 'POST') {
        if (store.count('charts', { tenant }) >= 12) fail(409, M.limit);
        const chart = { id: ctx.id(), tenant, ...readChart(body), created: ctx.now() };
        store.insert('charts', chart);
        ctx.audit(tenant, user.id, '看板新增图表：' + chart.title);
        return chartView(chart);
      }
      if (id && method === 'DELETE') {
        const row = store.get('charts', { tenant, id }) || fail(404, M.noChart);
        store.remove('charts', { tenant, id });
        ctx.audit(tenant, user.id, '看板删除图表：' + row.title);
        return { ok: true };
      }
    }
    if (section === 'brief') {
      if (member.role !== 'owner') fail(403, M.owner);
      if (!id && method === 'PUT') {
        if (typeof body.enabled !== 'boolean' || typeof body.owners !== 'boolean') fail(400, M.chart);
        if (typeof body.time !== 'string' || !TIME.test(body.time)) fail(400, M.time);
        try { new Intl.DateTimeFormat('en-US', { timeZone: body.timeZone }); } catch { fail(400, M.zone); }
        if (typeof body.timeZone !== 'string' || body.timeZone.length > 60) fail(400, M.zone);
        const available = core.channels.enabled(tenant);
        const groups = Array.isArray(body.groups) ? body.groups.filter((g) => available.includes(g)) : [];
        const current = briefSettings(tenant);
        // A new time today means today's brief can still go out at that time.
        const lastDay = body.time !== current.time ? '' : current.lastDay;
        store.upsert('brief', { tenant, enabled: body.enabled ? 1 : 0, time: body.time, zone: body.timeZone, owners: body.owners ? 1 : 0, groups: JSON.stringify(groups), last_day: lastDay, updated: ctx.now() });
        ctx.audit(tenant, user.id, (body.enabled ? '开启' : '关闭') + '每日简报（' + body.time + ' ' + body.timeZone + '）');
        return briefSettings(tenant);
      }
      if (id === 'send' && method === 'POST') {
        core.rate('dashboard-brief:' + user.id, 5);
        const sent = await sendBrief(tenant, briefSettings(tenant));
        if (!sent) fail(409, M.nothing);
        return { sent };
      }
    }
    void action;
    fail(404, '接口不存在');
  }

  return {
    routes: { dashboard: route },
    start() {
      clearInterval(timer);
      timer = setInterval(() => { tick().catch((error) => ctx.log('brief_failed', String(error?.message || error))); }, core.dashboardIntervalMs || 60000);
      timer.unref?.();
    },
    purgeTenant({ tenant }) {
      ensure();
      store.remove('charts', { tenant });
      store.remove('brief', { tenant });
    },
    close() { clearInterval(timer); },
  };
}
