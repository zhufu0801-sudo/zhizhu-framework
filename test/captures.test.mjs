// C1 拍照录单: receipts, invoices and delivery notes read into pending entries that a person checks and confirms.
// Text stands in for the photo here (the photo path adds only the local OCR, tested with knowledge imports).
// Fictional companies and numbers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers/agent.mjs';
import { readDocument, readSentence, findDate } from '../modules/captures/parse.mjs';

const JP_RECEIPT = '株式会社青葉文具（架空）\n登録番号 T1234567890123\n令和8年12月10日\nコピー用紙 A4  2,200\nボールペン  880\n小計 3,080\n10%対象 3,080 消費税 280\n合計 ¥3,080';
const CN_INVOICE = '电子发票（增值税专用发票）\n发票号码：26312000000012345678\n开票日期：2026年12月08日\n购买方 名称：知筑演示公司\n销售方 名称：上海永固五金有限公司（虚构）\n统一社会信用代码/纳税人识别号：91310000MA1FL0XX1Q\n金额 1000.00 税率 13% 税额 130.00\n价税合计（大写）壹仟壹佰叁拾圆整 （小写）¥1130.00';
const DELIVERY = '送货单 No. DN-2026-1201\n永固五金（架空）\n2026-12-12\nM-1001 钢管 Φ25 100 根\nM-1002 螺丝 M6 2000 个\nX-9 不认识的 5 个';

test('读单据：日本收据（令和、登録番号、10%）、中国专票（价税合计取小写）、送货单按物料编码；读不出的留空', () => {
  const jp = readDocument(JP_RECEIPT, { country: 'JP' });
  assert.deepEqual([jp.kind, jp.day, jp.amount, jp.tax.rate, jp.tax.partyTaxId, jp.party, jp.missing], ['expense', '2026-12-10', 3080, 10, 'T1234567890123', '株式会社青葉文具（架空）', []]);
  const cn = readDocument(CN_INVOICE, { country: 'CN' });
  assert.deepEqual([cn.type, cn.amount, cn.tax.rate, cn.tax.invoiceNo, cn.tax.partyTaxId, cn.party], ['invoice', 1130, 13, '26312000000012345678', '91310000MA1FL0XX1Q', '上海永固五金有限公司（虚构）']);
  const products = [{ id: 'a', code: 'M-1001', name: '钢管 Φ25', unit: '根' }, { id: 'b', code: 'M-1002', name: '螺丝 M6', unit: '个' }];
  const d = readDocument(DELIVERY, { products });
  assert.deepEqual([d.kind, d.day, d.items.map((i) => [i.code, i.qty])], ['receive', '2026-12-12', [['M-1001', 100], ['M-1002', 2000]]]);
  // Nothing guessed: a receipt without a total or a date says so; Japan without a registration number too.
  // A label before the name on the same line is left out.
  assert.equal(readDocument('增值税电子普通发票\n销售方：同城快运有限公司（架空）\n开票日期：2026年12月14日\n价税合计（小写）：￥360.00', { country: 'CN' }).party, '同城快运有限公司（架空）');
  assert.equal(readDocument('領収書\n発行元：株式会社架空運輸\n2026年12月14日\n合計 ¥3,600', { country: 'JP' }).party, '株式会社架空運輸');
  const thin = readDocument('コンビニ（架空）\nおにぎり 150\nお茶 130', { country: 'JP' });
  assert.deepEqual([thin.amount, thin.day, thin.missing], [null, '', ['day', 'amount', 'party', 'rate', 'partyTaxId']]);
  assert.equal(findDate('2026年2月30日'), '', 'no such day');
  // A sentence: the product's own "M6" is not the quantity; questions and chatter are not entries.
  const P = [{ id: 'a', code: 'M-1001', name: '钢管 Φ25（示例）', unit: '根' }, { id: 'b', code: 'M-1002', name: '螺丝 M6（示例）', unit: '个' }, { id: 'c', code: 'M-2001', name: '鋼管 Φ25（サンプル）', unit: '本' }];
  assert.deepEqual(['领了 20 根钢管', '今天到了螺丝 M6 5000 个', '鋼管を20本出庫しました', '退回 3 根钢管'].map((s) => { const r = readSentence(s, P); return [r.code, r.move, r.qty, r.reason]; }),
    [['M-1001', 'out', 20, 'production'], ['M-1002', 'in', 5000, 'purchase'], ['M-2001', 'out', 20, 'production'], ['M-1001', 'in', 3, 'return']]);
  assert.deepEqual(['钢管还有多少？', '明天开会', '领了钢管'].map((s) => readSentence(s, P)), [null, null, null]);
  assert.deepEqual(readSentence('领了 5 个轴承', P), { unknown: true, qty: 5, direction: 'out' });
});

async function company(t) {
  const h = await harness(t, { grounded: false });
  for (const name of ['finance', 'inventory']) await h.call('owner', h.base + '/plugins/' + name, 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/finance/accounts', 'POST', { name: '基本户（架空）', kind: 'bank' });
  for (const [code, name, unit] of [['M-1001', '钢管 Φ25（架空）', '根'], ['M-1002', '螺丝 M6（架空）', '个']]) await h.call('owner', h.base + '/inventory/products', 'POST', { code, name, unit, opening: 100 });
  return { h, at: h.base + '/captures' };
}

test('收据：员工拍了先待确认，老板收到通知；员工不能入账；老板改金额后确认入账；不能确认两次', async (t) => {
  const { h, at } = await company(t);
  const c = await h.call('member', at, 'POST', { text: CN_INVOICE });
  assert.deepEqual([c.kind, c.state, c.fields.amount, c.source], ['expense', 'pending', 1130, 'text']);
  assert.equal((await h.call('owner', h.base + '/finance')).entries.length, 0, 'nothing booked yet');
  assert((await h.call('owner', h.base + '/notifications')).items.some((x) => /等你确认入账/.test(JSON.stringify(x.title))));
  // A member cannot book; the entry stays pending.
  const account = (await h.call('owner', h.base + '/finance')).accounts[0].id;
  await h.call('member', at + '/' + c.id + '/confirm', 'POST', { revision: c.revision, account, category: '采购' }, 403);
  assert.equal((await h.call('member', at)).items[0].state, 'pending');
  // The owner corrects and books.
  const fixed = await h.call('owner', at + '/' + c.id, 'PUT', { revision: c.revision, fields: { amount: '1,130.5'.replace(',', ''), party: '永固五金（架空）' } });
  await h.call('owner', at + '/' + c.id, 'PUT', { revision: c.revision, fields: { amount: 5 } }, 409);
  await h.call('owner', at + '/' + c.id, 'PUT', { revision: fixed.revision, fields: { amount: -1 } }, 400);
  const done = await h.call('owner', at + '/' + c.id + '/confirm', 'POST', { revision: fixed.revision, account, category: '采购' });
  assert.deepEqual([done.state, done.result.booked], ['done', 'finance']);
  const entry = (await h.call('owner', h.base + '/finance')).entries[0];
  assert.deepEqual([entry.amount, entry.party, entry.category, entry.ref], [1130.5, '永固五金（架空）', '采购', '26312000000012345678']);
  await h.call('owner', at + '/' + c.id + '/confirm', 'POST', { revision: done.revision, account, category: '采购' }, 409);
});

test('送货单：两行入库；出入库一句话：成员在“先审批”模式下变成申请；作废的不登记；别人看不到我的', async (t) => {
  const { h, at } = await company(t);
  const d = await h.call('owner', at, 'POST', { text: DELIVERY });
  assert.deepEqual(d.fields.items.map((i) => i.qty), [100, 2000]);
  await h.call('owner', at + '/' + d.id + '/confirm', 'POST', { revision: d.revision });
  assert.deepEqual((await h.call('owner', h.base + '/inventory')).products.map((p) => p.stock), [200, 2100]);
  // Members' stock entries wait for approval when the company says so.
  await h.call('owner', h.base + '/inventory/settings', 'PUT', { memberMode: 'approve' });
  const s = await h.call('member', at, 'POST', { text: '领了 20 根钢管' });
  assert.deepEqual([s.kind, s.fields.code, s.fields.qty, s.fields.move], ['movement', 'M-1001', 20, 'out']);
  const r = await h.call('member', at + '/' + s.id + '/confirm', 'POST', { revision: s.revision });
  assert.equal(r.result.pending, true);
  assert.equal((await h.call('owner', h.base + '/inventory')).products[0].stock, 200, 'waits for approval');
  // Discarded: never booked. Another member's entries are not visible.
  const x = await h.call('owner', at, 'POST', { text: '领了 5 根钢管' });
  await h.call('member', at + '/' + x.id, 'DELETE', { revision: x.revision }, 404);
  await h.call('owner', at + '/' + x.id, 'DELETE', { revision: x.revision });
  await h.call('owner', at + '/' + x.id + '/confirm', 'POST', { revision: x.revision + 1 }, 409);
  assert.deepEqual((await h.call('member', at + '?state=discarded')).items, []);
  assert.equal((await h.call('owner', at + '?state=discarded')).items.length, 1);
  // Not a document at all.
  await h.call('member', at, 'POST', { text: '   ' }, 400);
  await h.call('member', at, 'POST', { file: { name: 'a.gif', base64: 'R0lGODlh' } }, 400);
});
