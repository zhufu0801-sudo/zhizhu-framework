// 6 业务对象: B1 a small business ontology, G4 everything about one object in one place, D7 documents attached to
// objects, and A1 a catalogue of actions opened from one sentence with the form already filled in.
//
// B1  The objects people talk about — 物料, 订单, 客户, 供应商, 设备 — and where each lives: items and orders in the
//     stock plugin (by code / number), customers, suppliers and equipment in a data table the company names (a table
//     and its key field). The map is data, so a company that keeps customers in its ERP-synced table points there.
// G4  context(type, key): the object and what hangs on it, gathered by code instead of by the model step by step:
//     an order → its lines with available stock and incoming, the parts its BOM still lacks, the customer's record,
//     documents; an item → stock, open orders, recent movements, where it is used, documents. Every part is read as
//     the person asking (their permissions); a part they may not see is left out and said so.
// D7  documents attached to an object; the bundle lists only those the person may read, by name.
// A1  actions(text): "明天开始请假 3 天" → the leave form with the dates filled in. Rules only: names of forms,
//     options, dates and numbers in the sentence; nothing is saved until the person presses the form's own button.
import { fail, str, now } from '../core/values.mjs';

export const TYPES = Object.freeze({
  item: { 'zh-CN': '物料', ja: '品目', en: 'Item' },
  order: { 'zh-CN': '订单', ja: '注文', en: 'Order' },
  customer: { 'zh-CN': '客户', ja: '顧客', en: 'Customer' },
  supplier: { 'zh-CN': '供应商', ja: '仕入先', en: 'Supplier' },
  equipment: { 'zh-CN': '设备', ja: '設備', en: 'Equipment' },
});
const TABLE_TYPES = ['customer', 'supplier', 'equipment'];
const ORDER_NO = /\b(?:SO|PO)\d{8}-\d{3}\b/i;

// ---- A1: reading a sentence ----
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export function datesIn(text, today = new Date()) {
  const out = [];
  const plus = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return dayOf(d); };
  for (const m of String(text).matchAll(/(20\d{2})[-/年.](\d{1,2})[-/月.](\d{1,2})日?|(\d{1,2})月(\d{1,2})[日号]|(大后天|大後日|后天|明後日|あさって|明天|明日|あした|tomorrow|今天|今日|today)/gi)) {
    if (m[1]) out.push(m[1] + '-' + pad(m[2]) + '-' + pad(m[3]));
    else if (m[4]) out.push(today.getFullYear() + '-' + pad(m[4]) + '-' + pad(m[5]));
    else out.push(plus({ 大后天: 3, 大後日: 3, 后天: 2, 明後日: 2, あさって: 2, 明天: 1, 明日: 1, あした: 1, tomorrow: 1 }[m[6].toLowerCase()] ?? 0));
  }
  return out;
}
const core = (name) => String(name || '').replace(/（[^）]*）|\([^)]*\)/g, '').replace(/(登记表|登记|申请表|申请|记录表|记录|一览|台账|表|フォーム|申請|登録|記録|一覧)$/u, '').trim();
// Which form a sentence is about, and its fields filled from the sentence. Returns { score, fill, filled }.
export function fillForm(table, text, today = new Date()) {
  const t = String(text), name = core(table.name);
  if (!name || name.length < 2 || !t.includes(name)) return null;
  const fill = {}, filled = [];
  const dates = datesIn(t, today);
  const dateFields = table.fields.filter((f) => f.type === 'date');
  // Two dates and two date fields: from / to in order; one date: the first date field (start).
  dateFields.slice(0, dates.length).forEach((f, i) => { fill[f.id] = dates[i]; filled.push([f.name, dates[i]]); });
  const days = t.match(/(\d+(?:\.\d+)?)\s*(?:天|日間|日|days?)/i);
  if (days && dateFields.length === 1 && dates.length === 1) {
    const numberField = table.fields.find((f) => f.type === 'number' && /天数|日数|days/i.test(f.name));
    if (numberField) { fill[numberField.id] = Number(days[1]); filled.push([numberField.name, Number(days[1])]); }
  } else if (days && dateFields.length >= 2 && dates.length === 1) {
    const end = new Date(dates[0] + 'T00:00:00'); end.setDate(end.getDate() + Math.max(0, Math.ceil(Number(days[1])) - 1));
    fill[dateFields[1].id] = dayOf(end); filled.push([dateFields[1].name, dayOf(end)]);
  }
  for (const f of table.fields.filter((x) => x.type === 'select' || x.type === 'multi')) {
    const hit = (f.options || []).filter((o) => o && t.includes(o));
    if (hit.length) { fill[f.id] = f.type === 'multi' ? hit : hit[0]; filled.push([f.name, hit.join('、')]); }
  }
  const reason = table.fields.find((f) => f.type === 'text' && /事由|理由|原因|内容|备注|説明|備考|reason|note/i.test(f.name));
  if (reason) { fill[reason.id] = t.slice(0, 200); filled.push([reason.name, t.slice(0, 40)]); }
  return { score: name.length * 10 + filled.length, fill, filled };
}

export function createObjects(context) {
  const { db, get, all, run, audit } = context;
  db.exec(`CREATE TABLE IF NOT EXISTS object_sources(tenant TEXT NOT NULL,type TEXT NOT NULL,source TEXT NOT NULL,key_field TEXT NOT NULL,updated TEXT NOT NULL,updated_by TEXT NOT NULL DEFAULT '',PRIMARY KEY(tenant,type));
    CREATE TABLE IF NOT EXISTS object_docs(tenant TEXT NOT NULL,type TEXT NOT NULL,key TEXT NOT NULL,doc TEXT NOT NULL,assistant TEXT NOT NULL,at TEXT NOT NULL,actor TEXT NOT NULL,PRIMARY KEY(tenant,type,key,doc));`);
  const plugin = (t, name) => !!context.plugins?.enabled(t, name);
  // A part read as the asker. A refusal or an error becomes a note, never the whole answer failing.
  async function part(label, work, notes) {
    try { return await work(); } catch (error) {
      if (!Number.isInteger(error?.status)) throw error;
      notes.push(label + '：' + (error.status === 403 ? '没有权限查看' : String(error.message).slice(0, 80)));
      return null;
    }
  }
  const call = (t, u, name, method, path, body) => context.plugins.call(t, u, name, method, path, body);
  function sources(t) { return Object.fromEntries(all('SELECT type,source,key_field FROM object_sources WHERE tenant=?', t).map((r) => [r.type, { table: r.source, field: r.key_field }])); }
  async function setSource(t, u, b) {
    const type = TABLE_TYPES.includes(b.type) ? b.type : fail(400, '只有客户、供应商、设备可以指定数据表');
    if (!b.table) { run('DELETE FROM object_sources WHERE tenant=? AND type=?', t, type); audit(t, u.id, '取消业务对象来源：' + TYPES[type]['zh-CN']); return sources(t); }
    const table = await call(t, u, 'tables', 'GET', [str(String(b.table), 80)]);
    const field = table.fields.find((f) => f.id === b.field && ['text', 'select'].includes(f.type)) || fail(400, '请选择这张表里用来识别对象的文字字段');
    run('INSERT INTO object_sources VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,type) DO UPDATE SET source=excluded.source,key_field=excluded.key_field,updated=excluded.updated,updated_by=excluded.updated_by', t, type, table.id, field.id, now(), u.name || '');
    audit(t, u.id, '业务对象“' + TYPES[type]['zh-CN'] + '”来自数据表「' + table.name + '」的「' + field.name + '」');
    return sources(t);
  }
  // D7: documents attached to an object, those this person may read.
  function docsOf(t, u, type, key) {
    const role = context.member(t, u.id).role;
    return all('SELECT o.doc,o.assistant,o.at,d.name,d.version FROM object_docs o JOIN docs d ON d.id=o.doc AND d.tenant=o.tenant AND d.deleted=0 WHERE o.tenant=? AND o.type=? AND o.key=?', t, type, key)
      .filter((d) => { try { return context.allowed(t, d.assistant, { id: d.doc, version: d.version }, role, u.id); } catch { return false; } })
      .map((d) => ({ id: d.doc, assistant: d.assistant, name: d.name, attached: d.at }));
  }
  async function tableRecord(t, u, type, key, notes) {
    const src = sources(t)[type];
    if (!src) return null;
    return part(TYPES[type]['zh-CN'], async () => {
      const table = await call(t, u, 'tables', 'GET', [src.table]);
      const rows = await call(t, u, 'tables', 'GET', [src.table, 'rows'], undefined).catch(() => null);
      const found = (rows?.rows || []).find((r) => String(r.values?.[src.field] ?? '').trim() === key);
      if (!found) return { table: table.name, found: false };
      const values = Object.fromEntries(table.fields.filter((f) => !['file'].includes(f.type)).map((f) => [f.name, found.values?.[f.id] ?? null]));
      const history = await call(t, u, 'tables', 'GET', [src.table, 'rows', found.id, 'history']).then((h) => h.history.slice(0, 5).map((x) => ({ at: x.at, by: x.by, action: x.action, changes: x.changes.map((c) => c.name + '：' + JSON.stringify(c.before) + ' → ' + JSON.stringify(c.after)).slice(0, 5) }))).catch(() => []);
      return { table: table.name, no: found.no, values, history };
    }, notes);
  }
  async function contextOf(t, u, type, rawKey) {
    if (!TYPES[type]) fail(400, '对象类型只能是 物料、订单、客户、供应商、设备');
    const key = str(String(rawKey || '').trim(), 120);
    const notes = [], out = { type, typeName: TYPES[type], key, asOf: now() };
    const inventory = plugin(t, 'inventory');
    if (type === 'item') {
      if (!inventory) fail(409, '进销存没有启用，查不到物料');
      const stock = await call(t, u, 'inventory', 'GET');
      const p = stock.products.find((x) => x.code.toUpperCase() === key.toUpperCase()) || fail(404, '没有这个物料：' + key);
      const { id, revision, note, ...item } = p;
      out.item = item;
      out.recent = await part('出入库', async () => (await call(t, u, 'inventory', 'GET', ['movements'], undefined)).filter((m) => m.product?.code === p.code).slice(0, 8).map((m) => ({ day: m.day, kind: m.kind, qty: m.qty, reason: m.reason, ref: m.ref })), notes);
      out.openOrders = await part('订单', async () => (await call(t, u, 'inventory', 'GET', ['orders'])).filter((o) => o.state === 'open' && o.lines.some((l) => l.code === p.code)).map((o) => ({ no: o.no, kind: o.kind, party: o.party, qty: o.lines.filter((l) => l.code === p.code).reduce((s, l) => s + l.qty, 0) })), notes);
      out.usedIn = await part('BOM', async () => (await call(t, u, 'inventory', 'GET', ['boms'])).boms.filter((b) => b.state === 'active' && b.lines.some((l) => l.code === p.code)).map((b) => ({ product: b.product.code, name: b.product.name, version: b.version, qty: b.lines.find((l) => l.code === p.code).qty })), notes);
      out.ownBom = await part('BOM', async () => (await call(t, u, 'inventory', 'GET', ['boms'])).boms.find((b) => b.state === 'active' && b.product.code === p.code)?.lines.map((l) => ({ code: l.code, name: l.name, qty: l.qty, loss: l.loss })) || null, notes);
    } else if (type === 'order') {
      if (!inventory) fail(409, '进销存没有启用，查不到订单');
      const orders = await call(t, u, 'inventory', 'GET', ['orders']);
      const o = orders.find((x) => x.no.toUpperCase() === key.toUpperCase()) || fail(404, '没有这张订单：' + key);
      const stock = (await call(t, u, 'inventory', 'GET')).products;
      out.order = { no: o.no, kind: o.kind, state: o.state, day: o.day, party: o.party, note: o.note, ...(o.total !== undefined ? { total: o.total } : {}),
        lines: o.lines.map((l) => { const p = stock.find((x) => x.code === l.code) || {}; return { code: l.code, name: l.name, unit: l.unit, qty: l.qty, available: p.available ?? null, incoming: p.incoming ?? null }; }) };
      if (o.kind === 'sale' && o.state === 'open') out.shortage = await part('BOM', async () => { const r = await call(t, u, 'inventory', 'POST', ['bom', 'explode'], { order: o.id }); return { parts: r.parts.filter((x) => x.shortage > 0).map(({ code, name, unit, need, available, incoming, shortage, toBuy }) => ({ code, name, unit, need, available, incoming, shortage, toBuy })), definitions: r.definitions }; }, notes);
      const partyType = o.kind === 'sale' ? 'customer' : 'supplier';
      if (o.party) { out.party = { type: partyType, key: o.party, record: await tableRecord(t, u, partyType, o.party, notes) }; out.partyDocs = docsOf(t, u, partyType, o.party); }
      out.itemDocs = o.lines.flatMap((l) => docsOf(t, u, 'item', l.code).map((d) => ({ ...d, item: l.code })));
    } else {
      out.record = await tableRecord(t, u, type, key, notes);
      if (!sources(t)[type]) notes.push(TYPES[type]['zh-CN'] + '：企业还没有指定它在哪张数据表');
      if (inventory && type !== 'equipment') out.orders = await part('订单', async () => (await call(t, u, 'inventory', 'GET', ['orders'])).filter((o) => o.party === key && o.kind === (type === 'customer' ? 'sale' : 'purchase')).slice(0, 10).map((o) => ({ no: o.no, state: o.state, day: o.day, ...(o.total !== undefined ? { total: o.total } : {}) })), notes);
    }
    out.docs = docsOf(t, u, type, key);
    if (notes.length) out.notes = notes;
    return out;
  }
  async function attach(t, u, type, key, docId) {
    if (!TYPES[type]) fail(400, '对象类型只能是 物料、订单、客户、供应商、设备');
    const k = str(String(key || '').trim(), 120);
    const d = get('SELECT id,name,assistant FROM docs WHERE id=? AND tenant=? AND deleted=0', String(docId || ''), t) || fail(404, '资料不存在');
    run('INSERT INTO object_docs VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING', t, type, k, d.id, d.assistant, now(), u.id);
    audit(t, u.id, '把资料「' + d.name + '」挂到' + TYPES[type]['zh-CN'] + ' ' + k);
    return { attached: true };
  }
  function detach(t, u, type, key, docId) {
    if (!run('DELETE FROM object_docs WHERE tenant=? AND type=? AND key=? AND doc=?', t, type, String(key), String(docId)).changes) fail(404, '这份资料没有挂在这个对象上');
    audit(t, u.id, '从' + (TYPES[type]?.['zh-CN'] || '') + ' ' + key + ' 取下一份资料');
    return { detached: true };
  }

  // ---- A1 ----
  async function actions(t, u, text) {
    const q = str(String(text || ''), 300), out = [];
    const order = q.match(ORDER_NO);
    if (order) out.push({ kind: 'object', score: 100, title: { 'zh-CN': '查看订单 ' + order[0].toUpperCase(), ja: '注文 ' + order[0].toUpperCase() + ' を見る', en: 'Open order ' + order[0].toUpperCase() }, url: '/objects?type=order&key=' + encodeURIComponent(order[0].toUpperCase()) });
    let products = [];
    if (plugin(t, 'inventory')) products = (await call(t, u, 'inventory', 'GET').catch(() => ({ products: [] }))).products.filter((p) => p.active);
    const product = products.find((p) => q.toUpperCase().includes(p.code.toUpperCase())) || products.find((p) => { const n = core(p.name).split(/\s+/)[0]; return n.length >= 2 && q.includes(n); });
    const qty = q.match(/(\d+(?:\.\d+)?)\s*(?:台|个|個|把|脚|套|件|pcs|units?)?/);
    if (product && /缺.{0,3}料|零件|要.{0,4}料|哪些料|用料|BOM|部品|展开|展開|所要|欠品/i.test(q))
      out.push({ kind: 'bom', score: 90, title: { 'zh-CN': '展开 ' + product.code + ' 的零件、查缺料', ja: product.code + ' の部品展開・欠品チェック', en: 'Explode ' + product.code + ' and check shortages' }, url: '/plugins/inventory/index.html?tab=bom&product=' + encodeURIComponent(product.code) + (qty ? '&qty=' + qty[1] : ''), filled: [[{ 'zh-CN': '产品', ja: '製品', en: 'Product' }, product.code], ...(qty ? [[{ 'zh-CN': '数量', ja: '数量', en: 'Quantity' }, qty[1]]] : [])] });
    if (/领了|领用|领料|出库|入库|到货|收到|拍照|收据|发票|送货单|領収|請求書|納品書|出庫|入庫|入荷/.test(q))
      out.push({ kind: 'capture', score: 70, title: { 'zh-CN': '登记单据或出入库（拍照录单）', ja: '伝票・入出庫を登録（伝票の読み取り）', en: 'Record a document or stock movement' }, url: '/captures?text=' + encodeURIComponent(q) });
    if (product && !out.some((x) => x.kind === 'bom'))
      out.push({ kind: 'object', score: 60, title: { 'zh-CN': '查看物料 ' + product.code + ' ' + product.name, ja: '品目 ' + product.code + ' を見る', en: 'Open item ' + product.code }, url: '/objects?type=item&key=' + encodeURIComponent(product.code) });
    // A customer, supplier or machine named in the sentence (or the start of its name typed alone), read as the asker.
    if (plugin(t, 'tables')) {
      const typed = q.trim();
      for (const [type, src] of Object.entries(sources(t))) {
        const rows = await call(t, u, 'tables', 'GET', [src.table, 'rows']).catch(() => null);
        const keys = [...new Set((rows?.rows || []).map((r) => String(r.values?.[src.field] ?? '').trim()))]
          .filter((k) => k.length >= 2 && (q.includes(k) || (typed.length >= 2 && k.includes(typed)))).sort((x, y) => y.length - x.length).slice(0, 3);
        for (const key of keys) out.push({ kind: 'object', score: 65, title: { 'zh-CN': '查看' + TYPES[type]['zh-CN'] + ' ' + key, ja: TYPES[type].ja + ' ' + key + ' を見る', en: 'Open ' + TYPES[type].en.toLowerCase() + ' ' + key }, url: '/objects?type=' + type + '&key=' + encodeURIComponent(key) });
      }
    }
    if (plugin(t, 'tables')) {
      const list = (await call(t, u, 'tables', 'GET').catch(() => ({ tables: [] }))).tables || [];
      for (const brief of list) {
        if (!String(q).includes(core(brief.name)) || core(brief.name).length < 2) continue;
        const table = await call(t, u, 'tables', 'GET', [brief.id]).catch(() => null);
        const form = table?.views?.find((v) => v.kind === 'form');
        if (!form) continue;
        const r = fillForm(table, q);
        if (!r) continue;
        out.push({ kind: 'form', score: 80 + r.score, title: { 'zh-CN': '填写「' + table.name + '」', ja: '「' + table.name + '」に記入', en: 'Fill in “' + table.name + '”' }, filled: r.filled,
          url: '/plugins/tables/index.html#form=' + encodeURIComponent(table.id) + ':' + encodeURIComponent(form.id) + ';fill=' + encodeURIComponent(JSON.stringify(r.fill)) });
      }
    }
    return { actions: out.sort((a, b) => b.score - a.score).slice(0, 5).map(({ score, ...a }) => a) };
  }

  async function routes({ t, m, u, p, method, body = {}, url }) {
    const [, , , , a, b, c, d] = p;
    if (m.role === 'implementer') fail(403, '实施维护账号不能查看业务对象');
    if (a === 'actions' && method === 'GET') return actions(t, u, url?.searchParams.get('q') || '');
    if (a === 'sources') {
      if (method === 'GET') return { types: TYPES, sources: sources(t) };
      if (method === 'PUT') { if (m.role !== 'owner') fail(403, '只有企业管理员可以设定业务对象的来源'); return setSource(t, u, body); }
    }
    if (a && b && !c && method === 'GET') return contextOf(t, u, a, decodeURIComponent(b));
    if (a && b && c === 'docs') {
      if (!['owner', 'editor'].includes(m.role)) fail(403, '只有管理员和编辑者可以挂资料');
      if (method === 'POST') return attach(t, u, a, decodeURIComponent(b), body.doc);
      if (method === 'DELETE' && d) return detach(t, u, a, decodeURIComponent(b), d);
    }
    return undefined;
  }
  return { routes, context: contextOf, actions };
}
