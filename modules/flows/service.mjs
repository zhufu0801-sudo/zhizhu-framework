// Flows: "when this happens, do these steps", put together on a page without writing code.
//
// A flow has one trigger and a list of steps run from top to bottom:
//   triggers  a data-table record added, changed or deleted (with conditions), an event of an enabled plugin,
//             a time of day, or a press of a button
//   steps     condition (stop here unless it holds), change the record or add one, ask a person to
//             approve (the approval inbox; the flow waits), notify (bell, email, push, webhooks as each
//             person chose), ask an assistant and keep its answer
// Texts can take values with {字段名}, {answer} (the last assistant answer), {today}, {no} and {table}.
//
// A flow runs as the person who made it: an assistant answers with that person's role and documents, an
// approval is filed in that person's name, a record is written as "流程（name）". Only company administrators
// and editors make flows. Every run is kept with what each step did; a test run goes through the steps with
// a record of your choice and writes, sends and asks nothing.
//
// A plugin that keeps records in a system of its own (the company's Teable) can offer its tables as triggers
// too: flows read such a record and its fields, and write to it only when the plugin offers that.
//
// What a flow writes does not trigger flows again. A plugin event or a schedule starts at most one run of a
// flow per minute, and a company has at most 50 flows.
import { id, now, fail } from '../core/values.mjs';

export const LIMITS = Object.freeze({ flows: 50, steps: 20, conditions: 10, text: 2000, keepRuns: 100, running: 5 });
const TRIGGERS = ['record', 'event', 'schedule', 'manual'];
const STEPS = ['condition', 'update', 'approval', 'notify', 'ask'];
const OPS = ['eq', 'ne', 'contains', 'gt', 'gte', 'lt', 'lte', 'empty', 'notempty', 'changed'];
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function installFlowSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS flows(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,definition TEXT NOT NULL,owner TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,created TEXT NOT NULL,updated TEXT NOT NULL,last_fired TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS flows_tenant ON flows(tenant);
    CREATE TABLE IF NOT EXISTS flow_runs(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,flow TEXT NOT NULL,name TEXT NOT NULL,state TEXT NOT NULL,cause TEXT NOT NULL,test INTEGER NOT NULL DEFAULT 0,step INTEGER NOT NULL DEFAULT 0,data TEXT NOT NULL,log TEXT NOT NULL DEFAULT '[]',approval TEXT NOT NULL DEFAULT '',created TEXT NOT NULL,updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS flow_runs_flow ON flow_runs(tenant,flow,created);
    CREATE INDEX IF NOT EXISTS flow_runs_waiting ON flow_runs(state);
    CREATE TRIGGER IF NOT EXISTS flows_owner_removed AFTER DELETE ON members BEGIN
      UPDATE flows SET enabled=0 WHERE tenant=OLD.tenant AND owner=OLD.user; END;`);
}

// Ready-made flows to start from. Table and field references are filled in on the page, and so are the words, in the
// reader's language.
export const TEMPLATES = [
  { id: 'order-approval', name: { 'zh-CN': '新订单要审批', ja: '新しい注文は承認が必要', en: 'New orders need approval' },
    description: { 'zh-CN': '数据表里新增一条订单记录时请负责人审批；批准后把状态改成“已批准”，并通知相关的人。', ja: 'データ表に注文のレコードが追加されたら責任者の承認を求め、承認後に状態を「承認済み」に変えて関係者に知らせます。', en: 'When an order record is added, ask for approval; once approved, set its status to “approved” and tell the people concerned.' },
    trigger: { type: 'record', on: ['create'], when: [] },
    steps: [{ type: 'approval', title: { 'zh-CN': '新订单 #{no}', ja: '新しい注文 #{no}', en: 'New order #{no}' } }, { type: 'update', target: 'trigger', values: {} }, { type: 'notify', to: 'admins', title: { 'zh-CN': '订单 #{no} 已批准', ja: '注文 #{no} が承認されました', en: 'Order #{no} approved' }, body: '' }] },
  { id: 'low-stock', name: { 'zh-CN': '库存低于安全库存就通知采购', ja: '在庫が安全在庫を下回ったら購買に知らせる', en: 'Tell purchasing when stock falls below safety stock' },
    description: { 'zh-CN': '库存表的记录改动后，如果库存小于安全库存，就通知管理员和编辑者。', ja: '在庫表のレコードが変わり、在庫が安全在庫より少なければ管理者と編集者に知らせます。', en: 'When a stock record changes and the quantity is below the safety stock, notify administrators and editors.' },
    trigger: { type: 'record', on: ['create', 'update'], when: [] },
    steps: [{ type: 'condition', match: 'all', conditions: [] }, { type: 'notify', to: 'admins', title: { 'zh-CN': '{table} #{no} 低于安全库存', ja: '{table} #{no} が安全在庫を下回りました', en: '{table} #{no} is below the safety stock' }, body: '' }] },
  { id: 'due-reminder', name: { 'zh-CN': '每天早上提醒到期的事', ja: '毎朝、期限の近いものを知らせる', en: 'Every morning, a reminder of what is due' },
    description: { 'zh-CN': '每个工作日 8:30 让助手整理快到期的事项，并发到铃铛里。', ja: '平日の 8:30 にアシスタントが期限の近いものをまとめ、ベルで知らせます。', en: 'On weekdays at 8:30 the assistant lists what is due soon and it goes to the bell.' },
    trigger: { type: 'schedule', time: '08:30', days: [1, 2, 3, 4, 5] },
    steps: [{ type: 'ask', question: { 'zh-CN': '列出今天和接下来 3 天到期的事项，按日期排列。', ja: '今日から 3 日後までに期限が来るものを、日付順に挙げてください。', en: 'List what is due today and in the next 3 days, in date order.' } }, { type: 'notify', to: 'owner', title: { 'zh-CN': '今天要注意的到期事项', ja: '今日気をつける期限', en: 'Due today and soon' }, body: '{answer}' }] },
];

// E7: what the AI step must deliver, checked in code after it answers. Goal = the question; tools = the grant;
// budget = at most so many tool calls; format = text, a number or one of given options; acceptance = words the
// answer must contain, tools it must have called, and every number checked (G1). Not met → the step fails; with
// onFail 'human' the flow's owner and the administrators are told, with the answer and why it was not accepted.
const cleanText = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '');
export function contractOf(c, where = '') {
  if (c === undefined || c === null) return {};
  if (typeof c !== 'object' || Array.isArray(c)) fail(400, where + 'AI 步骤的交付要求格式不对');
  // Lists may come as arrays or as text separated by commas, 、 or | (as typed on the page).
  const words = (v, max) => { if (v === undefined || v === '') return []; if (typeof v === 'string') v = v.split(/[,，、|｜]/).map((x) => x.trim()).filter(Boolean); if (!Array.isArray(v) || v.length > max) fail(400, where + 'AI 步骤的交付要求格式不对'); return v.map((x) => cleanText(String(x), 60)).filter(Boolean); };
  const format = ['text', 'number', 'choice'].includes(c.format) ? c.format : c.format === undefined ? 'text' : fail(400, where + '交付格式只能是 文字、数字 或 选项之一');
  const options = words(c.options, 10);
  if (format === 'choice' && options.length < 2) fail(400, where + '“选项之一”至少要写两个选项');
  const maxTools = c.maxTools === undefined || c.maxTools === null || c.maxTools === '' ? 0 : Number.isInteger(Number(c.maxTools)) && Number(c.maxTools) >= 1 && Number(c.maxTools) <= 20 ? Number(c.maxTools) : fail(400, where + '工具调用次数上限要在 1–20 之间');
  return { contract: { format, ...(format === 'choice' ? { options } : {}), words: words(c.words, 10), mustCall: words(c.mustCall, 10), maxTools, onFail: c.onFail === 'human' ? 'human' : 'stop' } };
}
// The reasons an answer does not meet its step's contract (empty when it does), and the value the next steps get.
export function judgeContract(c, result) {
  const answer = String(result.answer || ''), reasons = [];
  const calls = (result.steps || []).filter((s) => s.tool);
  let value = answer;
  if (c.maxTools && calls.length > c.maxTools) reasons.push('调用了 ' + calls.length + ' 次工具，超过上限 ' + c.maxTools + ' 次');
  for (const tool of c.mustCall || []) if (!calls.some((s) => s.ok && (s.tool === tool || s.name === tool || s.tool?.endsWith(':' + tool)))) reasons.push('没有调用必须用的工具：' + tool);
  for (const word of c.words || []) if (!answer.includes(word)) reasons.push('回答里没有“' + word + '”');
  if (result.check?.missing?.length) reasons.push('有数字没能核实：' + result.check.missing.join('、'));
  if (c.format === 'number') {
    const n = answer.replace(/(\d)[,，](?=\d{3})/g, '$1').match(/(?<![A-Za-z0-9.\-])-?\d+(?:\.\d+)?(?![A-Za-z0-9])/); // not the 1 of a code like A1
    if (!n) reasons.push('要求交付一个数字，回答里没有'); else value = n[0];
  } else if (c.format === 'choice') {
    const hit = c.options.filter((o) => answer.includes(o));
    if (hit.length !== 1) reasons.push(hit.length ? '回答同时提到了多个选项：' + hit.join('、') : '回答不是给定的选项之一（' + c.options.join(' / ') + '）');
    else value = hit[0];
  }
  return { reasons, value };
}

export function createFlows(context, { intervalMs = 30000 } = {}) {
  const { db, get, all, run, vault, audit, rate } = context;
  installFlowSchema(db);
  let tables = null;
  // Tables kept outside 知筑 by a plugin (id "<plugin>:<its id>"): triggers, and written only through the plugin.
  const outside = new Map();
  const outsideOf = (tableId) => outside.get(String(tableId).split(':')[0]);
  const isOutside = (tableId) => String(tableId).includes(':');
  function tableList(t) {
    const out = tables ? tables.list(t).map((x) => ({ ...x })) : [];
    for (const [name, source] of outside) {
      let list = [];
      try { list = source.adapter.list(t) || []; } catch (error) { console.error(JSON.stringify({ event: 'flow_source_failed', source: name, error: String(error?.message || error).slice(0, 200) })); }
      for (const x of list.slice(0, 20)) out.push({ id: name + ':' + x.id, name: source.title + ' · ' + x.name, fields: x.fields, outside: name, writable: typeof source.adapter.update === 'function' && typeof source.adapter.create === 'function' });
    }
    return out;
  }
  const tableInfo = (t, tableId) => tableList(t).find((x) => x.id === tableId);
  function readRow(t, tableId, rowId) {
    if (!isOutside(tableId)) return tables?.read(t, tableId, rowId) || null;
    const source = outsideOf(tableId);
    return source ? source.adapter.read(t, bare(tableId), rowId) || null : null;
  }
  const bare = (tableId) => String(tableId).slice(String(tableId).indexOf(':') + 1);
  const writable = (tableId) => !isOutside(tableId) || (typeof outsideOf(tableId)?.adapter.update === 'function' && typeof outsideOf(tableId)?.adapter.create === 'function');
  // What a flow writes: into 知筑's own tables directly, into a plugin's table through that plugin (as the flow's maker).
  async function updateRow(t, tableId, rowId, values, by, userId) {
    if (isOutside(tableId)) return writable(tableId) ? outsideOf(tableId).adapter.update(t, bare(tableId), rowId, values, by, userId) : fail(409, '这张表不能由流程修改');
    if (!tables) throw Error('数据表插件没有启用');
    return tables.update(t, tableId, rowId, values, by);
  }
  async function createRow(t, tableId, values, by, userId) {
    if (isOutside(tableId)) return writable(tableId) ? outsideOf(tableId).adapter.create(t, bare(tableId), values, by, userId) : fail(409, '这张表不能由流程写入');
    if (!tables) throw Error('数据表插件没有启用');
    return tables.create(t, tableId, values, by);
  }
  const json = (text, fallback) => { try { return text ? JSON.parse(text) : fallback; } catch { return fallback; } };
  const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '');
  // The server's local day (the company's day), not the UTC day.
  const today = () => { const d = new Date(now()); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const editor = (m) => (['owner', 'editor'].includes(m.role) ? null : fail(403, '只有管理员和编辑者可以管理流程'));
  const nameOf = (userId) => get('SELECT name FROM users WHERE id=?', userId)?.name || '';

  // ---- reading a flow as it is sent from the page ----
  function cleanConditions(list) {
    if (!Array.isArray(list) || list.length > LIMITS.conditions) fail(400, '条件最多 ' + LIMITS.conditions + ' 个');
    return list.map((c) => {
      if (!c || typeof c !== 'object') fail(400, '条件无效');
      const field = str(c.field, 40);
      if (!field || !OPS.includes(c.op)) fail(400, '条件无效：要选字段和比较方式');
      return { field, op: c.op, value: ['empty', 'notempty', 'changed'].includes(c.op) ? '' : str(String(c.value ?? ''), 200) };
    });
  }
  function clean(t, body) {
    const name = str(body.name, 60) || fail(400, '流程名称应为 1–60 个字');
    const tr = body.trigger && typeof body.trigger === 'object' ? body.trigger : fail(400, '请选择触发方式');
    if (!TRIGGERS.includes(tr.type)) fail(400, '请选择触发方式');
    let trigger;
    if (tr.type === 'record') {
      const table = tableInfo(t, tr.table) || fail(400, '请选择一张数据表');
      const on = (Array.isArray(tr.on) ? tr.on : []).filter((x) => x === 'create' || x === 'update' || x === 'delete');
      if (!on.length) fail(400, '请选择是新增、修改还是删除记录时运行');
      trigger = { type: 'record', table: table.id, on, when: cleanConditions(tr.when || []) };
    } else if (tr.type === 'event') {
      const event = str(tr.event, 120);
      if (!/^plugin:[a-z](?:-?[a-z0-9]){1,39}:[a-z][a-z0-9_]{1,63}$/.test(event)) fail(400, '请选择一个插件事件');
      trigger = { type: 'event', event };
    } else if (tr.type === 'schedule') {
      const days = [...new Set((Array.isArray(tr.days) ? tr.days : []).map(Number))].filter((d) => d >= 1 && d <= 7).sort();
      if (!TIME.test(tr.time || '') || !days.length) fail(400, '定时要填时间（HH:MM）并至少选一天');
      let timeZone = 'Asia/Tokyo';
      try { timeZone = new Intl.DateTimeFormat('en-US', { timeZone: tr.timeZone || 'Asia/Tokyo' }).resolvedOptions().timeZone; } catch { fail(400, '时区无效'); }
      trigger = { type: 'schedule', time: tr.time, days, timeZone };
    } else trigger = { type: 'manual' };
    const steps = Array.isArray(body.steps) ? body.steps : fail(400, '至少要有一个步骤');
    if (!steps.length || steps.length > LIMITS.steps) fail(400, '步骤应为 1–' + LIMITS.steps + ' 个');
    const recordTable = trigger.type === 'record' ? trigger.table : '';
    // A flow that also runs for deleted records has no record left to write to.
    const gone = trigger.type === 'record' && trigger.on.includes('delete');
    const cleaned = steps.map((s, i) => {
      const where = '第 ' + (i + 1) + ' 步：';
      if (!s || !STEPS.includes(s.type)) fail(400, where + '步骤类型无效');
      if (s.type === 'condition') return { type: 'condition', match: s.match === 'any' ? 'any' : 'all', conditions: cleanConditions(s.conditions || []) };
      if (s.type === 'update') {
        const target = s.target === 'new' ? 'new' : 'trigger';
        if (target === 'trigger' && !recordTable) fail(400, where + '只有“数据表记录”触发的流程才能修改触发的记录；其他情况请选“新增一条记录”');
        if (target === 'trigger' && !writable(recordTable)) fail(400, where + '触发的记录不在知筑的数据表里，流程不能改它；可以选“新增一条记录”写进知筑的数据表');
        if (target === 'trigger' && gone) fail(400, where + '删除记录时也运行的流程不能改触发的记录（它可能已经不在了）；请把删除单独做成一个流程');
        const table = target === 'trigger' ? recordTable : str(s.table, 80);
        const info = (writable(table) && tableInfo(t, table)) || fail(400, where + '请选择一张数据表');
        const values = {};
        for (const [fieldId, value] of Object.entries(s.values && typeof s.values === 'object' ? s.values : {})) {
          const f = info.fields.find((x) => x.id === fieldId) || fail(400, where + '字段不存在');
          if (['formula', 'file', 'link'].includes(f.type)) fail(400, where + '“' + f.name + '”不能由流程填写');
          values[fieldId] = str(String(value ?? ''), LIMITS.text);
        }
        if (!Object.keys(values).length) fail(400, where + '至少要填一个字段');
        return { type: 'update', target, table, values };
      }
      if (s.type === 'approval') return { type: 'approval', title: str(s.title, 80) || fail(400, where + '请填写审批的标题') };
      if (s.type === 'notify') {
        const title = str(s.title, 120) || fail(400, where + '请填写通知的标题');
        return { type: 'notify', to: ['owner', 'admins', 'members', 'trigger'].includes(s.to) ? s.to : 'admins', title, body: str(s.body, LIMITS.text) };
      }
      const assistant = str(s.assistant, 80);
      if (!usable(t, assistant)) fail(400, where + '请选择一个已发布、开启了工具调用的助手');
      // A5: a flow asks with read tools only, unless this step is allowed to file write requests (still approved).
      if (s.writes !== undefined && typeof s.writes !== 'boolean') fail(400, where + '“允许提交写操作申请”只能是开或关');
      return { type: 'ask', assistant, question: str(s.question, LIMITS.text) || fail(400, where + '请填写要问助手的问题'), saveTo: recordTable && writable(recordTable) && !gone && s.saveTo ? str(s.saveTo, 100) : '', writes: s.writes === true, ...contractOf(s.contract, where) };
    });
    return { name, enabled: body.enabled !== false, definition: { trigger, steps: cleaned } };
  }
  function usable(t, assistantId) {
    const a = assistantId && get('SELECT * FROM assistants WHERE id=? AND tenant=? AND deleted=0', assistantId, t),
      release = a?.release && get('SELECT snapshot FROM releases WHERE id=? AND tenant=? AND assistant=?', a.release, t, a.id);
    return release && JSON.parse(release.snapshot).config.agent?.enabled ? a : null;
  }

  // ---- texts and conditions ----
  const text = (v) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? x.label ?? x.name ?? '' : x)).join('、') : v === true ? '是' : String(v));
  function fill(template, scope) {
    return String(template || '').replace(/[{｛]\s*([^}｝]+?)\s*[}｝]/g, (all, key) => {
      if (key === 'answer') return scope.answer || '';
      if (key === 'today') return today();
      if (key === 'no') return scope.record ? String(scope.record.no) : '';
      if (key === 'table') return scope.tableName || '';
      const v = scope.record?.named?.[key];
      return v === undefined ? '' : text(v);
    });
  }
  const numeric = (v) => (typeof v === 'number' ? v : /^-?\d+(\.\d+)?$/.test(String(v).trim()) ? Number(v) : NaN);
  function holds(c, scope) {
    const v = scope.record?.named?.[c.field];
    if (c.op === 'changed') return !!scope.before && JSON.stringify(scope.before[c.field]) !== JSON.stringify(scope.record?.named?.[c.field]);
    if (c.op === 'empty') return v === undefined || v === '' || (Array.isArray(v) && !v.length);
    if (c.op === 'notempty') return !(v === undefined || v === '' || (Array.isArray(v) && !v.length));
    const want = fill(c.value, scope);
    if (c.op === 'contains') return text(v).toLowerCase().includes(want.toLowerCase());
    const a = numeric(v), b = numeric(want);
    const [x, y] = !Number.isNaN(a) && !Number.isNaN(b) ? [a, b] : [text(v), want];
    return { eq: x === y, ne: x !== y, gt: x > y, gte: x >= y, lt: x < y, lte: x <= y }[c.op];
  }
  const passes = (conditions, match, scope) => !conditions.length || (match === 'any' ? conditions.some((c) => holds(c, scope)) : conditions.every((c) => holds(c, scope)));

  // ---- running ----
  const seal = (data) => vault.seal(JSON.stringify(data));
  const open = (sealed) => json(vault.open(sealed), {});
  // Where a notice for people who may not open the flows page takes them: the table the flow watches, when it is one.
  const recordLink = (flow) => { const table = json(flow.definition, {}).trigger?.table; return typeof table === 'string' && table && !table.includes(':') ? '/plugins/tables/index.html' : '/notifications'; };
  function recipients(t, flow, to, scope = {}) {
    if (to === 'owner') return [flow.owner];
    // The person whose change started the run (who added or changed the record), while still in the company;
    // nobody when a flow, a rule or a schedule started it.
    if (to === 'trigger') return scope.by && get("SELECT 1 FROM members WHERE tenant=? AND user=? AND role<>'implementer'", t, scope.by) ? [scope.by] : [];
    if (to === 'members') return all("SELECT user FROM members WHERE tenant=? AND role<>'implementer'", t).map((r) => r.user);
    return all("SELECT user FROM members WHERE tenant=? AND role IN ('owner','editor')", t).map((r) => r.user);
  }
  function save(r, patch) {
    Object.assign(r, patch);
    run('UPDATE flow_runs SET state=?,step=?,data=?,log=?,approval=?,updated=? WHERE id=?', r.state, r.step, seal(r.scope), JSON.stringify(r.log), r.approval || '', now(), r.id);
  }
  const note = (r, i, state, message) => r.log.push({ step: i, state, message: String(message || '').slice(0, 500), at: now() });

  async function start(t, flow, cause, scope, test = false) {
    if (!test && get("SELECT COUNT(*) n FROM flow_runs WHERE tenant=? AND state='running'", t).n >= LIMITS.running) {
      console.error(JSON.stringify({ event: 'flow_busy', tenant: t, flow: flow.id }));
      return null;
    }
    const r = { id: id(), tenant: t, flow: flow.id, state: 'running', step: 0, scope, log: [], approval: '', test };
    run('INSERT INTO flow_runs(id,tenant,flow,name,state,cause,test,step,data,log,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', r.id, t, flow.id, flow.name, 'running', cause, test ? 1 : 0, 0, seal(scope), '[]', now(), now());
    const keep = all('SELECT id FROM flow_runs WHERE tenant=? AND flow=? ORDER BY created DESC', t, flow.id).slice(LIMITS.keepRuns);
    for (const old of keep) run("DELETE FROM flow_runs WHERE id=? AND state<>'waiting'", old.id);
    await advance(t, flow, r);
    return r;
  }
  async function advance(t, flow, r) {
    const steps = json(flow.definition, {}).steps || [];
    const by = '流程（' + flow.name + '）';
    const owner = get('SELECT id,email,name FROM users WHERE id=?', flow.owner);
    for (let i = r.step; i < steps.length; i++) {
      const s = steps[i], scope = r.scope;
      try {
        if (s.type === 'condition') {
          if (!passes(s.conditions, s.match, scope)) { note(r, i, 'stopped', '条件不满足，到此为止'); return save(r, { state: 'stopped', step: i }); }
          note(r, i, 'ok', '条件满足');
        } else if (s.type === 'update') {
          const values = Object.fromEntries(Object.entries(s.values).map(([k, v]) => [k, fill(v, scope)]));
          if (r.test) note(r, i, 'test', (s.target === 'trigger' ? '会修改触发的记录 #' + (scope.record?.no ?? '') : '会新增一条记录') + '：' + JSON.stringify(values));
          else if (s.target === 'trigger') {
            if (!scope.record) throw Error('没有触发的记录');
            const out = await updateRow(t, s.table, scope.record.id, values, by, flow.owner);
            const fresh = readRow(t, s.table, scope.record.id);
            if (fresh) scope.record = { ...scope.record, named: fresh.named };
            note(r, i, 'ok', out.changed.length ? '已修改：' + out.changed.join('、') : '内容相同，没有修改');
          } else {
            const out = await createRow(t, s.table, values, by, flow.owner);
            note(r, i, 'ok', '已新增记录 #' + out.no);
          }
        } else if (s.type === 'approval') {
          const title = fill(s.title, scope);
          if (r.test) { note(r, i, 'test', '会请求审批：' + title); continue; }
          const summary = scope.record ? Object.entries(scope.record.named || {}).slice(0, 8).map(([k, v]) => k + '：' + text(v)).join('；') : '';
          const made = context.approvals.requestFlow(t, flow.owner, { run: r.id, step: i, flow: flow.name, title, summary });
          note(r, i, 'waiting', '等待审批：' + title);
          return save(r, { state: 'waiting', step: i, approval: made.id });
        } else if (s.type === 'notify') {
          const title = fill(s.title, scope), body = fill(s.body, scope);
          if (r.test) { note(r, i, 'test', '会通知（' + { owner: '流程的建立人', admins: '管理员和编辑者', members: '全体成员', trigger: '新增或修改这条记录的人' }[s.to] + '）：' + title); continue; }
          const count = context.notifications?.notify(t, recipients(t, flow, s.to, r.scope), { kind: 'plugin', title: { 'zh-CN': title, ja: title, en: title }, body: body.slice(0, 3000), link: ['trigger', 'members'].includes(s.to) ? recordLink(flow) : '/flows' }) || 0;
          note(r, i, 'ok', '已通知 ' + count + ' 人：' + title);
        } else if (s.type === 'ask') {
          const question = fill(s.question, scope);
          if (r.test) { scope.answer = '（试运行：这里会是助手的回答）'; note(r, i, 'test', '会问助手：' + question); continue; }
          const m = context.member(t, flow.owner), a = usable(t, s.assistant);
          if (!a) throw Error('助手已删除、未发布，或没有开启工具调用');
          if (!['owner', 'editor'].includes(m.role)) throw Error('流程的建立人已不是管理员或编辑者');
          const result = await context.agent.run(t, owner, m, a, { question }, { scheduled: true, grant: { tools: null, writes: s.writes === true } });
          if (result.paused) { await context.agent.ask(t, owner, m, a, { stop: result.pause.id }); throw Error('超出单次用量上限，已停止'); }
          if (!result.historyStored) throw Error('回答用到了实时个人记录，这类内容不用在流程里');
          scope.answer = String(result.answer || '').slice(0, 4000);
          if (s.contract) {
            const { reasons, value } = judgeContract(s.contract, result);
            if (reasons.length) {
              if (s.contract.onFail === 'human') {
                const people = [...new Set([flow.owner, ...all("SELECT user FROM members WHERE tenant=? AND role IN ('owner','editor')", t).map((x) => x.user)])];
                context.notifications?.notify(t, people, { kind: 'alert', link: '/flows', title: { 'zh-CN': '流程里 AI 的结果没通过，请人来处理：' + flow.name, ja: 'フローの AI の結果が基準を満たしません。対応してください：' + flow.name, en: 'An AI step did not meet its requirements: ' + flow.name }, body: ('问题：' + question + '\n回答：' + scope.answer + '\n原因：' + reasons.join('；')).slice(0, 3000) });
              }
              throw Object.assign(Error('AI 的结果没通过交付要求：' + reasons.join('；') + (s.contract.onFail === 'human' ? '（已交给人处理）' : '')), { status: 422 });
            }
            scope.answer = value;
          }
          if (s.saveTo && scope.record) await updateRow(t, json(flow.definition, {}).trigger.table, scope.record.id, { [s.saveTo]: scope.answer.slice(0, 2000) }, by, flow.owner);
          note(r, i, 'ok', '助手已回答' + (s.saveTo ? '，并写进记录' : ''));
        }
      } catch (error) {
        note(r, i, 'failed', Number.isInteger(error?.status) ? error.message : String(error?.message || error));
        if (!Number.isInteger(error?.status)) console.error(JSON.stringify({ event: 'flow_step_failed', flow: flow.id, error: String(error?.message || error).slice(0, 300) }));
        return save(r, { state: 'failed', step: i });
      }
      save(r, { step: i + 1 });
    }
    return save(r, { state: 'done', step: steps.length });
  }
  async function resume(t, runRow, approved) {
    const flow = get('SELECT * FROM flows WHERE id=? AND tenant=?', runRow.flow, t);
    const r = { ...runRow, scope: open(runRow.data), log: json(runRow.log, []), test: false };
    if (!flow) return save(r, { state: 'stopped' });
    if (approved !== 'executed') {
      const why = { rejected: '审批被驳回', withdrawn: '申请被撤回', expired: '审批已过期' }[approved] || '审批没有通过';
      note(r, r.step, 'stopped', why);
      // The person who added or changed the record hears that it went no further (approved, the flow's own steps say what happens).
      const step = (json(flow.definition, {}).steps || [])[r.step];
      const told = approved === 'rejected' ? recipients(t, flow, 'trigger', r.scope) : [];
      if (told.length && step) { const title = why + '：' + fill(step.title || '', r.scope); try { context.notifications?.notify(t, told, { kind: 'plugin', title: { 'zh-CN': title, ja: title, en: title }, body: '', link: recordLink(flow) }); } catch {} }
      return save(r, { state: 'stopped' });
    }
    note(r, r.step, 'ok', '审批已通过');
    r.step += 1;
    r.state = 'running';
    await advance(t, flow, r);
  }
  function approvalDecided(t, approvalId, state) {
    const runRow = get("SELECT * FROM flow_runs WHERE tenant=? AND approval=? AND state='waiting'", t, approvalId);
    if (runRow) resume(t, runRow, state).catch((error) => console.error(JSON.stringify({ event: 'flow_resume_failed', error: String(error?.message || error).slice(0, 300) })));
  }
  const later = (work) => Promise.resolve().then(work).catch((error) => console.error(JSON.stringify({ event: 'flow_failed', error: String(error?.message || error).slice(0, 300) })));

  // ---- what starts flows ----
  const active = (t, type) => all('SELECT * FROM flows WHERE tenant=? AND enabled=1', t).filter((f) => json(f.definition, {}).trigger?.type === type);
  function record(t, change) {
    if (change.source === 'flow' || change.source === 'sync') return;
    // Rules that keep this table in step with another run soon.
    try { context.sync?.changed(t, change.table); } catch {}
    later(async () => {
      for (const flow of active(t, 'record')) {
        const trigger = json(flow.definition, {}).trigger;
        if (trigger.table !== change.table || !trigger.on.includes(change.action)) continue;
        // A deleted record is known only by what it last held.
        const named = change.action === 'delete' ? change.before || {} : readRow(t, change.table, change.row)?.named || change.after || {};
        const scope = { record: { id: change.row, no: change.no, named }, before: change.before, tableName: change.tableName, answer: '', by: typeof change.by === 'string' ? change.by.slice(0, 80) : '' };
        if (!passes(trigger.when, 'all', scope)) continue;
        await start(t, flow, { create: 'record_create', update: 'record_update', delete: 'record_delete' }[change.action] || 'record_update', scope);
      }
    });
  }
  function event(t, name) {
    later(async () => {
      for (const flow of active(t, 'event')) {
        if (json(flow.definition, {}).trigger.event !== name) continue;
        if (flow.last_fired && Date.now() - Date.parse(flow.last_fired) < 60000) continue;
        run('UPDATE flows SET last_fired=? WHERE id=?', now(), flow.id);
        await start(t, flow, 'event', { record: null, before: null, tableName: '', answer: '' });
      }
    });
  }
  // Every half minute: schedules that are due, and approvals that ran out while the flow waited.
  function partsAt(timeZone) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { day: p.year + '-' + p.month + '-' + p.day, time: p.hour + ':' + p.minute, weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday) + 1 };
  }
  async function tick() {
    for (const flow of all("SELECT * FROM flows WHERE enabled=1 AND definition LIKE '%\"schedule\"%'")) {
      const trigger = json(flow.definition, {}).trigger;
      if (trigger?.type !== 'schedule') continue;
      const at = partsAt(trigger.timeZone);
      if (!trigger.days.includes(at.weekday) || at.time < trigger.time || (flow.last_fired || '').startsWith(at.day)) continue;
      // Missed by more than an hour (the server was off): skipped, not run late.
      const [h, mi] = trigger.time.split(':').map(Number), [nh, nm] = at.time.split(':').map(Number);
      run('UPDATE flows SET last_fired=? WHERE id=?', at.day + 'T' + at.time, flow.id);
      if (nh * 60 + nm - (h * 60 + mi) > 60) continue;
      await start(flow.tenant, flow, 'schedule', { record: null, before: null, tableName: '', answer: '' }).catch(() => {});
    }
    for (const w of all("SELECT * FROM flow_runs WHERE state='waiting' LIMIT 200")) {
      const state = context.approvals?.flowState(w.tenant, w.approval);
      if (state && state !== 'pending') await resume(w.tenant, w, state).catch(() => {});
    }
  }
  const timer = setInterval(() => { tick().catch((error) => console.error(JSON.stringify({ event: 'flow_tick_failed', error: String(error?.message || error).slice(0, 300) }))); }, intervalMs);
  timer.unref?.();

  // ---- the page: /workspaces/:t/flows/... ----
  const flowView = (f) => ({ id: f.id, name: f.name, enabled: !!f.enabled, revision: f.revision, owner: { id: f.owner, name: nameOf(f.owner) }, created: f.created, updated: f.updated, ...json(f.definition, {}),
    lastRun: (() => { const r = get('SELECT state,created FROM flow_runs WHERE flow=? AND test=0 ORDER BY created DESC LIMIT 1', f.id); return r ? { state: r.state, created: r.created } : null; })() });
  const runView = (r) => ({ id: r.id, state: r.state, cause: r.cause, test: !!r.test, step: r.step, log: json(r.log, []), created: r.created, updated: r.updated, approval: r.approval });
  function options(t) {
    return {
      tables: tableList(t),
      events: (context.plugins?.events?.(t) || []),
      assistants: all('SELECT id,name FROM assistants WHERE tenant=? AND deleted=0 ORDER BY name', t).filter((a) => usable(t, a.id)).map((a) => ({ id: a.id, name: a.name })),
      templates: TEMPLATES, limits: LIMITS, ops: OPS,
    };
  }
  async function routes({ t, m, u, method, p, body: b, url }) {
    const [, , , , flowId, section] = p;
    editor(m);
    if (!flowId) {
      if (method === 'GET') return { flows: all('SELECT * FROM flows WHERE tenant=? ORDER BY created', t).map(flowView), ...options(t) };
      if (method === 'POST') {
        if (get('SELECT COUNT(*) n FROM flows WHERE tenant=?', t).n >= LIMITS.flows) fail(409, '流程数量已达上限（50 个）');
        const c = clean(t, b), fid = id(), at = now();
        run('INSERT INTO flows(id,tenant,name,enabled,definition,owner,revision,created,updated) VALUES(?,?,?,?,?,?,1,?,?)', fid, t, c.name, c.enabled ? 1 : 0, JSON.stringify(c.definition), u.id, at, at);
        audit(t, u.id, '新建流程：' + c.name);
        return flowView(get('SELECT * FROM flows WHERE id=?', fid));
      }
      fail(404, '接口不存在');
    }
    // G5: an answer that got something done, kept as a flow (off until someone checks and switches it on).
    if (flowId === 'from-run' && method === 'POST') {
      const row = get('SELECT * FROM agent_runs WHERE id=? AND tenant=?', str(String(b.run || ''), 80), t) || fail(404, '没有这条回答记录');
      if (!usable(t, row.assistant)) fail(409, '这个助手没有已发布、开启了工具调用的版本，不能用在流程里');
      const steps = JSON.parse(row.steps || '[]').filter((x) => x.ok && x.tool);
      if (!steps.length) fail(409, '这次回答没有调用任何工具，存成流程没有意义');
      if (get('SELECT COUNT(*) n FROM flows WHERE tenant=?', t).n >= LIMITS.flows) fail(409, '流程数量已达上限（50 个）');
      const writes = steps.some((x) => x.pending || x.suggested || x.auto);
      const c = clean(t, { name: ('（草稿）' + row.question).slice(0, 60), enabled: false, trigger: { type: 'manual' },
        steps: [{ type: 'ask', assistant: row.assistant, question: row.question, writes, contract: { format: 'text', mustCall: [...new Set(steps.map((x) => x.tool))].slice(0, 10), onFail: 'human' } }] });
      const fid = id(), at = now();
      run('INSERT INTO flows(id,tenant,name,enabled,definition,owner,revision,created,updated) VALUES(?,?,?,?,?,?,1,?,?)', fid, t, c.name, 0, JSON.stringify(c.definition), u.id, at, at);
      audit(t, u.id, '把一次回答存成流程草稿：' + c.name);
      return flowView(get('SELECT * FROM flows WHERE id=?', fid));
    }
    if (flowId === 'records' && method === 'GET') {
      const tableId = url.searchParams.get('table') || '';
      if (isOutside(tableId)) return { records: outsideOf(tableId)?.adapter.recent(t, bare(tableId), 20) || [] };
      return { records: tables ? tables.recent(t, tableId, 20) : [] };
    }
    const flow = get('SELECT * FROM flows WHERE id=? AND tenant=?', flowId, t) || fail(404, '没有这个流程');
    if (!section) {
      if (method === 'GET') return { ...flowView(flow), runs: all('SELECT * FROM flow_runs WHERE tenant=? AND flow=? ORDER BY created DESC LIMIT 30', t, flow.id).map(runView) };
      if (method === 'PUT') {
        if (b.revision !== flow.revision) fail(409, '流程已被他人修改，请刷新后重试');
        const c = clean(t, b);
        run('UPDATE flows SET name=?,enabled=?,definition=?,revision=revision+1,updated=?,owner=? WHERE id=?', c.name, c.enabled ? 1 : 0, JSON.stringify(c.definition), now(), u.id, flow.id);
        audit(t, u.id, '修改流程：' + c.name + (c.enabled ? '' : '（已停用）'));
        return flowView(get('SELECT * FROM flows WHERE id=?', flow.id));
      }
      if (method === 'DELETE') {
        run('DELETE FROM flow_runs WHERE flow=?', flow.id);
        run('DELETE FROM flows WHERE id=?', flow.id);
        audit(t, u.id, '删除流程：' + flow.name);
        return { deleted: true };
      }
    }
    // Run now (any trigger), or a test run with a record of the trigger's table: nothing is written, sent or asked.
    if ((section === 'run' || section === 'test') && method === 'POST') {
      rate('flow-run:' + u.id, 20);
      const trigger = json(flow.definition, {}).trigger;
      let scope = { record: null, before: null, tableName: '', answer: '' };
      if (trigger.type === 'record') {
        const row = b.record ? readRow(t, trigger.table, String(b.record)) : null;
        if (!row) fail(400, '请选一条记录来运行');
        scope = { record: { id: row.id, no: row.no, named: row.named }, before: null, tableName: tableInfo(t, trigger.table)?.name || '', answer: '' };
      }
      const r = await start(t, { ...flow }, section === 'test' ? 'test' : 'manual', scope, section === 'test');
      if (!r) fail(429, '正在运行的流程太多，请稍后再试');
      return runView(get('SELECT * FROM flow_runs WHERE id=?', r.id));
    }
    fail(404, '接口不存在');
  }

  return {
    routes, record, event, approvalDecided, tick,
    provideTables(adapter) { tables = adapter; },
    // A bundled plugin's own tables as triggers. adapter: list(tenant) → [{ id, name, fields: [{ id, name, type }] }],
    // read(tenant, tableId, rowId) → { id, no, named } or null, recent(tenant, tableId, n) → [{ id, no, label }];
    // optionally, for flows to write: update(tenant, tableId, rowId, values, by, userId) → { changed: [names] } and
    // create(tenant, tableId, values, by, userId) → { no } (values keyed by field id; the plugin must make sure
    // that what a flow wrote is not reported back as a change).
    // Returns the function the plugin calls for each record it saw added, changed or deleted.
    provideRecordSource(name, title, adapter) {
      if (!/^[a-z](?:-?[a-z0-9]){1,39}$/.test(name) || ['list', 'read', 'recent'].some((k) => typeof adapter?.[k] !== 'function')) throw Error('记录来源无效');
      outside.set(name, { title: String(title).slice(0, 40), adapter });
      return (tenant, change) => record(String(tenant), { ...change, table: name + ':' + change.table, tableName: String(title).slice(0, 40) + ' · ' + change.tableName, source: name });
    },
    close() { clearInterval(timer); },
  };
}
