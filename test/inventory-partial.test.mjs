// 11: part of an order arrives or leaves (部分到货 / 一部入荷). Fictional products and suppliers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers/agent.mjs';

test('部分到货：先到一部分只入这部分、在途减少、订单还开着；超量拒绝不入库；到齐自动完成；完成后再到货被拒；审批模式下成员不能登记', async (t) => {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/inventory';
  for (const [code, name, unit] of [['M-01', '座布（架空）', '米'], ['M-02', '钢管（架空）', '根']]) await h.call('owner', at + '/products', 'POST', { code, name, unit, opening: 0, safety: 0, price: 100 });
  let po = await h.call('owner', at + '/orders', 'POST', { kind: 'purchase', party: '华纺面料（架空）', lines: [{ code: 'M-01', qty: 300 }, { code: 'M-02', qty: 50 }] });
  const stock = async (code) => (await h.call('owner', at)).products.find((p) => p.code === code);
  assert.equal((await stock('M-01')).incoming, 300);
  // Normal: 100 metres arrive.
  po = await h.call('member', at + '/orders/' + po.id + '/deliver', 'POST', { revision: po.revision, lines: [{ code: 'M-01', qty: 100 }] });
  assert.deepEqual([po.state, po.finished, po.lines.map((l) => l.done)], ['open', false, [100, 0]]);
  assert.deepEqual([(await stock('M-01')).stock, (await stock('M-01')).incoming], [100, 200]);
  // Edge: more than what is left; an unknown line; a stale revision. Nothing booked.
  assert.match((await h.call('owner', at + '/orders/' + po.id + '/deliver', 'POST', { revision: po.revision, lines: [{ code: 'M-01', qty: 250 }] }, 400)).error, /超过了还没到.*M-01（200）/);
  await h.call('owner', at + '/orders/' + po.id + '/deliver', 'POST', { revision: po.revision, lines: [{ code: 'X-9', qty: 1 }] }, 400);
  await h.call('owner', at + '/orders/' + po.id + '/deliver', 'POST', { revision: po.revision - 1, lines: [{ code: 'M-01', qty: 1 }] }, 409);
  assert.equal((await stock('M-01')).stock, 100);
  // Completing the rest books only what was still to come.
  const done = await h.call('owner', at + '/orders/' + po.id + '/complete', 'POST', { revision: po.revision });
  assert.deepEqual([done.state, (await stock('M-01')).stock, (await stock('M-02')).stock, (await stock('M-01')).incoming], ['done', 300, 50, 0]);
  await h.call('owner', at + '/orders/' + po.id + '/deliver', 'POST', { revision: done.revision, lines: [{ code: 'M-01', qty: 1 }] }, 409);
  // A sale shipped in two parts completes by itself; reserved stock follows.
  let so = await h.call('owner', at + '/orders', 'POST', { kind: 'sale', party: '樱花工业（架空）', lines: [{ code: 'M-02', qty: 30 }] });
  so = await h.call('owner', at + '/orders/' + so.id + '/deliver', 'POST', { revision: so.revision, lines: [{ code: 'M-02', qty: 10 }] });
  assert.deepEqual([(await stock('M-02')).stock, (await stock('M-02')).reserved], [40, 20]);
  so = await h.call('owner', at + '/orders/' + so.id + '/deliver', 'POST', { revision: so.revision, lines: [{ code: 'M-02', qty: 20 }] });
  assert.deepEqual([so.state, so.finished, (await stock('M-02')).stock, (await stock('M-02')).reserved], ['done', true, 20, 0]);
  // Unauthorized: in approval mode a member cannot record a delivery directly.
  await h.call('owner', at + '/settings', 'PUT', { memberMode: 'approve' });
  const po2 = await h.call('owner', at + '/orders', 'POST', { kind: 'purchase', lines: [{ code: 'M-01', qty: 10 }] });
  await h.call('member', at + '/orders/' + po2.id + '/deliver', 'POST', { revision: po2.revision, lines: [{ code: 'M-01', qty: 5 }] }, 403);
});
