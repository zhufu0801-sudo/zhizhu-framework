// Human approval for write operations.
//
// A write tool is never executed when it is asked for. The request is stored and
// waits in the approval inbox; a company administrator approves or rejects it;
// only an approval executes the tool, once, exactly as it was requested.
//
// Who decides: company administrators decide every request. For a single tool
// the administrator can name further approvers (editors or ordinary members);
// they decide requests for that tool, except the ones they filed themselves.
//
// States: pending → executing → executed | failed | unknown
//         pending → rejected | withdrawn | expired
// "unknown" means the tool was started and no outcome was observed (timeout, or
// the service stopped). It is never retried automatically: a person checks the
// business system and records what happened.
import { id, now, fail, str, hash } from '../core/values.mjs';
import { argumentsCheck } from '../plugins/tool-schema.mjs';
import { cleanRoute, planRoute, currentStage, mayStamp, stamp } from './ringi.mjs';

const LIFETIME_DAYS = 7,
  MAX_PENDING_PER_PERSON = 20,
  MAX_APPROVERS = 20,
  OPEN = ['pending', 'executing', 'unknown'];

export function installApprovalSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,state TEXT NOT NULL,source TEXT NOT NULL,requester TEXT NOT NULL,assistant TEXT NOT NULL DEFAULT '',run TEXT NOT NULL DEFAULT '',question TEXT NOT NULL DEFAULT '',
      plugin TEXT NOT NULL,tool TEXT NOT NULL,titles TEXT NOT NULL,definition TEXT NOT NULL,schema TEXT NOT NULL,arguments TEXT NOT NULL,dedupe TEXT NOT NULL,created TEXT NOT NULL,expires TEXT NOT NULL,
      decided_by TEXT,decided TEXT,note TEXT NOT NULL DEFAULT '',started TEXT,finished TEXT,result TEXT,error TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS approvals_scope ON approvals(tenant,state,created);
    CREATE INDEX IF NOT EXISTS approvals_requester ON approvals(tenant,requester,created);
    CREATE UNIQUE INDEX IF NOT EXISTS approvals_pending ON approvals(tenant,dedupe) WHERE state='pending';
    CREATE TABLE IF NOT EXISTS approval_rules(tenant TEXT NOT NULL,plugin TEXT NOT NULL,tool TEXT NOT NULL,approvers TEXT NOT NULL,updated TEXT NOT NULL,updated_by TEXT NOT NULL,PRIMARY KEY(tenant,plugin,tool));`);
  // G2: what the assistant looked up before asking (its answer, the data and documents it read, the number
  // check), kept with the request so the approver sees why. Stored even when question history is not kept.
  if (!db.prepare('PRAGMA table_info(approvals)').all().some((column) => column.name === 'evidence'))
    db.exec("ALTER TABLE approvals ADD COLUMN evidence TEXT NOT NULL DEFAULT ''");
  // 10: 稟議 — a route of stages per write tool (modules/approvals/ringi.mjs); a request keeps the stages planned
  // when it was filed, with each stamp.
  db.exec('CREATE TABLE IF NOT EXISTS approval_routes(tenant TEXT NOT NULL,plugin TEXT NOT NULL,tool TEXT NOT NULL,route TEXT NOT NULL,updated TEXT NOT NULL,updated_by TEXT NOT NULL,PRIMARY KEY(tenant,plugin,tool))');
  if (!db.prepare('PRAGMA table_info(approvals)').all().some((column) => column.name === 'route'))
    db.exec("ALTER TABLE approvals ADD COLUMN route TEXT NOT NULL DEFAULT ''");
  // F4/G3: how far the assistant may go with each write tool (suggest / approve / auto), and the company-wide
  // pause of every AI write. A tool without a row is 'approve': the behaviour before levels existed.
  db.exec(`CREATE TABLE IF NOT EXISTS ai_autonomy(tenant TEXT NOT NULL,plugin TEXT NOT NULL,tool TEXT NOT NULL,level TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',updated TEXT NOT NULL,updated_by TEXT NOT NULL,PRIMARY KEY(tenant,plugin,tool));
    CREATE TABLE IF NOT EXISTS ai_controls(tenant TEXT PRIMARY KEY,paused INTEGER NOT NULL DEFAULT 0,paused_by TEXT NOT NULL DEFAULT '',paused_at TEXT NOT NULL DEFAULT '');`);
  // Leaving the company, or becoming maintenance staff, ends being an approver. Done in the database
  // so that every way of removing a member is covered, and returning later does not bring the duty back.
  const forget = (who) => `UPDATE approval_rules SET approvers=(SELECT json_group_array(value) FROM json_each(approval_rules.approvers) WHERE value<>${who}.user) WHERE tenant=${who}.tenant AND EXISTS(SELECT 1 FROM json_each(approval_rules.approvers) WHERE value=${who}.user);
      DELETE FROM approval_rules WHERE tenant=${who}.tenant AND approvers='[]';`;
  db.exec(`CREATE TRIGGER IF NOT EXISTS approval_rules_member_removed AFTER DELETE ON members BEGIN ${forget('OLD')} END;
    CREATE TRIGGER IF NOT EXISTS approval_rules_member_operator AFTER UPDATE OF role ON members WHEN NEW.role='implementer' BEGIN ${forget('NEW')} END;`);
}

// Same content, same key: property order in the arguments does not matter.
const canonical = (value) =>
  Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
      : value;

export function createApprovals(context) {
  const { db, get, all, run, owner, member, audit, rate } = context;
  installApprovalSchema(db);
  // A request that was being executed when the service stopped has no known outcome.
  run("UPDATE approvals SET state='unknown',finished=?,error='服务在执行期间停止，结果未知，请到业务系统核对' WHERE state='executing'", now());

  const nameOf = (userId) => get('SELECT name FROM users WHERE id=?', userId)?.name || '',
    person = (userId) => (userId ? { id: userId, name: nameOf(userId) } : null),
    row = (t, approvalId) => get('SELECT * FROM approvals WHERE id=? AND tenant=?', approvalId, t),
    keyOf = (t, userId, plugin, tool, args) => hash(JSON.stringify([t, userId, plugin, tool, canonical(args)]));
  // The notices "waiting for approval" go once nothing is waiting any more.
  const settled = (t, approvalId) => context.notifications?.settle?.(t, 'approval:' + approvalId);
  const expire = (t) => {
    const over = all("SELECT id FROM approvals WHERE tenant=? AND state='pending' AND expires<=?", t, now());
    for (const { id: old } of over) if (run("UPDATE approvals SET state='expired',finished=? WHERE id=? AND state='pending'", now(), old).changes) settled(t, old);
  };

  // ---- F4 / G3: AI autonomy per write tool --------------------------------------------------------------
  // suggest: the assistant may only say what it would do; nothing is filed.
  // approve: it files a request and a person decides (the default).
  // auto:    its request is carried out at once under the asker's permissions, recorded as done by the AI.
  const LEVELS = ['suggest', 'approve', 'auto'];
  const AUTO = '@auto';
  const paused = (t) => !!get('SELECT paused FROM ai_controls WHERE tenant=?', t)?.paused;
  const levelRow = (t, plugin, tool) => get('SELECT level,reason,updated,updated_by FROM ai_autonomy WHERE tenant=? AND plugin=? AND tool=?', t, plugin, tool);
  // What the assistant may do with this tool right now; the pause brings every tool down to suggest.
  function level(t, plugin, tool) {
    if (paused(t)) return 'suggest';
    const stored = levelRow(t, plugin, tool)?.level;
    return LEVELS.includes(stored) ? stored : 'approve';
  }
  function setLevel(t, actorId, plugin, tool, value, reason) {
    run('INSERT INTO ai_autonomy(tenant,plugin,tool,level,reason,updated,updated_by) VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant,plugin,tool) DO UPDATE SET level=excluded.level,reason=excluded.reason,updated=excluded.updated,updated_by=excluded.updated_by',
      t, plugin, tool, value, reason, now(), actorId);
  }
  const LEVEL_NAME = { suggest: '只给建议', approve: '提交审批', auto: '自动执行' };
  const LEVEL_JA = { suggest: '提案のみ', approve: '承認に回す', auto: '自動で実行' }, LEVEL_EN = { suggest: 'Suggest only', approve: 'Ask for approval', auto: 'Run automatically' };
  // G3: taking autonomy back. Over the last REVIEW_WINDOW requests the AI filed for one tool, when at least
  // REVIEW_MIN were decided and REVIEW_SHARE or more of those were rejected or failed, the tool goes down one
  // level and the company owners are told. Never up: raising a level is always a person's decision.
  const REVIEW_WINDOW = 20, REVIEW_MIN = 5, REVIEW_SHARE = 0.4;
  function review(t, plugin, tool) {
    const recent = all("SELECT state FROM approvals WHERE tenant=? AND plugin=? AND tool=? AND source='agent' AND state IN ('executed','rejected','failed','unknown') ORDER BY COALESCE(finished,created) DESC,rowid DESC LIMIT ?", t, plugin, tool, REVIEW_WINDOW);
    if (recent.length < REVIEW_MIN) return null;
    const bad = recent.filter((r) => r.state !== 'executed').length;
    if (bad / recent.length < REVIEW_SHARE) return null;
    const current = levelRow(t, plugin, tool)?.level || 'approve';
    if (current === 'suggest') return null;
    const lower = current === 'auto' ? 'approve' : 'suggest';
    return lower_(t, plugin, tool, current, lower, '最近 ' + recent.length + ' 次 AI 提交里有 ' + bad + ' 次被驳回或执行失败',
      { ja: '直近 ' + recent.length + ' 件の AI の申請のうち ' + bad + ' 件が却下または実行失敗でした', en: bad + ' of the last ' + recent.length + ' AI requests were rejected or failed' });
  }
  function lower_(t, plugin, tool, from, to, why, whyIn = {}) {
    setLevel(t, '', plugin, tool, to, why);
    audit(t, '', 'AI 自主度自动下调：' + plugin + '.' + tool + '（' + LEVEL_NAME[from] + ' → ' + LEVEL_NAME[to] + '；' + why + '）');
    const owners = all("SELECT user FROM members WHERE tenant=? AND role='owner'", t).map((r) => r.user);
    const title = 'AI 自主度已自动下调：' + (context.plugins.writeTools(t).find((x) => x.plugin === plugin && x.tool === tool)?.toolTitle?.['zh-CN'] || tool);
    try {
      context.notifications?.notify(t, owners, { kind: 'alert', link: '/approvals', title: { 'zh-CN': title, ja: 'AI の自律度を自動で下げました：' + tool, en: 'AI autonomy lowered: ' + tool },
        body: {
          'zh-CN': LEVEL_NAME[from] + ' → ' + LEVEL_NAME[to] + '。' + why + '。需要时可在审批页的“AI 能做到哪一步”里改回。',
          ja: LEVEL_JA[from] + ' → ' + LEVEL_JA[to] + '。' + (whyIn.ja || why) + '。必要なら承認ページの「AI に任せる範囲」で戻せます。',
          en: LEVEL_EN[from] + ' → ' + LEVEL_EN[to] + '. ' + (whyIn.en || why) + '. It can be changed back under “How far the AI may go” on the approvals page.',
        } });
    } catch { /* the change stands even if nobody could be told */ }
    return { plugin, tool, from, to, reason: why };
  }
  // An acceptance run that fails takes every automatic tool of that assistant back to approval.
  function acceptanceFailed(t, toolIds) {
    const lowered = [];
    for (const toolId of toolIds) {
      const [, plugin, tool] = String(toolId).split(':');
      if (plugin && tool && levelRow(t, plugin, tool)?.level === 'auto') lowered.push(lower_(t, plugin, tool, 'auto', 'approve', '助手的工具调用验收没有通过', { ja: 'アシスタントのツール呼び出しの検証に合格しませんでした', en: 'The assistant’s tool-call acceptance did not pass' }));
    }
    return lowered;
  }
  function autonomyView(t) {
    const control = get('SELECT paused,paused_by,paused_at FROM ai_controls WHERE tenant=?', t);
    return {
      paused: !!control?.paused, pausedBy: control?.paused ? person(control.paused_by) : null, pausedAt: control?.paused ? control.paused_at : '',
      tools: context.plugins.writeTools(t).map((x) => {
        const stored = levelRow(t, x.plugin, x.tool);
        return { plugin: x.plugin, tool: x.tool, title: x.toolTitle, pluginTitle: x.pluginTitle, level: LEVELS.includes(stored?.level) ? stored.level : 'approve', reason: stored?.reason || '', automatic: !!stored && !stored.updated_by, updated: stored?.updated || '' };
      }),
    };
  }
  function setAutonomy(t, u, body) {
    if (typeof body.paused === 'boolean') {
      run('INSERT INTO ai_controls(tenant,paused,paused_by,paused_at) VALUES(?,?,?,?) ON CONFLICT(tenant) DO UPDATE SET paused=excluded.paused,paused_by=excluded.paused_by,paused_at=excluded.paused_at',
        t, body.paused ? 1 : 0, body.paused ? u.id : '', body.paused ? now() : '');
      audit(t, u.id, body.paused ? '暂停全部 AI 写操作' : '恢复 AI 写操作');
      return autonomyView(t);
    }
    const plugin = str(body.plugin, 40), tool = str(body.tool, 64);
    if (!LEVELS.includes(body.level)) fail(400, 'AI 自主度只能是：只给建议、提交审批、自动执行');
    if (!context.plugins.writeTools(t).some((x) => x.plugin === plugin && x.tool === tool)) fail(404, '工具不存在');
    const before = levelRow(t, plugin, tool)?.level || 'approve';
    if (before === body.level) return autonomyView(t);
    setLevel(t, u.id, plugin, tool, body.level, '');
    audit(t, u.id, '设定 AI 自主度：' + plugin + '.' + tool + '（' + LEVEL_NAME[before] + ' → ' + LEVEL_NAME[body.level] + '）');
    return autonomyView(t);
  }

  // People named for one tool who are still editors or ordinary members of the company.
  function delegates(t, plugin, tool) {
    const rule = get('SELECT approvers FROM approval_rules WHERE tenant=? AND plugin=? AND tool=?', t, plugin, tool);
    if (!rule) return [];
    return JSON.parse(rule.approvers).filter((userId) => ['editor', 'member'].includes(get('SELECT role FROM members WHERE tenant=? AND user=?', t, userId)?.role));
  }
  // 10: still an approver of the company (editor or ordinary member).
  const isApprover = (t) => (userId) => ['editor', 'member'].includes(get('SELECT role FROM members WHERE tenant=? AND user=?', t, userId)?.role);
  const planOf = (r) => { try { return r.route ? JSON.parse(r.route) : null; } catch { return null; } };
  const routeOf = (t, plugin, tool) => { const x = get('SELECT route FROM approval_routes WHERE tenant=? AND plugin=? AND tool=?', t, plugin, tool); return x ? JSON.parse(x.route) : null; };
  // Who the current stage of a routed request waits for.
  const waitingFor = (t, plan) => { const i = currentStage(plan, isApprover(t)); return i < 0 ? [] : plan.stages[i].approvers.filter(isApprover(t)).filter((id) => !plan.stages[i].decisions.some((d) => d.by === id)); };
  const delegated = (t, m, r) => {
    const plan = planOf(r);
    return plan ? plan.stages.some((s) => s.approvers.includes(m.user)) && isApprover(t)(m.user) : delegates(t, r.plugin, r.tool).includes(m.user);
  };
  // Throws unless this person may decide this request.
  function decide(t, m, r) {
    const plan = planOf(r);
    if (plan) {
      if (m.role !== 'owner' && !delegated(t, m, r)) fail(r.requester === m.user ? 403 : 404, r.requester === m.user ? '不能审批自己提交的申请，请由路线上的审批人处理' : '申请不存在');
      const may = mayStamp(plan, m.user, { owner: m.role === 'owner', requester: r.requester, active: isApprover(t) });
      if (!may.ok) fail(may.waiting ? 409 : 403, may.reason);
      return;
    }
    if (m.role === 'owner') return;
    const own = r.requester === m.user;
    if (!delegated(t, m, r)) fail(own ? 403 : 404, own ? '需要审批权限' : '申请不存在');
    if (own) fail(403, '不能审批自己提交的申请，请由其他审批人或企业管理员处理');
  }
  // Tools this person decides as a named approver.
  const assigned = (t, m) =>
    ['editor', 'member'].includes(m.role)
      ? [
        ...all('SELECT plugin,tool,approvers FROM approval_rules WHERE tenant=?', t).filter((rule) => JSON.parse(rule.approvers).includes(m.user)),
        ...all('SELECT plugin,tool,route FROM approval_routes WHERE tenant=?', t).filter((x) => JSON.parse(x.route).stages.some((s) => s.approvers.includes(m.user))),
      ]
      : [];

  // `m`: the person looking, when the answer depends on who that is.
  function view(r, m) {
    const titles = JSON.parse(r.titles), plan = planOf(r),
      named = OPEN.includes(r.state) ? (plan ? waitingFor(r.tenant, plan) : delegates(r.tenant, r.plugin, r.tool)) : [];
    const stage = plan ? currentStage(plan, isApprover(r.tenant)) : -1;
    const canStamp = () => r.state === 'pending' && mayStamp(plan, m.user, { owner: m.role === 'owner', requester: r.requester, active: isApprover(r.tenant) }).ok;
    return {
      ...(m ? { canDecide: plan ? (r.state === 'unknown' ? m.role === 'owner' : canStamp()) : ['pending', 'unknown'].includes(r.state) && (m.role === 'owner' || (named.includes(m.user) && r.requester !== m.user)) } : {}),
      approvers: named.map(person),
      ...(plan ? { route: { amount: plan.amount, current: stage, stages: plan.stages.map((s, i) => ({ name: s.name, mode: s.mode, ...(s.min ? { min: s.min } : {}), approvers: s.approvers.map(person),
        state: s.skipped ? 'skipped' : i < stage || stage < 0 ? 'done' : i === stage && r.state === 'pending' ? 'current' : i === stage ? 'stopped' : 'waiting',
        decisions: s.decisions.map((d) => ({ by: person(d.by), at: d.at, note: d.note, ...(d.proxy ? { proxy: true } : {}) })) })) } } : {}),
      id: r.id, state: r.state, source: r.source, plugin: r.plugin, tool: r.tool, toolTitle: titles.tool, pluginTitle: titles.plugin,
      arguments: JSON.parse(r.arguments), schema: JSON.parse(r.schema), question: r.question,
      assistant: r.assistant ? { id: r.assistant, name: get('SELECT name FROM assistants WHERE id=? AND tenant=?', r.assistant, r.tenant)?.name || '' } : null,
      requester: person(r.requester), created: r.created, expires: r.expires,
      decidedBy: r.decided_by === AUTO ? { id: AUTO, name: '', auto: true } : person(r.decided_by), decided: r.decided, note: r.note, selfApproved: !!r.decided_by && r.decided_by === r.requester && r.state !== 'rejected',
      finished: r.finished, result: r.result ? JSON.parse(r.result) : null, error: r.error,
      ...(m && r.evidence ? { evidence: evidenceFor(r, m) } : {}),
    };
  }
  // The data an assistant read is the requester's to see: in full for them and the company owner, who sees
  // everything anyway. A named approver sees which lookups were made and the answer, not their results or the
  // document text, since an editor or member may not be allowed that data.
  function evidenceFor(r, m) {
    const e = JSON.parse(r.evidence);
    if (m.role === 'owner' || m.user === r.requester) return { ...e, limited: false };
    return { answer: e.answer, check: e.check, steps: (e.steps || []).map(({ title, tool, arguments: args }) => ({ title, tool, arguments: args })), sources: (e.sources || []).map(({ name }) => ({ name })), limited: true };
  }

  // A request this person already has waiting with the same content, if any.
  function findPending(t, userId, plugin, tool, args) {
    expire(t);
    return get("SELECT * FROM approvals WHERE tenant=? AND dedupe=? AND state='pending'", t, keyOf(t, userId, plugin, tool, args)) || null;
  }
  // Stores one request. Asking again for the same thing while it is waiting returns the waiting one.
  function request(t, user, m, { plugin, tool, arguments: args, source, assistant = '', run: runId = '', question = '', evidence = null }) {
    const target = context.plugins.writeTool(t, m, plugin, tool);
    argumentsCheck(target.tool.inputSchema, args);
    const existing = findPending(t, user.id, plugin, tool, args);
    if (existing) return { approval: view(existing), duplicate: true };
    rate('approval-request:' + user.id, 30);
    if (get("SELECT COUNT(*) n FROM approvals WHERE tenant=? AND requester=? AND state='pending'", t, user.id).n >= MAX_PENDING_PER_PERSON)
      fail(429, '你有太多申请在等待审批，请等处理后再提交');
    const approvalId = id(),
      created = now(),
      plan = planRoute(routeOf(t, plugin, tool), args);
    run('INSERT INTO approvals(id,tenant,state,source,requester,assistant,run,question,plugin,tool,titles,definition,schema,arguments,dedupe,created,expires,evidence,route) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      approvalId, t, 'pending', source === 'agent' ? 'agent' : 'manual', user.id, assistant, runId, String(question).slice(0, 500), plugin, tool,
      JSON.stringify({ tool: target.title, plugin: target.pluginTitle }), target.definition, JSON.stringify(target.tool.inputSchema), JSON.stringify(args),
      keyOf(t, user.id, plugin, tool, args), created, new Date(Date.parse(created) + LIFETIME_DAYS * 86400000).toISOString(),
      evidence ? JSON.stringify(evidence).slice(0, 20000) : '', plan ? JSON.stringify(plan) : '');
    audit(t, user.id, '提交写操作申请：' + plugin + '.' + tool + '（申请 ' + approvalId.slice(0, 8) + '）' + (plan ? '，稟議路线：' + plan.stages.filter((s) => !s.skipped).map((s) => s.name).join(' → ') : ''));
    const created_ = view(row(t, approvalId));
    context.channels?.approvalRequested(t, created_, plan ? waitingFor(t, plan) : delegates(t, plugin, tool));
    return { approval: created_, duplicate: false };
  }

  // A step of a flow that waits for a person (modules/flows). It sits in the same inbox and is decided the same
  // way; approving it runs nothing here, it lets the flow go on.
  const FLOW = '@flow';
  function requestFlow(t, requesterId, { run: runId, step, flow, title, summary }) {
    const approvalId = id(), created = now();
    const titles = { tool: { 'zh-CN': '流程审批：' + title, ja: 'フローの承認：' + title, en: 'Flow approval: ' + title }, plugin: { 'zh-CN': '流程', ja: 'フロー', en: 'Flows' } };
    run('INSERT INTO approvals(id,tenant,state,source,requester,assistant,run,question,plugin,tool,titles,definition,schema,arguments,dedupe,created,expires) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      approvalId, t, 'pending', 'manual', requesterId, '', '', String(summary || '').slice(0, 500), FLOW, 'step', JSON.stringify(titles), '{}', '{"type":"object"}',
      JSON.stringify({ flow: String(flow).slice(0, 60), run: runId, step, summary: String(summary || '').slice(0, 500) }), hash(runId + ':' + step), created, new Date(Date.parse(created) + LIFETIME_DAYS * 86400000).toISOString());
    const made = view(row(t, approvalId));
    context.channels?.approvalRequested(t, made, []);
    return made;
  }
  // Where a flow's request stands: pending, executed (approved), rejected, withdrawn or expired.
  const flowState = (t, approvalId) => { expire(t); return row(t, approvalId)?.state || 'missing'; };

  // F4: a request at the 'auto' level, carried out right after it is filed. The asker's own permissions are
  // checked again by the plugin; nobody decides, and the record says so (decided_by '@auto').
  async function runAutomatically(t, approvalId) {
    const before = row(t, approvalId);
    if (!before || before.state !== 'pending' || level(t, before.plugin, before.tool) !== 'auto' || before.route) return view(row(t, approvalId));
    if (!run("UPDATE approvals SET state='executing',decided_by=?,decided=?,note=?,started=? WHERE id=? AND tenant=? AND state='pending'", AUTO, now(), 'AI 自动执行（这个操作设为“自动执行”）', now(), approvalId, t).changes)
      return view(row(t, approvalId));
    const asker = get('SELECT id,name FROM users WHERE id=?', before.requester) || { id: before.requester, name: '' };
    try {
      return await carryOut(t, before, approvalId, { id: asker.id, name: (asker.name || '') + '（AI 自动执行）' }, asker.id, null);
    } catch (error) {
      // Not started: back to waiting for a person, with the reason.
      run("UPDATE approvals SET error=? WHERE id=?", String(error?.message || '自动执行没有开始').slice(0, 300), approvalId);
      return view(row(t, approvalId));
    }
  }

  async function approve(t, u, m, approvalId, body) {
    expire(t);
    const before = row(t, approvalId);
    if (!before) fail(404, '申请不存在');
    decide(t, m, before);
    const note = str(body.note ?? '', 500, false);
    const plan = planOf(before);
    if (plan) {
      const stamped = stamp(plan, u.id, now(), note, { owner: m.role === 'owner', requester: before.requester, active: isApprover(t) });
      const stageName = plan.stages[stamped.stage].name;
      // Compare-and-set on the route: of two stamps at once, the second sees the request changed and is refused.
      if (!run("UPDATE approvals SET route=? WHERE id=? AND tenant=? AND state='pending' AND route=?", JSON.stringify(stamped.plan), approvalId, t, before.route).changes)
        fail(409, '该申请刚被别人处理过，请刷新后再看');
      audit(t, u.id, '稟議盖章：' + stageName + (stamped.plan.stages[stamped.stage].decisions.at(-1).proxy ? '（管理员代理）' : '') + '（申请 ' + approvalId.slice(0, 8) + '）');
      if (!stamped.finished) {
        const now_ = view(row(t, approvalId), member(t, u.id));
        context.channels?.approvalRequested(t, now_, waitingFor(t, stamped.plan));
        return now_;
      }
      before.route = JSON.stringify(stamped.plan);
    }
    // Claimed in one statement: of two people approving at once, only one gets to execute.
    if (!run("UPDATE approvals SET state='executing',decided_by=?,decided=?,note=?,started=? WHERE id=? AND tenant=? AND state='pending'", u.id, now(), note, now(), approvalId, t).changes)
      fail(409, '该申请已被处理、撤回或已过期');
    if (before.plugin === FLOW) {
      run("UPDATE approvals SET state='executed',finished=?,result=? WHERE id=?", now(), JSON.stringify({ continued: true }), approvalId);
      audit(t, u.id, '批准流程步骤：' + JSON.parse(before.arguments).flow + '（申请 ' + approvalId.slice(0, 8) + '）');
      const decided = view(row(t, approvalId), member(t, u.id));
      if (before.requester !== u.id) context.channels?.approvalDecided(t, decided);
      context.flows?.approvalDecided(t, approvalId, 'executed');
      return decided;
    }
    // A finished route was checked stamp by stamp; the last stamper is who the plugin hears of.
    return carryOut(t, before, approvalId, { id: u.id, name: u.name || nameOf(u.id) }, u.id, plan ? null : () => decide(t, member(t, u.id), before));
  }

  // Runs an approved (or automatic) request against the plugin and records the outcome. `approver` goes to the
  // plugin; `actorId` is who it is recorded for; `recheck` repeats the permission check just before running.
  async function carryOut(t, before, approvalId, approver, actorId, recheck) {
    const u = { id: actorId };
    const label = before.plugin + '.' + before.tool;
    let started = false,
      state = 'executed',
      result = null,
      message = '',
      trace = '';
    try {
      const perform = context.plugins.prepareApproved(t, {
        id: before.id, plugin: before.plugin, tool: before.tool, definition: before.definition, arguments: JSON.parse(before.arguments),
        requester: person(before.requester), approver,
      });
      // Roles and approval rules can change while the checks above run.
      recheck?.();
      const outcome = await context.governance.track(t, u.id, before.assistant, 'approval', async () => {
        started = true;
        return { tool: label, result: await perform() };
      });
      result = outcome.result;
      trace = outcome.traceId || '';
    } catch (error) {
      trace = error?.traceId || '';
      if (!started) {
        // Nothing was sent to the plugin: the request goes back to waiting and the approver sees why.
        run("UPDATE approvals SET state='pending',decided_by=NULL,decided=NULL,note='',started=NULL WHERE id=? AND state='executing'", approvalId);
        throw error;
      }
      // A refusal reported by the plugin is a failure. A timeout or an unexpected fault leaves the outcome open.
      const reported = Number.isInteger(error?.status) && error.status !== 504 && error.status !== 499;
      state = reported ? 'failed' : 'unknown';
      message = reported ? error.message : error?.status === 504 ? '插件没有在限定时间内返回，结果未知，请到业务系统核对' : '执行过程出错，结果未知，请到业务系统核对';
      if (!Number.isInteger(error?.status)) console.error(JSON.stringify({ event: 'approval_failed', approval: approvalId, error: String(error?.message || error).slice(0, 300) }));
    }
    run('UPDATE approvals SET state=?,finished=?,result=?,error=? WHERE id=?', state, now(), result === null ? null : JSON.stringify(result), message, approvalId);
    settled(t, approvalId);
    audit(t, u.id, { executed: '批准并执行写操作：', failed: '批准的写操作执行失败：', unknown: '批准的写操作结果未知：' }[state] + label + '（申请 ' + approvalId.slice(0, 8) + '，申请人 ' + nameOf(before.requester) + (trace ? '，追踪 ' + trace.slice(0, 8) : '') + '）');
    // G3: every decided AI request is looked at again with the ones before it.
    if (before.source === 'agent') review(t, before.plugin, before.tool);
    const decided = view(row(t, approvalId), member(t, u.id));
    if (before.requester !== u.id) context.channels?.approvalDecided(t, decided);
    return decided;
  }
  // `check` decides whether this person may close the request this way.
  function close(t, u, m, approvalId, from, to, fields, action, check) {
    const before = row(t, approvalId);
    if (!before) fail(404, '申请不存在');
    check(before);
    expire(t);
    const assignments = Object.keys(fields).map((name) => name + '=?').join(',');
    if (!run('UPDATE approvals SET state=?,finished=?' + (assignments ? ',' + assignments : '') + ' WHERE id=? AND tenant=? AND state=?', to, now(), ...Object.values(fields), approvalId, t, from).changes)
      fail(409, from === 'pending' ? '该申请已被处理、撤回或已过期' : '该申请不在待核对状态');
    audit(t, u.id, action + before.plugin + '.' + before.tool + '（申请 ' + approvalId.slice(0, 8) + '）');
    const closed = view(row(t, approvalId), m);
    settled(t, approvalId);
    if (to === 'rejected' && before.requester !== u.id) context.channels?.approvalDecided(t, closed);
    if (to === 'rejected' && before.source === 'agent') review(t, before.plugin, before.tool);
    if (before.plugin === FLOW) context.flows?.approvalDecided(t, approvalId, to);
    return closed;
  }

  function rulesView(t) {
    const rules = all('SELECT plugin,tool FROM approval_rules WHERE tenant=? ORDER BY plugin,tool', t),
      tools = context.plugins.writeTools(t),
      known = new Set(tools.map((x) => x.plugin + '\n' + x.tool));
    return {
      tools: tools.map((x) => ({ ...x, approvers: delegates(t, x.plugin, x.tool).map(person) })),
      // Rules for tools that are not available now (plugin disabled or removed). They can only be cleared.
      unavailable: rules.filter((r) => !known.has(r.plugin + '\n' + r.tool)).map((r) => ({ plugin: r.plugin, tool: r.tool, approvers: delegates(t, r.plugin, r.tool).map(person) })),
      people: all("SELECT u.id,u.name,u.email,m.role FROM members m JOIN users u ON u.id=m.user WHERE m.tenant=? AND m.role IN ('editor','member') ORDER BY u.name,u.email", t),
    };
  }
  function setRule(t, u, body) {
    const plugin = str(body.plugin, 40),
      tool = str(body.tool, 64);
    if (!Array.isArray(body.approvers) || body.approvers.length > MAX_APPROVERS || body.approvers.some((x) => typeof x !== 'string') || new Set(body.approvers).size !== body.approvers.length)
      fail(400, '审批人名单无效，最多 ' + MAX_APPROVERS + ' 人');
    const label = plugin + '.' + tool;
    if (!body.approvers.length) {
      if (run('DELETE FROM approval_rules WHERE tenant=? AND plugin=? AND tool=?', t, plugin, tool).changes) audit(t, u.id, '取消指定审批人：' + label + '（恢复为仅企业管理员审批）');
      return rulesView(t);
    }
    if (!context.plugins.writeTools(t).some((x) => x.plugin === plugin && x.tool === tool)) fail(404, '工具不存在');
    // Administrators always decide, so only editors and ordinary members are named here.
    for (const userId of body.approvers)
      if (!['editor', 'member'].includes(get('SELECT role FROM members WHERE tenant=? AND user=?', t, userId)?.role)) fail(400, '审批人须是本企业的编辑者或普通成员');
    run('INSERT INTO approval_rules(tenant,plugin,tool,approvers,updated,updated_by) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,plugin,tool) DO UPDATE SET approvers=excluded.approvers,updated=excluded.updated,updated_by=excluded.updated_by',
      t, plugin, tool, JSON.stringify(body.approvers), now(), u.id);
    audit(t, u.id, '指定审批人：' + label + ' → ' + body.approvers.map(nameOf).join('、'));
    return rulesView(t);
  }

  function routesView(t) {
    const tools = context.plugins.writeTools(t);
    const saved = all('SELECT plugin,tool,route,updated,updated_by FROM approval_routes WHERE tenant=?', t);
    const show = (x) => { const r = JSON.parse(x.route); return { ...r, stages: r.stages.map((s) => ({ ...s, approvers: s.approvers.map(person) })), updated: x.updated, by: person(x.updated_by) }; };
    return {
      tools: tools.map((x) => { const r = saved.find((y) => y.plugin === x.plugin && y.tool === x.tool); return { plugin: x.plugin, tool: x.tool, title: x.toolTitle, pluginTitle: x.pluginTitle, args: Object.entries(x.inputSchema?.properties || {}).map(([name, d]) => ({ name, type: d.type, description: d.description || '' })), route: r ? show(r) : null }; }),
      people: all("SELECT u.id,u.name,u.email,m.role FROM members m JOIN users u ON u.id=m.user WHERE m.tenant=? AND m.role IN ('editor','member') ORDER BY u.name,u.email", t),
    };
  }
  function setRoute(t, u, body) {
    const plugin = str(body.plugin, 40), tool = str(body.tool, 64), label = plugin + '.' + tool;
    if (body.route === null) {
      if (run('DELETE FROM approval_routes WHERE tenant=? AND plugin=? AND tool=?', t, plugin, tool).changes) audit(t, u.id, '取消稟議路线：' + label + '（已提交的申请按原路线走完）');
      return routesView(t);
    }
    const target = context.plugins.writeTools(t).find((x) => x.plugin === plugin && x.tool === tool) || fail(404, '工具不存在');
    const route = cleanRoute(body.route, isApprover(t));
    if (route.amountArg && !(route.amountArg in (target.inputSchema?.properties || {}))) fail(400, '这个工具没有参数“' + route.amountArg + '”');
    run('INSERT INTO approval_routes(tenant,plugin,tool,route,updated,updated_by) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,plugin,tool) DO UPDATE SET route=excluded.route,updated=excluded.updated,updated_by=excluded.updated_by', t, plugin, tool, JSON.stringify(route), now(), u.id);
    audit(t, u.id, '设置稟議路线：' + label + ' → ' + route.stages.map((s) => s.name + (s.min ? '（' + s.min + ' 以上）' : '') + '：' + s.approvers.map(nameOf).join(s.mode === 'all' ? '＋' : '／')).join(' → '));
    return routesView(t);
  }

  async function routes({ t, m, u, p, method, body, url }) {
    const target = p[4],
      action = p[5];
    if (!target && method === 'GET') {
      // Administrators see every request; a named approver sees the requests for their tools.
      const mine = m.role === 'owner' ? null : assigned(t, m);
      if (mine && !mine.length) fail(403, '需要审批权限');
      expire(t);
      const done = url?.searchParams.get('state') === 'done',
        scope = mine ? ' AND (' + mine.map(() => '(plugin=? AND tool=?)').join(' OR ') + ')' : '',
        values = mine ? mine.flatMap((rule) => [rule.plugin, rule.tool]) : [];
      return {
        role: mine ? 'approver' : 'owner',
        counts: Object.fromEntries(OPEN.map((state) => [state, get('SELECT COUNT(*) n FROM approvals WHERE tenant=? AND state=?' + scope, t, state, ...values).n])),
        items: (done
          ? all("SELECT * FROM approvals WHERE tenant=? AND state NOT IN ('pending','executing','unknown')" + scope + ' ORDER BY COALESCE(finished,created) DESC,rowid DESC LIMIT 100', t, ...values)
          : all("SELECT * FROM approvals WHERE tenant=? AND state IN ('pending','executing','unknown')" + scope + ' ORDER BY created,rowid LIMIT 200', t, ...values)).map((r) => view(r, m)),
      };
    }
    // What this person is here: lets a page decide what to show without provoking a refusal.
    if (target === 'role' && !action && method === 'GET') return { role: m.role === 'owner' ? 'owner' : assigned(t, m).length ? 'approver' : 'none' };
    if (target === 'autonomy') {
      owner(m);
      if (!action && method === 'GET') return autonomyView(t);
      if (!action && method === 'PUT') return setAutonomy(t, u, body);
      return undefined;
    }
    if (target === 'rules') {
      owner(m);
      if (!action && method === 'GET') return rulesView(t);
      if (!action && method === 'PUT') return setRule(t, u, body);
      return undefined;
    }
    // 10: 稟議 routes, one per write tool. PUT { plugin, tool, route: { amountArg?, stages } | null }.
    if (target === 'routes') {
      owner(m);
      if (!action && method === 'GET') return routesView(t);
      if (!action && method === 'PUT') return setRoute(t, u, body);
      return undefined;
    }
    // Everyone can follow their own requests.
    if (target === 'mine' && !action && method === 'GET') {
      expire(t);
      return all('SELECT * FROM approvals WHERE tenant=? AND requester=? ORDER BY created DESC,rowid DESC LIMIT 50', t, u.id).map((r) => view(r, m));
    }
    if (!target || target === 'mine' || target === 'role' || target === 'autonomy') return undefined;
    if (!action && method === 'GET') {
      const found = row(t, target);
      if (!found || (found.requester !== u.id && m.role !== 'owner' && !delegated(t, m, found))) fail(404, '申请不存在');
      expire(t);
      return view(row(t, target), m);
    }
    if (method !== 'POST') return undefined;
    if (action === 'approve') return approve(t, u, m, target, body);
    const mayDecide = (r) => decide(t, m, r);
    if (action === 'reject')
      return close(t, u, m, target, 'pending', 'rejected', { decided_by: u.id, decided: now(), note: str(body.note ?? '', 500, false) }, '驳回写操作申请：', mayDecide);
    if (action === 'withdraw')
      // Only the person who asked, and only while nobody has decided.
      return close(t, u, m, target, 'pending', 'withdrawn', {}, '撤回写操作申请：', (r) => {
        if (r.requester !== u.id) fail(404, '申请不存在');
      });
    if (action === 'resolve') {
      // After checking the business system by hand: record whether the write took effect.
      if (typeof body.done !== 'boolean') fail(400, '请说明这次操作是否已经生效');
      const note = str(body.note, 500);
      return close(t, u, m, target, 'unknown', body.done ? 'executed' : 'failed', { error: '人工核对（' + (u.name || nameOf(u.id)) + '）：' + note }, body.done ? '人工核对写操作已生效：' : '人工核对写操作未生效：', mayDecide);
    }
    return undefined;
  }
  return { routes, request, findPending, requestFlow, flowState, level, runAutomatically, acceptanceFailed, paused };
}
