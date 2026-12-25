// 2B 通用 BOM: multi-level explosion with loss, merged parts, shortage against available stock, versions an order
// keeps, cycles refused, import from a file, a purchase for the shortage that waits for approval. Fictional data only.
import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { harness } from './helpers/agent.mjs';
import { explode, findCycle, shortages } from '../plugins/inventory/bom.mjs';
import { checkNumbers } from '../modules/agent/numbers.mjs';

test('BOM 计算：逐层展开、损耗、合并；循环和过深被发现；缺口扣在途后向上取整', () => {
  const boms = { A: { version: 1, lines: [{ product: 'S', qty: 2 }, { product: 'P', qty: 1, loss: 5 }, { product: 'C', qty: 8 }] }, S: { version: 3, lines: [{ product: 'C', qty: 4 }, { product: 'H', qty: 1 }] } };
  const { parts, tree } = explode([{ product: 'A', qty: 10 }], (p) => boms[p] || null);
  assert.deepEqual(Object.fromEntries(parts), { C: 160, H: 20, P: 10.5 });
  assert.deepEqual([tree[0].version, tree[0].children[0].version], [1, 3]);
  assert.deepEqual(findCycle('S', [{ product: 'A', qty: 1 }], (p) => boms[p] || null), ['S', 'A', 'S']);
  assert.equal(findCycle('S', [{ product: 'H', qty: 1 }], (p) => boms[p] || null), null);
  const chain = (p) => ({ version: 1, lines: [{ product: p + 'x', qty: 1 }] });
  assert.ok(findCycle('R', [{ product: 'Rx', qty: 1 }], chain));
  const rows = shortages(new Map([['C', 160], ['P', 10.5]]), (p) => ({ C: { available: 100, incoming: 50 }, P: { available: 5, incoming: 0 } })[p]);
  assert.deepEqual(rows.map((r) => [r.product, r.shortage, r.toBuy]), [['C', 60, 10], ['P', 5.5, 6]]);
});

async function factory(t) {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/inventory';
  const add = (code, name, opening = 0, unit = '个') => h.call('owner', at + '/products', 'POST', { code, name, unit, opening, price: 100, cost: 40 });
  await add('FR-100', '送料单元（架空）', 0, '台');
  await add('SA-10', '轴组件（架空）', 0, '套');
  await add('SH-01', '传动轴（架空）', 15);
  await add('BR-01', '轴承（架空）', 100);
  await add('SC-06', '螺丝 M6（架空）', 100);
  await add('PL-02', '钢板（架空）', 5, 'kg');
  await h.call('owner', at + '/boms', 'POST', { product: 'SA-10', lines: [{ code: 'SH-01', qty: 1 }, { code: 'BR-01', qty: 2 }, { code: 'SC-06', qty: 4 }] });
  const top = await h.call('owner', at + '/boms', 'POST', { product: 'FR-100', lines: [{ code: 'SA-10', qty: 2 }, { code: 'PL-02', qty: 1, loss: '5%' }, { code: 'SC-06', qty: 8 }], note: '初版' });
  return { h, at, top };
}
const part = (result, code) => result.parts.find((p) => p.code === code);

test('BOM 展开：多层合并、缺口、在途；普通成员能展开不能改 BOM', async (t) => {
  const { h, at, top } = await factory(t);
  assert.deepEqual([top.version, top.state, top.lines.find((l) => l.code === 'SA-10').sub], [1, 'active', true]);
  const r = await h.call('member', at + '/bom/explode', 'POST', { items: [{ code: 'FR-100', qty: 10 }] });
  assert.deepEqual(r.parts.map((p) => [p.code, p.need, p.available, p.shortage, p.toBuy]), [
    ['SC-06', 160, 100, 60, 60], ['PL-02', 10.5, 5, 5.5, 6], ['SH-01', 20, 15, 5, 5], ['BR-01', 40, 100, 0, 0],
  ]);
  assert.equal(r.tree[0].children[0].code, 'SA-10');
  assert.match(r.definitions.need, /损耗率/);
  // An open purchase order is taken off what to buy; an open sale takes from what is available.
  await h.call('owner', at + '/orders', 'POST', { kind: 'purchase', party: '供应商（架空）', lines: [{ code: 'SC-06', qty: 50 }] });
  await h.call('owner', at + '/orders', 'POST', { kind: 'sale', party: '客户（架空）', lines: [{ code: 'BR-01', qty: 70 }] });
  const again = await h.call('member', at + '/bom/explode', 'POST', { items: [{ code: 'FR-100', qty: 10 }] });
  assert.deepEqual([part(again, 'SC-06').incoming, part(again, 'SC-06').toBuy], [50, 10]);
  assert.deepEqual([part(again, 'BR-01').available, part(again, 'BR-01').shortage], [30, 10]);
  // Not allowed: members keep no BOMs; nothing to explode; zero quantity.
  await h.call('member', at + '/boms', 'POST', { product: 'SA-10', lines: [{ code: 'SH-01', qty: 1 }] }, 403);
  await h.call('member', at + '/bom/explode', 'POST', { items: [] }, 400);
  await h.call('member', at + '/bom/explode', 'POST', { items: [{ code: 'FR-100', qty: 0 }] }, 400);
  // The assistant's tool gives the same figures, with the definitions; the number check finds them.
  const tool = (await h.call('owner', h.base + '/plugins/inventory/tools/inventory_bom_explode', 'POST', { arguments: { productCode: 'FR-100', quantity: 10 } })).result;
  assert.equal(part(tool, 'SC-06').toBuy, 10);
  const check = checkNumbers('做 10 台需要螺丝 160 个，缺 60 个，扣掉在途 50 个后建议采购 10 个；钢板缺 5.5 kg。', [JSON.stringify(tool)]);
  assert.deepEqual([check.missing.length, check.checked], [0, 4]);
});

test('BOM 异常：循环、引用自己、损耗率超过 50% 都拒绝', async (t) => {
  const { h, at } = await factory(t);
  const loop = await h.call('owner', at + '/boms', 'POST', { product: 'SA-10', lines: [{ code: 'FR-100', qty: 1 }] }, 400);
  assert.match(loop.error, /循环.*SA-10 → FR-100 → SA-10/);
  await h.call('owner', at + '/boms', 'POST', { product: 'SA-10', lines: [{ code: 'SA-10', qty: 1 }] }, 400);
  await h.call('owner', at + '/boms', 'POST', { product: 'SA-10', lines: [{ code: 'SH-01', qty: 1, loss: 60 }] }, 400);
  await h.call('owner', at + '/boms', 'POST', { product: 'SA-10', lines: [{ code: 'NOPE', qty: 1 }] }, 400);
  assert.equal((await h.call('owner', at + '/boms')).boms.filter((b) => b.product.code === 'SA-10').length, 1, 'nothing saved');
});

test('BOM 版本：订单按下单时的版本展开；被未完成订单用着的版本不能删；草稿可启用', async (t) => {
  const { h, at, top } = await factory(t);
  const so = await h.call('owner', at + '/orders', 'POST', { kind: 'sale', party: '客户（架空）', lines: [{ code: 'FR-100', qty: 2 }] });
  const v2 = await h.call('owner', at + '/boms', 'POST', { product: 'FR-100', lines: [{ code: 'SA-10', qty: 1 }, { code: 'SC-06', qty: 2 }], note: '改为单轴' });
  assert.deepEqual([v2.version, v2.state], [2, 'active']);
  const list = (await h.call('owner', at + '/boms')).boms.filter((b) => b.product.code === 'FR-100');
  assert.deepEqual(list.map((b) => [b.version, b.state, b.inUse]), [[1, 'retired', [so.no]], [2, 'active', []]]);
  const byOrder = await h.call('owner', at + '/bom/explode', 'POST', { order: so.no });
  assert.deepEqual([byOrder.items[0].version, part(byOrder, 'SH-01').need, part(byOrder, 'PL-02').need], [1, 4, 2.1]);
  const fresh = await h.call('owner', at + '/bom/explode', 'POST', { items: [{ code: 'FR-100', qty: 2 }] });
  assert.deepEqual([fresh.items[0].version, part(fresh, 'SH-01').need, part(fresh, 'PL-02')], [2, 2, undefined]);
  assert.match((await h.call('owner', at + '/boms/' + top.id, 'DELETE', {}, 409)).error, /正被未完成的销售单使用/);
  await h.call('member', at + '/boms/' + v2.id, 'DELETE', {}, 403);
  await h.call('owner', at + '/orders/' + so.id + '/cancel', 'POST', {});
  await h.call('owner', at + '/boms/' + top.id, 'DELETE', {});
  const draft = await h.call('owner', at + '/boms', 'POST', { product: 'FR-100', lines: [{ code: 'SA-10', qty: 3 }], activate: false });
  assert.deepEqual([draft.version, draft.state], [3, 'draft']);
  assert.equal((await h.call('owner', at + '/boms/' + draft.id + '/activate', 'POST', {})).state, 'active');
  assert.equal((await h.call('owner', at + '/boms')).boms.find((b) => b.id === v2.id).state, 'retired');
});

test('一键采购：缺口变成采购申请，进审批；批准后生成采购单，再展开不重复建议', async (t) => {
  const { h, at } = await factory(t);
  const asked = await h.call('member', at + '/bom/purchase', 'POST', { items: [{ code: 'FR-100', qty: 10 }], party: '永固五金（架空）' });
  assert.equal(asked.approval.state, 'pending');
  assert.equal((await h.call('owner', at)).summary.openPurchases, 0, 'nothing until approved');
  const done = await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {});
  assert.equal(done.state, 'executed');
  const po = (await h.call('owner', at + '/orders?kind=purchase'))[0];
  assert.deepEqual(po.lines.map((l) => [l.code, l.qty]).sort(), [['PL-02', 6], ['SC-06', 60], ['SH-01', 5]]);
  assert.match(po.note, /BOM 缺料：FR-100 × 10/);
  await h.call('member', at + '/bom/purchase', 'POST', { items: [{ code: 'FR-100', qty: 10 }] }, 409);
  // The note is a sentence 知筑 writes, so it follows the language of the page that asked; anything else stays Chinese.
  const page = fs.readFileSync(new URL('../plugins/inventory/public/index.js', import.meta.url), 'utf8');
  assert(page.includes("party:form.get('party'),lang}"));
  const server = fs.readFileSync(new URL('../plugins/inventory/plugin.mjs', import.meta.url), 'utf8');
  assert(server.includes("body.lang === 'ja' ? 'BOM 不足分：' : body.lang === 'en' ? 'BOM shortage: ' : 'BOM 缺料：'"));
});

test('BOM 导入：日文表头的 CSV，按母件分组成新版本；有问题的行单独列出', async (t) => {
  const { h, at } = await factory(t);
  const csv = '親品目コード,子品目コード,員数,ロス率\nSA-10,SH-01,1,\nSA-10,BR-01,2,2%\nSA-10,SC-06,6,\nNOPE-1,SC-06,1,\n';
  const result = await h.call('owner', at + '/boms/import', 'POST', { file: { name: 'bom.csv', base64: Buffer.from(csv).toString('base64') } });
  assert.equal(result.saved, 1);
  assert.match(result.problems[0], /NOPE-1/);
  const sa = (await h.call('owner', at + '/boms')).boms.filter((b) => b.product.code === 'SA-10');
  assert.deepEqual(sa.map((b) => [b.version, b.state]), [[1, 'retired'], [2, 'active']]);
  assert.deepEqual(sa[1].lines.map((l) => [l.code, l.qty, l.loss]), [['SH-01', 1, 0], ['BR-01', 2, 2], ['SC-06', 6, 0]]);
  await h.call('owner', at + '/boms/import', 'POST', { file: { name: 'bom.csv', base64: Buffer.from('a,b\n1,2\n').toString('base64') } }, 400);
  await h.call('member', at + '/boms/import', 'POST', { file: { name: 'bom.csv', base64: Buffer.from(csv).toString('base64') } }, 403);
});
