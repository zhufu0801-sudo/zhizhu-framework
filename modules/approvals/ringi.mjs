// 稟議 (ringi): a request that goes past several people in order before anything is done, as Japanese companies
// route a purchase or an expense: 担当 → 課長 → 部長, the higher stages only above an amount.
//
// A route belongs to one write tool. Each stage names its approvers and whether one of them is enough ('any') or
// all must stamp ('all'); a stage with a minimum amount is skipped below it. When a request is filed the route is
// planned once from its arguments and kept with it, so changing the route later does not move requests already
// on their way. Pure functions here; modules/approvals/service.mjs stores and enforces them.
import { fail } from '../core/values.mjs';

export const MAX_STAGES = 6, MAX_STAGE_APPROVERS = 10;
export const MODES = Object.freeze(['any', 'all']);

// What an administrator saves: { amountArg?, stages: [{ name, approvers: [userId], mode, min? }] }.
// `isApprover(userId)`: whether that person may be named (editors and ordinary members of the company).
export function cleanRoute(body, isApprover) {
  const stages = body?.stages;
  if (!Array.isArray(stages) || !stages.length || stages.length > MAX_STAGES) fail(400, '稟議路线要有 1 到 ' + MAX_STAGES + ' 个阶段');
  const amountArg = typeof body.amountArg === 'string' ? body.amountArg.trim().slice(0, 64) : '';
  const seen = new Set();
  const out = stages.map((s, i) => {
    const name = typeof s?.name === 'string' ? s.name.trim().slice(0, 20) : '';
    if (!name) fail(400, '第 ' + (i + 1) + ' 个阶段要有名称（例如：课长）');
    const approvers = Array.isArray(s.approvers) ? [...new Set(s.approvers.filter((x) => typeof x === 'string'))] : [];
    if (!approvers.length || approvers.length > MAX_STAGE_APPROVERS) fail(400, '阶段“' + name + '”要指定 1 到 ' + MAX_STAGE_APPROVERS + ' 位审批人');
    for (const id of approvers) {
      if (!isApprover(id)) fail(400, '阶段“' + name + '”的审批人须是本企业的编辑者或普通成员');
      // One person stamps once per request: being named in two stages would let them pass both.
      if (seen.has(id)) fail(400, '同一个人不能出现在两个阶段里');
      seen.add(id);
    }
    const mode = MODES.includes(s.mode) ? s.mode : fail(400, '阶段“' + name + '”的方式只能是“一人批准即可”或“全员批准”');
    let min = 0;
    if (s.min !== undefined && s.min !== null && s.min !== '') {
      min = Number(s.min);
      if (!Number.isFinite(min) || min < 0 || min > 1e12) fail(400, '阶段“' + name + '”的起始金额无效');
    }
    if (min > 0 && !amountArg) fail(400, '按金额跳过阶段时，要指定用哪个参数作为金额');
    return { name, approvers, mode, ...(min > 0 ? { min } : {}) };
  });
  return { ...(amountArg ? { amountArg } : {}), stages: out };
}

// The amount of a request: a number argument, or for order lines (a JSON list) the sum of quantity × price
// (null — unknown — when a line has no price).
export function amountOf(args, key) {
  if (!key || !args || !(key in args)) return null;
  const v = args[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v.replace(/[,，¥￥\s]/g, ''));
    if (v.trim() && Number.isFinite(n)) return n;
    try {
      const list = JSON.parse(v);
      // Every line needs its price: a line without one is priced later from the product, so the amount is unknown here.
      if (Array.isArray(list)) return list.length && list.every((x) => Number.isFinite(Number(x?.qty)) && x?.price !== undefined && x?.price !== null && x?.price !== '' && Number.isFinite(Number(x.price))) ? list.reduce((sum, x) => sum + Number(x.qty) * Number(x.price), 0) : null;
    } catch { /* not JSON */ }
  }
  return null;
}

// The stages this request goes through. A stage with a minimum is skipped below it; when the amount cannot be
// read, no stage is skipped (the safe way). null when every stage is skipped.
export function planRoute(route, args) {
  if (!route?.stages?.length) return null;
  const amount = amountOf(args, route.amountArg);
  const stages = route.stages.map((s) => ({ ...s, skipped: !!s.min && amount !== null && amount < s.min, decisions: [] }));
  return stages.some((s) => !s.skipped) ? { amount, stages } : null;
}

// The stage waiting now, or -1 when all are done. `active(userId)`: still an approver in the company.
const done = (s, active) => s.skipped || s.decisions.some((d) => d.proxy) || (s.mode === 'any' ? s.decisions.length > 0 : s.approvers.filter(active).every((id) => s.decisions.some((d) => d.by === id)) && s.decisions.length > 0);
export function currentStage(plan, active = () => true) {
  return plan.stages.findIndex((s) => !done(s, active));
}

// Whether this person may stamp the current stage. Company administrators may stamp in place of the named people
// (recorded as 代理, and the stage counts as done); nobody stamps their own request or a request twice.
export function mayStamp(plan, userId, { owner, requester, active = () => true }) {
  const i = currentStage(plan, active);
  if (i < 0) return { ok: false, reason: '该申请已经走完审批路线' };
  if (userId === requester) return { ok: false, reason: '不能审批自己提交的申请，请由路线上的审批人处理' };
  if (plan.stages.some((s) => s.decisions.some((d) => d.by === userId))) return { ok: false, reason: '你已经在这份申请上盖过章了' };
  const stage = plan.stages[i];
  if (stage.approvers.includes(userId) && active(userId)) return { ok: true, stage: i, proxy: false };
  if (owner) return { ok: true, stage: i, proxy: true };
  return { ok: false, reason: '现在轮到“' + stage.name + '”审批，你不在这一阶段', waiting: true };
}

// Records a stamp. Returns the new plan and whether the whole route is finished.
export function stamp(plan, userId, at, note, { owner, requester, active = () => true }) {
  const may = mayStamp(plan, userId, { owner, requester, active });
  if (!may.ok) fail(403, may.reason);
  const next = { ...plan, stages: plan.stages.map((s, i) => (i === may.stage ? { ...s, decisions: [...s.decisions, { by: userId, at, note: String(note || '').slice(0, 500), ...(may.proxy ? { proxy: true } : {}) }] } : s)) };
  return { plan: next, stage: may.stage, finished: currentStage(next, active) < 0 };
}
