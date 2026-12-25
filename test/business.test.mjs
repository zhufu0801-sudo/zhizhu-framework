// The bundled business plugins: 进销存 (inventory), 记账 (finance) and 经营看板 (dashboard with the
// daily brief). Fictional data, temporary databases.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { harness, until } from './helpers/agent.mjs';
import { wsServer } from './helpers/ws-server.mjs';
import { briefText, clock } from '../plugins/dashboard/plugin.mjs';
import { MESSAGES as INVENTORY } from '../plugins/inventory/plugin.mjs';
import { MESSAGES as FINANCE } from '../plugins/finance/plugin.mjs';
import { MESSAGES as DASHBOARD } from '../plugins/dashboard/plugin.mjs';
import fs from 'node:fs';

const enable = (h, name) => h.call('owner', h.base + '/plugins/' + name, 'PUT', { revision: 0, enabled: true });
const today = () => new Date().toLocaleDateString('sv-SE');
async function join(h, who, role) {
  const invite = await h.call('owner', h.base + '/invites', 'POST', { role });
  await h.call(who, '/register', 'POST', { email: who + '@agent.test', password: 'test-password-123', name: who, invite: invite.token });
}

test('进销存：商品、出入库累计库存、不许出成负数、订单完成才记账、导入、权限与审批工具', async (t) => {
  const h = await harness(t, { grounded: false });
  const at = h.base + '/inventory';
  await enable(h, 'inventory');
  // An empty book says so: "nothing is low" from no products at all misled a real answer.
  const empty = (await h.call('owner', h.base + '/plugins/inventory/tools/inventory_stock', 'POST', { arguments: { lowOnly: true } })).result;
  assert.deepEqual([empty.count, /还没有任何物料/.test(empty.note)], [0, true]);
  const noOrders = (await h.call('owner', h.base + '/plugins/inventory/tools/inventory_orders', 'POST', { arguments: {} })).result;
  assert.deepEqual([noOrders.orders.length, /数据表或 ERP/.test(noOrders.note)], [0, true]);
  const screw = await h.call('owner', at + '/products', 'POST', { code: 'M-001', name: '螺丝 M6', unit: '个', price: 0.5, cost: 0.2, safety: 100, opening: 150 });
  const board = await h.call('owner', at + '/products', 'POST', { code: 'B-1', name: '木板', unit: '块', price: 30, cost: 18 });
  const member = await h.call('member', at);
  assert.deepEqual([member.canManage, member.canRecord, 'cost' in member.products[0]], [false, true, false]);
  await h.call('member', at + '/products', 'POST', { code: 'X', name: 'x' }, 403);
  assert.equal((await h.call('member', at + '/movements', 'POST', { product: screw.id, kind: 'out', qty: 60, reason: 'production', note: '装配' })).stock, 90);
  assert.match((await h.call('member', at + '/movements', 'POST', { product: screw.id, kind: 'out', qty: 91, reason: 'production' }, 409)).error, /库存不足/);
  await h.call('member', at + '/movements', 'POST', { product: screw.id, kind: 'in', qty: 0, reason: 'purchase' }, 400);
  await h.call('member', at + '/movements', 'POST', { product: screw.id, kind: 'in', qty: 5, reason: 'sale' }, 400);
  const after = await h.call('owner', at);
  const s = after.products.find((p) => p.code === 'M-001');
  assert.deepEqual([s.stock, s.low], [90, true]);
  assert.deepEqual([after.summary.low, after.summary.products], [1, 2]);
  // Orders change nothing until completed; completing books every line; a sale cannot oversell.
  const po = await h.call('member', at + '/orders', 'POST', { kind: 'purchase', party: '永固五金', lines: [{ code: 'M-001', qty: 500 }, { code: 'B-1', qty: 20, price: 28 }] });
  assert.match(po.no, /^PO\d{8}-001$/);
  assert.equal(po.total, 500 * 0.5 + 20 * 28);
  assert.equal((await h.call('owner', at)).products.find((p) => p.code === 'M-001').stock, 90);
  const done = await h.call('member', at + '/orders/' + po.id + '/complete', 'POST', { revision: po.revision });
  assert.equal(done.state, 'done');
  await h.call('member', at + '/orders/' + po.id + '/complete', 'POST', { revision: done.revision }, 409);
  const stock = Object.fromEntries((await h.call('owner', at)).products.map((p) => [p.code, p.stock]));
  assert.deepEqual(stock, { 'B-1': 20, 'M-001': 590 });
  const so = await h.call('owner', at + '/orders', 'POST', { kind: 'sale', party: '客户甲', lines: [{ code: 'B-1', qty: 25 }] });
  assert.match((await h.call('owner', at + '/orders/' + so.id + '/complete', 'POST', {}, 409)).error, /库存不足/);
  assert.equal((await h.call('owner', at)).products.find((p) => p.code === 'B-1').stock, 20, 'all or nothing');
  assert.equal((await h.call('owner', at + '/orders/' + so.id + '/cancel', 'POST', {})).state, 'cancelled');
  const moves = await h.call('member', at + '/movements?days=30');
  assert.deepEqual(moves.filter((m) => m.ref === po.no).map((m) => [m.product.code, m.qty, m.reason]).sort(), [['B-1', 20, 'purchase'], ['M-001', 500, 'purchase']]);
  // Products with movements are deactivated, not deleted.
  assert.match((await h.call('owner', at + '/products/' + board.id, 'DELETE', {}, 409)).error, /不能删除/);
  // Import: new products get opening stock, existing ones are updated.
  const csv = '编码,名称,单位,安全库存,期初库存,成本\nM-001,螺丝 M6（新名）,个,120,999,0.25\nN-9,螺母,个,50,40,0.1\n,缺编码,个,,,\n';
  const imported = await h.call('owner', at + '/products/import', 'POST', { file: { name: '商品.csv', base64: Buffer.from(csv).toString('base64') } });
  assert.deepEqual([imported.created, imported.updated, imported.problems.length], [1, 1, 1]);
  const list = Object.fromEntries((await h.call('owner', at)).products.map((p) => [p.code, [p.name, p.stock, p.safety, p.cost]]));
  assert.deepEqual(list['M-001'], ['螺丝 M6（新名）', 590, 120, 0.25]);
  assert.deepEqual(list['N-9'], ['螺母', 40, 50, 0.1]);
  // Export guards spreadsheet formulas and shows cost only to administrators.
  await h.call('owner', at + '/products', 'POST', { code: 'Z-1', name: '=HYPERLINK("x")' });
  assert.match((await h.call('owner', at + '/export?lang=ja')).csv, /^コード,名称,単位,分類,在庫,安全在庫,販売価格,原価\r\n/);
  const exported = await h.call('owner', at + '/export');
  assert.match(exported.csv, /'=HYPERLINK/);
  assert.match(exported.csv.split('\r\n')[0], /成本/);
  assert.doesNotMatch((await h.call('member', at + '/export')).csv.split('\r\n')[0], /成本/);
  // The administrator can stop members from recording.
  await h.call('member', at + '/settings', 'PUT', { memberRecord: false }, 403);
  await h.call('owner', at + '/settings', 'PUT', { memberRecord: false });
  await h.call('member', at + '/movements', 'POST', { product: screw.id, kind: 'in', qty: 1, reason: 'purchase' }, 403);
  // Or have what members enter approved first: it waits in the approval inbox, and the stock moves once approved.
  assert.deepEqual(await h.call('owner', at + '/settings', 'PUT', { memberMode: 'approve' }), { memberMode: 'approve', memberRecord: true });
  await h.call('owner', at + '/settings', 'PUT', { memberMode: 'sometimes' }, 400);
  const before = (await h.call('owner', at)).products.find((p) => p.id === screw.id).stock;
  const askedMove = await h.call('member', at + '/movements', 'POST', { product: screw.id, kind: 'in', qty: 7, reason: 'purchase', note: '到货' });
  assert.equal(askedMove.pending, true);
  assert.equal((await h.call('owner', at)).products.find((p) => p.id === screw.id).stock, before);
  await h.call('member', at + '/movements', 'POST', { product: screw.id, kind: 'adjust', qty: -1 }, 403);
  const askedOrder = await h.call('member', at + '/orders', 'POST', { kind: 'purchase', party: '虚构供应商', lines: [{ product: screw.id, qty: 50 }] });
  assert.equal(askedOrder.pending, true);
  const inbox = (await h.call('owner', h.base + '/approvals')).items.filter((a) => a.plugin === 'inventory' && a.state === 'pending');
  assert.deepEqual(inbox.map((a) => a.tool).sort(), ['inventory_create_order', 'inventory_record_movement']);
  for (const a of inbox) assert.equal((await h.call('owner', h.base + '/approvals/' + a.id + '/approve', 'POST', {})).state, 'executed');
  assert.equal((await h.call('owner', at)).products.find((p) => p.id === screw.id).stock, before + 7);
  assert.equal((await h.call('owner', at + '/orders')).filter((o) => o.party === '虚构供应商').length, 1);
  await h.call('owner', at + '/settings', 'PUT', { memberMode: 'deny' });
  await h.call('owner', at + '/movements', 'POST', { product: screw.id, kind: 'out', qty: 7, reason: 'other', note: '测试后还原' });

  // Tools: reading directly, writing only through an approved request, once.
  const tools = h.base + '/plugins/inventory/tools/';
  const low = (await h.call('owner', tools + 'inventory_stock', 'POST', { arguments: { lowOnly: true } })).result;
  assert.deepEqual(low.products.map((p) => p.code), ['N-9']);
  const asked = await h.call('owner', tools + 'inventory_record_movement', 'POST', { arguments: { productCode: 'M-001', kind: 'out', quantity: 500, reason: 'sale', note: '大单' } });
  assert.equal(asked.approval.state, 'pending');
  assert.equal((await h.call('owner', at)).products.find((p) => p.code === 'M-001').stock, 590);
  const approved = await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {});
  assert.equal(approved.state, 'executed');
  assert.equal((await h.call('owner', at)).products.find((p) => p.code === 'M-001').stock, 90);
  const lowNow = (await h.call('owner', tools + 'inventory_stock', 'POST', { arguments: { lowOnly: true } })).result;
  assert.deepEqual(lowNow.products.map((p) => p.code), ['M-001', 'N-9']);
  const order = await h.call('owner', tools + 'inventory_create_order', 'POST', { arguments: { kind: 'purchase', party: '永固五金', lines: JSON.stringify([{ code: 'M-001', qty: 300 }]) } });
  const created = await h.call('owner', h.base + '/approvals/' + order.approval.id + '/approve', 'POST', {});
  assert.equal(created.result.state, 'open');
  const audit = (await h.call('owner', h.base + '/audit')).map((x) => x.action).join('\n');
  assert.match(audit, /新增商品 M-001/);
  assert.match(audit, /完成订单 PO/);
});

test('记账：默认只有管理员能看；收入支出按收付日期汇总；应收应付与逾期；收付登记；审批工具', async (t) => {
  const h = await harness(t, { grounded: false });
  await join(h, 'editor', 'editor');
  const at = h.base + '/finance';
  await enable(h, 'finance');
  await h.call('member', at, 'GET', undefined, 403);
  await h.call('editor', at, 'GET', undefined, 403);
  let accounts = await h.call('owner', at + '/accounts', 'POST', { name: '现金', kind: 'cash', opening: '1,000' });
  accounts = await h.call('owner', at + '/accounts', 'POST', { name: '工行', kind: 'bank', opening: 5000 });
  const [cash, bank] = accounts;
  await h.call('owner', at + '/accounts', 'POST', { name: '现金' }, 409);
  const day = today();
  await h.call('owner', at + '/entries', 'POST', { kind: 'income', amount: 1200, category: '销售收入', account: bank.id, party: '客户甲', day });
  await h.call('owner', at + '/entries', 'POST', { kind: 'expense', amount: 300.5, category: '运费', account: cash.id, day });
  await h.call('owner', at + '/entries', 'POST', { kind: 'transfer', amount: 200, account: bank.id, to: cash.id, day });
  const receivable = await h.call('owner', at + '/entries', 'POST', { kind: 'income', amount: 800, category: '服务收入', paid: false, due: '2020-01-31', party: '客户乙', day });
  assert.deepEqual([receivable.status, receivable.overdue], ['unpaid', true]);
  await h.call('owner', at + '/entries', 'POST', { kind: 'expense', amount: 0, category: '运费', account: cash.id }, 400);
  await h.call('owner', at + '/entries', 'POST', { kind: 'transfer', amount: 5, account: cash.id, to: cash.id }, 400);
  let view = await h.call('owner', at);
  assert.deepEqual([view.summary.income, view.summary.expense, view.summary.net, view.summary.receivable, view.summary.overdueReceivable], [1200, 300.5, 899.5, 800, 800]);
  assert.deepEqual(view.accounts.map((a) => [a.name, a.balance]), [['现金', 899.5], ['工行', 6000]]);
  // Settling moves it into the month it was paid.
  const settled = await h.call('owner', at + '/entries/' + receivable.id + '/settle', 'POST', { account: bank.id, revision: receivable.revision });
  assert.equal(settled.status, 'paid');
  await h.call('owner', at + '/entries/' + receivable.id + '/settle', 'POST', { account: bank.id }, 409);
  view = await h.call('owner', at);
  assert.deepEqual([view.summary.income, view.summary.receivable], [2000, 0]);
  assert.equal(view.accounts.find((a) => a.name === '工行').balance, 6800);
  assert.match((await h.call('owner', at + '/accounts/' + cash.id, 'DELETE', {}, 409)).error, /不能删除/);
  // Editors only when allowed.
  await h.call('editor', at + '/settings', 'PUT', { editors: true }, 403);
  await h.call('owner', at + '/settings', 'PUT', { editors: true });
  assert.equal((await h.call('editor', at)).summary.income, 2000);
  await h.call('member', at, 'GET', undefined, 403);
  const csv = (await h.call('owner', at + '/export')).csv;
  assert.match(csv, /销售收入,1200/);
  // Tools.
  const tools = h.base + '/plugins/finance/tools/';
  const summary = (await h.call('owner', tools + 'finance_summary', 'POST', { arguments: {} })).result;
  assert.equal(summary.net, 2000 - 300.5);
  await h.call('member', tools + 'finance_summary', 'POST', { arguments: {} }, 403);
  const asked = await h.call('owner', tools + 'finance_record_entry', 'POST', { arguments: { kind: 'expense', amount: 99, category: '办公', account: '现金', note: '打印纸' } });
  const done = await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {});
  assert.equal(done.state, 'executed');
  assert.equal((await h.call('owner', at)).summary.expense, 399.5);
  const openItems = (await h.call('owner', tools + 'finance_entries', 'POST', { arguments: { openOnly: true } })).result;
  assert.equal(openItems.count, 0);
  // Currency: unset at first (the tools say nothing, rather than guess); once chosen, the tools, the
  // dashboard figures and the export carry it. Seen with a real model: unset, it wrote 円 for a Japanese question.
  assert.equal(summary.currency, undefined);
  assert.equal((await h.call('owner', at)).settings.currency, '');
  await h.call('owner', at + '/settings', 'PUT', { currency: 'YEN' }, 400);
  await h.call('editor', at + '/settings', 'PUT', { currency: 'JPY' }, 403);
  await h.call('owner', at + '/settings', 'PUT', { currency: 'JPY' });
  assert.equal((await h.call('owner', at)).settings.currency, 'JPY');
  assert.equal((await h.call('owner', at)).settings.editors, true, 'other settings are kept');
  assert.equal((await h.call('owner', tools + 'finance_summary', 'POST', { arguments: {} })).result.currency, 'JPY');
  assert.equal((await h.call('owner', tools + 'finance_entries', 'POST', { arguments: {} })).result.currency, 'JPY');
  assert.match((await h.call('owner', at + '/export')).csv, /^日期,类型,状态,分类,金额（JPY）,/);
  // In the language of the page; an unknown language is Chinese as before.
  const ja = await h.call('owner', at + '/export?lang=ja');
  assert.match(ja.csv, /^日付,種類,状態,分類,金額（JPY）,口座,取引先,備考,期日,入出金日/); assert.match(ja.filename, /^記帳-\d{4}-\d\d\.csv$/); assert.match(ja.csv, /,(収入|支出|振替),(入出金済み|未入出金),/); assert.doesNotMatch(ja.csv, /收付/);
  assert.match((await h.call('owner', at + '/export?lang=en')).csv, /^Date,Type,State,Category,Amount \(JPY\),/);
  for (const odd of ['constructor', '__proto__', 'xx']) assert.match((await h.call('owner', at + '/export?lang=' + odd)).csv, /^日期,/);
  await h.call('owner', at + '/settings', 'PUT', { currency: '' });
  assert.equal((await h.call('owner', at)).settings.currency, '');
});

test('经营看板：汇总各插件的数字，按角色隐藏；每日简报按时发送一次，不用模型', async (t) => {
  let bot;
  const server = await wsServer(t, async (socket) => {
    const auth = await socket.next((m) => m.cmd === 'aibot_subscribe');
    socket.send({ headers: { req_id: auth.headers.req_id }, errcode: 0 });
    bot = socket;
  });
  const h = await harness(t, { grounded: false, app: { channelEndpoints: { wecom: server.url, allowLocal: true }, dashboardIntervalMs: 50 } });
  for (const name of ['inventory', 'finance', 'dashboard']) await enable(h, name);
  await h.call('owner', h.base + '/inventory/products', 'POST', { code: 'M-001', name: '螺丝', unit: '个', safety: 100, opening: 30, cost: 2 });
  const [cash] = await h.call('owner', h.base + '/finance/accounts', 'POST', { name: '现金', kind: 'cash' });
  await h.call('owner', h.base + '/finance/entries', 'POST', { kind: 'income', amount: 500, category: '销售收入', account: cash.id });
  const owner = await h.call('owner', h.base + '/dashboard');
  const ids = owner.metrics.map((m) => m.id);
  for (const id of ['core:approvals', 'core:questions', 'inventory:low', 'inventory:value', 'inventory:flow', 'finance:net', 'finance:receivable', 'finance:trend']) assert(ids.includes(id), id);
  assert.equal(owner.metrics.find((m) => m.id === 'inventory:low').value, 1);
  assert.equal(owner.metrics.find((m) => m.id === 'inventory:value').value, 60);
  assert.equal(owner.metrics.find((m) => m.id === 'finance:net').value, 500);
  const member = await h.call('member', h.base + '/dashboard');
  const seen = member.metrics.map((m) => m.id);
  assert(!seen.some((id) => id.startsWith('finance:') || id === 'inventory:value' || id.startsWith('core:')), seen.join());
  assert.equal(member.brief, undefined);
  // Charts over data tables are stored; the counting happens in the page.
  await h.call('member', h.base + '/dashboard/charts', 'POST', { title: 'x', source: 'tables', table: 't', groupBy: 'f1' }, 403);
  const chart = await h.call('owner', h.base + '/dashboard/charts', 'POST', { title: '按状态', source: 'tables', table: 'table-1', groupBy: 'f1', agg: 'count' });
  assert.equal((await h.call('owner', h.base + '/dashboard')).charts[0].id, chart.id);

  // The brief: to the linked administrator in WeCom, once a day.
  await h.call('owner', h.base + '/plugins/wecom', 'PUT', { revision: 0, enabled: true, config: { botId: 'bot' }, secrets: { botSecret: 'bot-secret' } });
  await until(() => bot);
  const { code } = await h.call('owner', h.base + '/channels/code', 'POST', {});
  const reqId = 'aibot_msg_callback_' + crypto.randomUUID();
  bot.send({ cmd: 'aibot_msg_callback', headers: { req_id: reqId }, body: { msgid: reqId, chattype: 'single', from: { userid: 'boss' }, msgtype: 'text', text: { content: '绑定 ' + code } } });
  await bot.next((m) => m.cmd === 'aibot_respond_msg' && m.headers.req_id === reqId && m.body.stream.finish);
  const zone = 'Asia/Tokyo',
    now = clock(Date.now(), zone);
  await h.call('member', h.base + '/dashboard/brief', 'PUT', { enabled: true, time: '00:00', timeZone: zone, owners: true, groups: [] }, 403);
  await h.call('owner', h.base + '/dashboard/brief', 'PUT', { enabled: true, time: '00:00', timeZone: zone, owners: true, groups: [] });
  const brief = await bot.next((m) => m.cmd === 'aibot_send_msg' && /每日简报/.test(m.body.markdown.content), 5000);
  assert.equal(brief.body.chatid, 'boss');
  assert.match(brief.body.markdown.content, new RegExp('知筑每日简报 ' + now.day));
  assert.match(brief.body.markdown.content, /低于安全库存：1 个商品[\s\S]*M-001 螺丝：30个 \/ 100/);
  assert.match(brief.body.markdown.content, /本月收支结余：500\.00/);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(bot.messages.filter((m) => m.cmd === 'aibot_send_msg').length, 0, 'sent once a day');
  assert.equal((await h.call('owner', h.base + '/dashboard')).brief.lastDay, now.day);
  const sent = await h.call('owner', h.base + '/dashboard/brief/send', 'POST', {});
  assert.equal(sent.sent, 1);
});

test('订单完成时可同时记入应收应付；没有记账权限时订单照样完成并说明原因', async (t) => {
  const h = await harness(t, { grounded: false });
  for (const name of ['inventory', 'finance']) await enable(h, name);
  const at = h.base + '/inventory';
  await h.call('owner', at + '/products', 'POST', { code: 'B-1', name: '木板', unit: '块', price: 45, opening: 50 });
  const so = await h.call('owner', at + '/orders', 'POST', { kind: 'sale', party: '客户甲', lines: [{ code: 'B-1', qty: 4, price: 45 }] });
  const done = await h.call('owner', at + '/orders/' + so.id + '/complete', 'POST', { revision: so.revision, book: true });
  assert.equal(done.state, 'done');
  assert.equal(done.books.booked, true);
  const books = await h.call('owner', h.base + '/finance');
  const entry = books.entries.find((e) => e.ref === so.no);
  assert(entry);
  assert.equal(entry.kind, 'income');
  assert.equal(entry.status, 'unpaid');
  assert.equal(entry.amount, 180);
  assert.equal(entry.category, '销售收入');
  // An editor may complete orders but cannot see the books by default: the order completes, nothing is booked.
  await join(h, 'editor', 'editor');
  const po = await h.call('editor', at + '/orders', 'POST', { kind: 'purchase', party: '供应商乙', lines: [{ code: 'B-1', qty: 2, price: 30 }] });
  const received = await h.call('editor', at + '/orders/' + po.id + '/complete', 'POST', { revision: po.revision, book: true });
  assert.equal(received.state, 'done');
  assert.equal(received.books.booked, false);
  assert.match(received.books.reason, /账目/);
  // Without asking, nothing is booked.
  const plain = await h.call('owner', at + '/orders', 'POST', { kind: 'sale', party: '客户丙', lines: [{ code: 'B-1', qty: 1, price: 45 }] });
  assert.equal((await h.call('owner', at + '/orders/' + plain.id + '/complete', 'POST', { revision: plain.revision })).books, undefined);
});

test('简报文字与时钟', () => {
  assert.deepEqual(clock(Date.parse('2026-12-04T15:30:00Z'), 'Asia/Tokyo'), { day: '2026-12-05', time: '00:30' });
  const text = briefText('2026-12-05', [
    { title: { 'zh-CN': '待审批' }, value: 2, unit: { 'zh-CN': '条' } },
    { title: { 'zh-CN': '本月收支结余' }, value: 1234.5, format: 'money', detail: { 'zh-CN': '收入 2000 · 支出 765.5' } },
    { title: { 'zh-CN': '趋势' }, series: [] },
    { error: '插件指标读取失败' },
  ], ['- 其他']);
  assert.equal(text, '**知筑每日简报 2026-12-05**\n\n- 待审批：2 条\n- 本月收支结余：1,234.50（收入 2000 · 支出 765.5）\n- 其他');
});

test('业务插件页面：服务器的每条提示都有日文和英文', () => {
  for (const [name, messages] of [['inventory', INVENTORY], ['finance', FINANCE], ['dashboard', DASHBOARD]]) {
    const page = fs.readFileSync(new URL('../plugins/' + name + '/public/index.js', import.meta.url), 'utf8');
    for (const message of Object.values(messages)) assert(page.includes("'" + message + "'"), name + ' 缺少翻译：' + message);
  }
});
