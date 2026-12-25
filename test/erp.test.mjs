// ERP connector: scans stored first and sent to the ERP once, whatever happens on the way; items and stock
// read back from the ERP; one ERP for all factories or one per factory; access per factory; approved transfers.
// Fictional data only: the demo ERP in the plugin's own tables, a local HTTP stub, temporary folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import iconv from 'iconv-lite';
import { MESSAGES, backoff } from '../plugins/erp/plugin.mjs';
import { checkQuery, mapItem, fill } from '../plugins/erp/adapters.mjs';
import { harness } from './helpers/agent.mjs';

async function company(t) {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/erp', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/erp';
  const add = async (body) => (await h.call('owner', at + '/sites', 'POST', body)).factories;
  await add({ kind: 'factory', code: 'HQ', name: '本社工厂', erpOrg: 'HQ' });
  let factories = await add({ kind: 'factory', code: 'F1', name: '第一工厂', erpOrg: 'F1' });
  const hq = factories.find((f) => f.code === 'HQ'), f1 = factories.find((f) => f.code === 'F1');
  await add({ kind: 'warehouse', code: 'W-MAIN', name: '主仓库', parent: hq.id });
  factories = await add({ kind: 'warehouse', code: 'W-F1', name: '一厂仓库', parent: f1.id });
  const site = (code) => factories.flatMap((f) => [f, ...f.warehouses]).find((s) => s.code === code);
  const hook = async (name, token, body, { method = 'POST', headers = {} } = {}) => {
    const r = await fetch(h.url('/hooks/erp/' + h.tenant + '/' + name), {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Device-Token': token } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
  const device = async (name, warehouse) => {
    const now = (await h.call('owner', at)).factories,
      f = now.find((x) => x.warehouses.some((y) => y.code === warehouse)),
      w = f.warehouses.find((y) => y.code === warehouse);
    return (await h.call('owner', at + '/devices', 'POST', { name, factory: f.id, warehouse: w.id })).token;
  };
  const items = async (who = 'owner', query = '') => (await h.call(who, at + '/items' + query)).items;
  const qty = async (code, warehouse) => (await items()).find((i) => i.code === code && i.warehouse === warehouse)?.qty;
  let n = 0;
  const scan = (token, barcode, quantity, direction = 'in', clientId = 'client-' + String(++n).padStart(6, '0')) => hook('scan', token, { clientId, barcode, qty: quantity, direction, worker: '山田' });
  return { h, at, site, hook, device, items, qty, scan, hq, f1 };
}

test('一个 ERP 管全公司：扫描写进 ERP 一次，重复提交不重复记账，条码对照补上后自动补发', async (t) => {
  const c = await company(t);
  const { h, at } = c;
  const conn = await h.call('owner', at + '/connections', 'POST', { name: '演示 ERP', adapter: 'demo', config: {} });
  assert.equal(conn.factory, '');
  assert.match((await h.call('owner', at + '/connections/' + conn.id + '/test', 'POST', {})).message, /演示 ERP/);
  // A second company-wide connection would leave it unclear which ERP a scan goes to.
  assert.match((await h.call('owner', at + '/connections', 'POST', { name: '另一个', adapter: 'demo', config: {} }, 409)).error, /全公司/);
  await h.call('owner', at + '/sync', 'POST', {});
  assert.equal((await c.items()).length, 5);
  assert.equal(await c.qty('M-1001', 'W-MAIN'), 420);
  // The demo box arrives below its safety stock: its factory's people are told at once, once.
  const shortage = async () => (await h.call('owner', h.base + '/notifications')).items.filter((n) => /低于安全库存/.test(n.title['zh-CN']));
  const told = await shortage();
  assert.equal(told.length, 1);
  assert.match(told[0].body, /M-2002 演示包装箱：300 \/ 400/);
  await h.call('owner', at + '/sync', 'POST', {});
  assert.equal((await shortage()).length, 1);

  const token = await c.device('PDA-1', 'W-MAIN');
  assert.equal((await c.hook('device', token, undefined, { method: 'GET' })).body.warehouse.code, 'W-MAIN');
  assert.equal((await c.hook('scan', 'x'.repeat(40), { clientId: 'client-x00001', barcode: 'M-1001', qty: 1 })).status, 401);
  assert.equal((await c.hook('scan', token, { clientId: 'client-x00002', barcode: 'M-1001', qty: -1 })).body.error, MESSAGES.qty);

  const looked = (await c.hook('lookup', token, { barcode: 'M-1001' })).body;
  assert.deepEqual([looked.known, looked.code, looked.stock], [true, 'M-1001', 420]);
  const first = await c.scan(token, 'M-1001', 5, 'out', 'client-000100');
  assert.equal(first.status, 200);
  assert.deepEqual([first.body.status, first.body.erpRef, first.body.warehouseCode, first.body.worker], ['synced', 'DEMO-000001', 'W-MAIN', '山田']);
  assert.equal(await c.qty('M-1001', 'W-MAIN'), 415);
  // The device resends after losing the answer: the same scan comes back, the ERP is not called again.
  const again = await c.scan(token, 'M-1001', 5, 'out', 'client-000100');
  assert.deepEqual([again.body.id, again.body.repeated], [first.body.id, true]);
  await h.call('owner', at + '/sync', 'POST', {});
  assert.equal(await c.qty('M-1001', 'W-MAIN'), 415);
  // In a data sync table, a scan from a device has a short 登记号, not its long device:uuid id.
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  const book = await h.call('owner', h.base + '/tables', 'POST', { name: '扫码镜像', fields: [{ name: '登记号', type: 'text' }, { name: '数量', type: 'number' }] });
  const bf = Object.fromEntries(book.fields.map((x) => [x.name, x.id]));
  const mirror = await h.call('owner', h.base + '/sync', 'POST', { name: '扫码镜像', a: book.id, b: 'erp:moves', direction: 'b2a', minutes: 10, pairs: [[bf.登记号, 'key'], [bf.数量, 'qty']] });
  await h.call('owner', h.base + '/sync/' + mirror.id + '/run', 'POST', {});
  const keys = (await h.call('owner', h.base + '/tables/' + book.id + '/rows')).rows.map((r) => r.values[bf.登记号]);
  assert.ok(keys.length >= 1);
  for (const key of keys) assert.match(key, /^SC-\d{6}-[0-9a-z]{6}$/i);

  // A barcode the ERP does not know is kept, and sent once an administrator maps it.
  const unknown = await c.scan(token, '4901234567894', 12, 'in');
  assert.deepEqual([unknown.body.status, unknown.body.lastError], ['unmapped', MESSAGES.unmapped]);
  assert.equal((await c.hook('lookup', token, { barcode: '4901234567894' })).body.known, false);
  await h.call('owner', at + '/barcodes', 'POST', { barcode: '4901234567894', code: 'M-1002', factory: c.hq.id });
  assert.equal((await h.call('owner', at + '/barcodes', 'POST', { barcode: '4901234567894', code: 'M-1003', factory: c.hq.id }, 409)).error, MESSAGES.barcodeDuplicate);
  await h.call('owner', at + '/sync', 'POST', {});
  const mapped = (await h.call('owner', at + '/scans')).scans.find((s) => s.id === unknown.body.id);
  assert.deepEqual([mapped.status, mapped.code], ['synced', 'M-1002']);
  assert.equal(await c.qty('M-1002', 'W-MAIN'), 12012);

  // Members do not manage devices; a member with no factory assigned sees no factory.
  await h.call('member', at + '/devices', 'POST', { name: 'x', factory: c.hq.id, warehouse: c.site('W-MAIN').id }, 403);
  assert.deepEqual((await h.call('member', at)).factories, []);
  assert.equal((await h.call('member', at)).connections, undefined);
  // The connection view never carries the webhook key or any secret.
  const view = await h.call('owner', at);
  assert.equal(view.connections[0].webhook.secretSet, false);
  assert.equal(view.factories.find((f) => f.code === 'HQ').backlog.pending, 0);
});

test('ERP 连不上：扫描留在队列里，恢复后补发；ERP 拒收的记为失败，不反复重试', async (t) => {
  const c = await company(t);
  const { h, at } = c;
  const conn = await h.call('owner', at + '/connections', 'POST', { name: '演示 ERP', adapter: 'demo', config: {} });
  await h.call('owner', at + '/sync', 'POST', {});
  const token = await c.device('PDA-2', 'W-F1');
  await h.call('owner', at + '/connections/' + conn.id + '/demo-down', 'POST', { down: true });
  const a = await c.scan(token, 'M-2001', 3, 'out'), b = await c.scan(token, 'M-2002', 10, 'in');
  for (const s of [a, b]) {
    assert.equal(s.body.status, 'pending');
    assert.match(s.body.lastError, /停机/);
  }
  let view = await h.call('owner', at);
  assert.equal(view.factories.find((f) => f.code === 'F1').backlog.pending, 2);
  // Still down: "sync now" tries again, nothing is lost and nothing is booked.
  await h.call('owner', at + '/sync', 'POST', {});
  assert.equal((await h.call('owner', at + '/scans?status=pending')).scans.length, 2);
  await h.call('owner', at + '/connections/' + conn.id + '/demo-down', 'POST', { down: false });
  await h.call('owner', at + '/sync', 'POST', {});
  assert.equal((await h.call('owner', at + '/scans?status=synced')).scans.length, 2);
  assert.equal(await c.qty('M-2001', 'W-F1'), 57);
  assert.equal(await c.qty('M-2002', 'W-F1'), 310);

  // More than is in stock: the ERP refuses the content, so the scan fails at once instead of retrying.
  const over = await c.scan(token, 'M-2001', 1000, 'out');
  assert.deepEqual([over.body.status, over.body.attempts], ['failed', 1]);
  assert.match(over.body.lastError, /库存不足/);
  assert.equal((await h.call('owner', at + '/scans/retry', 'POST', {})).retried, 1);
  assert.equal((await h.call('owner', at + '/scans?status=failed')).scans.length, 1);
  await h.call('member', at + '/scans/retry', 'POST', {}, 403);
  view = await h.call('owner', at);
  assert.equal(view.factories.find((f) => f.code === 'F1').backlog.failed, 1);
  assert.ok((await h.call('owner', at + '/logs')).logs.some((l) => l.kind === 'error' && /库存不足/.test(l.text)));
  // Waiting time grows with each attempt and stops at half an hour.
  assert.deepEqual([1, 2, 3, 20].map(backoff), [10000, 20000, 40000, 1800000]);
});

test('每个工厂各用一个 ERP、按工厂分权限、跨工厂调拨经审批且只执行一次', async (t) => {
  const c = await company(t);
  const { h, at } = c;
  const hqErp = await h.call('owner', at + '/connections', 'POST', { name: '本社 ERP', adapter: 'demo', config: {}, factory: c.hq.id });
  const f1Erp = await h.call('owner', at + '/connections', 'POST', { name: '一厂 ERP', adapter: 'demo', config: {}, factory: c.f1.id });
  assert.equal((await h.call('owner', at + '/connections', 'POST', { name: '重复', adapter: 'demo', config: {}, factory: c.f1.id }, 409)).error, MESSAGES.factoryTaken);
  await h.call('owner', at + '/sync', 'POST', {});
  const main = await c.scan(await c.device('PDA-HQ', 'W-MAIN'), 'M-1003', 1, 'out');
  const one = await c.scan(await c.device('PDA-F1', 'W-F1'), 'M-2001', 1, 'out');
  assert.deepEqual([main.body.connection, one.body.connection], [hqErp.id, f1Erp.id]);
  const view = await h.call('owner', at);
  assert.deepEqual(view.factories.map((f) => [f.code, f.connection.name]).sort(), [['F1', '一厂 ERP'], ['HQ', '本社 ERP']]);

  // The member works in factory F1 only.
  const memberId = (await h.call('member', '/me')).user.id;
  await h.call('member', at + '/access/' + memberId, 'PUT', { factories: [c.f1.id] }, 403);
  await h.call('owner', at + '/access/' + memberId, 'PUT', { factories: [c.f1.id] });
  assert.deepEqual((await h.call('member', at)).factories.map((f) => f.code), ['F1']);
  assert.ok((await c.items('member')).every((i) => i.warehouse === 'W-F1'));
  assert.deepEqual((await h.call('member', at + '/scans')).scans.map((s) => s.warehouseCode), ['W-F1']);
  const tool = (who, name, args, status) => h.call(who, h.base + '/plugins/erp/tools/' + name, 'POST', { arguments: args }, status);
  assert.equal((await tool('member', 'erp_stock', { factory: 'HQ' }, 403)).error, MESSAGES.factoryAccess);
  const stock = (await tool('member', 'erp_stock', { keyword: 'M-2001', live: true })).result;
  assert.deepEqual([stock.count, stock.items[0].qty, stock.items[0].live, stock.items[0].factory], [1, 59, true, 'F1']);
  // A factory nobody asked for: nothing there, and the answer says which factories have it.
  const wrong = (await tool('owner', 'erp_stock', { keyword: 'M-2001', factory: 'HQ' })).result;
  assert.equal(wrong.count, 0);
  assert.match(wrong.note, /工厂 HQ 没有这个物料，但这些工厂有：F1/);
  // Shortage: below safety stock. The demo ERP gives safety stock: the box (300 < 400) is short by 100.
  const short = (await tool('owner', 'erp_stock', { lowOnly: true })).result;
  assert.deepEqual(short.items.map((i) => [i.code, i.qty, i.safety, i.short]), [['M-2002', 300, 400, 100]]);
  const all = (await tool('owner', 'erp_stock', {})).result;
  assert.deepEqual([all.count, all.belowSafety.count, all.belowSafety.items[0].code], [5, 1, 'M-2002']);
  // A factory by the name people use, not only by its code.
  const named = (await tool('owner', 'erp_stock', { keyword: 'M-2001', factory: (await h.call('owner', at)).factories.find((f) => f.code === 'F1').name })).result;
  assert.deepEqual([named.count, named.items[0].factory], [1, 'F1']);
  const status = (await tool('owner', 'erp_sync_status', {})).result;
  assert.equal(status.factories.length, 2);

  // F1 sends 5 desks to the main warehouse: two movements, one in each ERP, after approval, once.
  const asked = await tool('member', 'erp_transfer', { code: 'M-2001', quantity: 5, from: 'W-F1', to: 'W-MAIN', note: '本社急用' });
  const done = await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {});
  assert.equal(done.state, 'executed');
  await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {}, 409);
  await h.call('owner', at + '/sync', 'POST', {});
  const moves = (await h.call('owner', at + '/scans')).scans.filter((s) => s.source === 'transfer');
  assert.deepEqual(moves.map((s) => [s.direction, s.warehouseCode, s.status, s.connection]).sort(), [['in', 'W-MAIN', 'synced', hqErp.id], ['out', 'W-F1', 'synced', f1Erp.id]]);
  assert.equal(await c.qty('M-2001', 'W-F1'), 54);
  // A transfer out of a factory the member cannot see is refused when it is carried out.
  const denied = await tool('member', 'erp_transfer', { code: 'M-1001', quantity: 1, from: 'W-MAIN', to: 'W-F1' });
  const refused = await h.call('owner', h.base + '/approvals/' + denied.approval.id + '/approve', 'POST', {});
  assert.notEqual(refused.state, 'executed');
});

test('REST 接口的 ERP：OAuth2、分页读取、幂等键写入、5xx 重试、4xx 失败、签名的推送', async (t) => {
  const state = { tokens: 0, keys: [], booked: new Map(), mode: 'ok', stock: { 'M-1': 100 } };
  const rows = [1, 2, 3, 4, 5].map((i) => ({ item_no: 'M-' + i, item_name: '虚构物料' + i, on_hand: i * 10, wh: i % 2 ? 'W-MAIN' : 'W-F1', modified: '2026-12-0' + i + 'T00:00:00Z' }));
  const stub = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    const send = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (url.pathname === '/oauth/token') {
      const form = new URLSearchParams(body);
      if (form.get('client_secret') !== 'fictional-secret') return send(401, {});
      state.tokens++;
      return send(200, { access_token: 'tok-' + state.tokens, expires_in: 3600 });
    }
    if (req.headers.authorization !== 'Bearer tok-1') return send(401, {});
    if (url.pathname === '/api/items') {
      const page = Number(url.searchParams.get('page')), size = Number(url.searchParams.get('size')), since = url.searchParams.get('since') || '';
      const list = rows.filter((r) => r.modified > since);
      return send(200, { data: { rows: list.slice((page - 1) * size, page * size) } });
    }
    if (url.pathname === '/api/moves' && req.method === 'POST') {
      if (state.mode === 'down') return send(503, {});
      const key = req.headers['idempotency-key'], move = JSON.parse(body);
      state.keys.push(key);
      if (Math.abs(move.qty) > 999) return send(422, { message: '数量超出允许范围' });
      if (!state.booked.has(key)) { state.booked.set(key, 'MV-' + (state.booked.size + 1)); state.stock[move.item] = (state.stock[move.item] ?? 0) + move.qty; }
      return send(200, { result: { no: state.booked.get(key) }, stock: state.stock[move.item] });
    }
    if (url.pathname.startsWith('/api/stock/')) return send(200, { qty: state.stock[decodeURIComponent(url.pathname.slice(11))] ?? null });
    send(404, {});
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  t.after(() => stub.close());
  const base = 'http://127.0.0.1:' + stub.address().port;

  const c = await company(t);
  const { h, at } = c;
  const config = {
    baseUrl: base, auth: 'oauth2', tokenUrl: base + '/oauth/token',
    items: { path: '/api/items', paging: 'page', pageParam: 'page', pageSize: 2, pageSizeParam: 'size', listPath: 'data.rows', sinceParam: 'since', fields: { code: 'item_no', name: 'item_name', qty: 'on_hand', warehouse: 'wh', updated: 'modified' } },
    push: { path: '/api/moves', body: '{"key":"{{id}}","item":"{{code}}","wh":"{{warehouse}}","qty":{{qtySigned}}}', refPath: 'result.no', stockPath: 'stock' },
    stock: { path: '/api/stock/{{code}}', qtyPath: 'qty' },
  };
  assert.match((await h.call('owner', at + '/connections', 'POST', { name: 'x', adapter: 'rest', config: { ...config, baseUrl: 'ftp://x' } }, 400)).error, /http/);
  assert.match((await h.call('owner', at + '/connections', 'POST', { name: 'x', adapter: 'rest', config: { ...config, push: { ...config.push, body: '{bad' } } }, 400)).error, /JSON/);
  const conn = await h.call('owner', at + '/connections', 'POST', { name: '虚构 ERP', adapter: 'rest', config, secret: { clientId: 'zhizhu', clientSecret: 'fictional-secret' } });
  assert.deepEqual(conn.secretsSet.sort(), ['clientId', 'clientSecret']);
  assert.ok(!JSON.stringify(await h.call('owner', at)).includes('fictional-secret'));
  assert.match((await h.call('owner', at + '/connections/' + conn.id + '/test', 'POST', {})).message, /读到 2 个物料/);
  await h.call('owner', at + '/sync', 'POST', {});
  assert.equal((await c.items()).length, 5);
  assert.equal(state.tokens, 1);

  const token = await c.device('PDA-R', 'W-MAIN');
  const ok = await c.scan(token, 'M-1', 4, 'out');
  assert.deepEqual([ok.body.status, ok.body.erpRef], ['synced', 'MV-1']);
  assert.equal(state.keys.at(-1), ok.body.id);
  assert.equal(await c.qty('M-1', 'W-MAIN'), 96);

  state.mode = 'down';
  const held = await c.scan(token, 'M-3', 2, 'in');
  assert.deepEqual([held.body.status, held.body.attempts], ['pending', 1]);
  assert.match(held.body.lastError, /503/);
  state.mode = 'ok';
  await h.call('owner', at + '/sync', 'POST', {});
  const sent = (await h.call('owner', at + '/scans')).scans.find((s) => s.id === held.body.id);
  assert.deepEqual([sent.status, sent.erpRef], ['synced', 'MV-2']);

  const refused = await c.scan(token, 'M-1', 5000, 'in');
  assert.equal(refused.body.status, 'failed');
  assert.match(refused.body.lastError, /422.*数量超出/);
  // A real-time figure for one item, straight from the ERP.
  const live = (await h.call('owner', h.base + '/plugins/erp/tools/erp_stock', 'POST', { arguments: { keyword: 'M-1', live: true } })).result;
  assert.equal(live.count, 1);
  assert.deepEqual([live.items[0].qty, live.items[0].live], [96, true]);

  // The ERP notifies changes, signed with the key it was given once.
  const { key, url } = await h.call('owner', at + '/connections/' + conn.id + '/webhook-key', 'POST', {});
  assert.ok(url.endsWith('/hooks/erp/' + h.tenant + '/erp?c=' + conn.id));
  const payload = JSON.stringify({ items: [{ item_no: 'M-9', item_name: '推送来的物料', on_hand: 3, wh: 'W-MAIN' }] });
  const sign = (k) => crypto.createHmac('sha256', k).update(payload).digest('hex');
  const push = (signature) => c.hook('erp?c=' + conn.id, null, payload, { headers: { 'X-Zhizhu-Signature': signature } });
  assert.equal((await push(sign('wrong-key'))).status, 403);
  const pushed = await push('sha256=' + sign(key));
  assert.deepEqual([pushed.status, pushed.body.changed], [200, 1]);
  assert.equal(await c.qty('M-9', 'W-MAIN'), 3);
  // A notification without items makes the connector read the changes itself.
  const empty = JSON.stringify({ event: 'stock.changed' });
  const r = await c.hook('erp?c=' + conn.id, null, empty, { headers: { 'X-Zhizhu-Signature': crypto.createHmac('sha256', key).update(empty).digest('hex') } });
  assert.equal(r.status, 202);
});

test('只能交换文件的 ERP（含 Shift_JIS）和只读数据库：读入库存，扫描写成导入文件或导出后人工导入', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhizhu-erp-')), before = process.env.ZHIZHU_ERP_FILES_DIR;
  process.env.ZHIZHU_ERP_FILES_DIR = root;
  t.after(() => {
    if (before === undefined) delete process.env.ZHIZHU_ERP_FILES_DIR;
    else process.env.ZHIZHU_ERP_FILES_DIR = before;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const c = await company(t);
  const { h, at } = c;
  assert.match((await h.call('owner', at + '/connections', 'POST', { name: 'x', adapter: 'files', config: { folder: '../x' } }, 400)).error, /文件夹名/);
  const conn = await h.call('owner', at + '/connections', 'POST', {
    name: '文件交换', adapter: 'files', factory: c.hq.id, config: { folder: 'acme', encoding: 'shift_jis', fields: { code: '品番', name: '品名', qty: '在庫', warehouse: '倉庫' } },
  });
  fs.writeFileSync(path.join(root, 'acme', 'in', 'zaiko.csv'), iconv.encode('品番,品名,在庫,倉庫\r\nA-100,架空のボルト,250,W-MAIN\r\nA-200,架空のナット,"1,200",W-MAIN\r\n', 'shift_jis'));
  await h.call('owner', at + '/sync', 'POST', {});
  assert.deepEqual((await c.items()).map((i) => [i.code, i.name, i.qty]), [['A-100', '架空のボルト', 250], ['A-200', '架空のナット', 1200]]);
  assert.deepEqual(fs.readdirSync(path.join(root, 'acme', 'in')), []);
  assert.equal(fs.readdirSync(path.join(root, 'acme', 'done')).length, 1);

  const token = await c.device('PDA-F', 'W-MAIN');
  await c.scan(token, 'A-100', 3, 'out');
  const second = await c.scan(token, '=cmd', 1, 'in');
  assert.equal(second.body.status, 'unmapped');
  await h.call('owner', at + '/barcodes', 'POST', { barcode: '=cmd', code: 'A-200' });
  await h.call('owner', at + '/sync', 'POST', {});
  const [out] = fs.readdirSync(path.join(root, 'acme', 'out'));
  const lines = iconv.decode(fs.readFileSync(path.join(root, 'acme', 'out', out)), 'shift_jis').trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'id,time,code,warehouse,direction,qty,barcode,device,worker');
  assert.match(lines[1], /,A-100,W-MAIN,out,3,A-100,PDA-F,山田$/);
  // A value that a spreadsheet would run as a formula is written as text.
  assert.ok(lines[2].includes(`"'=cmd"`));

  // Database: one read-only SELECT; scans for it cannot be written back, so they are exported.
  assert.throws(() => checkQuery('DELETE FROM stock'), /SELECT/);
  assert.throws(() => checkQuery('SELECT 1; DROP TABLE stock'), /一条/);
  checkQuery('WITH s AS (SELECT code, qty FROM stock) SELECT * FROM s WHERE updated > :since');
  assert.match((await h.call('owner', at + '/connections', 'POST', { name: 'db', adapter: 'database', factory: c.f1.id, config: { database: 'postgres', host: '127.0.0.1', itemsQuery: 'UPDATE x SET y=1' } }, 400)).error, /SELECT/);
  await h.call('owner', at + '/connections', 'POST', { name: '一厂数据库', adapter: 'database', factory: c.f1.id, config: { database: 'postgres', host: '127.0.0.1', port: 1, itemsQuery: 'SELECT code, name, qty, warehouse FROM stock WHERE updated > :since' } });
  const manual = await c.scan(await c.device('PDA-D', 'W-F1'), 'P-1', 2, 'in');
  assert.equal(manual.body.status, 'unmapped');
  await h.call('owner', at + '/barcodes', 'POST', { barcode: 'P-1', code: 'P-1', factory: c.f1.id });
  await h.call('owner', at + '/sync', 'POST', {});
  const exported = await h.call('owner', at + '/scans/export');
  assert.equal(exported.ids.length, 1);
  assert.match(exported.csv, /\r\n[^,]+,[^,]+,P-1,W-F1,in,2,,,,P-1,PDA-D,/);
  assert.equal((await h.call('owner', at + '/scans/exported', 'POST', { ids: exported.ids })).marked, 1);
  assert.equal((await h.call('owner', at + '/scans?status=exported')).scans.length, 1);
  assert.equal(conn.adapter, 'files');
});

test('辅助函数：字段对照、模板转义', () => {
  assert.deepEqual(mapItem({ a: { no: ' X-1 ' }, q: '1,234.5' }, { code: 'a.no', qty: 'q' }), { code: 'X-1', name: '', unit: '', warehouse: '', org: '', qty: 1234.5, safety: null, updated: '' });
  assert.equal(mapItem({ code: 'X-2', qty: 5, min: '20' }, { safety: 'min' }).safety, 20);
  assert.equal(mapItem({ code: '' }), null);
  assert.equal(fill('{"n":"{{name}}"}', { name: 'a"b' }), '{"n":"a\\"b"}');
  assert.equal(fill('/stock/{{code}}', { code: 'A/B C' }, { uri: true }), '/stock/A%2FB%20C');
});

test('页面：服务器的每条提示都有日文和英文；扫码页不需要登录', () => {
  const page = fs.readFileSync(new URL('../plugins/erp/public/index.js', import.meta.url), 'utf8');
  for (const message of Object.values(MESSAGES)) assert(page.includes("['" + message + "'"), '缺少翻译：' + message);
  // What the Dolibarr adapter says: each fixed beginning of a sentence has its Japanese and English.
  const source = fs.readFileSync(new URL('../plugins/erp/adapters.mjs', import.meta.url), 'utf8').split('// ---- dolibarr:')[1];
  const spoken = [...source.matchAll(/(?:stop|later)\('([^']+)'/g)].map((m) => m[1]);
  assert(spoken.length >= 12, String(spoken.length));
  for (const message of spoken) assert(page.includes("['" + message), '缺少翻译：' + message);
  // Every way of connecting says what it found beside its Chinese sentence, and both places on the page use it.
  const adapters = fs.readFileSync(new URL('../plugins/erp/adapters.mjs', import.meta.url), 'utf8');
  assert.equal([...adapters.matchAll(/return \{ ok: true, message: .*facts: \{ count: /g)].length, [...adapters.matchAll(/return \{ ok: true, message: /g)].length);
  assert(page.includes('say(tested(r))') && fs.readFileSync(new URL('../plugins/erp/public/wizard.js', import.meta.url), 'utf8').includes('env.tested(tested)'));
  const scan = fs.readFileSync(new URL('../plugins/erp/public/scan.js', import.meta.url), 'utf8');
  assert.ok(scan.includes("'X-Device-Token'") && !scan.includes('/api/'));
});

// A small fictional ERP with an API: items to read, movements to book (once per key), nothing else.
async function stubErp(t, items, { writes = true } = {}) {
  const state = { moves: new Map(), stock: Object.fromEntries(items.map((i) => [i.code + '@' + i.wh, i.qty])) };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const send = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.url.startsWith('/items')) return send(200, items.map((i) => ({ ...i, qty: state.stock[i.code + '@' + i.wh] })));
    if (req.url === '/moves' && req.method === 'POST') {
      const move = JSON.parse(Buffer.concat(chunks).toString('utf8')), key = move.code + '@' + move.wh;
      if (!(key in state.stock)) return send(422, { message: 'unknown item or warehouse' });
      if (!state.moves.has(req.headers['idempotency-key'])) { state.moves.set(req.headers['idempotency-key'], move); state.stock[key] += move.qty; }
      return send(200, { id: 'R' + state.moves.size, stock: state.stock[key] });
    }
    send(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const config = {
    baseUrl: 'http://127.0.0.1:' + server.address().port, auth: 'none',
    items: { path: '/items', fields: { code: 'code', name: 'name', qty: 'qty', warehouse: 'wh' } },
    ...(writes ? { push: { path: '/moves', body: '{"code":"{{code}}","wh":"{{warehouse}}","qty":{{qtySigned}}}', refPath: 'id', stockPath: 'stock' } } : {}),
  };
  return { state, config };
}

test('两个工厂的 ERP 都把仓库叫“01”；只读接口的扫描转人工导入；只能加固定请求头的推送', async (t) => {
  const c = await company(t);
  const { h, at } = c;
  // Each factory gets a warehouse whose ERP code is "01"; 知筑 keeps its own codes unique.
  await h.call('owner', at + '/sites', 'POST', { kind: 'warehouse', code: 'HQ-01', name: '本社 01 仓', parent: c.hq.id, erpCode: '01' });
  const view = await h.call('owner', at + '/sites', 'POST', { kind: 'warehouse', code: 'F1-01', name: '一厂 01 仓', parent: c.f1.id, erpCode: '01' });
  assert.equal(view.factories.find((f) => f.code === 'F1').warehouses.find((w) => w.code === 'F1-01').erpCode, '01');
  const hqErp = await stubErp(t, [{ code: 'X-1', name: '本社的虚构物料', qty: 10, wh: '01' }]);
  const f1Erp = await stubErp(t, [{ code: 'X-1', name: '一厂的虚构物料', qty: 70, wh: '01' }]);
  const hqConn = await h.call('owner', at + '/connections', 'POST', { name: '本社 ERP', adapter: 'rest', factory: c.hq.id, config: hqErp.config });
  await h.call('owner', at + '/connections', 'POST', { name: '一厂 ERP', adapter: 'rest', factory: c.f1.id, config: f1Erp.config });
  await h.call('owner', at + '/sync', 'POST', {});
  const byFactory = Object.fromEntries((await c.items()).map((i) => [i.factory, [i.warehouse, i.qty, i.name]]));
  assert.deepEqual(byFactory, { [c.hq.id]: ['01', 10, '本社的虚构物料'], [c.f1.id]: ['01', 70, '一厂的虚构物料'] });
  const out = await c.scan(await c.device('PDA-F1-01', 'F1-01'), 'X-1', 5, 'out');
  assert.deepEqual([out.body.status, out.body.warehouseCode], ['synced', '01']);
  assert.deepEqual([hqErp.state.moves.size, f1Erp.state.moves.size, f1Erp.state.stock['X-1@01']], [0, 1, 65]);
  // Members see the stock of their factory only, even with the same codes.
  const memberId = (await h.call('member', '/me')).user.id;
  await h.call('owner', at + '/access/' + memberId, 'PUT', { factories: [c.hq.id] });
  assert.deepEqual((await c.items('member')).map((i) => i.qty), [10]);

  // An API that only reads: the connection works, and its scans wait for an import by hand.
  const readOnly = await stubErp(t, [{ code: 'R-1', name: '只读', qty: 1, wh: '01' }], { writes: false });
  await h.call('owner', at + '/connections/' + hqConn.id, 'PUT', { revision: hqConn.revision, config: readOnly.config });
  const manual = await c.scan(await c.device('PDA-HQ-01', 'HQ-01'), 'X-1', 1, 'in');
  assert.equal(manual.body.status, 'manual');
  assert.equal((await h.call('owner', at + '/scans/export')).ids.length, 1);

  // An ERP that cannot sign its notifications but can add a fixed header.
  const conn = (await h.call('owner', at)).connections.find((x) => x.id === hqConn.id);
  const { key } = await h.call('owner', at + '/connections/' + conn.id + '/webhook-key', 'POST', {});
  const payload = JSON.stringify({ items: [{ code: 'X-1', name: '本社的虚构物料', qty: 12, wh: '01' }] });
  assert.equal((await c.hook('erp?c=' + conn.id, null, payload, { headers: { 'X-Zhizhu-Key': 'x'.repeat(key.length) } })).status, 403);
  assert.equal((await c.hook('erp?c=' + conn.id, null, payload, { headers: { 'X-Zhizhu-Key': key } })).body.changed, 1);
});

test('扫码页的摄像头识别：ZXing 随插件附带、在页面文件大小限制内、许可文本在', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugins/erp/plugin.json', import.meta.url), 'utf8'));
  assert.ok(manifest.assets.includes('zxing.js'));
  const bundle = fs.readFileSync(new URL('../plugins/erp/public/zxing.js', import.meta.url));
  assert.ok(bundle.length < 2 * 1024 * 1024);
  assert.match(bundle.subarray(0, 200).toString(), /Apache-2\.0/);
  assert.match(fs.readFileSync(new URL('../plugins/erp/LICENSE-zxing.txt', import.meta.url), 'utf8'), /Apache License/);
  const scan = fs.readFileSync(new URL('../plugins/erp/public/scan.js', import.meta.url), 'utf8');
  assert.ok(scan.includes("import('/plugins/erp/zxing.js')") && scan.includes('BarcodeDetector') && scan.includes('isSecureContext'));
});

test('GS1 条码：拆出物料号、数量、批号、有效期；三种写法都认', async () => {
  const { parseGs1, gs1Scan, gs1Date } = await import('../plugins/erp/gs1.mjs');
  assert.deepEqual(parseGs1('(01)04912345678904(17)271231(10)LOT-7'), { '01': '04912345678904', 17: '271231', 10: 'LOT-7' });
  assert.deepEqual(parseGs1(']C10104912345678904171231001OLOT-7\u001d3012'), null);
  assert.deepEqual(parseGs1(']C101049123456789041712310010LOT-7\u001d3012'), { '01': '04912345678904', 17: '123100', 10: 'LOT-7', 30: '12' });
  // Scanners that cannot send the group separator send another character instead.
  assert.deepEqual(parseGs1('010491234567890410LOT-7^3012'), { '01': '04912345678904', 10: 'LOT-7', 30: '12' });
  assert.deepEqual(parseGs1('0104912345678904213X9'), { '01': '04912345678904', 21: '3X9' });
  assert.equal(parseGs1('4901234567894'), null);
  assert.equal(parseGs1('M-1001'), null);
  assert.deepEqual([gs1Date('271231'), gs1Date('280200'), gs1Date('271331')], ['2027-12-31', '2028-02-29', '']);
  const s = gs1Scan('(01)04912345678904(30)24(10)B-1(17)270600');
  assert.deepEqual([s.keys, s.qty, s.lot, s.expiry], [['04912345678904', '4912345678904'], 24, 'B-1', '2027-06-30']);
});

test('GS1 条码扫进 ERP：按 JAN 找物料，标签上的数量乘以张数，批号和有效期写进 ERP 和导出文件', async (t) => {
  const c = await company(t);
  const { h, at } = c;
  const erp = await stubErp(t, [{ code: 'M-1', name: '虚构的箱装物料', qty: 100, wh: 'W-MAIN' }]);
  erp.config.push.body = '{"code":"{{code}}","wh":"{{warehouse}}","qty":{{qtySigned}},"lot":"{{lot}}","expiry":"{{expiry}}"}';
  await h.call('owner', at + '/connections', 'POST', { name: '虚构 ERP', adapter: 'rest', config: erp.config });
  await h.call('owner', at + '/sync', 'POST', {});
  await h.call('owner', at + '/barcodes', 'POST', { barcode: '4912345678904', code: 'M-1' });
  const token = await c.device('PDA-GS1', 'W-MAIN');
  const looked = (await c.hook('lookup', token, { barcode: '(01)04912345678904(30)24(10)B-1(17)270600' })).body;
  assert.deepEqual([looked.code, looked.gs1.qty, looked.gs1.lot, looked.gs1.expiry], ['M-1', 24, 'B-1', '2027-06-30']);
  // Two labels of 24, scanned raw with the group separator after the lot.
  const scan = await c.hook('scan', token, { clientId: 'client-gs1-0001', barcode: ']C10104912345678904' + '17270600' + '10B-1\u001d' + '3024', qty: 2, direction: 'in' });
  assert.deepEqual([scan.body.status, scan.body.code, scan.body.qty, scan.body.lot, scan.body.expiry], ['synced', 'M-1', 48, 'B-1', '2027-06-30']);
  const move = [...erp.state.moves.values()][0];
  assert.deepEqual([move.qty, move.lot, move.expiry], [48, 'B-1', '2027-06-30']);
  assert.equal(erp.state.stock['M-1@W-MAIN'], 148);
  // An unmapped GS1 label waits, and is sent once its JAN is mapped.
  const waiting = await c.hook('scan', token, { clientId: 'client-gs1-0002', barcode: '(01)04900000000003(10)C-2', qty: 1, direction: 'in' });
  assert.equal(waiting.body.status, 'unmapped');
  await h.call('owner', at + '/barcodes', 'POST', { barcode: '4900000000003', code: 'M-1' });
  await h.call('owner', at + '/sync', 'POST', {});
  const sent = (await h.call('owner', at + '/scans')).scans.find((x) => x.id === waiting.body.id);
  assert.deepEqual([sent.status, sent.lot], ['synced', 'C-2']);
});

test('一个 ERP 管两个仓库时，调拨作为一张调拨单写进 ERP；ERP 没有调拨单接口时分两笔', async (t) => {
  const c = await company(t);
  const { h, at } = c;
  await h.call('owner', at + '/connections', 'POST', { name: '演示 ERP', adapter: 'demo', config: {} });
  await h.call('owner', at + '/sync', 'POST', {});
  const tool = (who, name, args) => h.call(who, h.base + '/plugins/erp/tools/' + name, 'POST', { arguments: args });
  const asked = await tool('owner', 'erp_transfer', { code: 'M-1001', quantity: 20, from: 'W-MAIN', to: 'W-F1' });
  await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {});
  await h.call('owner', at + '/sync', 'POST', {});
  const moves = (await h.call('owner', at + '/scans')).scans.filter((s) => s.source === 'transfer');
  assert.deepEqual(moves.map((s) => s.status), ['synced', 'synced']);
  assert.equal(new Set(moves.map((s) => s.erpRef)).size, 1);
  assert.match(moves[0].erpRef, /^DEMO-T/);
  assert.deepEqual([await c.qty('M-1001', 'W-MAIN'), await c.qty('M-1001', 'W-F1')], [400, 20]);

  // A REST ERP with a transfer-order API gets one document, keyed by the approval.
  const erp = await stubErp(t, [{ code: 'X-1', name: '虚构', qty: 50, wh: 'W-MAIN' }, { code: 'X-1', name: '虚构', qty: 0, wh: 'W-F1' }]);
  const conn = (await h.call('owner', at)).connections[0];
  await h.call('owner', at + '/connections/' + conn.id, 'DELETE');
  erp.config.transfer = { path: '/moves', body: '{"code":"{{code}}","wh":"{{from}}","qty":-{{qty}},"to":"{{to}}"}', refPath: 'id' };
  await h.call('owner', at + '/connections', 'POST', { name: '虚构 ERP', adapter: 'rest', config: erp.config });
  await h.call('owner', at + '/sync', 'POST', {});
  const again = await tool('owner', 'erp_transfer', { code: 'X-1', quantity: 5, from: 'W-MAIN', to: 'W-F1' });
  await h.call('owner', h.base + '/approvals/' + again.approval.id + '/approve', 'POST', {});
  await h.call('owner', at + '/sync', 'POST', {});
  assert.equal(erp.state.moves.size, 1);
  assert.deepEqual([...erp.state.moves.keys()], ['transfer:' + again.approval.id]);
  const sent = (await h.call('owner', at + '/scans')).scans.filter((s) => s.source === 'transfer' && s.code === 'X-1');
  assert.deepEqual(sent.map((s) => [s.status, s.erpRef]), [['synced', 'R1'], ['synced', 'R1']]);
});

// A stand-in for an ERPNext site: the parts of its REST API the adapter uses, answering the way Frappe does
// ({ data: [...] }, token authentication, 417 with _server_messages for a refused document).
async function stubErpNext(t, { empty = false } = {}) {
  const state = { mode: 'ok', entries: [], posts: 0, items: new Map(empty ? [] : [['FA-001', { item_name: '虚构轴承', stock_uom: 'Nos' }], ['FA-002', { item_name: '虚构电机', stock_uom: 'Nos' }]]), bins: new Map(empty ? [] : [['FA-001|Stores - ZZ', 120], ['FA-002|Stores - ZZ', 8], ['FA-001|Finished Goods - ZZ', 0]]) };
  const match = (row, filters) => filters.every(([field, op, value]) => (op === 'in' ? value.includes(row[field]) : op === '=' ? row[field] === value : op === '!=' ? row[field] !== value : false));
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const send = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (state.mode === 'down') return send(503, {});
    if (req.headers.authorization !== 'token fictional-key:fictional-secret') return send(401, { exc_type: 'AuthenticationError' });
    const path_ = decodeURIComponent(url.pathname), q = (name, fallback) => (url.searchParams.has(name) ? JSON.parse(url.searchParams.get(name)) : fallback);
    const list = (rows) => {
      const start = Number(url.searchParams.get('limit_start') || 0), size = Number(url.searchParams.get('limit_page_length') || 20), fields = q('fields', ['name']);
      return send(200, { data: rows.filter((row) => match(row, q('filters', []))).slice(start, start + size).map((row) => Object.fromEntries(fields.map((f) => [f, row[f]]))) });
    };
    if (path_ === '/api/method/frappe.auth.get_logged_user') return send(200, { message: 'zhizhu-api@example.test' });
    if (path_ === '/api/resource/Bin') return list([...state.bins].map(([key, qty]) => ({ name: key, item_code: key.split('|')[0], warehouse: key.split('|')[1], actual_qty: qty, stock_uom: 'Nos', modified: '2026-12-09 10:00:00.000000' })));
    if (path_ === '/api/resource/Item' && req.method === 'GET') return list([...state.items].map(([name, item]) => ({ name, ...item })));
    if (path_ === '/api/resource/Stock Entry' && req.method === 'GET') return list(state.entries);
    if (path_ === '/api/resource/Warehouse') return list([{ name: 'All Warehouses - ZZ', is_group: 1 }, { name: 'Finished Goods - ZZ', is_group: 0 }, { name: 'Stores - ZZ', is_group: 0 }, { name: 'Work In Progress - ZZ', is_group: 0 }]);
    if (path_ === '/api/resource/Item Group') return list([{ name: 'All Item Groups', is_group: 1 }, { name: 'Products', is_group: 0 }, { name: 'Raw Material', is_group: 0 }]);
    if (path_ === '/api/resource/UOM') return list([{ name: 'Nos' }, { name: 'Unit' }, { name: 'Kg' }]);
    if (path_ === '/api/resource/Item' && req.method === 'POST') {
      const doc = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (state.items.has(doc.item_code)) return send(409, { exc_type: 'DuplicateEntryError' });
      state.items.set(doc.item_code, { item_name: doc.item_name, stock_uom: doc.stock_uom, item_group: doc.item_group, valuation_rate: doc.valuation_rate });
      return send(200, { data: { name: doc.item_code } });
    }
    if (path_ === '/api/resource/Stock Entry' && req.method === 'POST') {
      state.posts++;
      const doc = JSON.parse(Buffer.concat(chunks).toString('utf8')), line = doc.items[0];
      const refuse = (message) => send(417, { exc_type: 'ValidationError', _server_messages: JSON.stringify([JSON.stringify({ message: '<b>' + message + '</b>', indicator: 'red' })]) });
      // Every line is checked before any is booked, as a document is in ERPNext.
      for (const one of doc.items) {
        if (!state.items.has(one.item_code)) return refuse('Item ' + one.item_code + ' not found');
        if (!(one.qty > 0)) return refuse('Row #1: Quantity for Item ' + one.item_code + ' cannot be zero.');
        const wrong = { 'Material Receipt': !one.t_warehouse || !!one.s_warehouse, 'Material Issue': !one.s_warehouse || !!one.t_warehouse, 'Material Transfer': !one.s_warehouse || !one.t_warehouse }[doc.stock_entry_type];
        if (wrong !== false) return refuse('Warehouse is mandatory');
        if (one.s_warehouse && (state.bins.get(one.item_code + '|' + one.s_warehouse) ?? 0) < one.qty) return refuse(one.qty + ' units of ' + one.item_code + ' needed in ' + one.s_warehouse + ' to complete this transaction.');
      }
      for (const one of doc.items) {
        const from = one.s_warehouse && one.item_code + '|' + one.s_warehouse, to = one.t_warehouse && one.item_code + '|' + one.t_warehouse;
        if (from) state.bins.set(from, state.bins.get(from) - one.qty);
        if (to) state.bins.set(to, (state.bins.get(to) ?? 0) + one.qty);
      }
      const entry = { name: 'MAT-STE-2026-' + String(state.entries.length + 1).padStart(5, '0'), docstatus: doc.docstatus, remarks: doc.remarks, type: doc.stock_entry_type, line, lines: doc.items.length };
      state.entries.push(entry);
      // "lost": the entry is booked, but the answer never reaches 知筑.
      if (state.mode === 'lost') { state.mode = 'ok'; return res.destroy(); }
      return send(200, { data: { name: entry.name } });
    }
    send(404, { exc_type: 'DoesNotExistError' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { state, base: 'http://127.0.0.1:' + server.address().port };
}

test('ERPNext：读库存表和物料名，入库出库写成已提交的物料移动，答复丢失后不重复记账，调拨是一张单', async (t) => {
  const erp = await stubErpNext(t), { state } = erp;
  const c = await company(t);
  const { h, at } = c;
  // 知筑's warehouses carry ERPNext's full warehouse names as their ERP codes.
  await h.call('owner', at + '/sites', 'POST', { kind: 'warehouse', code: 'W-ST', name: '原料仓', parent: c.hq.id, erpCode: 'Stores - ZZ' });
  await h.call('owner', at + '/sites', 'POST', { kind: 'warehouse', code: 'W-FG', name: '成品仓', parent: c.hq.id, erpCode: 'Finished Goods - ZZ' });

  const make = (body, status) => h.call('owner', at + '/connections', 'POST', { name: 'ERPNext 试用站点', adapter: 'erpnext', ...body }, status);
  assert.match((await make({ config: { baseUrl: 'ftp://x' } }, 400)).error, /http/);
  const conn = await make({ config: { baseUrl: erp.base + '/app/home', company: '虚构机械' }, secret: { clientId: 'fictional-key', clientSecret: 'wrong' } });
  // Only the site's origin is kept; the secret is never shown.
  assert.deepEqual(conn.config, { baseUrl: erp.base, company: '虚构机械' });
  assert.deepEqual(conn.secretsSet.sort(), ['clientId', 'clientSecret']);
  const test_ = () => h.call('owner', at + '/connections/' + conn.id + '/test', 'POST', {});
  assert.match(JSON.stringify(await test_()), /拒绝了认证或权限/);
  await h.call('owner', at + '/connections/' + conn.id, 'PUT', { revision: conn.revision, secret: { clientSecret: 'fictional-secret' } });
  assert.ok(!JSON.stringify(await h.call('owner', at)).includes('fictional-secret'));
  assert.match((await test_()).message, /zhizhu-api@example\.test.*读到 3 条库存/);

  await h.call('owner', at + '/sync', 'POST', {});
  const items = await c.items();
  assert.deepEqual(items.map((i) => [i.code, i.name, i.unit, i.qty]).sort(), [['FA-001', '虚构轴承', 'Nos', 0], ['FA-001', '虚构轴承', 'Nos', 120], ['FA-002', '虚构电机', 'Nos', 8]]);
  assert.equal(await c.qty('FA-001', 'Stores - ZZ'), 120);

  // Receipt and issue: one submitted Stock Entry each, marked with the scan's id; the stock shown is ERPNext's.
  const token = await c.device('PDA-N', 'W-ST');
  const got = await c.scan(token, 'FA-001', 30, 'in');
  assert.deepEqual([got.body.status, got.body.erpRef], ['synced', 'MAT-STE-2026-00001']);
  assert.deepEqual([state.entries[0].type, state.entries[0].docstatus, state.entries[0].remarks, state.entries[0].line.t_warehouse, state.entries[0].line.s_warehouse], ['Material Receipt', 1, 'zhizhu:' + got.body.id, 'Stores - ZZ', undefined]);
  assert.equal(await c.qty('FA-001', 'Stores - ZZ'), 150);
  const out = await c.scan(token, 'FA-002', 3, 'out');
  assert.deepEqual([out.body.status, state.entries[1].type, state.entries[1].line.s_warehouse], ['synced', 'Material Issue', 'Stores - ZZ']);
  assert.equal(await c.qty('FA-002', 'Stores - ZZ'), 5);

  // ERPNext refuses (not enough stock): failed with ERPNext's own words, no retry.
  const refused = await c.scan(token, 'FA-002', 99, 'out');
  assert.equal(refused.body.status, 'failed');
  assert.match(refused.body.lastError, /417.*99 units of FA-002 needed/);
  assert.ok(!refused.body.lastError.includes('<b>'));

  // The site is down: the scan waits and is sent when it is back.
  state.mode = 'down';
  const held = await c.scan(token, 'FA-001', 5, 'out');
  assert.deepEqual([held.body.status, held.body.attempts], ['pending', 1]);
  assert.match(held.body.lastError, /503/);
  state.mode = 'ok';
  await h.call('owner', at + '/sync', 'POST', {});
  assert.equal((await h.call('owner', at + '/scans')).scans.find((s) => s.id === held.body.id).status, 'synced');
  assert.equal(state.bins.get('FA-001|Stores - ZZ'), 145);

  // The entry is booked but the answer is lost: the retry finds the mark and does not book again.
  state.mode = 'lost';
  const lost = await c.scan(token, 'FA-001', 10, 'out');
  assert.equal(lost.body.status, 'pending');
  const posts = state.posts;
  await h.call('owner', at + '/scans/' + lost.body.id + '/retry', 'POST', {});
  const found = (await h.call('owner', at + '/scans')).scans.find((s) => s.id === lost.body.id);
  assert.deepEqual([found.status, found.erpRef, state.posts], ['synced', state.entries.at(-1).name, posts]);
  assert.equal(state.bins.get('FA-001|Stores - ZZ'), 135);

  // An approved transfer between two warehouses of this ERPNext is one Material Transfer.
  const tool = (name, args) => h.call('owner', h.base + '/plugins/erp/tools/' + name, 'POST', { arguments: args });
  const asked = await tool('erp_transfer', { code: 'FA-001', quantity: 20, from: 'W-ST', to: 'W-FG' });
  await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {});
  await h.call('owner', at + '/sync', 'POST', {});
  const moved = state.entries.at(-1);
  assert.deepEqual([moved.type, moved.remarks, moved.line.s_warehouse, moved.line.t_warehouse, moved.line.qty], ['Material Transfer', 'zhizhu:transfer:' + asked.approval.id, 'Stores - ZZ', 'Finished Goods - ZZ', 20]);
  const halves = (await h.call('owner', at + '/scans')).scans.filter((s) => s.source === 'transfer');
  assert.deepEqual(halves.map((s) => [s.status, s.erpRef]), [['synced', moved.name], ['synced', moved.name]]);
  assert.deepEqual([await c.qty('FA-001', 'Stores - ZZ'), await c.qty('FA-001', 'Finished Goods - ZZ')], [115, 20]);

  // A live figure for the assistant comes straight from ERPNext.
  const live = (await tool('erp_stock', { keyword: 'FA-002', live: true })).result;
  assert.deepEqual([live.items[0].qty, live.items[0].live], [5, true]);
});

test('ERPNext 试用站点：一键写入虚构物料和期初库存，重复执行不重复写，已有库存的站点拒绝', async (t) => {
  const erp = await stubErpNext(t, { empty: true }), { state } = erp;
  const c = await company(t);
  const { h, at } = c;
  const secret = { clientId: 'fictional-key', clientSecret: 'fictional-secret' };
  const conn = await h.call('owner', at + '/connections', 'POST', { name: 'ERPNext 试用站点', adapter: 'erpnext', config: { baseUrl: erp.base }, secret });
  assert.match((await h.call('owner', at + '/connections/' + conn.id + '/test', 'POST', {})).message, /读到 0 条库存.*先在 ERPNext 里入一笔库/);
  await h.call('member', at + '/connections/' + conn.id + '/trial-data', 'POST', {}, 403);

  const first = await h.call('owner', at + '/connections/' + conn.id + '/trial-data', 'POST', {});
  assert.deepEqual([first.created, first.items, first.warehouses, first.ref, first.repeated], [7, 7, ['Stores - ZZ', 'Finished Goods - ZZ'], 'MAT-STE-2026-00001', false]);
  assert.deepEqual([state.items.size, state.items.get('ZZT-1001').item_group, state.items.get('ZZT-1001').stock_uom], [7, 'Raw Material', 'Nos']);
  assert.deepEqual([state.entries.length, state.entries[0].type, state.entries[0].remarks, state.entries[0].docstatus], [1, 'Material Receipt', 'zhizhu:trial-opening', 1]);
  assert.deepEqual([state.bins.get('ZZT-1001|Stores - ZZ'), state.bins.get('ZZT-1002|Finished Goods - ZZ'), state.bins.get('ZZT-2001|Finished Goods - ZZ')], [400, 2, 3]);
  // The stock is read back at once.
  assert.equal(await c.qty('ZZT-1003', 'Stores - ZZ'), 40);

  const again = await h.call('owner', at + '/connections/' + conn.id + '/trial-data', 'POST', {});
  assert.deepEqual([again.created, again.repeated, state.entries.length, state.bins.get('ZZT-1001|Stores - ZZ')], [0, true, 1, 400]);

  // A site that already holds stock and never got the trial data is left alone.
  const working = await stubErpNext(t);
  await h.call('owner', at + '/connections/' + conn.id, 'DELETE');
  const real = await h.call('owner', at + '/connections', 'POST', { name: '在用的 ERPNext', adapter: 'erpnext', config: { baseUrl: working.base }, secret });
  assert.match((await h.call('owner', at + '/connections/' + real.id + '/trial-data', 'POST', {}, 409)).error, /已经有库存/);
  assert.deepEqual([working.state.items.size, working.state.entries.length], [2, 0]);
  // Other ways of connecting have no such action.
  await h.call('owner', at + '/connections/' + real.id, 'DELETE');
  const demo = await h.call('owner', at + '/connections', 'POST', { name: '演示 ERP', adapter: 'demo', config: {} });
  await h.call('owner', at + '/connections/' + demo.id + '/trial-data', 'POST', {}, 404);
});

// A stand-in for a Dolibarr site, answering the way Dolibarr 24 does: ids beside refs, the stock of a product keyed
// by warehouse id, 404 for an empty list, and 503 for a movement it refuses. With DOLIBARR_TEST_URL and
// DOLIBARR_TEST_KEY the same tests run against a real site holding the sample stock of deploy/dolibarr: requests go
// through this server, which only plays the outages.
async function doliSite(t) {
  const real = process.env.DOLIBARR_TEST_URL || '', key = real ? process.env.DOLIBARR_TEST_KEY : 'fictional-key';
  const state = { mode: 'ok', posts: 0, refuseIn: 0 };
  const houses = [{ id: '1', ref: 'HQ-01' }, { id: '2', ref: 'F1-01' }], moves = [];
  const products = [['1', 'DB-1001', '深溝玉軸受 6204', '100', 400, 60], ['2', 'DB-1002', 'サーボモーター 750W', '5', 12, 2], ['3', 'DB-1003', 'リニアガイド HG20 600mm', '20', 40, 0]].map(([id, ref, label, seuil_stock_alerte, a, b]) => ({ id, ref, label, seuil_stock_alerte, stock: { 1: a, ...(b ? { 2: b } : {}) } }));
  const view = (p) => ({ id: p.id, ref: p.ref, label: p.label, seuil_stock_alerte: p.seuil_stock_alerte, stock_warehouse: Object.fromEntries(Object.entries(p.stock).map(([id, qty]) => [id, { real: String(qty), id }])) });
  const answer = (req, url, body) => {
    const bad = (code, message) => [code, { error: { code, message } }];
    if (req.headers.dolapikey !== key) return bad(401, 'Unauthorized: Error user not valid (not found with api key or bad status or bad validity dates) (conf->entity=1)');
    const at = url.pathname.replace('/api/index.php/', ''), page = Number(url.searchParams.get('page') || 0), limit = Number(url.searchParams.get('limit') || 100);
    const list = (rows) => [200, rows.slice(page * limit, (page + 1) * limit)];
    if (at === 'warehouses') return list(houses);
    if (at === 'products') return list(products.map(view));
    if (at.startsWith('products/ref/')) { const p = products.find((x) => x.ref === decodeURIComponent(at.slice(13))); return p ? [200, view(p)] : bad(404, 'Not Found: Product not found'); }
    if (at === 'stockmovements' && req.method === 'GET') {
      const [, code, product] = /^\(t\.inventorycode:=:'([^']+)'\) and \(t\.fk_product:=:(\d+)\)$/.exec(url.searchParams.get('sqlfilters'));
      return list(moves.filter((m) => m.code === code && m.product_id === Number(product)).map((m) => ({ id: m.id, warehouse_id: String(m.warehouse_id), qty: String(m.qty) })));
    }
    if (at === 'stockmovements' && req.method === 'POST') {
      const p = products.find((x) => x.id === String(body.product_id)), have = p.stock[body.warehouse_id] || 0;
      if (have + body.qty < 0) return bad(503, 'Service Unavailable: Error when create stock movement : ソース倉庫からの十分な在庫がなく、設定で負の在庫が許可されていない。 : ' + p.ref);
      p.stock[body.warehouse_id] = have + body.qty;
      moves.push({ id: String(moves.length + 12), code: body.movementcode, ...body });
      return [200, moves.length + 11];
    }
    return bad(404, 'Not Found');
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks), send = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(typeof value === 'string' ? value : JSON.stringify(value)); };
    if (state.mode === 'elsewhere') return send(404, '<html><style>h1 { color: red }</style><h1>Not Found</h1></html>');
    if (state.mode === 'no-api') return send(200, '<html>Module API is not enabled</html>');
    if (state.mode === 'down') return send(503, '<html><body><h1>Service Unavailable</h1></body></html>');
    const post = req.method === 'POST', body = post ? JSON.parse(raw.toString('utf8')) : null;
    if (post) state.posts++;
    if (post && body.qty > 0 && body.type === 0 && state.refuseIn-- > 0) return send(503, { error: { code: 503, message: 'Service Unavailable: Error when create stock movement : ' + state.words } });
    let out;
    if (real) {
      const r = await fetch(real + req.url, { method: req.method, body: post ? raw : undefined, headers: { DOLAPIKEY: req.headers.dolapikey, Accept: 'application/json', ...(post ? { 'Content-Type': 'application/json' } : {}) } });
      out = [r.status, await r.text()];
    } else out = answer(req, url, body);
    // "lost": the movement is booked, but the answer never reaches 知筑.
    if (state.mode === 'lost' && post) { state.mode = 'ok'; return res.destroy(); }
    send(...out);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  // The stock as the site itself tells it, past the connector.
  const stock = async (ref) => Object.fromEntries(Object.entries((await (await fetch(base + '/api/index.php/products/ref/' + ref + '?includestockdata=1', { headers: { DOLAPIKEY: key } })).json()).stock_warehouse).map(([id, line]) => [id, Number(line.real)]));
  return { state, base, key, stock };
}

test('Dolibarr：按仓库读库存和预警线，入库出库各记一笔，答复丢失不重复记账，库存不足不反复重试，调拨出入成对', async (t) => {
  const erp = await doliSite(t), { state, stock } = erp;
  const c = await company(t);
  const { h, at } = c;
  await h.call('owner', at + '/sites', 'POST', { kind: 'warehouse', code: 'D-HQ', name: '本社倉庫', parent: c.hq.id, erpCode: 'HQ-01' });
  await h.call('owner', at + '/sites', 'POST', { kind: 'warehouse', code: 'D-F1', name: '第一工場倉庫', parent: c.hq.id, erpCode: 'F1-01' });
  const make = (body, status) => h.call('owner', at + '/connections', 'POST', { name: 'Dolibarr', adapter: 'dolibarr', ...body }, status);
  assert.match((await make({ config: { baseUrl: 'ftp://x' } }, 400)).error, /http/);
  assert.match((await make({ config: { baseUrl: 'https://a:b@x.example' } }, 400)).error, /不含账号密码/);
  const conn = await make({ config: { baseUrl: erp.base + '/api/index.php/explorer?x=1', other: 1 }, secret: { token: 'wrong' } });
  // An address copied from a page is cut back to the site; the key is never shown.
  assert.deepEqual([conn.config, conn.secretsSet], [{ baseUrl: erp.base }, ['token']]);
  const test_ = () => h.call('owner', at + '/connections/' + conn.id + '/test', 'POST', {});
  assert.match(JSON.stringify(await test_()), /拒绝了认证或权限（HTTP 401）/);
  await h.call('owner', at + '/connections/' + conn.id, 'PUT', { revision: conn.revision, secret: { token: erp.key } });
  assert(!JSON.stringify(await h.call('owner', at)).includes(erp.key));
  const said = await test_();
  assert.match(said.message, /2 个仓库（HQ-01、F1-01）.*读到 \d+ 条库存/);
  // What it found comes beside the sentence, so a Japanese page words it in Japanese.
  assert.deepEqual([said.facts.system, said.facts.warehouses, said.facts.count > 4, /^DB-1001 /.test(said.facts.example)], ['Dolibarr', ['HQ-01', 'F1-01'], true, true]);

  // One line per warehouse; the product's alert level sits on the line that holds most, less what the others hold.
  await h.call('owner', at + '/sync', 'POST', {});
  const line = async (code, house) => (await c.items()).find((i) => i.code === code && i.warehouse === house);
  const a = await stock('DB-1001'), b = await stock('DB-1002');
  assert.deepEqual([await c.qty('DB-1001', 'HQ-01'), await c.qty('DB-1001', 'F1-01'), await c.qty('DB-1002', 'HQ-01')], [a[1], a[2], b[1]]);
  assert.match((await line('DB-1002', 'HQ-01')).name, /750W/);
  const tool = (name, args) => h.call('owner', h.base + '/plugins/erp/tools/' + name, 'POST', { arguments: args });
  const seen = (await tool('erp_stock', { keyword: 'DB-1002' })).result.items;
  // Said as Dolibarr means it: one level for the item, all warehouses together, never as one warehouse's own.
  assert.deepEqual(seen.map((i) => [i.warehouse, i.safety ?? null, i.safetyAllWarehouses, i.short]).sort(), [['F1-01', null, 5, 0], ['HQ-01', null, 5, 0]]);

  // Receipt and issue: one movement each; the stock shown is Dolibarr's.
  const token = await c.device('PDA-D', 'D-HQ');
  const got = await c.scan(token, 'DB-1001', 30, 'in');
  assert.equal(got.body.status, 'synced');
  assert.match(got.body.erpRef, /^\d+$/);
  const out = await c.scan(token, 'DB-1002', 3, 'out');
  assert.equal(out.body.status, 'synced');
  assert.deepEqual([(await stock('DB-1001'))[1], (await stock('DB-1002'))[1]], [a[1] + 30, b[1] - 3]);
  assert.deepEqual([await c.qty('DB-1001', 'HQ-01'), await c.qty('DB-1002', 'HQ-01')], [a[1] + 30, b[1] - 3]);

  // Dolibarr refuses with 503: shown in its own words and not sent again.
  const refused = await c.scan(token, 'DB-1002', 999, 'out');
  assert.equal(refused.body.status, 'failed');
  assert.match(refused.body.lastError, /^Dolibarr 拒绝了这笔出入库：.*DB-1002/);

  // The site is down (503 as well, but no refusal): the scan waits and is sent when it is back.
  state.mode = 'down';
  const held = await c.scan(token, 'DB-1001', 5, 'out');
  assert.deepEqual([held.body.status, held.body.attempts], ['pending', 1]);
  assert.match(held.body.lastError, /暂时不可用（HTTP 503）/);
  state.mode = 'ok';
  await h.call('owner', at + '/sync', 'POST', {});
  assert.equal((await stock('DB-1001'))[1], a[1] + 25);

  // Booked but the answer is lost: the retry finds the mark and does not book again.
  state.mode = 'lost';
  const lost = await c.scan(token, 'DB-1001', 10, 'out');
  assert.equal(lost.body.status, 'pending');
  const posts = state.posts;
  await h.call('owner', at + '/scans/' + lost.body.id + '/retry', 'POST', {});
  assert.deepEqual([(await h.call('owner', at + '/scans')).scans.find((s) => s.id === lost.body.id).status, state.posts, (await stock('DB-1001'))[1]], ['synced', posts, a[1] + 15]);

  // An approved transfer: one line out, one line in, both scans carry the same movement.
  const transfer = async (code, quantity) => {
    const asked = await tool('erp_transfer', { code, quantity, from: 'D-HQ', to: 'D-F1' });
    await h.call('owner', h.base + '/approvals/' + asked.approval.id + '/approve', 'POST', {});
    await h.call('owner', at + '/sync', 'POST', {});
    return async () => (await h.call('owner', at + '/scans')).scans.filter((s) => s.source === 'transfer' && s.code === code);
  };
  const both = await (await transfer('DB-1001', 20))();
  assert.deepEqual([both.length, ...both.map((s) => s.status), both[0].erpRef === both[1].erpRef], [2, 'synced', 'synced', true]);
  assert.deepEqual(await stock('DB-1001'), { 1: a[1] - 5, 2: a[2] + 20 });
  // The ERP's own warehouse codes will do (the assistant reads the stock by them), and so will the names; a code that
  // two warehouses share is refused with both named, not guessed.
  const named = async (from, to) => (await h.call('owner', h.base + '/approvals/' + (await tool('erp_transfer', { code: 'DB-1001', quantity: 1, from, to })).approval.id + '/approve', 'POST', {}));
  const before = await stock('DB-1001');
  await named('HQ-01', 'f1-01'); await named('第一工場倉庫', '本社倉庫');
  await h.call('owner', at + '/sync', 'POST', {});
  assert.deepEqual([await stock('DB-1001'), (await h.call('owner', at + '/scans')).scans.filter((s) => s.source === 'transfer' && s.qty === 1).map((s) => s.status)], [before, ['synced', 'synced', 'synced', 'synced']]);
  const other = (await h.call('owner', at + '/sites', 'POST', { kind: 'factory', code: 'F9', name: '第九工場' })).factories.find((f) => f.code === 'F9');
  await h.call('owner', at + '/sites', 'POST', { kind: 'warehouse', code: 'D-X', name: '別倉庫', parent: other.id, erpCode: 'HQ-01' });
  assert.match(JSON.stringify(await named('HQ-01', 'D-F1')), /不止一个仓库叫“HQ-01”，请用知筑里的仓库编码：(D-HQ、D-X|D-X、D-HQ)/);
  // More than there is: refused at the first half, so nothing arrives in the other warehouse.
  const g = await stock('DB-1003');
  assert.deepEqual((await (await transfer('DB-1003', 9999))()).map((s) => s.status), ['failed', 'failed']);
  assert.deepEqual(await stock('DB-1003'), g);

  // A live figure for the assistant comes straight from Dolibarr.
  const live = (await tool('erp_stock', { keyword: 'DB-1003', live: true })).result;
  assert.deepEqual([live.items[0].qty, live.items[0].live], [g[1], true]);
  // In each of its warehouses, when it lies in several.
  const now = await stock('DB-1001'), each = (await tool('erp_stock', { keyword: 'DB-1001', live: true })).result;
  assert.deepEqual(each.items.map((i) => [i.warehouse, i.qty, i.live]).sort(), [['F1-01', now[2], true], ['HQ-01', now[1], true]]);
  assert.match(each.note, /safetyAllWarehouses 是这个物料全部仓库合计的安全库存/);

  // Below the level: told once, with all warehouses together against Dolibarr's own number.
  const m = await stock('DB-1002'), take = m[1] + m[2] - 3;
  assert.equal((await c.scan(token, 'DB-1002', take, 'out')).body.status, 'synced');
  await h.call('owner', at + '/sync', 'POST', {});
  const told = (await h.call('owner', h.base + '/notifications')).items.filter((n) => /低于安全库存/.test(n.title['zh-CN']) && /DB-1002/.test(n.body));
  assert.equal(told.length, 1);
  assert.match(told[0].body, /DB-1002 .*750W：3 \/ 5$/m);
  const low = (await tool('erp_stock', { keyword: 'DB-1002', lowOnly: true })).result;
  assert.deepEqual(low.belowSafety.items.map((i) => [i.code, i.safetyAllWarehouses, i.short]), [['DB-1002', 5, 2]]);
  await c.scan(token, 'DB-1002', take, 'in');
});

test('Dolibarr 的提醒线不分仓库：存得最多的仓库换了，旧的那个不留份额；低于提醒线时按合计说', async (t) => {
  const { ADAPTERS } = await import('../plugins/erp/adapters.mjs');
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  let held = { 1: { real: '30' }, 2: { real: '10' } }, level = '100';
  globalThis.fetch = async (url) => new Response(JSON.stringify(String(url).includes('/warehouses') ? [{ id: '1', ref: 'A' }, { id: '2', ref: 'B' }] : String(url).includes('page=0') ? [{ id: '9', ref: 'X-1', label: 'X', seuil_stock_alerte: level, stock_warehouse: held }] : []), { status: 200, headers: { 'content-type': 'application/json' } });
  const read = async () => (await ADAPTERS.dolibarr.pull({ config: { baseUrl: 'http://127.0.0.1:1' }, secret: { token: 'k' } }, '')).items.map((i) => [i.warehouse, i.qty, i.safety, i.itemSafety]);
  assert.deepEqual(await read(), [['A', 30, 90, 100], ['B', 10, 0, 100]]);
  held = { 1: { real: '5' }, 2: { real: '70' } };
  assert.deepEqual(await read(), [['A', 5, 0, 100], ['B', 70, 95, 100]]);
  level = null;
  assert.deepEqual(await read(), [['A', 5, 0, 0], ['B', 70, 0, 0]]);
});

test('Dolibarr 调拨只走了一半：连接断了就补上另一半，对方仓库拒收就把货退回来，再重试从头记', async (t) => {
  const { ADAPTERS } = await import('../plugins/erp/adapters.mjs');
  const erp = await doliSite(t), { state, stock } = erp;
  const conn = { config: { baseUrl: erp.base }, secret: { token: erp.key } }, move = (id) => ADAPTERS.dolibarr.transfer(conn, { id, code: 'DB-1001', qty: 7, from: 'HQ-01', to: 'F1-01' });
  const at = String(process.pid) + '-' + Math.random().toString(36).slice(2, 8), a = await stock('DB-1001');
  // The second half meets a busy database: tried again later, and only that half is booked then.
  Object.assign(state, { refuseIn: 1, words: 'Deadlock found when trying to get lock' });
  await assert.rejects(move('t-' + at), (e) => e.retry === true && /暂时不可用/.test(e.message));
  assert.deepEqual(await stock('DB-1001'), { 1: a[1] - 7, 2: a[2] });
  await move('t-' + at);
  assert.deepEqual(await stock('DB-1001'), { 1: a[1] - 7, 2: a[2] + 7 });
  const posts = state.posts;
  await move('t-' + at);
  assert.equal(state.posts, posts);
  // The other warehouse refuses for good: the goods are booked back; a retry after the cause is gone starts over.
  Object.assign(state, { refuseIn: 1, words: 'This warehouse <strong>is closed</strong>' });
  // (the booking back goes to the first warehouse and is not the one refused)
  await assert.rejects(move('u-' + at), (e) => e.retry === false && /拒绝了这笔出入库：This warehouse is closed$/.test(e.message));
  assert.deepEqual(await stock('DB-1001'), { 1: a[1] - 7, 2: a[2] + 7 });
  await move('u-' + at);
  assert.deepEqual(await stock('DB-1001'), { 1: a[1] - 14, 2: a[2] + 14 });
  // The address is wrong, or the API module is off: said plainly, not as a page of HTML, and not retried.
  for (const [mode, said] of [['elsewhere', /^在这个地址上找不到 Dolibarr 的接口/], ['no-api', /已启用“API\/Web 服务（REST）”模块/]]) {
    state.mode = mode;
    await assert.rejects(ADAPTERS.dolibarr.test(conn), (e) => e.retry === false && said.test(e.message) && !e.message.includes('<'));
  }
  state.mode = 'ok';
  // Unknown item or warehouse: said before anything is booked.
  await assert.rejects(ADAPTERS.dolibarr.transfer(conn, { id: 'x', code: 'DB-1001', qty: 1, from: 'HQ-01', to: 'NOPE' }), /没有这个仓库：NOPE/);
  await assert.rejects(ADAPTERS.dolibarr.push(conn, { id: 'x', code: 'NOPE', qty: 1, direction: 'in', warehouse: 'HQ-01' }), /没有这个物料：NOPE/);
});

test('演示 ERP 的物料名跟着语言走：日文公司看到日文品名和单位；原来的中文演示名改语言后一起换；别的值不认', async (t) => {
  const c = await company(t);
  const { h, at } = c;
  // An unknown language is not kept: the demo items stay as they were (Chinese).
  const conn = await h.call('owner', at + '/connections', 'POST', { name: 'デモ ERP', adapter: 'demo', config: { lang: 'xx', anything: 1 } });
  assert.deepEqual(conn.config, {});
  await h.call('owner', at + '/sync', 'POST', {});
  const named = async () => Object.fromEntries((await c.items()).map((i) => [i.code, [i.name, i.unit, i.qty]]));
  assert.deepEqual((await named())['M-1001'], ['演示钢管 Φ25', '根', 420]);
  // The company turns out to work in Japanese: the same items, the same stock, Japanese names and units.
  const saved = await h.call('owner', at + '/connections/' + conn.id, 'PUT', { revision: conn.revision, config: { lang: 'ja' } });
  assert.deepEqual(saved.config ?? (await h.call('owner', at)).connections.find((x) => x.id === conn.id).config, { lang: 'ja' });
  await h.call('owner', at + '/sync', 'POST', {});
  const ja = await named();
  assert.deepEqual([ja['M-1001'], ja['M-2002'], Object.keys(ja).length], [['デモ鋼管 Φ25', '本', 420], ['デモ梱包箱', '個', 300], 5]);
  assert(!Object.values(ja).some(([name]) => /演示/.test(name)));
  // Switching the demo ERP "off" and on keeps the language.
  await h.call('owner', at + '/connections/' + conn.id + '/demo-down', 'POST', { down: true });
  const back = await h.call('owner', at + '/connections/' + conn.id + '/demo-down', 'POST', { down: false });
  assert.equal(back.config.lang, 'ja');
  // The assistant's stock tool hands out the Japanese name as well.
  const tool = (await h.call('owner', h.base + '/plugins/erp/tools/erp_stock', 'POST', { arguments: { keyword: 'M-1001' } })).result;
  assert(JSON.stringify(tool).includes('デモ鋼管') && !JSON.stringify(tool).includes('演示'), JSON.stringify(tool).slice(0, 300));
  // Members cannot change a connection.
  await h.call('member', at + '/connections/' + conn.id, 'PUT', { revision: saved.revision ?? 0, config: { lang: 'en' } }, 403);
});
