// 进销存 (stock, purchases and sales) for companies without an ERP.
//
// Products, stock movements (in, out, adjustments) and orders (purchase, sale). Stock is the sum
// of a product's movements, so every number on the page can be traced to the movements behind it.
// Completing an order books its movements; a sale never takes stock below zero.
// Prices, costs, parties and notes are kept encrypted like the core's own records; quantities,
// dates and product names are plain so that stock can be summed and searched.
// The assistant reads through tools; recording a movement or creating an order needs approval.
import { parseIsolated } from '../../modules/knowledge/parsers/parse-service.mjs';
import { tablePrefix } from '../../modules/plugins/store.mjs';
import { explode, findCycle, shortages, BomCycle, MAX_DEPTH } from './bom.mjs';

export const LIMITS = Object.freeze({ products: 5000, lines: 50, text: 200, note: 1000, fileBytes: 1024 * 1024, quantity: 1e9, price: 1e10, bomLines: 100 });
export const KINDS = Object.freeze(['in', 'out', 'adjust']);
export const REASONS = Object.freeze({ in: ['purchase', 'production', 'return', 'other'], out: ['sale', 'production', 'loss', 'other'], adjust: ['count', 'other'] });
export const ORDER_KINDS = Object.freeze(['purchase', 'sale']);
// E1: the stock figures this plugin works out, as given to the assistant with every stock lookup.
export const DEFINITIONS = Object.freeze({
  version: 2,
  source: '进销存（按每一笔出入库合计；未完成的订单另算）',
  stock: '现有库存：所有出入库记录合计',
  reserved: '已占用：未完成的销售单上的数量',
  available: '可用库存 = 现有库存 − 已占用',
  incoming: '在途：未完成的采购单上的数量（不算进可用库存）',
  low: '需补货（缺料）：可用库存不高于安全库存；shortage = 安全库存 − 可用库存',
});
// 2B: how a BOM is exploded, as given to the assistant with every result.
export const BOM_DEFINITIONS = Object.freeze({
  version: 1,
  need: '需要量 = 订购数量 × 各层用量 × (1 + 损耗率)，逐层展开到没有 BOM 的零件，同一零件合并',
  bomVersion: '订单按下单时的 BOM 版本展开；下层半成品按当前版本',
  shortage: '缺口 = 需要量 − 可用库存（不小于 0）',
  toBuy: '建议采购 = 缺口 − 在途，向上取整（不小于 0）',
});
export const MESSAGES = Object.freeze({
  bomLines: 'BOM 须有 1–100 行，每行是零件和大于 0 的用量；损耗率在 0–50% 之间；零件不能是它自己',
  bomCycle: 'BOM 不能循环引用',
  bomDepth: 'BOM 层级太深（最多 10 层）',
  noBom: '没有这个 BOM 版本',
  bomInUse: '这个 BOM 版本正被未完成的销售单使用，不能删除；请新建版本',
  bomNothing: '没有可以展开的产品或订单',
  bomNoShortage: '没有需要采购的零件',
  bomColumns: '文件里需要“母件编码”“子件编码”“用量”三列',
  bomPart: '这个商品是其他产品 BOM 里的零件，不能删除，可以停用',
  manage: '只有管理员和编辑者可以管理商品',
  record: '企业没有允许普通成员登记出入库和订单',
  adjustByAdmin: '盘点调整只能由管理员或编辑者登记',
  completeByAdmin: '企业设置为先审批：订单的完成和取消由管理员或编辑者处理',
  overDelivery: '超过了还没到（或还没发）的数量：',
  noProduct: '没有这个商品',
  noBooks: '记账插件没有启用，或订单没有金额',
  code: '商品编码应为 1–40 个字母、数字、短横线或下划线',
  name: '商品名称应为 1–60 个字',
  duplicate: '已有相同编码的商品',
  number: '数量、价格和安全库存须为不小于 0 的数字',
  quantity: '数量须为大于 0 的数字',
  short: '库存不足，不能出库',
  kind: '出入库类型无效',
  reason: '出入库原因无效',
  date: '日期须为 YYYY-MM-DD',
  text: '文字内容过长',
  used: '这个商品已有出入库记录，不能删除，可以停用',
  changed: '数据已变化，请刷新后重试',
  limit: '商品数量已达上限（5000 个）',
  order: '订单类型无效',
  lines: '订单须有 1–50 行，每行是商品和大于 0 的数量',
  noOrder: '没有这张订单',
  orderState: '这张订单已完成或已取消',
  file: '请上传 CSV 或 Excel（.xlsx）文件',
  fileSize: '文件不能超过 1 MB',
  fileColumns: '文件里没有“编码”和“名称”两列',
  inactive: '这个商品已停用',
});
const M = MESSAGES;
const CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/,
  DATE = /^\d{4}-\d{2}-\d{2}$/;
// BOM import: one row per component line; rows with the same parent make that product's new version.
const BOM_COLUMNS = {
  parent: ['母件编码', '父件编码', '母件', '产品编码', '親品目コード', '親コード', '親品目', 'parent', 'parent code'],
  child: ['子件编码', '零件编码', '子件', '材料编码', '子品目コード', '子コード', '子品目', 'component', 'child', 'component code'],
  qty: ['用量', '单位用量', '数量', '員数', '使用数', '所要量', 'qty', 'quantity'],
  loss: ['损耗率', '损耗', '損耗率', 'ロス率', '歩留ロス', 'loss', 'scrap', 'scrap %'],
};
// Column names accepted on import, in Chinese, Japanese and English.
const COLUMNS = {
  code: ['编码', '商品编码', 'コード', '商品コード', 'code', 'sku'],
  name: ['名称', '商品名称', '品名', '商品名', 'name'],
  unit: ['单位', '単位', 'unit'],
  category: ['分类', '分類', 'カテゴリ', 'category'],
  price: ['售价', '単価', '販売価格', 'price'],
  cost: ['成本', '原価', 'cost'],
  safety: ['安全库存', '安全在庫', 'safety', 'safety stock'],
  opening: ['期初库存', '期首在庫', '初期在庫', 'opening', 'opening stock'],
};
const num = (value, { min = 0, max = LIMITS.price, positive = false } = {}) => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.replace(/[,，\s]/g, '')) : NaN;
  return Number.isFinite(n) && n >= min && n <= max && (!positive || n > 0) ? Math.round(n * 10000) / 10000 : null;
};
// The server's local date: the company's working day, not UTC.
const today = () => new Date().toLocaleDateString('sv-SE');
const dayAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toLocaleDateString('sv-SE'); };

export function install(ctx) {
  const { store, fail } = ctx,
    core = ctx.core,
    vault = core.vault,
    prefix = tablePrefix('inventory');
  const seal = (value) => vault.seal(JSON.stringify(value));
  const open = (data) => (data ? JSON.parse(vault.open(data)) : {});

  let declared = false;
  function ensure() {
    if (declared) return;
    store.define('products', { id: 'TEXT', tenant: 'TEXT', code: 'TEXT', name: 'TEXT', unit: 'TEXT', category: 'TEXT', safety: 'REAL', active: 'INTEGER', data: 'TEXT', revision: 'INTEGER', created: 'TEXT', updated: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'code', 'name'], indexes: [['tenant', 'code']] });
    store.define('movements', { id: 'TEXT', tenant: 'TEXT', product: 'TEXT', kind: 'TEXT', reason: 'TEXT', qty: 'REAL', day: 'TEXT', ref: 'TEXT', data: 'TEXT', created: 'TEXT', created_by: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'product', 'kind', 'qty', 'day'], indexes: [['tenant', 'product'], ['tenant', 'day']] });
    store.define('orders', { id: 'TEXT', tenant: 'TEXT', no: 'TEXT', kind: 'TEXT', state: 'TEXT', day: 'TEXT', data: 'TEXT', revision: 'INTEGER', created: 'TEXT', created_by: 'TEXT', updated: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'no', 'kind', 'state', 'day'], indexes: [['tenant', 'kind', 'state']] });
    store.define('settings', { tenant: 'TEXT', member_record: 'INTEGER' }, { primaryKey: ['tenant'] });
    store.define('boms', { id: 'TEXT', tenant: 'TEXT', product: 'TEXT', version: 'INTEGER', state: 'TEXT', data: 'TEXT', created: 'TEXT', created_by: 'TEXT', updated: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'product', 'version', 'state'], indexes: [['tenant', 'product']] });
    store.define('applied', { id: 'TEXT', tenant: 'TEXT', result: 'TEXT', created: 'TEXT' }, { primaryKey: ['id'] });
    declared = true;
  }

  const isAdmin = (role) => role === 'owner' || role === 'editor';
  // What ordinary members may do with stock: record it (allow), ask for it to be recorded (approve: what they enter
  // becomes a request an administrator approves), or nothing (deny). Stored as 1, 2 and 0.
  const MODES = { 1: 'allow', 2: 'approve', 0: 'deny' };
  const settings = (tenant) => {
    const memberMode = MODES[store.get('settings', { tenant })?.member_record ?? 1] || 'allow';
    return { memberMode, memberRecord: memberMode !== 'deny' };
  };
  const canRecord = (tenant, role) => isAdmin(role) || (role === 'member' && settings(tenant).memberRecord);
  const mustAsk = (tenant, role) => role === 'member' && settings(tenant).memberMode === 'approve';
  // A member's entry in "approve" mode: the same as asking the assistant to record it, so it waits in the approval inbox.
  function ask(tenant, user, member, tool, args) {
    const made = core.approvals.request(tenant, { id: user.id, name: user.name }, member, { plugin: 'inventory', tool, arguments: args, source: 'manual' });
    ctx.audit(tenant, user.id, '提交出入库申请（等待审批）');
    return { pending: true, ...made };
  }
  const text = (value, max = LIMITS.text) => {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string' || value.length > max) fail(400, M.text);
    return value.trim();
  };
  const dayOf = (value) => {
    if (value === undefined || value === '') return today();
    if (typeof value !== 'string' || !DATE.test(value) || Number.isNaN(Date.parse(value))) fail(400, M.date);
    return value;
  };

  // Stock per product, summed in the database.
  function stockMap(tenant) {
    const rows = core.all('SELECT product, SUM(qty) AS stock FROM "' + prefix + 'movements" WHERE tenant=? GROUP BY product', tenant);
    return new Map(rows.map((row) => [row.product, Math.round(row.stock * 10000) / 10000]));
  }
  // E1: what open orders hold: sale orders not yet completed take stock (reserved), purchase orders bring it (incoming).
  function openQty(tenant) {
    const reserved = new Map(), incoming = new Map();
    for (let offset = 0; ; offset += 1000) {
      const page = store.find('orders', { tenant, state: 'open' }, { limit: 1000, offset });
      for (const row of page) {
        const into = row.kind === 'sale' ? reserved : incoming;
        // 11: what is still to come or go (a part may already have been received or shipped).
        for (const line of open(row.data).lines || []) into.set(line.product, (into.get(line.product) || 0) + Math.max(0, (Number(line.qty) || 0) - (Number(line.done) || 0)));
      }
      if (page.length < 1000) return { reserved, incoming };
    }
  }
  // E1: 可用库存 = 现有 − 未完成销售单占用; 缺料 = 可用库存不高于安全库存 (缺口 = 安全库存 − 可用库存).
  // Worked out here, in code, so every page, tool and answer uses the same figure.
  function productView(row, stock, withMoney, held = { reserved: new Map(), incoming: new Map() }) {
    const data = open(row.data),
      onHand = stock.get(row.id) ?? 0,
      reserved = Math.round((held.reserved.get(row.id) || 0) * 10000) / 10000,
      available = Math.round((onHand - reserved) * 10000) / 10000,
      safety = row.safety ?? 0;
    return {
      id: row.id, code: row.code, name: row.name, unit: row.unit || '', category: row.category || '', safety, active: row.active === 1, revision: row.revision,
      stock: onHand, reserved, available, incoming: Math.round((held.incoming.get(row.id) || 0) * 10000) / 10000,
      low: row.active === 1 && safety > 0 && available <= safety, shortage: row.active === 1 && safety > 0 ? Math.max(0, Math.round((safety - available) * 10000) / 10000) : 0,
      price: data.price ?? null, ...(withMoney ? { cost: data.cost ?? null } : {}), note: data.note || '',
    };
  }
  function allProducts(tenant) {
    const out = [];
    for (let offset = 0; ; offset += 1000) {
      const page = store.find('products', { tenant }, { orderBy: 'code', limit: 1000, offset });
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }
  const byCode = (tenant, code) => store.get('products', { tenant, code: String(code || '').trim().toUpperCase() });

  function readProduct(body, current = {}) {
    const code = String(body.code ?? current.code ?? '').trim().toUpperCase();
    if (!CODE.test(code)) fail(400, M.code);
    const name = typeof body.name === 'string' ? body.name.trim() : current.name;
    if (!name || name.length > 60) fail(400, M.name);
    const pick = (key) => (body[key] === undefined ? current[key] ?? null : body[key] === null || body[key] === '' ? null : num(body[key]) ?? fail(400, M.number));
    return {
      code, name, unit: text(body.unit ?? current.unit ?? '', 20), category: text(body.category ?? current.category ?? '', 40),
      safety: pick('safety') ?? 0, price: pick('price'), cost: pick('cost'), note: text(body.note ?? current.note ?? '', LIMITS.note),
    };
  }
  function createProduct(tenant, input, opening, userName, day) {
    ensure();
    if (byCode(tenant, input.code)) fail(409, M.duplicate);
    if (store.count('products', { tenant }) >= LIMITS.products) fail(409, M.limit);
    const id = ctx.id(),
      at = ctx.now();
    store.insert('products', { id, tenant, code: input.code, name: input.name, unit: input.unit, category: input.category, safety: input.safety, active: 1, data: seal({ price: input.price, cost: input.cost, note: input.note }), revision: 1, created: at, updated: at });
    if (opening) addMovement(tenant, { product: id, kind: 'adjust', reason: 'count', qty: opening, day, note: '期初库存' }, userName);
    return id;
  }

  // One movement. `qty` is positive; the sign follows the kind (an adjustment carries its own sign).
  const issueNoticeDay = new Map();
  function addMovement(tenant, { product, kind, reason, qty, day, ref = '', note = '' }, userName) {
    ensure();
    const row = store.get('products', { tenant, id: product }) || fail(404, M.noProduct);
    if (row.active !== 1) fail(409, M.inactive);
    if (!KINDS.includes(kind)) fail(400, M.kind);
    if (!REASONS[kind].includes(reason)) fail(400, M.reason);
    const signed = kind === 'out' ? -qty : qty;
    if (kind !== 'adjust' && !(qty > 0)) fail(400, M.quantity);
    const before = stockMap(tenant).get(product) ?? 0;
    if (before + signed < 0) fail(409, M.short + '（' + row.name + ' 现有 ' + before + (row.unit || '') + '）');
    const id = ctx.id();
    store.insert('movements', { id, tenant, product, kind, reason, qty: signed, day, ref, data: seal({ note }), created: ctx.now(), created_by: userName });
    const after = before + signed;
    if ((row.safety ?? 0) > 0 && after <= row.safety && before > row.safety) ctx.events.emit(tenant, 'stock_low');
    // E5: finished goods came in from production: were their parts issued? Told once a day at most per company.
    if (kind === 'in' && reason === 'production' && activeBom(tenant, product)) {
      try {
        const today_ = today(), key = 'issue:' + tenant;
        if (issueNoticeDay.get(key) !== today_ && issueCheck(tenant, 7).gaps) { issueNoticeDay.set(key, today_); ctx.events.emit(tenant, 'issue_gap'); }
      } catch {}
    }
    return { id, product: row.code, name: row.name, stock: Math.round(after * 10000) / 10000, unit: row.unit || '' };
  }
  function movementView(row, names) {
    const data = open(row.data);
    return { id: row.id, product: names.get(row.product) || { code: '?', name: '?' }, kind: row.kind, reason: row.reason, qty: row.qty, day: row.day, ref: row.ref || '', note: data.note || '', created: row.created, by: row.created_by || '' };
  }
  function movements(tenant, { product, days = 30, limit = 200 } = {}) {
    ensure();
    const since = dayAgo(days);
    const names = new Map(allProducts(tenant).map((p) => [p.id, { code: p.code, name: p.name, unit: p.unit || '' }]));
    const rows = core.all('SELECT * FROM "' + prefix + 'movements" WHERE tenant=?' + (product ? ' AND product=?' : '') + ' AND day>=? ORDER BY day DESC, created DESC LIMIT ?', ...[tenant, ...(product ? [product] : []), since, limit]);
    return rows.map((row) => movementView(row, names));
  }

  // ---- orders --------------------------------------------------------------------------
  function readLines(tenant, lines) {
    if (!Array.isArray(lines) || !lines.length || lines.length > LIMITS.lines) fail(400, M.lines);
    return lines.map((line) => {
      const row = (line?.product && store.get('products', { tenant, id: String(line.product) })) || (line?.code && byCode(tenant, line.code)) || fail(400, M.noProduct + '：' + String(line?.code || line?.product || '').slice(0, 40));
      const qty = num(line.qty ?? line.quantity, { positive: true, max: LIMITS.quantity }) ?? fail(400, M.lines);
      const price = line.price === undefined || line.price === null || line.price === '' ? open(row.data).price ?? null : num(line.price) ?? fail(400, M.number);
      return { product: row.id, code: row.code, name: row.name, unit: row.unit || '', qty, price };
    });
  }
  function nextNo(tenant, kind, day) {
    const head = (kind === 'purchase' ? 'PO' : 'SO') + day.replace(/-/g, '');
    const count = core.get('SELECT COUNT(*) AS n FROM "' + prefix + 'orders" WHERE tenant=? AND no LIKE ?', tenant, head + '-%').n;
    return head + '-' + String(count + 1).padStart(3, '0');
  }
  function createOrder(tenant, body, userName) {
    ensure();
    if (!ORDER_KINDS.includes(body.kind)) fail(400, M.order);
    const day = dayOf(body.day),
      lines = readLines(tenant, body.lines).map((line) => {
        // 2B: a sale remembers the BOM it was taken with, so a later change of the BOM does not change this order.
        const bom = body.kind === 'sale' ? activeBom(tenant, line.product) : null;
        return bom ? { ...line, bom: bom.version } : line;
      }),
      total = lines.reduce((sum, line) => sum + (line.price ?? 0) * line.qty, 0);
    const id = ctx.id(),
      at = ctx.now(),
      no = nextNo(tenant, body.kind, day);
    store.insert('orders', { id, tenant, no, kind: body.kind, state: 'open', day, data: seal({ party: text(body.party, 80), note: text(body.note, LIMITS.note), lines, total: Math.round(total * 100) / 100 }), revision: 1, created: at, created_by: userName, updated: at });
    return orderView(store.get('orders', { tenant, id }));
  }
  function orderView(row, withMoney = true) {
    const data = open(row.data);
    return {
      id: row.id, no: row.no, kind: row.kind, state: row.state, day: row.day, party: data.party || '', note: data.note || '', revision: row.revision,
      lines: data.lines.map((line) => ({ code: line.code, name: line.name, unit: line.unit, qty: line.qty, done: line.done || 0, ...(withMoney ? { price: line.price } : {}) })),
      ...(withMoney ? { total: data.total } : {}), created: row.created, by: row.created_by || '',
    };
  }
  // Completing books every line as a movement, all or nothing.
  function completeOrder(tenant, id, userName, revision) {
    ensure();
    return store.transaction(() => {
      const row = store.get('orders', { tenant, id }) || fail(404, M.noOrder);
      if (revision !== undefined && revision !== row.revision) fail(409, M.changed);
      if (row.state !== 'open') fail(409, M.orderState);
      const data = open(row.data);
      // What was received or shipped before (partly) is not booked again: only the rest.
      for (const line of data.lines) {
        const rest = Math.round((line.qty - (line.done || 0)) * 10000) / 10000;
        if (rest > 0) addMovement(tenant, { product: line.product, kind: row.kind === 'purchase' ? 'in' : 'out', reason: row.kind === 'purchase' ? 'purchase' : 'sale', qty: rest, day: today(), ref: row.no }, userName);
        line.done = line.qty;
      }
      store.update('orders', { state: 'done', data: seal(data), revision: row.revision + 1, updated: ctx.now() }, { tenant, id });
      return orderView(store.get('orders', { tenant, id }));
    });
  }
  // 11: part of an order arrives (or leaves): those quantities are booked now, the order stays open for the rest,
  // and is completed when every line is in. More than what is left is refused; nothing is booked then.
  function deliverPart(tenant, id, userName, revision, list) {
    ensure();
    return store.transaction(() => {
      const row = store.get('orders', { tenant, id }) || fail(404, M.noOrder);
      if (revision !== undefined && revision !== row.revision) fail(409, M.changed);
      if (row.state !== 'open') fail(409, M.orderState);
      if (!Array.isArray(list) || !list.length || list.length > LIMITS.lines) fail(400, M.lines);
      const data = open(row.data), moved = [];
      for (const item of list) {
        const line = data.lines.find((l) => l.code === String(item?.code || '')) || fail(400, M.noProduct + '：' + String(item?.code || '').slice(0, 40));
        const qty = num(item.qty, { positive: true, max: LIMITS.quantity }) ?? fail(400, M.lines);
        const rest = Math.round((line.qty - (line.done || 0)) * 10000) / 10000;
        if (qty > rest + 1e-9) fail(400, M.overDelivery + line.code + '（' + rest + '）');
        line.done = Math.round(((line.done || 0) + qty) * 10000) / 10000;
        addMovement(tenant, { product: line.product, kind: row.kind === 'purchase' ? 'in' : 'out', reason: row.kind === 'purchase' ? 'purchase' : 'sale', qty, day: today(), ref: row.no }, userName);
        moved.push(line.code + ' × ' + qty);
      }
      const finished = data.lines.every((l) => (l.done || 0) >= l.qty);
      store.update('orders', { data: seal(data), ...(finished ? { state: 'done' } : {}), revision: row.revision + 1, updated: ctx.now() }, { tenant, id });
      return { order: orderView(store.get('orders', { tenant, id })), moved, finished };
    });
  }
  // A completed order with prices can become a receivable (sale) or payable (purchase) in the
  // books. It goes through the finance plugin's own interface as the same person, so the books'
  // own access rules apply; a refusal leaves the order completed and says why.
  async function bookOrder(tenant, user, order) {
    if (!order.total || !core.plugins?.enabled(tenant, 'finance')) return { booked: false, reason: M.noBooks };
    const sale = order.kind === 'sale';
    try {
      const books = await core.plugins.call(tenant, user, 'finance', 'GET', [], {});
      const list = books?.settings?.categories?.[sale ? 'income' : 'expense'] || [];
      const category = (sale ? list[0] : list.find((c) => /采购|仕入|purchas/i.test(c)) || list[0]) || (sale ? '销售收入' : '采购');
      const entry = await core.plugins.call(tenant, user, 'finance', 'POST', ['entries'], {
        kind: sale ? 'income' : 'expense', amount: order.total, paid: false, category, party: order.party || '', ref: order.no,
      });
      return { booked: true, id: entry.id, kind: entry.kind };
    } catch (error) {
      return { booked: false, reason: String(error?.message || error).slice(0, 200) };
    }
  }
  function orders(tenant, { kind, state, limit = 100 } = {}) {
    ensure();
    const where = { tenant, ...(kind ? { kind } : {}), ...(state ? { state } : {}) };
    return store.find('orders', where, { orderBy: ['day', 'created'], desc: true, limit });
  }

  // ---- 2B BOM ----------------------------------------------------------------------------
  // One row per version of a product's BOM; versions are never edited, a change is a new version. state: active (the
  // one used for new orders; at most one per product), draft, or retired. Lines: [{ product, qty, loss }], loss in %.
  const linesOf = (row) => open(row.data).lines || [];
  function activeBom(tenant, product) {
    ensure();
    const row = store.find('boms', { tenant, product, state: 'active' }, { limit: 1 })[0];
    return row ? { version: row.version, lines: linesOf(row) } : null;
  }
  const bomOf = (tenant) => (product, version) => {
    if (version) {
      const row = store.find('boms', { tenant, product, version }, { limit: 1 })[0];
      if (row) return { version: row.version, lines: linesOf(row) };
    }
    return activeBom(tenant, product);
  };
  // Which open sale orders were taken with each BOM version: "product:version" → order numbers.
  function bomUse(tenant) {
    const use = new Map();
    for (let offset = 0; ; offset += 1000) {
      const page = store.find('orders', { tenant, kind: 'sale', state: 'open' }, { limit: 1000, offset });
      for (const row of page) for (const line of open(row.data).lines || []) {
        if (!line.bom) continue;
        const key = line.product + ':' + line.bom;
        use.set(key, [...(use.get(key) || []), row.no]);
      }
      if (page.length < 1000) return use;
    }
  }
  const productBy = (tenant, value) => (value && (store.get('products', { tenant, id: String(value) }) || byCode(tenant, value))) || null;
  function readBomLines(tenant, parent, lines) {
    if (!Array.isArray(lines) || !lines.length || lines.length > LIMITS.bomLines) fail(400, M.bomLines);
    const seen = new Set();
    return lines.map((line) => {
      const row = productBy(tenant, line?.product || line?.code) || fail(400, M.noProduct + '：' + String(line?.code || line?.product || '').slice(0, 40));
      const qty = num(line.qty ?? line.quantity, { positive: true, max: LIMITS.quantity }) ?? fail(400, M.bomLines);
      const rawLoss = line.loss === undefined || line.loss === null || line.loss === '' ? 0 : typeof line.loss === 'string' ? line.loss.replace(/[%％]/g, '') : line.loss;
      const loss = num(rawLoss, { max: 50 }) ?? fail(400, M.bomLines);
      if (row.id === parent || seen.has(row.id)) fail(400, M.bomLines);
      seen.add(row.id);
      return { product: row.id, qty, loss };
    });
  }
  const codeOf = (tenant, id) => store.get('products', { tenant, id })?.code || id;
  function saveBom(tenant, parent, lines, { note = '', activate = true } = {}, userName = '') {
    const loop = findCycle(parent.id, lines, bomOf(tenant));
    if (loop) {
      const last = loop[loop.length - 1];
      fail(400, loop.indexOf(last) < loop.length - 1 ? M.bomCycle + '：' + loop.map((id) => codeOf(tenant, id)).join(' → ') : M.bomDepth);
    }
    const version = (core.get('SELECT MAX(version) AS v FROM "' + prefix + 'boms" WHERE tenant=? AND product=?', tenant, parent.id).v || 0) + 1;
    const id = ctx.id(), at = ctx.now();
    store.transaction(() => {
      if (activate) store.update('boms', { state: 'retired', updated: at }, { tenant, product: parent.id, state: 'active' });
      store.insert('boms', { id, tenant, product: parent.id, version, state: activate ? 'active' : 'draft', data: seal({ lines, note: text(note, LIMITS.note) }), created: at, created_by: userName, updated: at });
    });
    return id;
  }
  function bomList(tenant) {
    ensure();
    const use = bomUse(tenant), names = new Map(allProducts(tenant).map((p) => [p.id, p]));
    const brief = (id) => { const p = names.get(id); return p ? { id, code: p.code, name: p.name, unit: p.unit || '' } : { id, code: '?', name: '（已删除）', unit: '' }; };
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const page = store.find('boms', { tenant }, { orderBy: ['product', 'version'], limit: 1000, offset });
      rows.push(...page);
      if (page.length < 1000) break;
    }
    return rows.map((row) => {
      const data = open(row.data);
      return { id: row.id, product: brief(row.product), version: row.version, state: row.state, note: data.note || '', created: row.created, by: row.created_by || '',
        lines: (data.lines || []).map((line) => ({ ...brief(line.product), qty: line.qty, loss: line.loss || 0, sub: !!activeBom(tenant, line.product) })),
        inUse: use.get(row.product + ':' + row.version) || [] };
    });
  }
  // Explode products (items: [{ code, qty }]) or one order (its BOM versions as taken) and compare with stock.
  function explodeFor(tenant, body) {
    ensure();
    let items, source = null;
    if (body.order) {
      const row = store.get('orders', { tenant, id: String(body.order) }) || store.get('orders', { tenant, no: String(body.order).trim() }) || fail(404, M.noOrder);
      source = { id: row.id, no: row.no, kind: row.kind, state: row.state };
      items = (open(row.data).lines || []).map((line) => ({ product: line.product, qty: line.qty, version: line.bom || undefined }));
    } else {
      if (!Array.isArray(body.items) || !body.items.length || body.items.length > LIMITS.lines) fail(400, M.bomNothing);
      items = body.items.map((item) => ({ product: (productBy(tenant, item?.product || item?.code) || fail(400, M.noProduct + '：' + String(item?.code || '').slice(0, 40))).id, qty: num(item.qty ?? item.quantity, { positive: true, max: LIMITS.quantity }) ?? fail(400, M.quantity) }));
    }
    let result;
    try { result = explode(items, bomOf(tenant), { maxDepth: MAX_DEPTH }); } catch (error) {
      if (error instanceof BomCycle) fail(409, M.bomCycle + '：' + error.path.map((id) => codeOf(tenant, id)).join(' → '));
      throw error;
    }
    const stock = stockMap(tenant), held = openQty(tenant);
    const rows = shortages(result.parts, (product) => {
      const p = productView(store.get('products', { tenant, id: product }) || { id: product, active: 0 }, stock, false, held);
      return { available: p.available, incoming: p.incoming };
    });
    const info = (id) => { const p = store.get('products', { tenant, id }); return { code: p?.code || '?', name: p?.name || '（已删除）', unit: p?.unit || '' }; };
    const named = (nodes) => nodes.map((n) => ({ ...info(n.product), qty: n.qty, version: n.version, children: named(n.children) }));
    return {
      source,
      items: items.map((item) => ({ ...info(item.product), qty: item.qty, version: bomOf(tenant)(item.product, item.version)?.version ?? null })),
      parts: rows.map((row) => ({ ...info(row.product), need: row.need, available: row.available, incoming: row.incoming, shortage: row.shortage, toBuy: row.toBuy })).sort((a, b) => b.shortage - a.shortage || a.code.localeCompare(b.code)),
      tree: named(result.tree),
      definitions: BOM_DEFINITIONS, asOf: ctx.now(),
    };
  }
  // E5 领料核对: what production put into stock (finished goods, reason 生产) says, through the BOM, how much of each
  // part should have been issued to production; what was actually issued (out, reason 生产) is compared with it.
  // A part issued less than the BOM requires means 领料没有登记 (or the BOM is wrong): someone should look.
  function issueCheck(tenant, days = 7) {
    ensure();
    const since = new Date(Date.now() - (days - 1) * 86400000).toLocaleDateString('sv-SE');
    const sums = core.all('SELECT product,kind,reason,SUM(qty) AS qty FROM "' + prefix + 'movements" WHERE tenant=? AND day>=? AND reason=? GROUP BY product,kind,reason', tenant, since, 'production');
    const made = sums.filter((r) => r.kind === 'in' && r.qty > 0), issued = new Map(sums.filter((r) => r.kind === 'out').map((r) => [r.product, -r.qty]));
    const withBom = made.filter((r) => activeBom(tenant, r.product));
    let need = new Map();
    if (withBom.length) {
      try { need = explode(withBom.map((r) => ({ product: r.product, qty: r.qty })), bomOf(tenant)).parts; } catch (error) { if (!(error instanceof BomCycle)) throw error; }
    }
    const info = (id) => { const p = store.get('products', { tenant, id }); return { code: p?.code || '?', name: p?.name || '（已删除）', unit: p?.unit || '' }; };
    const rows = [...need].map(([product, required]) => {
      const out = Math.round((issued.get(product) || 0) * 10000) / 10000;
      return { ...info(product), required, issued: out, gap: Math.max(0, Math.round((required - out) * 10000) / 10000) };
    }).sort((a, b) => b.gap - a.gap || a.code.localeCompare(b.code));
    return {
      since, days,
      produced: withBom.map((r) => ({ ...info(r.product), qty: r.qty })),
      noBom: made.filter((r) => !activeBom(tenant, r.product)).map((r) => ({ ...info(r.product), qty: r.qty })),
      parts: rows, gaps: rows.filter((r) => r.gap > 0).length,
      definition: '应领 = 期间生产入库的成品 × 当前 BOM（含损耗）；实领 = 期间原因为“生产”的出库；缺口 = 应领 − 实领',
    };
  }
  async function importBoms(tenant, file, user) {
    if (!file || typeof file !== 'object' || typeof file.name !== 'string' || typeof file.base64 !== 'string' || !/\.(csv|xlsx)$/i.test(file.name) || file.name.length > 150) fail(400, M.file);
    const buffer = Buffer.from(file.base64, 'base64');
    if (!buffer.length) fail(400, M.file);
    if (buffer.length > LIMITS.fileBytes) fail(413, M.fileSize);
    core.rate('inventory-file:' + user.id, 20);
    const parsed = await parseIsolated(file.name, buffer, { dataFile: true, encoding: typeof file.encoding === 'string' ? file.encoding : 'utf-8' });
    const columns = parsed.catalog.tables[0].columns.map((column) => column.name);
    const find = (key) => columns.find((column) => BOM_COLUMNS[key].includes(column.trim().toLowerCase()) || BOM_COLUMNS[key].includes(column.trim()));
    const map = Object.fromEntries(Object.keys(BOM_COLUMNS).map((key) => [key, find(key)]));
    if (!map.parent || !map.child || !map.qty) fail(400, M.bomColumns);
    const groups = new Map();
    parsed.records.forEach((record, index) => {
      const cell = (key) => (map[key] ? String(record[map[key]] ?? '').trim() : '');
      if (!cell('parent') && !cell('child')) return;
      const key = cell('parent').toUpperCase();
      groups.set(key, [...(groups.get(key) || []), { row: index + 2, code: cell('child'), qty: cell('qty'), loss: cell('loss') }]);
    });
    let saved = 0;
    const problems = [];
    for (const [parentCode, lines] of groups) {
      try {
        const parent = byCode(tenant, parentCode) || fail(400, M.noProduct + '：' + parentCode.slice(0, 40));
        saveBom(tenant, parent, readBomLines(tenant, parent.id, lines), { note: '从 ' + file.name.slice(0, 80) + ' 导入' }, user.name);
        saved++;
      } catch (error) {
        if (!Number.isInteger(error?.status)) throw error;
        if (problems.length < 20) problems.push(parentCode + '（第 ' + lines[0].row + ' 行起）：' + error.message);
      }
    }
    return { saved, problems };
  }

  // ---- import --------------------------------------------------------------------------
  async function importProducts(tenant, file, user) {
    if (!file || typeof file !== 'object' || typeof file.name !== 'string' || typeof file.base64 !== 'string' || !/\.(csv|xlsx)$/i.test(file.name) || file.name.length > 150) fail(400, M.file);
    const buffer = Buffer.from(file.base64, 'base64');
    if (!buffer.length) fail(400, M.file);
    if (buffer.length > LIMITS.fileBytes) fail(413, M.fileSize);
    core.rate('inventory-file:' + user.id, 20);
    const parsed = await parseIsolated(file.name, buffer, { dataFile: true, encoding: typeof file.encoding === 'string' ? file.encoding : 'utf-8' });
    const columns = parsed.catalog.tables[0].columns.map((column) => column.name);
    const find = (key) => columns.find((column) => COLUMNS[key].includes(column.trim().toLowerCase()) || COLUMNS[key].includes(column.trim()));
    const map = Object.fromEntries(Object.keys(COLUMNS).map((key) => [key, find(key)]));
    if (!map.code || !map.name) fail(400, M.fileColumns);
    let created = 0, updated = 0;
    const problems = [];
    store.transaction(() => {
      parsed.records.forEach((record, index) => {
        const cell = (key) => (map[key] ? String(record[map[key]] ?? '').trim() : undefined);
        try {
          const input = readProduct({ code: cell('code'), name: cell('name'), unit: cell('unit'), category: cell('category'), price: cell('price') || null, cost: cell('cost') || null, safety: cell('safety') || null });
          const existing = byCode(tenant, input.code);
          if (existing) {
            const before = open(existing.data);
            store.update('products', { name: input.name, unit: input.unit || existing.unit, category: input.category || existing.category, safety: map.safety ? input.safety : existing.safety, data: seal({ price: map.price ? input.price : before.price, cost: map.cost ? input.cost : before.cost, note: before.note }), revision: existing.revision + 1, updated: ctx.now() }, { tenant, id: existing.id });
            updated++;
          } else {
            const opening = map.opening && cell('opening') ? num(cell('opening'), { max: LIMITS.quantity }) : null;
            createProduct(tenant, input, opening, user.name, today());
            created++;
          }
        } catch (error) {
          if (!Number.isInteger(error?.status)) throw error;
          if (problems.length < 20) problems.push('第 ' + (index + 2) + ' 行：' + error.message);
        }
      });
    });
    return { created, updated, problems };
  }

  function view(tenant, member) {
    ensure();
    const stock = stockMap(tenant),
      money = isAdmin(member.role),
      held = openQty(tenant),
      list = allProducts(tenant).map((row) => productView(row, stock, money, held));
    return {
      products: list,
      settings: settings(tenant),
      canManage: money,
      canRecord: canRecord(tenant, member.role),
      books: !!core.plugins?.enabled(tenant, 'finance'),
      reasons: REASONS,
      summary: summary(tenant, list),
    };
  }
  function summary(tenant, list) {
    const since = today();
    const todays = core.get('SELECT COUNT(*) AS n FROM "' + prefix + 'movements" WHERE tenant=? AND day>=?', tenant, since).n;
    const open_ = core.all('SELECT kind, COUNT(*) AS n FROM "' + prefix + 'orders" WHERE tenant=? AND state=? GROUP BY kind', tenant, 'open');
    return {
      products: list.filter((p) => p.active).length,
      low: list.filter((p) => p.low).length,
      movementsToday: todays,
      openPurchases: open_.find((r) => r.kind === 'purchase')?.n || 0,
      openSales: open_.find((r) => r.kind === 'sale')?.n || 0,
    };
  }

  // Data sync: rules that copy stock, movements or orders run soon after something here changed.
  const changedAll = (tenant) => { for (const t of ['stock', 'moves', 'orders']) { try { core.sync?.changed(tenant, 'inventory:' + t); } catch {} } };
  async function route(request) {
    const out = await answer(request);
    if (request.method !== 'GET') changedAll(request.tenant);
    return out;
  }
  async function answer(request) {
    ensure();
    const { tenant, method, body, query, member, user } = request,
      [section, id, action] = request.path;
    const manage = () => isAdmin(member.role) || fail(403, M.manage);
    const record = () => canRecord(tenant, member.role) || fail(403, M.record);
    if (member.role === 'implementer') fail(403, M.manage);
    if (!section && method === 'GET') return view(tenant, member);
    if (section === 'settings' && method === 'PUT') {
      if (member.role !== 'owner') fail(403, M.manage);
      const mode = body.memberMode !== undefined ? body.memberMode : typeof body.memberRecord === 'boolean' ? (body.memberRecord ? 'allow' : 'deny') : fail(400, M.text);
      if (!['allow', 'approve', 'deny'].includes(mode)) fail(400, M.text);
      store.upsert('settings', { tenant, member_record: { allow: 1, approve: 2, deny: 0 }[mode] });
      ctx.audit(tenant, user.id, { allow: '允许普通成员直接登记出入库和订单', approve: '普通成员登记的出入库和订单改为先审批', deny: '不再允许普通成员登记出入库和订单' }[mode]);
      return settings(tenant);
    }
    if (section === 'products') {
      if (id === 'import' && method === 'POST') {
        manage();
        const result = await importProducts(tenant, body.file, user);
        ctx.audit(tenant, user.id, '导入商品：新增 ' + result.created + '，更新 ' + result.updated);
        return result;
      }
      if (!id && method === 'POST') {
        manage();
        const input = readProduct(body),
          opening = body.opening === undefined || body.opening === '' || body.opening === null ? null : num(body.opening, { max: LIMITS.quantity }) ?? fail(400, M.number);
        const created = store.transaction(() => createProduct(tenant, input, opening, user.name, today()));
        ctx.audit(tenant, user.id, '新增商品 ' + input.code + ' ' + input.name);
        return productView(store.get('products', { tenant, id: created }), stockMap(tenant), true, openQty(tenant));
      }
      const row = id && (store.get('products', { tenant, id }) || fail(404, M.noProduct));
      if (row && method === 'PUT') {
        manage();
        if (body.revision !== row.revision) fail(409, M.changed);
        const before = open(row.data),
          input = readProduct(body, { ...row, ...before });
        if (input.code !== row.code && byCode(tenant, input.code)) fail(409, M.duplicate);
        store.update('products', { code: input.code, name: input.name, unit: input.unit, category: input.category, safety: input.safety, active: body.active === false ? 0 : 1, data: seal({ price: input.price, cost: input.cost, note: input.note }), revision: row.revision + 1, updated: ctx.now() }, { tenant, id: row.id, revision: row.revision });
        ctx.audit(tenant, user.id, '修改商品 ' + input.code + (body.active === false ? '（停用）' : ''));
        return productView(store.get('products', { tenant, id: row.id }), stockMap(tenant), true, openQty(tenant));
      }
      if (row && method === 'DELETE') {
        manage();
        // A product whose only movement is its opening count has not been used yet: both go.
        const moved = store.find('movements', { tenant, product: row.id }, { limit: 2 });
        if (moved.length > 1 || (moved.length === 1 && !(moved[0].kind === 'adjust' && moved[0].reason === 'count' && !moved[0].ref))) fail(409, M.used);
        // 2B: a part other products' BOMs use stays; the product's own BOMs go with it.
        if (bomList(tenant).some((b) => b.product.id !== row.id && b.lines.some((l) => l.id === row.id))) fail(409, M.bomPart);
        store.transaction(() => {
          store.remove('boms', { tenant, product: row.id });
          if (moved.length) store.remove('movements', { tenant, id: moved[0].id });
          store.remove('products', { tenant, id: row.id });
        });
        ctx.audit(tenant, user.id, '删除商品 ' + row.code);
        return { ok: true };
      }
    }
    if (section === 'movements') {
      if (method === 'GET') {
        const days = Math.min(366, Math.max(1, Number(query.days) || 30));
        return movements(tenant, { product: query.product || undefined, days });
      }
      if (method === 'POST') {
        record();
        if (mustAsk(tenant, member.role)) {
          const product = store.get('products', { tenant, id: String(body.product || '') }) || fail(404, M.noProduct);
          if (!['in', 'out'].includes(body.kind)) fail(403, M.adjustByAdmin);
          const quantity = num(body.qty, { positive: true, max: LIMITS.quantity }) ?? fail(400, M.quantity);
          const reasons = ['purchase', 'production', 'return', 'sale', 'loss', 'other'];
          return ask(tenant, user, member, 'inventory_record_movement', { productCode: product.code, kind: body.kind, quantity, ...(reasons.includes(body.reason) ? { reason: body.reason } : {}), ...(body.note ? { note: text(body.note, LIMITS.note) } : {}) });
        }
        const qty = num(body.qty, { positive: body.kind !== 'adjust', min: body.kind === 'adjust' ? -LIMITS.quantity : 0, max: LIMITS.quantity }) ?? fail(400, M.quantity);
        if (body.kind === 'adjust' && qty === 0) fail(400, M.quantity);
        const result = addMovement(tenant, { product: String(body.product || ''), kind: body.kind, reason: body.reason, qty, day: dayOf(body.day), ref: text(body.ref, 40), note: text(body.note, LIMITS.note) }, user.name);
        ctx.audit(tenant, user.id, '登记' + { in: '入库', out: '出库', adjust: '盘点调整' }[body.kind] + ' ' + result.product + ' ' + qty);
        return result;
      }
    }
    if (section === 'orders') {
      if (!id && method === 'GET') return orders(tenant, { kind: ORDER_KINDS.includes(query.kind) ? query.kind : undefined, state: ['open', 'done', 'cancelled'].includes(query.state) ? query.state : undefined }).map((row) => orderView(row, isAdmin(member.role) || member.role === 'member'));
      if (!id && method === 'POST') {
        record();
        if (mustAsk(tenant, member.role)) {
          if (!ORDER_KINDS.includes(body.kind)) fail(400, M.order);
          const lines = readLines(tenant, body.lines).map((line) => ({ code: line.code, qty: line.qty, ...(line.price !== null ? { price: line.price } : {}) }));
          return ask(tenant, user, member, 'inventory_create_order', { kind: body.kind, lines: JSON.stringify(lines), ...(body.party ? { party: text(body.party, 80) } : {}), ...(body.note ? { note: text(body.note, LIMITS.note) } : {}) });
        }
        const order = createOrder(tenant, body, user.name);
        ctx.audit(tenant, user.id, '新建' + (order.kind === 'purchase' ? '采购单 ' : '销售单 ') + order.no);
        return order;
      }
      if (id && method === 'POST' && action === 'complete') {
        record();
        if (mustAsk(tenant, member.role)) fail(403, M.completeByAdmin);
        const order = completeOrder(tenant, id, user.name, body.revision);
        ctx.audit(tenant, user.id, '完成订单 ' + order.no + '（已登记出入库）');
        const books = body.book === true ? await bookOrder(tenant, user, order) : null;
        return books ? { ...order, books } : order;
      }
      if (id && method === 'POST' && action === 'deliver') {
        record();
        if (mustAsk(tenant, member.role)) fail(403, M.completeByAdmin);
        const { order, moved, finished } = deliverPart(tenant, id, user.name, body.revision, body.lines);
        ctx.audit(tenant, user.id, (order.kind === 'purchase' ? '部分到货 ' : '部分发货 ') + order.no + '：' + moved.join('、') + (finished ? '（全部到齐，订单完成）' : ''));
        const books = finished && body.book === true ? await bookOrder(tenant, user, order) : null;
        return { ...order, finished, ...(books ? { books } : {}) };
      }
      if (id && method === 'POST' && action === 'cancel') {
        record();
        if (mustAsk(tenant, member.role)) fail(403, M.completeByAdmin);
        const row = store.get('orders', { tenant, id }) || fail(404, M.noOrder);
        if (row.state !== 'open') fail(409, M.orderState);
        store.update('orders', { state: 'cancelled', revision: row.revision + 1, updated: ctx.now() }, { tenant, id });
        ctx.audit(tenant, user.id, '取消订单 ' + row.no);
        return orderView(store.get('orders', { tenant, id }));
      }
    }
    // 2B BOM: everyone can read and explode; administrators keep the BOMs; a purchase for the shortage always waits for approval.
    if (section === 'boms') {
      if (!id && method === 'GET') return { boms: bomList(tenant), definitions: BOM_DEFINITIONS };
      manage();
      if (id === 'import' && method === 'POST') {
        const result = await importBoms(tenant, body.file, user);
        ctx.audit(tenant, user.id, '导入 BOM：' + result.saved + ' 个产品的新版本');
        return result;
      }
      if (!id && method === 'POST') {
        const parent = productBy(tenant, body.product || body.code) || fail(400, M.noProduct);
        const made = saveBom(tenant, parent, readBomLines(tenant, parent.id, body.lines), { note: body.note, activate: body.activate !== false }, user.name);
        const view_ = bomList(tenant).find((b) => b.id === made);
        ctx.audit(tenant, user.id, '保存 BOM：' + parent.code + ' 第 ' + view_.version + ' 版' + (view_.state === 'active' ? '（启用）' : '（草稿）'));
        return view_;
      }
      const row = store.get('boms', { tenant, id: String(id || '') }) || fail(404, M.noBom);
      const code = codeOf(tenant, row.product);
      if (method === 'POST' && action === 'activate') {
        store.transaction(() => {
          store.update('boms', { state: 'retired', updated: ctx.now() }, { tenant, product: row.product, state: 'active' });
          store.update('boms', { state: 'active', updated: ctx.now() }, { tenant, id: row.id });
        });
        ctx.audit(tenant, user.id, '启用 BOM：' + code + ' 第 ' + row.version + ' 版');
        return bomList(tenant).find((b) => b.id === row.id);
      }
      if (method === 'DELETE') {
        const used = bomUse(tenant).get(row.product + ':' + row.version);
        if (used?.length) fail(409, M.bomInUse + '（' + used.slice(0, 5).join('、') + '）');
        store.remove('boms', { tenant, id: row.id });
        ctx.audit(tenant, user.id, '删除 BOM：' + code + ' 第 ' + row.version + ' 版');
        return { deleted: true };
      }
      fail(405, '不支持这个操作');
    }
    if (section === 'bom' && id === 'explode' && method === 'POST') return explodeFor(tenant, body);
    if (section === 'issue-check' && method === 'GET') return issueCheck(tenant, [1, 7, 30].includes(Number(query.days)) ? Number(query.days) : 7);
    if (section === 'bom' && id === 'purchase' && method === 'POST') {
      record();
      const result = explodeFor(tenant, body);
      const wanted = result.parts.filter((p) => p.toBuy > 0).map((p) => ({ code: p.code, qty: p.toBuy }));
      if (!wanted.length) fail(409, M.bomNoShortage);
      if (wanted.length > LIMITS.lines) fail(400, M.lines);
      // The price the order would be made with is written into the request (as the order form does), so the
      // approver sees the amount and an approval route (稟議) can tell which stages it needs.
      const lines = readLines(tenant, wanted).map((line) => ({ code: line.code, qty: line.qty, ...(line.price !== null ? { price: line.price } : {}) }));
      const from = result.source ? result.source.no : result.items.map((i) => i.code + ' × ' + i.qty).join('、');
      return ask(tenant, user, member, 'inventory_create_order', { kind: 'purchase', lines: JSON.stringify(lines), ...(body.party ? { party: text(body.party, 80) } : {}), note: text((body.lang === 'ja' ? 'BOM 不足分：' : body.lang === 'en' ? 'BOM shortage: ' : 'BOM 缺料：') + from + (body.note ? '；' + body.note : ''), LIMITS.note) });
    }
    if (section === 'export' && method === 'GET') {
      const list = view(tenant, member).products;
      const cell = (value) => { const s = String(value ?? ''); const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe; };
      // Headings in the page's language; the import knows all three, so the file can come back.
      const [file, ...head] = { 'zh-CN': ['库存-', '编码', '名称', '单位', '分类', '库存', '安全库存', '售价', '成本'], ja: ['在庫-', 'コード', '名称', '単位', '分類', '在庫', '安全在庫', '販売価格', '原価'], en: ['stock-', 'code', 'name', 'unit', 'category', 'stock', 'safety stock', 'price', 'cost'] }[['ja', 'en'].includes(query.lang) ? query.lang : 'zh-CN'];
      const lines = [head.slice(0, isAdmin(member.role) ? 8 : 7).join(',')];
      for (const p of list) lines.push([p.code, p.name, p.unit, p.category, p.stock, p.safety, p.price ?? '', ...(isAdmin(member.role) ? [p.cost ?? ''] : [])].map(cell).join(','));
      return { filename: file + today() + '.csv', csv: lines.join('\r\n') };
    }
    fail(404, '接口不存在');
  }

  // Carries out an approved write once.
  function once(tenant, approval, work) {
    ensure();
    const key = tenant + ':' + approval.id;
    return store.transaction(() => {
      const before = store.get('applied', { id: key });
      if (before) return { ...JSON.parse(before.result), alreadyApplied: true };
      const result = work();
      store.insert('applied', { id: key, tenant, result: JSON.stringify(result), created: ctx.now() });
      changedAll(tenant);
      return result;
    });
  }

  // ---- 进销存 as tables data sync can name: stock and orders to read, movements to read and to add. ----
  // A movement added by a rule is booked once (its 登记号 is kept as the movement's reference "sync:…") and is not
  // changed afterwards: a correction is a new movement. Stock never goes below zero, as on the page.
  const STOCK_FIELDS = [['code', '商品编码'], ['name', '品名'], ['unit', '单位'], ['category', '分类'], ['stock', '库存'], ['reserved', '已占用'], ['available', '可用库存'], ['incoming', '在途'], ['safety', '安全库存'], ['low', '低于安全库存']];
  const MOVE_FIELDS = [['key', '登记号'], ['code', '商品编码'], ['name', '品名'], ['kind', '方向'], ['qty', '数量'], ['reason', '原因'], ['day', '日期'], ['note', '备注'], ['by', '登记人']];
  const ORDER_FIELDS = [['no', '单号'], ['kind', '类型'], ['state', '状态'], ['day', '日期'], ['party', '客户或供应商'], ['lines', '明细'], ['total', '金额'], ['note', '备注']];
  const KIND_TEXT = { in: '入库', out: '出库', adjust: '调整' }, REASON_TEXT = { purchase: '采购', production: '生产', return: '退货', other: '其他', sale: '销售', loss: '损耗', count: '盘点' };
  const textOf = (map, text) => Object.keys(map).find((k) => k === text || map[k] === text) || '';
  const SYNC_REF = /^sync:/;
  core.sync?.provideSource('inventory', '进销存', {
    tables(tenant) {
      if (!ctx.settings(tenant).enabled) return [];
      const f = (list, number = []) => list.map(([id, name]) => ({ id, name, type: number.includes(id) ? 'number' : 'text' }));
      return [
        { id: 'stock', name: '库存', readOnly: true, fields: f(STOCK_FIELDS, ['stock', 'reserved', 'available', 'incoming', 'safety']) },
        { id: 'moves', name: '出入库', fields: f(MOVE_FIELDS, ['qty']) },
        { id: 'orders', name: '订单', readOnly: true, fields: f(ORDER_FIELDS, ['total']) },
      ];
    },
    rows(tenant, tableId) {
      ensure();
      if (!ctx.settings(tenant).enabled) fail(409, '进销存插件未启用');
      const products = allProducts(tenant), names = new Map(products.map((p) => [p.id, p]));
      if (tableId === 'stock') {
        const stock = stockMap(tenant), held = openQty(tenant);
        return products.map((row) => { const p = productView(row, stock, false, held); return { id: row.id, values: { code: p.code, name: p.name, unit: p.unit, category: p.category, stock: p.stock, reserved: p.reserved, available: p.available, incoming: p.incoming, safety: p.safety, low: p.low ? '是' : '' } }; });
      }
      if (tableId === 'moves') {
        const out = [];
        for (let offset = 0; out.length < 5000; offset += 1000) {
          const page = store.find('movements', { tenant }, { orderBy: ['day', 'created'], desc: true, limit: 1000, offset });
          out.push(...page);
          if (page.length < 1000) break;
        }
        return out.map((row) => { const p = names.get(row.product), note = open(row.data).note || ''; return { id: row.id, values: { key: SYNC_REF.test(row.ref || '') ? row.ref.slice(5) : row.id, code: p?.code || '?', name: p?.name || '?', kind: KIND_TEXT[row.kind] || row.kind, qty: row.kind === 'adjust' ? row.qty : Math.abs(row.qty), reason: REASON_TEXT[row.reason] || row.reason, day: row.day, note, by: row.created_by || '' } }; });
      }
      if (tableId === 'orders') return orders(tenant, { limit: 1000 }).map((row) => { const o = orderView(row); return { id: row.id, values: { no: o.no, kind: o.kind === 'purchase' ? '采购' : '销售', state: { done: '已完成', open: '未完成', cancelled: '已取消' }[o.state] || o.state, day: o.day, party: o.party || '', lines: (o.lines || []).map((l) => (l.code || '') + ' ' + (l.name || '') + ' × ' + l.qty).join('；'), total: o.total ?? '', note: o.note || '' } }; });
      fail(404, '没有这张表');
    },
    create(tenant, tableId, values, by) {
      ensure();
      if (tableId !== 'moves' || !ctx.settings(tenant).enabled) fail(409, '这张表只能读');
      const key = String(values.key ?? '').trim().slice(0, 34);
      if (!key) fail(400, '“登记号”不能为空');
      if (store.find('movements', { tenant, ref: 'sync:' + key }, { limit: 1 })[0]) return { existed: true };
      const product = byCode(tenant, values.code) || fail(400, M.noProduct + '“' + String(values.code ?? '').slice(0, 40) + '”');
      const kind = textOf(KIND_TEXT, String(values.kind ?? '').trim()) || fail(400, M.kind);
      const qty = Number(String(values.qty ?? '').replace(/[,，]/g, ''));
      if (!(Number.isFinite(qty) && (kind === 'adjust' ? qty !== 0 : qty > 0))) fail(400, M.quantity);
      const reason = textOf(REASON_TEXT, String(values.reason ?? '').trim()) || (kind === 'in' ? 'purchase' : kind === 'out' ? 'sale' : 'count');
      if (!REASONS[kind].includes(reason)) fail(400, M.reason);
      const result = addMovement(tenant, { product: product.id, kind, reason, qty, day: dayOf(String(values.day ?? '').trim()), ref: 'sync:' + key, note: text(String(values.note ?? '').slice(0, LIMITS.note)) }, String(by || '').slice(0, 60));
      for (const t of ['stock', 'orders']) { try { core.sync?.changed(tenant, 'inventory:' + t); } catch {} }
      return { id: result.id };
    },
    update(tenant, tableId, rowId, values) {
      ensure();
      if (tableId !== 'moves') fail(409, '这张表只能读');
      const row = store.get('movements', { tenant, id: String(rowId) }) || fail(404, '没有这笔出入库');
      const p = store.get('products', { tenant, id: row.product });
      const now = { code: p?.code || '', kind: KIND_TEXT[row.kind], qty: row.kind === 'adjust' ? row.qty : Math.abs(row.qty), reason: REASON_TEXT[row.reason] || row.reason, day: row.day, note: open(row.data).note || '' };
      const differs = Object.entries(values).filter(([k]) => k in now).some(([k, v]) => String(v ?? '').trim().toUpperCase() !== String(now[k]).toUpperCase() && !(k === 'qty' && Number(v) === now.qty) && !(k === 'kind' && textOf(KIND_TEXT, String(v).trim()) === row.kind) && !(k === 'reason' && textOf(REASON_TEXT, String(v).trim()) === row.reason));
      if (differs) fail(409, '记过的出入库不能改：请另登记一笔调整');
      return { changed: [] };
    },
  });
  const parseLines = (value) => {
    try { const lines = JSON.parse(value); if (Array.isArray(lines)) return lines; } catch {}
    fail(400, M.lines);
  };
  const tools = {
    inventory_stock({ tenant, member, arguments: args }) {
      const { products: list } = view(tenant, member);
      const keyword = String(args.keyword || '').trim().toLowerCase();
      const hits = list.filter((p) => p.active && (!args.lowOnly || p.low) && (!keyword || p.code.toLowerCase().includes(keyword) || p.name.toLowerCase().includes(keyword) || p.category.toLowerCase().includes(keyword)));
      const result = { count: hits.length, products: hits.slice(0, 100).map(({ id, revision, active, note, ...p }) => p), truncated: hits.length > 100,
        // E1: the figures above follow these definitions, worked out by the system: quote them, do not recompute.
        definitions: DEFINITIONS, asOf: ctx.now() };
      // An empty book is not "nothing is low": without this a model answered "all stock is sufficient" from no data.
      if (!list.some((p) => p.active)) result.note = '库存账里还没有任何物料，无法判断库存是否充足或缺货。请如实告诉用户这一点，不要说库存充足。';
      return result;
    },
    // 2B: explode a product or an order into parts and compare with stock; the figures are worked out here.
    inventory_bom_explode({ tenant, arguments: args }) {
      const body = args.orderNo ? { order: String(args.orderNo) } : { items: [{ code: String(args.productCode || ''), qty: args.quantity ?? 1 }] };
      const result = explodeFor(tenant, body);
      if (!result.items.some((i) => i.version)) result.note = '这个产品还没有启用的 BOM，所以零件清单就是它自己。请如实告诉用户需要先维护 BOM。';
      return { ...result, tree: undefined, parts: result.parts.slice(0, 100), truncated: result.parts.length > 100 };
    },
    // E5: parts issued to production less than finished goods made through it require.
    inventory_issue_check({ tenant, arguments: args }) {
      return issueCheck(tenant, [1, 7, 30].includes(Number(args.days)) ? Number(args.days) : 7);
    },
    inventory_movements({ tenant, arguments: args }) {
      const row = args.productCode ? byCode(tenant, args.productCode) || fail(404, M.noProduct) : null;
      return { movements: movements(tenant, { product: row?.id, days: args.days || 30, limit: 100 }).map(({ id, ...m }) => m) };
    },
    inventory_orders({ tenant, member, arguments: args }) {
      const list = orders(tenant, { kind: args.kind, state: args.state, limit: 50 }).map((row) => orderView(row, isAdmin(member.role) || member.role === 'member'));
      const party = String(args.party || '').trim();
      const result = { orders: party ? list.filter((o) => o.party.includes(party)) : list };
      // No order at all in the book: the company may keep its orders elsewhere (a data table, the ERP).
      if (!store.find('orders', { tenant }, { limit: 1 }).length) result.note = '进销存里还没有任何采购或销售订单。订单可能记在数据表或 ERP 里，请用查数据表的工具再查，不要回答订单不存在。';
      return result;
    },
    inventory_record_movement({ tenant, member, user, arguments: args, approval }) {
      if (!canRecord(tenant, member.role)) fail(403, M.record);
      const row = byCode(tenant, args.productCode) || fail(404, M.noProduct);
      const qty = num(args.quantity, { positive: true, max: LIMITS.quantity }) ?? fail(400, M.quantity);
      return once(tenant, approval, () => addMovement(tenant, { product: row.id, kind: args.kind, reason: args.reason || (args.kind === 'in' ? 'other' : 'other'), qty, day: today(), note: text(args.note, LIMITS.note) }, user.name));
    },
    inventory_create_order({ tenant, member, user, arguments: args, approval }) {
      if (!canRecord(tenant, member.role)) fail(403, M.record);
      return once(tenant, approval, () => createOrder(tenant, { kind: args.kind, party: args.party, note: args.note, lines: parseLines(args.lines).map((line) => ({ code: line.code ?? line.productCode, qty: line.qty ?? line.quantity, price: line.price })) }, user.name));
    },
  };

  return {
    routes: { inventory: route },
    tools,
    // The customer or supplier of every order, for the privacy shield.
    partyNames({ tenant }) {
      ensure();
      const out = new Set();
      for (let offset = 0; ; offset += 1000) {
        const rows = store.find('orders', { tenant }, { orderBy: 'id', limit: 1000, offset });
        for (const row of rows) out.add(open(row.data).party || '');
        if (rows.length < 1000) return [...out];
      }
    },
    metrics({ tenant, member }) {
      ensure();
      const { summary: s, products: list } = view(tenant, member);
      const money = isAdmin(member.role);
      const value = money ? list.reduce((sum, p) => sum + (p.cost ?? 0) * Math.max(0, p.stock), 0) : null;
      // Movements per day over the last two weeks, for a small chart.
      const since = dayAgo(13);
      const perDay = new Map(core.all('SELECT day, SUM(CASE WHEN qty>0 THEN qty ELSE 0 END) AS inbound, SUM(CASE WHEN qty<0 THEN -qty ELSE 0 END) AS outbound FROM "' + prefix + 'movements" WHERE tenant=? AND day>=? AND kind<>? GROUP BY day', tenant, since, 'adjust').map((r) => [r.day, r]));
      const days = Array.from({ length: 14 }, (_, i) => dayAgo(13 - i));
      return [
        { id: 'inventory:low', title: { 'zh-CN': '可用库存低于安全库存', ja: '有効在庫が安全在庫割れ', en: 'Available below safety stock' }, value: s.low, unit: { 'zh-CN': '个商品', ja: '品目', en: 'items' }, tone: s.low ? 'warn' : 'good', link: '/plugins/inventory/index.html',
          list: list.filter((p) => p.low).slice(0, 8).map((p) => ({ label: p.code + ' ' + p.name, value: p.available + (p.unit || '') + ' / ' + p.safety })) },
        { id: 'inventory:orders', title: { 'zh-CN': '未完成的订单', ja: '未完了の注文', en: 'Open orders' }, value: s.openPurchases + s.openSales, detail: { 'zh-CN': `采购 ${s.openPurchases} · 销售 ${s.openSales}`, ja: `仕入 ${s.openPurchases}・販売 ${s.openSales}`, en: `${s.openPurchases} purchase · ${s.openSales} sales` } },
        ...(value !== null ? [{ id: 'inventory:value', title: { 'zh-CN': '库存金额（按成本）', ja: '在庫金額（原価）', en: 'Stock value (at cost)' }, value: Math.round(value * 100) / 100, format: 'money' }] : []),
        { id: 'inventory:flow', title: { 'zh-CN': '近 14 天出入库数量', ja: '直近 14 日の入出庫数量', en: 'Stock in and out, last 14 days' }, kind: 'bar',
          series: [
            { name: { 'zh-CN': '入库', ja: '入庫', en: 'In' }, points: days.map((day) => ({ label: day.slice(5), value: Math.round((perDay.get(day)?.inbound || 0) * 100) / 100 })) },
            { name: { 'zh-CN': '出库', ja: '出庫', en: 'Out' }, points: days.map((day) => ({ label: day.slice(5), value: Math.round((perDay.get(day)?.outbound || 0) * 100) / 100 })) },
          ] },
      ];
    },
    purgeTenant({ tenant }) {
      ensure();
      for (const name of ['movements', 'orders', 'products', 'settings', 'applied']) store.remove(name, { tenant });
    },
  };
}
