// 10: 稟議 — a route of stages for one write tool: by amount, one of several or all must stamp, in order.
// Fictional company and people; the purchase order tool of the stock plugin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers/agent.mjs';
import { cleanRoute, planRoute, amountOf, stamp, currentStage } from '../modules/approvals/ringi.mjs';

async function join(h, who, role) {
  const invite = await h.call('owner', h.base + '/invites', 'POST', { role });
  await h.call(who, '/register', 'POST', { email: who + '@agent.test', password: 'test-password-123', name: who, invite: invite.token });
  return (await h.call('owner', h.base + '/members')).find((x) => x.name === who).id;
}

test('稟議规则：金额取法、按金额跳过、全员批准、不能盖两次章、不能批自己的', () => {
  assert.equal(amountOf({ lines: '[{"code":"P-1","qty":10,"price":1200},{"code":"P-2","qty":5,"price":300}]' }, 'lines'), 13500);
  assert.equal(amountOf({ total: '¥1,200,000' }, 'total'), 1200000);
  assert.equal(amountOf({ total: 'x' }, 'total'), null);
  assert.equal(amountOf({ lines: '[{"code":"P-1","qty":1000}]' }, 'lines'), null, 'no price: unknown, so no stage is skipped');
  assert.equal(amountOf({ lines: '[]' }, 'lines'), null);
  const ok = () => true;
  const route = cleanRoute({ amountArg: 'lines', stages: [{ name: '课长', approvers: ['a'], mode: 'any' }, { name: '部长', approvers: ['b', 'c'], mode: 'all', min: 100000 }] }, ok);
  assert.deepEqual(planRoute(route, { lines: '[{"qty":1,"price":5000}]' }).stages.map((s) => s.skipped), [false, true]);
  let plan = planRoute(route, { lines: '[{"qty":100,"price":5000}]' });
  assert.equal(plan.amount, 500000);
  assert.throws(() => stamp(plan, 'b', 't1', '', { requester: 'x' }), /轮到“课长”/);
  assert.throws(() => stamp(plan, 'a', 't1', '', { requester: 'a' }), /自己提交/);
  plan = stamp(plan, 'a', 't1', '', { requester: 'x' }).plan;
  const half = stamp(plan, 'b', 't2', '', { requester: 'x' });
  assert.equal(half.finished, false, 'both 部长 must stamp');
  assert.equal(stamp(half.plan, 'c', 't3', '', { requester: 'x' }).finished, true);
  assert.throws(() => stamp(half.plan, 'b', 't3', '', { requester: 'x' }), /盖过章/);
  // A 部长 who left: the stage waits only for the one still there.
  assert.equal(currentStage(half.plan, (id) => id !== 'c'), -1);
  // Edge: an unknown amount skips nothing; a minimum needs the amount argument; a person in two stages.
  assert.equal(planRoute(route, {}).stages.some((s) => s.skipped), false);
  assert.throws(() => cleanRoute({ stages: [{ name: '部长', approvers: ['b'], mode: 'any', min: 10 }] }, ok), /金额/);
  assert.throws(() => cleanRoute({ stages: [{ name: '课长', approvers: ['a'], mode: 'any' }, { name: '部长', approvers: ['a'], mode: 'any' }] }, ok), /两个阶段/);
  assert.throws(() => cleanRoute({ stages: [] }, ok), /1 到 6/);
});

test('稟議：小额只过课长，大额课长→部长两人会签后才下单；中途驳回；越级、自批、成员设路线都被拒；管理员可代理盖章', async (t) => {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  const inv = h.base + '/inventory';
  await h.call('owner', inv + '/products', 'POST', { code: 'P-1', name: '钢管（架空）', unit: '根', opening: 0, safety: 0, price: 5000 });
  const kacho = await join(h, 'kacho', 'member'), bucho1 = await join(h, 'bucho1', 'editor'), bucho2 = await join(h, 'bucho2', 'member');
  const R = h.base + '/approvals/routes';
  const tool = { plugin: 'inventory', tool: 'inventory_create_order' };
  // Unauthorized: only company administrators set routes.
  await h.call('kacho', R, 'PUT', { ...tool, route: { stages: [{ name: '课长', approvers: [kacho], mode: 'any' }] } }, 403);
  // Edge: an argument the tool does not have.
  assert.match((await h.call('owner', R, 'PUT', { ...tool, route: { amountArg: 'total', stages: [{ name: '部长', approvers: [bucho1], mode: 'any', min: 1 }] } }, 400)).error, /没有参数“total”/);
  const saved = await h.call('owner', R, 'PUT', { ...tool, route: { amountArg: 'lines', stages: [{ name: '课长', approvers: [kacho], mode: 'any' }, { name: '部长', approvers: [bucho1, bucho2], mode: 'all', min: 100000 }] } });
  assert.deepEqual(saved.tools.find((x) => x.tool === 'inventory_create_order').route.stages.map((s) => [s.name, s.mode, s.approvers.length]), [['课长', 'any', 1], ['部长', 'all', 2]]);
  const ask = (qty) => h.call('member', h.base + '/plugins/inventory/tools/inventory_create_order', 'POST', { arguments: { kind: 'purchase', party: '东邦钢材（架空）', lines: JSON.stringify([{ code: 'P-1', qty, price: 5000 }]) } });
  // Normal, small: 课长 only.
  const small = (await ask(4)).approval;
  assert.deepEqual(small.route.stages.map((s) => s.state), ['current', 'skipped']);
  assert.deepEqual(small.approvers.map((x) => x.name), ['kacho']);
  assert.match((await h.call('bucho1', h.base + '/approvals/' + small.id + '/approve', 'POST', {}, 409)).error, /轮到“课长”/);
  assert.equal((await h.call('kacho', h.base + '/approvals/' + small.id + '/approve', 'POST', { note: '可以' })).state, 'executed');
  // Normal, large: 课长 → 部长 ×2, the order made only after the last stamp.
  const big = (await ask(40)).approval;
  assert.equal(big.route.amount, 200000);
  assert.equal((await h.call('bucho1', h.base + '/approvals/' + big.id + '/approve', 'POST', {}, 409)).error.includes('轮到“课长”'), true);
  let now = await h.call('kacho', h.base + '/approvals/' + big.id + '/approve', 'POST', {});
  assert.deepEqual([now.state, now.route.stages.map((s) => s.state), now.approvers.map((x) => x.name).sort()], ['pending', ['done', 'current'], ['bucho1', 'bucho2']]);
  now = await h.call('bucho1', h.base + '/approvals/' + big.id + '/approve', 'POST', {});
  assert.deepEqual([now.state, now.approvers.map((x) => x.name)], ['pending', ['bucho2']]);
  const orders = async () => { const r = await h.call('owner', inv + '/orders?kind=purchase'); return (Array.isArray(r) ? r : r.orders || r.items).length; };
  const before = await orders();
  now = await h.call('bucho2', h.base + '/approvals/' + big.id + '/approve', 'POST', {});
  assert.equal(now.state, 'executed');
  assert.equal(await orders(), before + 1);
  assert.deepEqual(now.route.stages[1].decisions.map((d) => d.by.name), ['bucho1', 'bucho2']);
  // Rejected half way: nothing is made.
  const third = (await ask(50)).approval;
  await h.call('kacho', h.base + '/approvals/' + third.id + '/approve', 'POST', {});
  assert.equal((await h.call('bucho1', h.base + '/approvals/' + third.id + '/reject', 'POST', { note: '预算不足' })).state, 'rejected');
  assert.equal(await orders(), before + 1);
  // The administrator stamps in place of the stage (代理), recorded as such.
  const fourth = (await ask(60)).approval;
  await h.call('kacho', h.base + '/approvals/' + fourth.id + '/approve', 'POST', {});
  const proxied = await h.call('owner', h.base + '/approvals/' + fourth.id + '/approve', 'POST', { note: '部长出差，代理' });
  assert.deepEqual([proxied.state, proxied.route.stages[1].decisions[0].proxy], ['executed', true]);
  // A request by an approver on the route: they cannot stamp it themselves.
  const own = (await h.call('kacho', h.base + '/plugins/inventory/tools/inventory_create_order', 'POST', { arguments: { kind: 'purchase', lines: JSON.stringify([{ code: 'P-1', qty: 1, price: 5000 }]) } })).approval;
  assert.match((await h.call('kacho', h.base + '/approvals/' + own.id + '/approve', 'POST', {}, 403)).error, /自己提交/);
  // An order whose lines carry no price: the amount is unknown, so the 部长 stage is not skipped however small it looks.
  const unpriced = (await h.call('member', h.base + '/plugins/inventory/tools/inventory_create_order', 'POST', { arguments: { kind: 'purchase', lines: JSON.stringify([{ code: 'P-1', qty: 2 }]) } })).approval;
  assert.deepEqual([unpriced.route.amount, unpriced.route.stages.map((s) => s.state)], [null, ['current', 'waiting']]);
  // A purchase request from the BOM page carries prices, so the route can read its amount.
  await h.call('owner', inv + '/products', 'POST', { code: 'C-1', name: '办公椅（架空）', unit: '把', opening: 0, safety: 0, price: 900 });
  await h.call('owner', inv + '/boms', 'POST', { product: 'C-1', lines: [{ code: 'P-1', qty: 2 }] });
  const fromBom = (await h.call('member', inv + '/bom/purchase', 'POST', { items: [{ code: 'C-1', qty: 500 }] })).approval;
  const bought = JSON.parse(fromBom.arguments.lines);
  assert.deepEqual([bought[0].price, fromBom.route.amount, fromBom.route.stages.map((s) => s.state)], [5000, bought[0].qty * 5000, ['current', 'waiting']]);
  // Removing the route leaves requests on their way as they were.
  const waiting = (await ask(70)).approval;
  await h.call('owner', R, 'PUT', { ...tool, route: null });
  assert.equal((await h.call('owner', h.base + '/approvals/' + waiting.id)).route.stages.length, 2);
});
