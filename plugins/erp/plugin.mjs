// ERP connector: barcode scanning in factories and warehouses, kept in step with the company's ERP.
//
// The ERP is the book of record. Zhizhu keeps the scans (who scanned what, where, when, and whether the
// ERP has taken it) and a cached copy of the ERP's items and stock for the pages and the assistant.
//   scan  -> stored here first (status pending) -> sent to the ERP through its adapter, retried until it
//            is taken; the scan id is the idempotency key, so a repeated scan or a retry is booked once.
//   ERP   -> webhook when the ERP has one, otherwise an incremental pull by "updated since" every N seconds.
// Where the ERP and the cache disagree, the ERP wins; the difference is logged for the administrators.
// Sites: a company has factories, a factory has warehouses. One ERP for all (its organisation codes map to
// factories) or one ERP per factory: both are connections here, chosen per factory.
// Scanning devices (phones, PDAs, scanners in keyboard mode on a small page) are paired once and carry
// their factory and warehouse; they post to /hooks/erp/<tenant>/scan with their device token.
import crypto from 'node:crypto';
import { parseIsolated } from '../../modules/knowledge/parsers/parse-service.mjs';
import { ADAPTERS, AdapterError, mapItem, filesDir, checkQuery, OUT_COLUMNS, inspectDatabase, buildDatabaseQueries, previewDatabase } from './adapters.mjs';
import { gs1Scan } from './gs1.mjs';

export const LIMITS = Object.freeze({ sites: 200, connections: 20, devices: 500, barcodes: 20000, items: 50000, scanQty: 1e9, attempts: 20, list: 500 });
export const ADAPTER_NAMES = Object.freeze(['demo', 'rest', 'erpnext', 'dolibarr', 'files', 'database']);
export const MESSAGES = Object.freeze({
  owner: '只有企业负责人可以修改 ERP 连接、工厂和设备',
  manage: '只有管理员和编辑者可以管理 ERP 连接器',
  noSite: '没有这个工厂或仓库',
  siteCode: '编码应为 1–40 个字母、数字、短横线、下划线或点',
  siteName: '名称应为 1–60 个字',
  siteKind: '类型应为工厂或仓库；仓库要属于一个工厂',
  siteDuplicate: '已有相同编码的工厂或仓库',
  siteUsed: '这个工厂或仓库还有仓库、设备、连接或扫描记录，不能删除',
  siteLimit: '工厂和仓库数量已达上限',
  connName: '连接名称应为 1–60 个字',
  adapter: '连接方式无效',
  noConnection: '没有这个连接',
  connLimit: '连接数量已达上限',
  config: '连接设置无效',
  interval: '同步间隔应为 10–3600 秒',
  factoryTaken: '这个工厂已经有一个 ERP 连接',
  noDevice: '没有这个设备，或设备已停用',
  deviceName: '设备名称应为 1–60 个字',
  deviceSite: '设备要绑定一个工厂和它下面的一个仓库',
  deviceLimit: '设备数量已达上限',
  barcode: '条码应为 1–80 个字',
  code: '物料编码应为 1–60 个字',
  barcodeDuplicate: '这个条码已经有对应的物料',
  barcodeLimit: '条码对照已达上限',
  noBarcode: '没有这条条码对照',
  scan: '扫描内容无效',
  qty: '数量须为大于 0 的数字',
  direction: '方向应为入库或出库',
  noScan: '没有这条扫描记录',
  scanState: '这条记录已经同步，不能重试',
  unmapped: '条码没有对应的物料，已记下，等管理员补上对照后自动同步',
  noErp: '这个工厂还没有可用的 ERP 连接',
  factoryAccess: '你没有这个工厂的权限',
  transfer: '调拨要有物料、数量和两个不同的仓库',
  changed: '数据已变化，请刷新后重试',
  noDiff: '没有这条差异',
});
const M = MESSAGES;
const SITE_CODE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/;
const STATUSES = ['pending', 'synced', 'failed', 'manual', 'exported', 'unmapped'];
const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const clean = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
// Waiting time before the n-th retry: 10 s doubling to at most 30 minutes.
export const backoff = (attempts) => Math.min(1800, 10 * 2 ** Math.max(0, attempts - 1)) * 1000;

export function install(ctx) {
  const { store, fail, core } = ctx;
  let declared = false;
  function ensure() {
    if (declared) return;
    const table = (name, columns, primaryKey, indexes = [['tenant']]) => store.define(name, columns, { primaryKey, notNull: ['tenant'], indexes });
    table('sites', { id: 'TEXT', tenant: 'TEXT', kind: 'TEXT', code: 'TEXT', code_key: 'TEXT', name: 'TEXT', parent: 'TEXT', erp_org: 'TEXT', erp_code: 'TEXT', created: 'TEXT' }, ['id']);
    table('connections', { id: 'TEXT', tenant: 'TEXT', name: 'TEXT', adapter: 'TEXT', config: 'TEXT', secret: 'TEXT', factory: 'TEXT', interval_s: 'INTEGER', webhook_secret: 'TEXT', cursor: 'TEXT', last_pull: 'TEXT', last_ok: 'TEXT', last_error: 'TEXT', enabled: 'INTEGER', revision: 'INTEGER', created: 'TEXT' }, ['id']);
    table('items', { id: 'TEXT', tenant: 'TEXT', connection: 'TEXT', code: 'TEXT', name: 'TEXT', unit: 'TEXT', warehouse: 'TEXT', org: 'TEXT', qty: 'REAL', safety: 'REAL', item_safety: 'REAL', updated: 'TEXT', seen: 'TEXT' }, ['id'], [['tenant'], ['tenant', 'code'], ['tenant', 'connection']]);
    table('barcodes', { id: 'TEXT', tenant: 'TEXT', factory: 'TEXT', barcode: 'TEXT', code: 'TEXT', created: 'TEXT' }, ['id']);
    table('devices', { id: 'TEXT', tenant: 'TEXT', name: 'TEXT', factory: 'TEXT', warehouse: 'TEXT', token_hash: 'TEXT', created: 'TEXT', last_seen: 'TEXT', active: 'INTEGER' }, ['id'], [['tenant'], ['token_hash']]);
    table('scans', {
      id: 'TEXT', tenant: 'TEXT', client_id: 'TEXT', source: 'TEXT', device: 'TEXT', device_name: 'TEXT', worker: 'TEXT', barcode: 'TEXT', code: 'TEXT', name: 'TEXT', qty: 'REAL', direction: 'TEXT',
      factory: 'TEXT', warehouse: 'TEXT', warehouse_code: 'TEXT', lot: 'TEXT', expiry: 'TEXT', serial: 'TEXT', status: 'TEXT', attempts: 'INTEGER', next_try: 'INTEGER', last_error: 'TEXT', erp_ref: 'TEXT', connection: 'TEXT', created: 'TEXT', synced: 'TEXT', note: 'TEXT',
    }, ['id'], [['tenant'], ['status', 'next_try'], ['tenant', 'client_id'], ['tenant', 'status'], ['tenant', 'factory', 'created'], ['tenant', 'created']]);
    table('diffs', { id: 'TEXT', tenant: 'TEXT', connection: 'TEXT', code: 'TEXT', warehouse: 'TEXT', expected: 'REAL', actual: 'REAL', at: 'TEXT', resolved: 'TEXT' }, ['id'], [['tenant', 'at'], ['tenant', 'resolved', 'at']]);
    table('logs', { id: 'TEXT', tenant: 'TEXT', at: 'TEXT', kind: 'TEXT', text: 'TEXT' }, ['id'], [['tenant', 'at']]);
    table('access', { id: 'TEXT', tenant: 'TEXT', user_id: 'TEXT', factories: 'TEXT' }, ['id']);
    table('applied', { id: 'TEXT', tenant: 'TEXT', result: 'TEXT', created: 'TEXT' }, ['id']);
    table('demo_stock', { id: 'TEXT', tenant: 'TEXT', code: 'TEXT', name: 'TEXT', unit: 'TEXT', warehouse: 'TEXT', org: 'TEXT', qty: 'REAL', updated: 'TEXT' }, ['id']);
    table('demo_moves', { id: 'TEXT', tenant: 'TEXT', ref: 'TEXT', created: 'TEXT' }, ['id']);
    declared = true;
  }
  // The store returns at most 1000 rows a call: larger reads go page by page.
  function findAll(name, where, max, options = {}) {
    const out = [];
    for (let offset = 0; out.length < max; offset += 1000) {
      const page = store.find(name, where, { ...options, limit: Math.min(1000, max - out.length), offset });
      out.push(...page);
      if (page.length < 1000) break;
    }
    return out;
  }
  const isAdmin = (role) => role === 'owner' || role === 'editor';
  const owner = (member) => member.role === 'owner' || fail(403, M.owner);
  const admin = (member) => isAdmin(member.role) || fail(403, M.manage);
  // The log keeps the latest 5000 entries of a company.
  function log(tenant, kind, text) {
    store.insert('logs', { id: ctx.id(), tenant, at: ctx.now(), kind, text: String(text).slice(0, 500) });
    if (Math.random() < 0.02 && store.count('logs', { tenant }) > 5000)
      for (const row of store.find('logs', { tenant }, { limit: 500, orderBy: 'at' })) store.remove('logs', { id: row.id });
  }

  // ---- sites and access ----
  const sites = (tenant) => store.find('sites', { tenant }, { limit: LIMITS.sites + 10 });
  const site = (tenant, id) => (id ? store.get('sites', { id, tenant }) : undefined);
  const siteByCode = (tenant, code) => store.get('sites', { tenant, code_key: String(code || '').toLowerCase() });
  // What the assistant passes as a factory: its code, or how people call it ("SQL Server 工厂", "第一工厂", "MS 工厂").
  function factoryNamed(tenant, value) {
    const v = String(value || '').trim();
    const byCode = siteByCode(tenant, v);
    if (byCode?.kind === 'factory') return byCode;
    const plain = (x) => String(x || '').toLowerCase().replace(/\s+/g, '').replace(/(工厂|工場|factory|plant)$/u, '');
    const factories = store.find('sites', { tenant, kind: 'factory' }, { limit: 500 }), wanted = plain(v);
    return factories.find((f) => plain(f.name) === wanted || plain(f.code) === wanted) || factories.find((f) => wanted && plain(f.name).includes(wanted)) || byCode || null;
  }
  // What is passed as a warehouse: its code here, or its code in the ERP or its name when only one warehouse has it
  // (the stock is listed by the ERP's codes, so that is what an assistant repeats). Two that fit: say so, never guess.
  function warehouseNamed(tenant, value) {
    const v = String(value || '').trim().toLowerCase(), byCode = siteByCode(tenant, v);
    if (byCode?.kind === 'warehouse') return byCode;
    const all = v ? store.find('sites', { tenant, kind: 'warehouse' }, { limit: 500 }) : [];
    for (const key of ['erp_code', 'name']) {
      const found = all.filter((w) => String(w[key] || '').trim().toLowerCase() === v);
      if (found.length > 1) fail(400, '不止一个仓库叫“' + clean(value, 40) + '”，请用知筑里的仓库编码：' + found.map((w) => w.code).join('、'));
      if (found.length) return found[0];
    }
    return null;
  }
  // Factories this member may see; null means all (administrators).
  function factoriesOf(tenant, member) {
    if (isAdmin(member.role)) return null;
    const row = store.get('access', { id: tenant + ':' + member.user });
    try { return row ? JSON.parse(row.factories) : []; } catch { return []; }
  }
  const sees = (allowed, factory) => allowed === null || allowed.includes(factory);
  // A warehouse's code in its ERP: the same as in 知筑 unless the company set another one (two factory ERPs may
  // both call a warehouse "01", while 知筑 needs codes that are unique in the company).
  const erpCode = (s) => s?.erp_code || s?.code || '';
  // The 知筑 warehouse an ERP warehouse code stands for; a factory's own ERP only speaks of that factory's warehouses.
  function warehouseOf(tenant, code, connection) {
    if (!code) return undefined;
    const key = String(code).toLowerCase();
    return sites(tenant).find((s) => s.kind === 'warehouse' && erpCode(s).toLowerCase() === key && (!connection?.factory || s.parent === connection.factory));
  }
  // The factory an ERP item belongs to: its warehouse's factory, else its organisation's, else the connection's.
  function itemFactory(tenant, item, connection) {
    const house = warehouseOf(tenant, item.warehouse, connection);
    if (house) return house.parent;
    const org = item.org && sites(tenant).find((s) => s.kind === 'factory' && s.erp_org && s.erp_org.toLowerCase() === item.org.toLowerCase());
    if (org) return org.id;
    return connection?.factory || '';
  }

  // ---- connections ----
  const connections = (tenant) => store.find('connections', { tenant }, { limit: LIMITS.connections + 5 });
  const connection = (tenant, id) => (id ? store.get('connections', { id, tenant }) : undefined);
  // The ERP that serves a factory: its own connection, else the one for the whole company.
  const connectionFor = (tenant, factory) => {
    const list = connections(tenant).filter((c) => c.enabled === 1);
    return list.find((c) => c.factory && c.factory === factory) || list.find((c) => !c.factory);
  };
  function live(row) {
    let config = {},
      secret = {};
    try { config = JSON.parse(row.config || '{}'); } catch {}
    try { secret = row.secret ? JSON.parse(core.vault.open(row.secret)) : {}; } catch {}
    return { id: row.id, tenant: row.tenant, config, secret, store, now: ctx.now };
  }
  const SECRET_KEYS = ['token', 'username', 'password', 'clientId', 'clientSecret'];
  // What the page shows of a connection: never a secret, only which ones are set.
  function connectionView(row) {
    const { config } = live(row);
    let secretKeys = [];
    try { secretKeys = row.secret ? Object.keys(JSON.parse(core.vault.open(row.secret))).filter((k) => SECRET_KEYS.includes(k)) : []; } catch {}
    const adapter = ADAPTERS[row.adapter];
    return {
      id: row.id, name: row.name, adapter: row.adapter, config, secretsSet: secretKeys, factory: row.factory || '', intervalSeconds: row.interval_s, enabled: row.enabled === 1,
      lastPull: row.last_pull || '', lastOk: row.last_ok || '', lastError: row.last_error || '', revision: row.revision, capabilities: adapter?.capabilities || {},
      webhook: adapter?.capabilities.webhook ? { url: (core.hookOrigin || '') + '/hooks/erp/' + row.tenant + '/erp?c=' + row.id, secretSet: !!row.webhook_secret } : null,
    };
  }
  // Settings are checked per way of connecting; secrets are sealed with the core's key.
  function readConfig(adapter, raw) {
    const c = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const json = JSON.stringify(c);
    if (json.length > 20000) fail(400, M.config);
    if (adapter === 'rest') {
      let url;
      try { url = new URL(c.baseUrl); } catch { fail(400, 'ERP 的接口地址无效'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) fail(400, 'ERP 的接口地址须为 http(s)，且不含账号密码');
      if (!['none', 'header', 'bearer', 'basic', 'oauth2'].includes(c.auth || 'none')) fail(400, '认证方式无效');
      if (c.auth === 'oauth2') { try { if (!['http:', 'https:'].includes(new URL(c.tokenUrl).protocol)) throw 0; } catch { fail(400, '取令牌的地址无效'); } }
      if (!c.items?.path) fail(400, '要填写“读取物料”的接口路径');
      if (c.push?.body) { try { JSON.parse(c.push.body.replace(/\{\{\s*[a-zA-Z]+\s*\}\}/g, '0')); } catch { fail(400, '写入的请求模板不是有效的 JSON'); } }
      if (c.transfer?.body) { try { JSON.parse(c.transfer.body.replace(/\{\{\s*[a-zA-Z]+\s*\}\}/g, '0')); } catch { fail(400, '调拨单的请求模板不是有效的 JSON'); } }
    }
    if (adapter === 'erpnext') {
      let url;
      try { url = new URL(c.baseUrl); } catch { fail(400, 'ERPNext 的站点地址无效'); }
      // The key and secret travel in a header: plain http is only for an ERPNext on this machine or network.
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) fail(400, 'ERPNext 的站点地址须为 http(s)，且不含账号密码');
      if (c.company !== undefined && typeof c.company !== 'string') fail(400, M.config);
      return { baseUrl: url.origin, ...(clean(c.company, 140) ? { company: clean(c.company, 140) } : {}) };
    }
    if (adapter === 'dolibarr') {
      let url;
      try { url = new URL(c.baseUrl); } catch { fail(400, 'Dolibarr 的站点地址无效'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) fail(400, 'Dolibarr 的站点地址须为 http(s)，且不含账号密码');
      // Dolibarr is often installed in a folder of the site; an address copied from a page or from the API explorer is cut back to it.
      return { baseUrl: url.origin + url.pathname.replace(/\/(api\/.*|[^/]*\.php)$/, '').replace(/\/+$/, '') };
    }
    if (adapter === 'demo') return { ...(c.down === true ? { down: true } : {}), ...(['zh-CN', 'ja', 'en'].includes(c.lang) ? { lang: c.lang } : {}) };
    if (adapter === 'files') {
      filesDir(c.folder);
      if (c.encoding && !['utf-8', 'shift_jis', 'gbk'].includes(c.encoding)) fail(400, '文字编码应为 utf-8、shift_jis 或 gbk');
      if (c.outColumns !== undefined && (!Array.isArray(c.outColumns) || !c.outColumns.length || c.outColumns.some((x) => !OUT_COLUMNS.includes(x)))) fail(400, '导入文件的列只能是 ' + OUT_COLUMNS.join('、'));
    }
    if (adapter === 'database') {
      if (!['postgres', 'mysql', 'sqlserver'].includes(c.database || 'postgres')) fail(400, '数据库类型无效');
      if (!clean(c.host, 200)) fail(400, '要填写数据库地址');
      checkQuery(c.itemsQuery);
      if (c.stockQuery) checkQuery(c.stockQuery);
    }
    return c;
  }
  function saveConnection(tenant, member, user, id, body) {
    owner(member);
    const before = id ? connection(tenant, id) || fail(404, M.noConnection) : null;
    if (before && body.revision !== before.revision) fail(409, M.changed);
    if (!before && connections(tenant).length >= LIMITS.connections) fail(409, M.connLimit);
    const name = clean(body.name ?? before?.name, 60) || fail(400, M.connName),
      adapter = body.adapter ?? before?.adapter;
    if (!ADAPTER_NAMES.includes(adapter)) fail(400, M.adapter);
    const config = body.config === undefined && before ? JSON.parse(before.config) : readConfig(adapter, body.config);
    const interval = body.intervalSeconds ?? before?.interval_s ?? 30;
    if (!Number.isInteger(interval) || interval < 10 || interval > 3600) fail(400, M.interval);
    const factory = body.factory === undefined ? before?.factory || '' : String(body.factory || '');
    if (factory && site(tenant, factory)?.kind !== 'factory') fail(400, M.noSite);
    if (connections(tenant).some((c) => c.id !== before?.id && (c.factory || '') === factory)) fail(409, factory ? M.factoryTaken : '已经有一个服务全公司的 ERP 连接，其他连接要指定工厂');
    // Secrets: a key sent replaces the saved one, an empty value removes it, a missing key keeps it.
    let secret = {};
    try { secret = before?.secret ? JSON.parse(core.vault.open(before.secret)) : {}; } catch {}
    if (body.secret && typeof body.secret === 'object')
      for (const key of SECRET_KEYS) if (typeof body.secret[key] === 'string') { if (body.secret[key]) secret[key] = body.secret[key].slice(0, 4000); else delete secret[key]; }
    const row = {
      id: before?.id || ctx.id(), tenant, name, adapter, config: JSON.stringify(config), secret: Object.keys(secret).length ? core.vault.seal(JSON.stringify(secret)) : '', factory, interval_s: interval,
      webhook_secret: before?.webhook_secret || '', cursor: adapter === before?.adapter && (config.itemsQuery || '') === (JSON.parse(before?.config || '{}').itemsQuery || '') ? before?.cursor || '' : '', last_pull: before?.last_pull || '', last_ok: before?.last_ok || '', last_error: '',
      enabled: typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : (before?.enabled ?? 1), revision: (before?.revision || 0) + 1, created: before?.created || ctx.now(),
    };
    store.upsert('connections', row);
    ctx.audit(tenant, user.id, (before ? '修改' : '新建') + ' ERP 连接 ' + name + '（' + adapter + '）');
    log(tenant, 'config', (before ? '修改' : '新建') + '连接 ' + name);
    return connectionView(row);
  }

  // ---- items (the cached copy of the ERP) ----
  const stockChanged = (tenant) => { try { core?.sync?.changed(tenant, 'erp:stock'); } catch {} };
  // A factory's own ERP speaks for that factory: lines for another factory's warehouses are left to that factory's ERP.
  function applyItems(tenant, conn, items) {
    const now = ctx.now();
    let changed = 0;
    const fellShort = [];
    store.transaction(() => {
      for (const item of items) {
        if (conn.factory && !warehouseOf(tenant, item.warehouse, conn) && warehouseOf(tenant, item.warehouse, null)) continue;
        const id = tenant + ':' + conn.id + ':' + item.code + ':' + (item.warehouse || '');
        const before = store.get('items', { id });
        if (before && before.qty === item.qty && (before.safety ?? null) === (item.safety ?? before.safety ?? null) && (before.item_safety ?? null) === (item.itemSafety ?? before.item_safety ?? null) && before.name === (item.name || before.name) && before.updated === (item.updated || before.updated)) { store.update('items', { seen: now }, { id }); continue; }
        if (!before && store.count('items', { tenant }) >= LIMITS.items) break;
        // Just went below its safety stock (or arrived below it): the factory's people hear of it once, at once.
        const safety = item.safety ?? before?.safety ?? null, qty = item.qty ?? before?.qty ?? null;
        const wasShort = before && before.safety != null && before.qty != null && before.qty < before.safety;
        if (safety != null && qty != null && qty < safety && !wasShort) {
          // A level for the item as a whole is told as such: all warehouses together against the level.
          const whole = item.itemSafety ?? before?.item_safety ?? null;
          fellShort.push(whole > 0 ? { ...item, qty: Math.round((whole - safety + qty) * 1000) / 1000, safety: whole, whole: true } : { ...item, qty, safety });
        }
        store.upsert('items', { id, tenant, connection: conn.id, code: item.code, name: item.name || before?.name || '', unit: item.unit || before?.unit || '', warehouse: item.warehouse || '', org: item.org || '', qty: item.qty ?? before?.qty ?? null, safety: item.safety ?? before?.safety ?? null, item_safety: item.itemSafety ?? before?.item_safety ?? null, updated: item.updated || before?.updated || '', seen: now });
        changed++;
      }
    });
    if (fellShort.length) shortageNotice(tenant, conn, fellShort);
    // Rules that copy the stock elsewhere run now, not at their own interval.
    if (changed) stockChanged(tenant);
    return changed;
  }
  // A shortage goes to the people of the factory it is in: administrators and editors, and the members whose ERP
  // access includes that factory. Urgent: by email, push and webhook at once, not in the morning digest.
  function shortageNotice(tenant, conn, list) {
    const notify = ctx.core.notifications?.notify;
    if (!notify) return;
    const byFactory = new Map();
    for (const item of list) {
      const f = itemFactory(tenant, item, conn) || '';
      byFactory.set(f, [...(byFactory.get(f) || []), item]);
    }
    const members = ctx.core.all("SELECT user,role FROM members WHERE tenant=? AND role<>'implementer'", tenant);
    for (const [factory, items] of byFactory) {
      const f = factory ? site(tenant, factory) : null;
      const users = members.filter((m) => isAdmin(m.role) || (factory && sees(factoriesOf(tenant, m), factory))).map((m) => m.user);
      const where = f ? f.code + ' ' + f.name : '';
      const body = items.slice(0, 10).map((i) => i.code + (i.name ? ' ' + i.name : '') + '：' + i.qty + ' / ' + i.safety + (i.unit ? ' ' + i.unit : '') + (i.warehouse && !i.whole ? '（' + i.warehouse + '）' : '')).join('\n') + (items.length > 10 ? '\n… ' + items.length : '');
      try {
        notify(tenant, users, { kind: 'plugin', urgent: true, link: '/plugins/erp/index.html', matter: 'erp:low:' + (f ? f.id : ''), body,
          title: { 'zh-CN': (where ? where + '：' : '') + items.length + ' 个物料低于安全库存', ja: (where ? where + '：' : '') + '安全在庫を下回った品目 ' + items.length + ' 件', en: (where ? where + ': ' : '') + items.length + ' items below safety stock' } });
      } catch {}
    }
  }
  const pulling = new Set();
  async function pull(tenant, connId) {
    const row = connection(tenant, connId);
    if (!row || pulling.has(row.id)) return { skipped: true };
    const adapter = ADAPTERS[row.adapter];
    pulling.add(row.id);
    try {
      // A chosen text encoding applies to CSV files only; Excel files carry their own.
      const parse = (name, buffer, encoding) => parseIsolated(name, buffer, { workbook: true, encoding: /\.csv$/i.test(name) ? encoding : 'utf-8' });
      const result = await adapter.pull(live(row), row.cursor || '', { parse });
      const changed = applyItems(tenant, row, result.items);
      store.update('connections', { cursor: result.cursor || row.cursor || '', last_pull: ctx.now(), last_ok: ctx.now(), last_error: '' }, { id: row.id, tenant });
      if (changed) log(tenant, 'pull', row.name + '：更新 ' + changed + ' 个物料');
      return { items: result.items.length, changed };
    } catch (error) {
      const message = error instanceof AdapterError || Number.isInteger(error?.status) ? error.message : '读取失败';
      if (!(error instanceof AdapterError)) ctx.log('erp_pull_failed', String(error?.message || error));
      if (row.last_error !== message) log(tenant, 'error', row.name + '：' + message);
      store.update('connections', { last_pull: ctx.now(), last_error: message }, { id: row.id, tenant });
      return { error: message };
    } finally {
      pulling.delete(row.id);
    }
  }

  // ---- scans and the send queue ----
  // A GS1 barcode is looked up by its item number (14 digits, or the 13-digit JAN/EAN inside it).
  function codeFor(tenant, factory, barcode) {
    const gs1 = gs1Scan(barcode);
    if (gs1) {
      for (const key of gs1.keys) { const code = codeFor(tenant, factory, key); if (code) return code; }
      return '';
    }
    const mapped = store.get('barcodes', { id: tenant + ':' + factory + ':' + barcode.toLowerCase() }) || store.get('barcodes', { id: tenant + '::' + barcode.toLowerCase() });
    if (mapped) return mapped.code;
    // A barcode that is itself an ERP item code needs no mapping.
    return store.find('items', { tenant, code: barcode }, { limit: 1 })[0]?.code || '';
  }
  const itemName = (tenant, code) => store.find('items', { tenant, code }, { limit: 1 })[0]?.name || '';
  function addScan(tenant, fields) {
    const id = ctx.id();
    const code = fields.code || codeFor(tenant, fields.factory, fields.barcode);
    store.insert('scans', {
      id, tenant, client_id: fields.clientId || id, source: fields.source || 'scan', device: fields.device || '', device_name: fields.deviceName || '', worker: fields.worker || '', barcode: fields.barcode || code,
      code, name: code ? itemName(tenant, code) : '', qty: fields.qty, direction: fields.direction, factory: fields.factory, warehouse: fields.warehouse, warehouse_code: erpCode(site(tenant, fields.warehouse)) || fields.warehouseCode || '', lot: fields.lot || '', expiry: fields.expiry || '', serial: fields.serial || '',
      status: code ? 'pending' : 'unmapped', attempts: 0, next_try: Date.now(), last_error: code ? '' : M.unmapped, erp_ref: '', connection: '', created: ctx.now(), synced: '', note: fields.note || '',
    });
    return store.get('scans', { id });
  }
  // Sends one scan; the scan's id goes with it so the ERP books it once whatever happens.
  // The cached stock follows the ERP: its own figure when it gives one (a difference is logged), else our arithmetic.
  function followStock(row, conn, stock) {
    const key = row.tenant + ':' + conn.id + ':' + row.code + ':' + row.warehouse_code,
      cached = store.get('items', { id: key }),
      delta = row.direction === 'out' ? -row.qty : row.qty;
    if (!cached) return;
    const expected = cached.qty === null ? null : Math.round((cached.qty + delta) * 10000) / 10000;
    const actual = Number.isFinite(stock) ? stock : expected;
    if (expected !== null && actual !== null && actual !== expected) {
      store.insert('diffs', { id: ctx.id(), tenant: row.tenant, connection: conn.id, code: row.code, warehouse: row.warehouse_code, expected, actual, at: ctx.now(), resolved: '' });
      log(row.tenant, 'diff', row.code + '（' + row.warehouse_code + '）：知筑算出 ' + expected + '，ERP 是 ' + actual + '，以 ERP 为准');
    }
    store.update('items', { qty: actual, seen: ctx.now() }, { id: key });
    if (actual !== cached.qty) stockChanged(row.tenant);
  }
  // The other half of an approved transfer (out ↔ in), when both halves go to the same ERP.
  function transferPair(row, conn) {
    const m = /^(transfer:.+):(out|in)$/.exec(row.client_id || '');
    if (row.source !== 'transfer' || !m) return null;
    const other = store.find('scans', { tenant: row.tenant, client_id: m[1] + ':' + (m[2] === 'out' ? 'in' : 'out') }, { limit: 1 })[0];
    if (!other || !['pending', 'failed'].includes(other.status) || connectionFor(row.tenant, other.factory)?.id !== conn.id) return null;
    return { key: m[1], out: m[2] === 'out' ? row : other, into: m[2] === 'out' ? other : row };
  }
  async function send(row) {
    // Another round (or the other half of a transfer) may have sent it meanwhile.
    if (store.get('scans', { id: row.id, tenant: row.tenant })?.status !== 'pending') return 'skip';
    const conn = connectionFor(row.tenant, row.factory);
    const update = (fields) => store.update('scans', fields, { id: row.id, tenant: row.tenant });
    if (!conn) return update({ last_error: M.noErp, next_try: Date.now() + 60000 }), 'waiting';
    const adapter = ADAPTERS[conn.adapter];
    const writes = adapter.writes ? adapter.writes(live(conn).config) : adapter.capabilities.push;
    if (!writes) return update({ status: 'manual', connection: conn.id, last_error: '这个 ERP 连接只能读取：请导出扫描记录，在 ERP 里导入' }), 'manual';
    // A transfer whose two warehouses share an ERP that takes transfer orders goes as one document.
    const pair = adapter.transfers?.(live(conn).config) ? transferPair(row, conn) : null;
    if (pair) {
      const both = (fields) => { for (const r of [pair.out, pair.into]) store.update('scans', fields, { id: r.id, tenant: r.tenant }); };
      const t = { id: pair.key, code: pair.out.code, qty: pair.out.qty, from: pair.out.warehouse_code, to: pair.into.warehouse_code, lot: pair.out.lot || '', note: pair.out.note || '', worker: pair.out.worker, time: pair.out.created };
      try {
        const result = await adapter.transfer(live(conn), t);
        both({ status: 'synced', connection: conn.id, erp_ref: String(result.ref || '').slice(0, 120), synced: ctx.now(), last_error: '' });
        followStock(pair.out, conn, null);
        followStock(pair.into, conn, null);
        return 'synced';
      } catch (error) {
        const retry = !(error instanceof AdapterError) || error.retry,
          attempts = (row.attempts || 0) + 1,
          message = error instanceof AdapterError || Number.isInteger(error?.status) ? error.message : '发送失败';
        const failed = !retry || attempts >= LIMITS.attempts;
        both({ status: failed ? 'failed' : 'pending', attempts, next_try: Date.now() + backoff(attempts), last_error: message, connection: conn.id });
        if (failed) log(row.tenant, 'error', '调拨单 ' + t.code + ' × ' + t.qty + '（' + t.from + ' → ' + t.to + '）没能写进 ERP：' + message);
        return failed ? 'failed' : 'retry';
      }
    }
    const movement = { id: row.id, code: row.code, warehouse: row.warehouse_code, direction: row.direction, qty: row.qty, barcode: row.barcode, lot: row.lot || '', expiry: row.expiry || '', serial: row.serial || '', device: row.device_name, worker: row.worker, time: row.created, source: row.source };
    try {
      const result = await adapter.push(live(conn), movement);
      update({ status: 'synced', connection: conn.id, erp_ref: String(result.ref || '').slice(0, 120), synced: ctx.now(), last_error: '' });
      followStock(row, conn, result.stock);
      return 'synced';
    } catch (error) {
      const retry = !(error instanceof AdapterError) || error.retry,
        attempts = (row.attempts || 0) + 1,
        message = error instanceof AdapterError || Number.isInteger(error?.status) ? error.message : '发送失败';
      if (!(error instanceof AdapterError)) ctx.log('erp_push_failed', String(error?.message || error));
      const failed = !retry || attempts >= LIMITS.attempts;
      update({ status: failed ? 'failed' : 'pending', attempts, next_try: Date.now() + backoff(attempts), last_error: message, connection: conn.id });
      if (failed) log(row.tenant, 'error', '扫描 ' + row.code + ' × ' + row.qty + ' 没能写进 ERP：' + message);
      return failed ? 'failed' : 'retry';
    }
  }
  // One sender at a time; a caller that finds it busy waits for it and then runs its own round.
  let sending = null;
  async function drain(onlyTenant) {
    while (sending) await sending.catch(() => {});
    sending = drainOnce(onlyTenant);
    try { await sending; } finally { sending = null; }
  }
  async function drainOnce(onlyTenant) {
    {
      const due = store.find('scans', onlyTenant ? { tenant: onlyTenant, status: 'pending' } : { status: 'pending' }, { limit: 1000, orderBy: 'next_try' }).filter((row) => row.next_try <= Date.now()).sort((a, b) => a.created.localeCompare(b.created));
      const down = new Set();
      const touched = new Set();
      for (const row of due) {
        if (!ctx.settings(row.tenant).enabled) continue;
        const conn = connectionFor(row.tenant, row.factory);
        // One ERP that is down is not called again for its other scans in this round.
        if (conn && down.has(conn.id)) continue;
        const outcome = await send(row);
        if (outcome === 'retry' && conn) down.add(conn.id);
        if (outcome !== 'skip' && outcome !== 'retry') touched.add(row.tenant);
      }
      // What the ERP answered goes back to tables that copy the movements (状态、ERP 单号).
      for (const tenant of touched) movesChanged(tenant);
    }
  }
  const scanView = (row) => ({
    id: row.id, source: row.source, device: row.device_name, worker: row.worker, barcode: row.barcode, code: row.code, name: row.name, qty: row.qty, direction: row.direction,
    factory: row.factory, warehouse: row.warehouse, warehouseCode: row.warehouse_code, lot: row.lot || '', expiry: row.expiry || '', serial: row.serial || '', status: row.status, attempts: row.attempts, lastError: row.last_error, erpRef: row.erp_ref, connection: row.connection, created: row.created, synced: row.synced, note: row.note,
  });
  // Newest first; a member limited to some factories gets theirs only.
  function scanList(tenant, allowed, { status, factory, limit = 100 } = {}) {
    const max = Math.max(1, Math.min(Number(limit) || 100, LIMITS.list));
    if (factory && !sees(allowed, factory)) return [];
    const scopes = factory ? [factory] : allowed === null ? [null] : allowed;
    const rows = scopes.flatMap((f) => store.find('scans', { tenant, ...(f ? { factory: f } : {}), ...(status ? { status } : {}) }, { limit: max, orderBy: 'created', desc: true }));
    return rows.sort((a, b) => b.created.localeCompare(a.created)).slice(0, max).map(scanView);
  }
  // Mapping a barcode sends the scans that were waiting for it.
  function requeue(tenant, barcode, factory) {
    for (const row of findAll('scans', { tenant, status: 'unmapped' }, 20000)) {
      const keys = [row.barcode, ...(gs1Scan(row.barcode)?.keys || [])].map((x) => x.toLowerCase());
      if (!keys.includes(barcode.toLowerCase()) || (factory && row.factory !== factory)) continue;
      const code = codeFor(tenant, row.factory, row.barcode);
      if (code) store.update('scans', { code, name: itemName(tenant, code), status: 'pending', next_try: Date.now(), last_error: '' }, { id: row.id, tenant });
    }
  }

  // ---- overview by factory ----
  function overview(tenant, member) {
    const allowed = factoriesOf(tenant, member),
      all = sites(tenant),
      count = (factory, status) => store.count('scans', { tenant, factory, status });
    const factories = all.filter((s) => s.kind === 'factory' && sees(allowed, s.id)).map((f) => {
      const conn = connectionFor(tenant, f.id);
      return {
        id: f.id, code: f.code, name: f.name, erpOrg: f.erp_org || '', warehouses: all.filter((s) => s.parent === f.id).map((w) => ({ id: w.id, code: w.code, name: w.name, erpCode: erpCode(w) })),
        connection: conn ? { id: conn.id, name: conn.name, adapter: conn.adapter, lastOk: conn.last_ok || '', lastError: conn.last_error || '' } : null,
        backlog: { pending: count(f.id, 'pending'), failed: count(f.id, 'failed'), manual: count(f.id, 'manual'), unmapped: count(f.id, 'unmapped') },
        lastScan: store.find('scans', { tenant, factory: f.id }, { limit: 1, orderBy: 'created', desc: true })[0]?.created || '',
      };
    });
    const out = { role: member.role, canManage: isAdmin(member.role), isOwner: member.role === 'owner', factories, adapters: ADAPTER_NAMES };
    if (isAdmin(member.role)) {
      out.connections = connections(tenant).map(connectionView);
      out.devices = store.find('devices', { tenant }, { limit: LIMITS.devices }).map((d) => ({ id: d.id, name: d.name, factory: d.factory, warehouse: d.warehouse, created: d.created, lastSeen: d.last_seen || '', active: d.active === 1 }));
      out.diffs = store.find('diffs', { tenant, resolved: '' }, { limit: 200, orderBy: 'at', desc: true }).map(({ tenant: _, ...d }) => d);
    }
    return out;
  }

  // ---- webhooks: scanning devices and ERP notifications ----
  const json = (status, value) => ({ status, type: 'application/json; charset=utf-8', body: JSON.stringify(value) });
  function deviceOf(tenant, headers) {
    const token = String(headers['x-device-token'] || '');
    if (token.length < 20 || token.length > 200) return null;
    const row = store.find('devices', { token_hash: hash(token) }, { limit: 1 })[0];
    return row && row.tenant === tenant && row.active === 1 ? row : null;
  }
  // The group separator inside a GS1 barcode becomes a space here (it is not allowed in GS1 data).
  const scanned = (value) => clean(typeof value === 'string' ? value.replace(/\u001d/g, ' ') : '', 200);
  const body = (raw) => { try { const v = JSON.parse(raw.toString('utf8') || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
  const webhooks = {
    // GET: who this device is. The page shows its factory and warehouse so a worker never chooses them.
    async device({ tenant, method, headers }) {
      ensure();
      const d = deviceOf(tenant, headers);
      if (!d) return json(401, { error: M.noDevice });
      if (method !== 'GET') return json(405, { error: 'method' });
      store.update('devices', { last_seen: ctx.now() }, { id: d.id, tenant });
      const f = site(tenant, d.factory), w = site(tenant, d.warehouse);
      return json(200, { name: d.name, factory: f ? { code: f.code, name: f.name } : null, warehouse: w ? { code: w.code, name: w.name } : null });
    },
    // POST { barcode }: what the barcode is, before it is confirmed.
    async lookup({ tenant, method, headers, body: raw }) {
      ensure();
      const d = deviceOf(tenant, headers);
      if (!d) return json(401, { error: M.noDevice });
      const input = method === 'POST' && body(raw);
      const barcode = scanned(input?.barcode);
      if (!barcode) return json(400, { error: M.barcode });
      const gs1 = gs1Scan(barcode);
      const code = codeFor(tenant, d.factory, barcode),
        w = site(tenant, d.warehouse),
        item = code && store.find('items', { tenant, code }, { limit: 50 }).find((row) => row.warehouse.toLowerCase() === erpCode(w).toLowerCase());
      return json(200, { barcode, code, name: code ? itemName(tenant, code) : '', unit: item?.unit || '', stock: item?.qty ?? null, known: !!code, ...(gs1 ? { gs1: { gtin: gs1.gtin, qty: gs1.qty, lot: gs1.lot, expiry: gs1.expiry, serial: gs1.serial } } : {}) });
    },
    // POST { clientId, barcode, qty, direction, worker }: one scan. The same clientId (a resend from a device that
    // was offline) returns the scan already taken instead of booking it again.
    async scan({ tenant, method, headers, body: raw }) {
      ensure();
      const d = deviceOf(tenant, headers);
      if (!d) return json(401, { error: M.noDevice });
      const input = method === 'POST' && body(raw);
      if (!input) return json(400, { error: M.scan });
      const clientId = clean(input.clientId, 80),
        barcode = scanned(input.barcode),
        qty = typeof input.qty === 'number' ? input.qty : Number(input.qty ?? 1),
        direction = input.direction === 'out' ? 'out' : input.direction === 'in' || input.direction === undefined ? 'in' : '';
      if (!/^[A-Za-z0-9_-]{8,80}$/.test(clientId) || !barcode) return json(400, { error: M.scan });
      if (!(Number.isFinite(qty) && qty > 0 && qty <= LIMITS.scanQty)) return json(400, { error: M.qty });
      if (!direction) return json(400, { error: M.direction });
      store.update('devices', { last_seen: ctx.now() }, { id: d.id, tenant });
      const seen = store.find('scans', { tenant, client_id: d.id + ':' + clientId }, { limit: 1 })[0];
      if (seen) return json(200, { ...scanView(seen), repeated: true });
      // A GS1 label that states its quantity counts that many per label; the page's quantity is the number of labels.
      const gs1 = gs1Scan(barcode),
        total = gs1?.qty ? gs1.qty * qty : qty;
      if (total > LIMITS.scanQty) return json(400, { error: M.qty });
      const row = addScan(tenant, { clientId: d.id + ':' + clientId, device: d.id, deviceName: d.name, worker: clean(input.worker, 40), barcode, qty: Math.round(total * 10000) / 10000, direction, factory: d.factory, warehouse: d.warehouse, lot: gs1?.lot, expiry: gs1?.expiry, serial: gs1?.serial });
      // Sent at once when the ERP answers quickly; otherwise it stays queued and the page says so.
      if (row.status === 'pending') {
        let timer;
        await Promise.race([drain(tenant), new Promise((done) => { timer = setTimeout(done, 4000); timer.unref?.(); })]);
        clearTimeout(timer);
      }
      return json(200, scanView(store.get('scans', { id: row.id })));
    },
    // ERP notifications: ?c=<connection>. Signed with the connection's webhook key (HMAC-SHA256 of the body,
    // hex, in X-Zhizhu-Signature). Items in the body are taken as they are; otherwise the change triggers a pull.
    async erp({ tenant, method, query, headers, body: raw }) {
      ensure();
      const row = connection(tenant, String(query.c || ''));
      if (!row || method !== 'POST' || !row.webhook_secret || row.enabled !== 1) return json(404, { error: 'not found' });
      // Preferably signed (HMAC-SHA256 of the body); an ERP that can only add a fixed header sends the key itself.
      const key = core.vault.open(row.webhook_secret),
        same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)),
        signature = String(headers['x-zhizhu-signature'] || '').replace(/^sha256=/, ''),
        fixed = String(headers['x-zhizhu-key'] || '');
      if (!(signature ? same(signature, crypto.createHmac('sha256', key).update(raw).digest('hex')) : fixed && same(fixed, key))) return json(403, { error: 'invalid signature' });
      const input = body(raw) || {},
        conf = live(row).config,
        list = conf.webhook?.listPath ? input[conf.webhook.listPath] ?? null : Array.isArray(input.items) ? input.items : null;
      if (Array.isArray(list)) {
        const items = list.slice(0, 5000).map((x) => mapItem(x, conf.webhook?.fields || conf.items?.fields || conf.fields)).filter(Boolean);
        const changed = applyItems(tenant, row, items);
        store.update('connections', { last_ok: ctx.now(), last_error: '' }, { id: row.id, tenant });
        if (changed) log(tenant, 'webhook', row.name + '：推送更新 ' + changed + ' 个物料');
        return json(200, { ok: true, changed });
      }
      pull(tenant, row.id).catch(() => {});
      return json(202, { ok: true, pulling: true });
    },
  };

  // ---- page routes (/api/workspaces/<t>/erp/...) ----
  async function route(request) {
    ensure();
    const { tenant, method, body: b = {}, query = {}, member, user } = request,
      [section, id, action] = request.path;
    if (member.role === 'implementer') fail(403, M.manage);
    const allowed = factoriesOf(tenant, member);
    if (!section && method === 'GET') return overview(tenant, member);

    if (section === 'sites') {
      owner(member);
      if (!id && method === 'POST') {
        if (sites(tenant).length >= LIMITS.sites) fail(409, M.siteLimit);
        const kind = b.kind === 'warehouse' ? 'warehouse' : b.kind === 'factory' ? 'factory' : fail(400, M.siteKind),
          code = clean(b.code, 40), name = clean(b.name, 60);
        if (!SITE_CODE.test(code)) fail(400, M.siteCode);
        if (!name) fail(400, M.siteName);
        if (siteByCode(tenant, code)) fail(409, M.siteDuplicate);
        const parent = kind === 'warehouse' ? (site(tenant, b.parent)?.kind === 'factory' ? b.parent : fail(400, M.siteKind)) : '';
        const row = { id: ctx.id(), tenant, kind, code, code_key: code.toLowerCase(), name, parent, erp_org: kind === 'factory' ? clean(b.erpOrg, 60) : '', erp_code: kind === 'warehouse' ? clean(b.erpCode, 60) : '', created: ctx.now() };
        store.insert('sites', row);
        ctx.audit(tenant, user.id, '新建' + (kind === 'factory' ? '工厂 ' : '仓库 ') + code + ' ' + name);
        return overview(tenant, member);
      }
      const row = site(tenant, id) || fail(404, M.noSite);
      if (!action && method === 'PUT') {
        const name = b.name === undefined ? row.name : clean(b.name, 60) || fail(400, M.siteName);
        store.update('sites', { name, erp_org: row.kind === 'factory' && b.erpOrg !== undefined ? clean(b.erpOrg, 60) : row.erp_org, erp_code: row.kind === 'warehouse' && b.erpCode !== undefined ? clean(b.erpCode, 60) : row.erp_code || '' }, { id: row.id, tenant });
        return overview(tenant, member);
      }
      if (!action && method === 'DELETE') {
        const used = sites(tenant).some((s) => s.parent === row.id) || store.find('devices', { tenant }, { limit: LIMITS.devices }).some((d) => d.factory === row.id || d.warehouse === row.id) ||
          connections(tenant).some((c) => c.factory === row.id) || store.find('scans', { tenant, factory: row.id }, { limit: 1 }).length || store.find('scans', { tenant, warehouse: row.id }, { limit: 1 }).length;
        if (used) fail(409, M.siteUsed);
        store.remove('sites', { id: row.id, tenant });
        ctx.audit(tenant, user.id, '删除' + (row.kind === 'factory' ? '工厂 ' : '仓库 ') + row.code);
        return overview(tenant, member);
      }
    }

    // The connection wizard, database way: list what the read-only account can see, then preview what a choice reads.
    // Nothing is saved here; the wizard saves the connection through the usual route afterwards.
    if (section === 'wizard' && method === 'POST' && (id === 'schema' || id === 'preview')) {
      owner(member);
      core.rate?.('erp-wizard:' + tenant, 30);
      const c = b.config && typeof b.config === 'object' ? b.config : {};
      const kind = ['postgres', 'mysql', 'sqlserver'].includes(c.database) ? c.database : fail(400, '数据库类型无效');
      const host = clean(c.host, 200) || fail(400, '要填写数据库地址');
      const port = c.port === undefined || c.port === '' ? '' : Number.isInteger(Number(c.port)) && Number(c.port) > 0 && Number(c.port) < 65536 ? String(Number(c.port)) : fail(400, '端口无效');
      const config = { database: kind, host, port, name: clean(c.name, 120), ssl: ['', 'verify', 'insecure'].includes(c.ssl || '') ? c.ssl || '' : '' };
      // A saved connection's password is reused when none is typed (it never comes back to the page).
      let secret = {};
      const saved = b.connection ? connection(tenant, String(b.connection)) : null;
      if (saved?.adapter === 'database') secret = live(saved).secret;
      if (typeof b.secret?.username === 'string' && b.secret.username) secret.username = b.secret.username.slice(0, 200);
      if (typeof b.secret?.password === 'string' && b.secret.password) secret.password = b.secret.password.slice(0, 4000);
      if (!secret.username) fail(400, '要填写只读账号');
      const conn = { config, secret, store, now: ctx.now };
      try {
        const tables = await inspectDatabase(conn);
        if (id === 'schema') return { tables };
        const queries = buildDatabaseQueries(kind, tables, b.choice || {});
        const preview = await previewDatabase({ ...conn, config: { ...config, ...queries } });
        return { ...queries, ...preview };
      } catch (error) {
        if (error instanceof AdapterError) fail(error.retry ? 502 : 400, error.message);
        throw error;
      }
    }

    if (section === 'connections') {
      if (!id && method === 'POST') return saveConnection(tenant, member, user, null, b);
      const row = connection(tenant, id) || fail(404, M.noConnection);
      if (!action && method === 'PUT') return saveConnection(tenant, member, user, id, b);
      if (!action && method === 'DELETE') {
        owner(member);
        store.transaction(() => {
          store.remove('connections', { id: row.id, tenant });
          store.remove('items', { tenant, connection: row.id });
        });
        ctx.audit(tenant, user.id, '删除 ERP 连接 ' + row.name);
        return overview(tenant, member);
      }
      if (action === 'test' && method === 'POST') {
        admin(member);
        try {
          const result = await ADAPTERS[row.adapter].test(live(row));
          store.update('connections', { last_ok: ctx.now(), last_error: '' }, { id: row.id, tenant });
          return result;
        } catch (error) {
          if (!(error instanceof AdapterError) && !Number.isInteger(error?.status)) throw error;
          store.update('connections', { last_error: error.message }, { id: row.id, tenant });
          return { ok: false, message: error.message };
        }
      }
      if (action === 'pull' && method === 'POST') { admin(member); return pull(tenant, row.id); }
      // A new webhook key, shown once; the ERP signs its notifications with it.
      if (action === 'webhook-key' && method === 'POST') {
        owner(member);
        if (!ADAPTERS[row.adapter].capabilities.webhook) fail(400, '这种连接方式没有 webhook');
        const key = crypto.randomBytes(24).toString('base64url');
        store.update('connections', { webhook_secret: core.vault.seal(key) }, { id: row.id, tenant });
        ctx.audit(tenant, user.id, '为 ERP 连接 ' + row.name + ' 生成新的 webhook 密钥');
        return { key, url: connectionView(connection(tenant, id)).webhook.url };
      }
      // A new ERPNext trial site gets fictional items and an opening stock (the adapter refuses a site that has stock).
      if (action === 'trial-data' && method === 'POST' && row.adapter === 'erpnext') {
        owner(member);
        let result;
        try { result = await ADAPTERS.erpnext.trialData(live(row)); } catch (error) {
          if (error instanceof AdapterError) fail(error.retry ? 502 : 409, error.message);
          throw error;
        }
        ctx.audit(tenant, user.id, '向 ERPNext 连接 ' + row.name + ' 写入试用数据：新建 ' + result.created + ' 个物料，期初入库 ' + result.ref);
        log(tenant, 'config', row.name + '：写入试用数据（' + result.items + ' 个虚构物料）');
        await pull(tenant, row.id);
        return { ...result, connection: connectionView(connection(tenant, id)) };
      }
      // The demo ERP can be "switched off" to see the queue hold scans and send them later.
      if (action === 'demo-down' && method === 'POST' && row.adapter === 'demo') {
        owner(member);
        const config = { ...live(row).config, down: b.down === true };
        store.update('connections', { config: JSON.stringify(config), revision: row.revision + 1 }, { id: row.id, tenant });
        return connectionView(connection(tenant, id));
      }
    }

    // "Sync now": every waiting scan of the company is sent at once, and every connection is read.
    if (section === 'sync' && !id && method === 'POST') {
      admin(member);
      store.update('scans', { next_try: Date.now() }, { tenant, status: 'pending' });
      await drain(tenant);
      const pulls = {};
      for (const row of connections(tenant)) if (row.enabled === 1 && ADAPTERS[row.adapter].capabilities.pull) pulls[row.id] = await pull(tenant, row.id);
      return { pulls, ...overview(tenant, member) };
    }

    if (section === 'items' && !id && method === 'GET') {
      const q = clean(query.q, 60).toLowerCase(),
        rows = findAll('items', { tenant }, LIMITS.items);
      const list = rows
        .map((row) => ({ row, factory: itemFactory(tenant, row, connection(tenant, row.connection)) }))
        .filter(({ row, factory }) => sees(allowed, factory) && (!query.factory || factory === query.factory) && (!q || row.code.toLowerCase().includes(q) || row.name.toLowerCase().includes(q)))
        .sort((a, b) => a.row.code.localeCompare(b.row.code))
        .slice(0, LIMITS.list)
        .map(({ row, factory }) => ({ code: row.code, name: row.name, unit: row.unit, warehouse: row.warehouse, org: row.org, qty: row.qty, updated: row.updated, seen: row.seen, factory }));
      return { items: list };
    }

    if (section === 'barcodes') {
      if (!id && method === 'GET') {
        admin(member);
        return { barcodes: findAll('barcodes', { tenant }, LIMITS.barcodes).map(({ tenant: _, ...row }) => row).sort((a, b) => a.barcode.localeCompare(b.barcode)) };
      }
      admin(member);
      if (!id && method === 'POST') {
        const barcode = clean(b.barcode, 80), code = clean(b.code, 60), factory = String(b.factory || '');
        if (!barcode) fail(400, M.barcode);
        if (!code) fail(400, M.code);
        if (factory && site(tenant, factory)?.kind !== 'factory') fail(400, M.noSite);
        const key = tenant + ':' + factory + ':' + barcode.toLowerCase();
        if (store.get('barcodes', { id: key })) fail(409, M.barcodeDuplicate);
        if (store.count('barcodes', { tenant }) >= LIMITS.barcodes) fail(409, M.barcodeLimit);
        store.insert('barcodes', { id: key, tenant, factory, barcode, code, created: ctx.now() });
        requeue(tenant, barcode, factory);
        log(tenant, 'config', '条码 ' + barcode + ' → ' + code);
        drain(tenant).catch(() => {});
        return { ok: true };
      }
      if (id && method === 'DELETE') {
        const row = store.get('barcodes', { id }) || fail(404, M.noBarcode);
        if (row.tenant !== tenant) fail(404, M.noBarcode);
        store.remove('barcodes', { id, tenant });
        log(tenant, 'config', '删除条码对照 ' + row.barcode);
        return { ok: true };
      }
    }

    if (section === 'devices') {
      owner(member);
      if (!id && method === 'POST') {
        if (store.count('devices', { tenant }) >= LIMITS.devices) fail(409, M.deviceLimit);
        const name = clean(b.name, 60) || fail(400, M.deviceName),
          f = site(tenant, b.factory), w = site(tenant, b.warehouse);
        if (f?.kind !== 'factory' || w?.kind !== 'warehouse' || w.parent !== f.id) fail(400, M.deviceSite);
        const token = crypto.randomBytes(32).toString('base64url');
        const row = { id: ctx.id(), tenant, name, factory: f.id, warehouse: w.id, token_hash: hash(token), created: ctx.now(), last_seen: '', active: 1 };
        store.insert('devices', row);
        ctx.audit(tenant, user.id, '登记扫描设备 ' + name + '（' + f.code + ' / ' + w.code + '）');
        // The token is shown once, inside the pairing link opened on the device.
        return { id: row.id, name, token };
      }
      const row = store.get('devices', { id: id || '', tenant }) || fail(404, M.noDevice);
      if (action === 'token' && method === 'POST') {
        const token = crypto.randomBytes(32).toString('base64url');
        store.update('devices', { token_hash: hash(token), active: 1 }, { id: row.id, tenant });
        ctx.audit(tenant, user.id, '重新配对扫描设备 ' + row.name);
        return { id: row.id, name: row.name, token };
      }
      if (!action && method === 'DELETE') {
        store.update('devices', { active: 0 }, { id: row.id, tenant });
        ctx.audit(tenant, user.id, '停用扫描设备 ' + row.name);
        return overview(tenant, member);
      }
    }

    if (section === 'scans') {
      if (!id && method === 'GET') return { scans: scanList(tenant, allowed, { status: STATUSES.includes(query.status) ? query.status : '', factory: String(query.factory || ''), limit: Number(query.limit) || 100 }) };
      // Scans the ERP cannot take by itself (a read-only connection): a CSV to import into the ERP by hand.
      if (id === 'export' && method === 'GET') {
        admin(member);
        const rows = scanList(tenant, allowed, { status: 'manual', limit: LIMITS.list });
        const cell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\r\n]/.test(s) || /^[=+\-@\t]/.test(s) ? '"' + (/^[=+\-@\t]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"' : s; };
        const lines = [['id', 'time', 'code', 'warehouse', 'direction', 'qty', 'lot', 'expiry', 'serial', 'barcode', 'device', 'worker'].join(',')];
        for (const r of rows) lines.push([r.id, r.created, r.code, r.warehouseCode, r.direction, r.qty, r.lot, r.expiry, r.serial, r.barcode, r.device, r.worker].map(cell).join(','));
        return { filename: 'erp-scans-' + new Date(ctx.now()).toLocaleDateString('sv-SE') + '.csv', csv: lines.join('\r\n'), ids: rows.map((r) => r.id) };
      }
      if (id === 'exported' && method === 'POST') {
        admin(member);
        const ids = Array.isArray(b.ids) ? b.ids.slice(0, LIMITS.list) : [];
        let n = 0;
        for (const scanId of ids) {
          const row = store.get('scans', { id: String(scanId), tenant });
          if (row?.status === 'manual' && sees(allowed, row.factory)) { store.update('scans', { status: 'exported', synced: ctx.now() }, { id: row.id, tenant }); n++; }
        }
        log(tenant, 'export', '标记 ' + n + ' 条扫描记录已导入 ERP');
        return { marked: n };
      }
      if (id === 'retry' && method === 'POST') {
        admin(member);
        let n = 0;
        for (const row of findAll('scans', { tenant, status: 'failed' }, 20000))
          if (sees(allowed, row.factory)) { store.update('scans', { status: 'pending', attempts: 0, next_try: Date.now(), last_error: '' }, { id: row.id, tenant }); n++; }
        log(tenant, 'retry', '重试 ' + n + ' 条失败的扫描记录');
        await drain(tenant);
        return { retried: n };
      }
      const row = store.get('scans', { id: id || '', tenant }) || fail(404, M.noScan);
      if (!sees(allowed, row.factory)) fail(404, M.noScan);
      if (action === 'retry' && method === 'POST') {
        admin(member);
        if (!['failed', 'pending'].includes(row.status)) fail(409, M.scanState);
        store.update('scans', { status: 'pending', attempts: 0, next_try: Date.now(), last_error: '' }, { id: row.id, tenant });
        log(tenant, 'retry', '重试扫描 ' + row.code + ' × ' + row.qty);
        await drain(tenant);
        return scanView(store.get('scans', { id: row.id }));
      }
    }

    if (section === 'diffs') {
      admin(member);
      if (!id && method === 'GET') return { diffs: store.find('diffs', { tenant }, { limit: 200, orderBy: 'at', desc: true }).map(({ tenant: _, ...d }) => d) };
      if (id && action === 'resolve' && method === 'POST') {
        const row = store.get('diffs', { id, tenant }) || fail(404, M.noDiff);
        store.update('diffs', { resolved: ctx.now() }, { id: row.id, tenant });
        return { ok: true };
      }
    }

    if (section === 'logs' && !id && method === 'GET') {
      admin(member);
      return { logs: store.find('logs', { tenant }, { limit: 300, orderBy: 'at', desc: true }).map(({ tenant: _, ...l }) => l) };
    }

    if (section === 'access') {
      owner(member);
      if (!id && method === 'GET') return { access: store.find('access', { tenant }, { limit: 1000 }).map((row) => ({ user: row.user_id, factories: JSON.parse(row.factories || '[]') })) };
      if (id && method === 'PUT') {
        const ids = Array.isArray(b.factories) ? [...new Set(b.factories.map(String))] : fail(400, M.noSite);
        if (ids.some((f) => site(tenant, f)?.kind !== 'factory')) fail(400, M.noSite);
        if (!/^[0-9a-f-]{36}$/.test(id)) fail(400, M.noSite);
        store.upsert('access', { id: tenant + ':' + id, tenant, user_id: id, factories: JSON.stringify(ids) });
        ctx.audit(tenant, user.id, '设置成员可见的工厂（' + ids.length + ' 个）');
        return { ok: true };
      }
    }
    fail(404, '接口不存在');
  }

  // ---- tools for the assistant ----
  function once(tenant, approval, work) {
    ensure();
    const key = tenant + ':' + approval.id;
    const before = store.get('applied', { id: key });
    if (before) return { ...JSON.parse(before.result), alreadyApplied: true };
    const result = work();
    store.insert('applied', { id: key, tenant, result: JSON.stringify(result), created: ctx.now() });
    return result;
  }
  const tools = {
    async erp_stock({ tenant, member, arguments: args }) {
      ensure();
      const allowed = factoriesOf(tenant, member),
        keyword = clean(args.keyword, 60).toLowerCase(),
        factorySite = args.factory ? factoryNamed(tenant, args.factory) : null;
      if (args.factory && factorySite?.kind !== 'factory') fail(404, M.noSite);
      if (factorySite && !sees(allowed, factorySite.id)) fail(403, M.factoryAccess);
      const rows = findAll('items', { tenant }, LIMITS.items)
        .map((row) => ({ row, factory: itemFactory(tenant, row, connection(tenant, row.connection)) }))
        .filter(({ row, factory }) => sees(allowed, factory) && (!factorySite || factory === factorySite.id) && (!keyword || row.code.toLowerCase().includes(keyword) || row.name.toLowerCase().includes(keyword)))
        // lowOnly: only items below their safety stock (items whose ERP gives none are left out).
        .filter(({ row }) => !args.lowOnly || (row.safety != null && row.qty != null && row.qty < row.safety));
      const items = rows.slice(0, 100).map(({ row, factory }) => ({ code: row.code, name: row.name, unit: row.unit, warehouse: row.warehouse, factory: site(tenant, factory)?.code || '', qty: row.qty,
        // item_safety: the ERP has one level for the item, all warehouses together (0: it has none).
        ...(row.safety != null && row.item_safety !== 0 ? { ...(row.item_safety > 0 ? { safetyAllWarehouses: row.item_safety } : { safety: row.safety }), short: row.qty != null && row.qty < row.safety ? Math.round((row.safety - row.qty) * 1000) / 1000 : 0 } : {}), erpUpdated: row.updated, copiedAt: row.seen }));
      // Real-time figures from the ERP, when asked and the ERP offers them: one item, in the few warehouses it lies in.
      if (args.live && items.length <= 5) await Promise.all(rows.slice(0, 5).map(async ({ row }, n) => {
        const conn = connection(tenant, row.connection);
        try {
          const qty = conn && ADAPTERS[conn.adapter].capabilities.stockCheck ? await ADAPTERS[conn.adapter].stock(live(conn), row.code, row.warehouse) : null;
          if (qty !== null) {
            items[n] = { ...items[n], qty, live: true, copiedAt: ctx.now() };
            // The shortage follows the figure just read (the level is unchanged since the last copy).
            if (items[n].short != null) items[n].short = qty < row.safety ? Math.round((row.safety - qty) * 1000) / 1000 : 0;
          }
        } catch (error) { items[n] = { ...items[n], liveError: error instanceof AdapterError ? error.message : '查询失败' }; }
      }));
      const result = { count: rows.length, items, truncated: rows.length > 100, note: '库存以 ERP 为准；qty 是最近一次从 ERP 同步的数字，live 为 true 时是刚从 ERP 查到的；safety 是安全库存，short 是低于安全库存的缺口；belowSafety 是已经算好的全部缺料清单，回答缺料时照它列全' };
      if (items.some((i) => i.safetyAllWarehouses)) result.note += '；safetyAllWarehouses 是这个物料全部仓库合计的安全库存（这个 ERP 不分仓库设），不要写成某个仓库的';
      if (items.some((i) => i.safety != null) && items.some((i) => i.safety == null && !i.safetyAllWarehouses)) result.note += '；没有 safety 的行，ERP 没有给安全库存，写“未设”，不要拿别的行的数字填';
      // The shortages among what was found, worked out here: a small model counting them itself missed some.
      const shortages = items.filter((i) => i.short > 0);
      if (items.some((i) => i.short != null)) result.belowSafety = { count: shortages.length, items: shortages.slice(0, 50).map(({ code, name, unit, warehouse, factory, qty, safety, safetyAllWarehouses, short }) => ({ code, name, unit, factory, ...(safetyAllWarehouses ? { safetyAllWarehouses } : { warehouse, qty, safety }), short })) };
      // Asked for shortages but the ERP gives no safety stock: say so, instead of "nothing is short".
      if (args.lowOnly && !findAll('items', { tenant }, LIMITS.items).some((row) => row.safety != null && row.item_safety !== 0))
        result.note = 'ERP 同步来的物料没有安全库存，判断不了是否缺料。请在 ERP 连接向导里对上“安全库存”那一列，或如实告诉用户。';
      // Nothing in that factory, but the item is elsewhere: say where (a small model added a factory nobody asked for
      // and answered "not in the ERP").
      if (!rows.length && factorySite && keyword) {
        const elsewhere = [...new Set(findAll('items', { tenant }, LIMITS.items)
          .filter((row) => row.code.toLowerCase().includes(keyword) || row.name.toLowerCase().includes(keyword))
          .map((row) => itemFactory(tenant, row, connection(tenant, row.connection)))
          .filter((f) => f && sees(allowed, f) && f !== factorySite.id)
          .map((f) => site(tenant, f)?.code)
          .filter(Boolean))];
        if (elsewhere.length) result.note = '工厂 ' + factorySite.code + ' 没有这个物料，但这些工厂有：' + elsewhere.join('、') + '。用户没有指定工厂时，请去掉 factory 再查一次。';
      }
      return result;
    },
    erp_scans({ tenant, member, arguments: args }) {
      ensure();
      const allowed = factoriesOf(tenant, member),
        factorySite = args.factory ? factoryNamed(tenant, args.factory) : null;
      if (args.factory && !factorySite) fail(404, M.noSite);
      const since = Date.now() - (args.days || 7) * 86400000;
      const list = scanList(tenant, allowed, { status: args.status || '', factory: factorySite?.id || '', limit: 500 }).filter((s) => Date.parse(s.created) >= since);
      return { count: list.length, scans: list.slice(0, 100).map(({ id, factory, warehouse, connection: _c, ...s }) => ({ ...s, factory: site(tenant, factory)?.code || '' })) };
    },
    erp_sync_status({ tenant, member }) {
      ensure();
      const view = overview(tenant, member);
      return { factories: view.factories.map((f) => ({ code: f.code, name: f.name, connection: f.connection, backlog: f.backlog, lastScan: f.lastScan })), unresolvedDiffs: view.diffs?.length ?? null };
    },
    // Approved transfer: two movements (out of one warehouse, into the other) through the same queue as scans.
    erp_transfer({ tenant, member, user, arguments: args, approval }) {
      ensure();
      const from = warehouseNamed(tenant, args.from), to = warehouseNamed(tenant, args.to);
      const qty = Math.round(Number(args.quantity) * 10000) / 10000;
      if (from?.kind !== 'warehouse' || to?.kind !== 'warehouse' || from.id === to.id || !clean(args.code, 60) || !(qty > 0)) fail(400, M.transfer);
      // The person asking must be allowed to see the factory the goods leave.
      if (!sees(factoriesOf(tenant, member), from.parent)) fail(403, M.factoryAccess);
      return once(tenant, approval, () => {
        const note = '调拨 ' + from.code + ' → ' + to.code + (args.note ? '：' + clean(args.note, 200) : '');
        const common = { source: 'transfer', code: clean(args.code, 60), barcode: clean(args.code, 60), qty, worker: user.name, deviceName: '', note };
        const out = addScan(tenant, { ...common, clientId: 'transfer:' + approval.id + ':out', direction: 'out', factory: from.parent, warehouse: from.id });
        const into = addScan(tenant, { ...common, clientId: 'transfer:' + approval.id + ':in', direction: 'in', factory: to.parent, warehouse: to.id });
        log(tenant, 'transfer', note + '，' + common.code + ' × ' + qty + '（' + (approval.approvedBy?.name || '') + ' 批准）');
        drain(tenant).catch(() => {});
        return { queued: true, out: out.id, in: into.id };
      });
    },
  };

  // ---- timers: the send queue every 5 seconds, each connection's pull at its interval ----
  let timer = null;
  async function tick() {
    ensure();
    await drain();
    for (const row of store.find('connections', { enabled: 1 }, { limit: 1000 })) {
      if (!ctx.settings(row.tenant).enabled || !ADAPTERS[row.adapter]?.capabilities.pull) continue;
      if (row.last_pull && Date.now() - Date.parse(row.last_pull) < row.interval_s * 1000) continue;
      await pull(row.tenant, row.id);
    }
  }

  // The company's ERP stock as this plugin last read it, for plugins that copy or show it elsewhere
  // (one row per item and warehouse, every factory; a page of at most 500 rows a call).
  const slots = {
    erp_stock({ tenant, operation, arguments: args }) {
      ensure();
      if (operation !== 'list') fail(400, 'ERP 库存不支持这个操作');
      const offset = Number.isSafeInteger(args.offset) && args.offset >= 0 ? args.offset : 0,
        limit = Number.isSafeInteger(args.limit) && args.limit >= 1 ? Math.min(500, args.limit) : 500;
      const rows = findAll('items', { tenant }, LIMITS.items).sort((a, b) => a.code.localeCompare(b.code) || a.warehouse.localeCompare(b.warehouse));
      return {
        total: rows.length, offset,
        items: rows.slice(offset, offset + limit).map((row) => ({ code: row.code, name: row.name, unit: row.unit, warehouse: row.warehouse, org: row.org, qty: row.qty, updated: row.updated, factory: itemFactory(tenant, row, connection(tenant, row.connection)) })),
      };
    },
  };

  // The ERP's stock as a table data sync can read (never write: stock changes in the ERP through movements).
  // One record per item and warehouse; "编码@仓库" tells them apart when an item lies in several warehouses.
  const STOCK_FIELDS = [['key', '编码@仓库'], ['code', '物料编码'], ['name', '品名'], ['warehouse', '仓库'], ['qty', '库存'], ['unit', '单位'], ['factory', '工厂'], ['updated', 'ERP 更新时间']];
  // Movements to book in the ERP, as a table data sync can write: a row added there becomes a scan (source "sync"),
  // sent like any scan, once (its 登记号 is the scan's client id). What the ERP answered (状态, ERP 单号, 原因)
  // comes back to the other table when the rule copies in both directions. A movement the ERP has booked is not
  // changed any more: a correction is a new movement the other way.
  const MOVE_FIELDS = [['key', '登记号'], ['code', '物料编码或条码'], ['name', '品名'], ['qty', '数量'], ['direction', '方向'], ['warehouse', '仓库'], ['note', '备注'], ['status', '状态'], ['ref', 'ERP 单号'], ['error', '原因'], ['time', '登记时间']];
  const MOVE_STATUS = { pending: '待写入', synced: '已写入', failed: '失败', manual: '需手工导入', exported: '已导出', unmapped: '物料没对上' };
  const SYNC_ID = /^sync:/;
  const movesChanged = (tenant) => { try { core?.sync?.changed(tenant, 'erp:moves'); } catch {} };
  // A row added from the table keeps the 登记号 written there. A scan from a device or the page carries a long
  // device:uuid id nobody can read, so it is shown as SC-<date>-<6 characters of its id> instead.
  const moveKey = (row) => {
    const id = String(row.client_id || '');
    if (SYNC_ID.test(id)) return id.replace(SYNC_ID, '');
    return 'SC-' + String(row.created || '').slice(2, 10).replace(/-/g, '') + '-' + String(row.id || '').replace(/[^0-9a-z]/gi, '').slice(0, 6);
  };
  const moveRow = (row) => ({ id: row.id, values: { key: moveKey(row), code: row.code || row.barcode, name: row.name, qty: row.qty, direction: row.direction === 'out' ? '出库' : '入库', warehouse: row.warehouse_code, note: row.note || '', status: MOVE_STATUS[row.status] || row.status, ref: row.erp_ref || '', error: row.status === 'synced' ? '' : row.last_error || '', time: row.created } });
  // The values a row asks for, checked: qty above 0, a direction, a warehouse known by its code (or the only one).
  function moveInput(tenant, values, current) {
    const text = (v) => String(v ?? '').trim();
    const pick = (k, fallback) => (k in values ? text(values[k]) : fallback);
    const code = pick('code', current ? current.code || current.barcode : ''), qtyText = pick('qty', current ? String(current.qty) : ''), dirText = pick('direction', current ? current.direction : 'in'), whText = pick('warehouse', current ? current.warehouse_code : '');
    if (!code || code.length > 120) fail(400, '“物料编码或条码”不能为空');
    const qty = Number(qtyText.replace(/[,，]/g, ''));
    if (!(Number.isFinite(qty) && qty > 0 && qty <= LIMITS.scanQty)) fail(400, M.qty);
    const direction = /^(in|入库|入|入庫|receipt)$/i.test(dirText) ? 'in' : /^(out|出库|出|出庫|issue)$/i.test(dirText) ? 'out' : fail(400, M.direction);
    const houses = sites(tenant).filter((x) => x.kind === 'warehouse');
    const w = whText ? houses.find((x) => x.code.toLowerCase() === whText.toLowerCase() || erpCode(x).toLowerCase() === whText.toLowerCase() || x.name === whText) : houses.length === 1 ? houses[0] : null;
    if (!w) fail(400, whText ? '没有仓库“' + whText.slice(0, 40) + '”：请用 ERP 页面“工厂和仓库”里的仓库编码' : '请填写仓库（ERP 页面“工厂和仓库”里的仓库编码）');
    return { code, qty: Math.round(qty * 10000) / 10000, direction, warehouse: w, note: pick('note', current?.note || '').slice(0, 200) };
  }
  // The scan's own code when the text is an ERP item code, else the text as a barcode to look up.
  const asItem = (tenant, factory, text) => (store.find('items', { tenant, code: text }, { limit: 1 })[0] ? { code: text, barcode: text } : { code: codeFor(tenant, factory, text), barcode: text });
  core?.sync?.provideSource('erp', 'ERP', {
    tables(tenant) {
      ensure();
      return ctx.settings(tenant).enabled ? [
        { id: 'stock', name: '库存', readOnly: true, fields: STOCK_FIELDS.map(([id, name]) => ({ id, name, type: 'text' })) },
        { id: 'moves', name: '出入库（写进 ERP）', fields: MOVE_FIELDS.map(([id, name]) => ({ id, name, type: id === 'qty' ? 'number' : 'text' })) },
      ] : [];
    },
    rows(tenant, tableId) {
      ensure();
      if (!['stock', 'moves'].includes(tableId) || !ctx.settings(tenant).enabled) fail(409, 'ERP 插件未启用');
      if (tableId === 'moves') return findAll('scans', { tenant }, 5000, { orderBy: 'created', desc: true }).filter((row) => row.source !== 'transfer').map(moveRow);
      return findAll('items', { tenant }, LIMITS.items).filter((row) => row.qty !== null && row.qty !== undefined).map((row) => ({ id: row.code + '@' + row.warehouse, values: { key: row.code + '@' + row.warehouse, code: row.code, name: row.name, warehouse: row.warehouse, qty: row.qty, unit: row.unit, factory: itemFactory(tenant, row, connection(tenant, row.connection)), updated: row.updated } }));
    },
    create(tenant, tableId, values, by) {
      ensure();
      if (tableId !== 'moves' || !ctx.settings(tenant).enabled) fail(409, '这张表只能读');
      const key = String(values.key ?? '').trim().slice(0, 70);
      if (!key) fail(400, '“登记号”不能为空');
      // Written before (a run that stopped half way): the same movement, not a second one.
      if (store.find('scans', { tenant, client_id: 'sync:' + key }, { limit: 1 })[0]) return { existed: true };
      const m = moveInput(tenant, values, null), factory = m.warehouse.parent, item = asItem(tenant, factory, m.code);
      const row = addScan(tenant, { clientId: 'sync:' + key, source: 'sync', worker: String(by || '').slice(0, 40), ...item, qty: m.qty, direction: m.direction, factory, warehouse: m.warehouse.id, note: m.note });
      log(tenant, 'sync', '数据同步登记 ' + (row.code || row.barcode) + ' × ' + row.qty + '（' + (m.direction === 'out' ? '出库' : '入库') + '，' + row.warehouse_code + '）');
      if (row.status === 'pending') setTimeout(() => drain(tenant).catch(() => {}), 50).unref?.();
      return { id: row.id };
    },
    update(tenant, tableId, rowId, values) {
      ensure();
      if (tableId !== 'moves' || !ctx.settings(tenant).enabled) fail(409, '这张表只能读');
      const row = store.get('scans', { id: String(rowId), tenant }) || fail(404, '没有这笔出入库');
      // Only what people write counts; 状态、ERP 单号、原因 belong to the ERP.
      const mine = Object.fromEntries(Object.entries(values).filter(([k]) => ['code', 'qty', 'direction', 'warehouse', 'note'].includes(k)));
      if (!Object.keys(mine).length) return { changed: [] };
      const m = moveInput(tenant, mine, row);
      const same = m.code === (row.code || row.barcode) || m.code === row.barcode;
      if (same && m.qty === row.qty && m.direction === row.direction && m.warehouse.id === row.warehouse && m.note === (row.note || '')) return { changed: [] };
      if (!['pending', 'failed', 'unmapped'].includes(row.status) || row.source === 'transfer') fail(409, '这笔已经写进 ERP（或正在写），不能再改：请另登记一笔反方向的冲销');
      const item = same ? { code: row.code, barcode: row.barcode } : asItem(tenant, m.warehouse.parent, m.code);
      store.update('scans', { ...item, name: item.code ? itemName(tenant, item.code) : '', qty: m.qty, direction: m.direction, factory: m.warehouse.parent, warehouse: m.warehouse.id, warehouse_code: erpCode(m.warehouse), note: m.note, status: item.code ? 'pending' : 'unmapped', attempts: 0, next_try: Date.now(), last_error: item.code ? '' : M.unmapped }, { id: row.id, tenant });
      if (item.code) setTimeout(() => drain(tenant).catch(() => {}), 50).unref?.();
      return { changed: ['出入库'] };
    },
  });

  return {
    routes: { erp: route },
    tools,
    slots,
    webhooks,
    start() {
      clearInterval(timer);
      timer = setInterval(() => { tick().catch((error) => ctx.log('erp_tick_failed', String(error?.message || error))); }, core?.erpTickMs || 5000);
      timer.unref?.();
    },
    close() { clearInterval(timer); },
    purgeTenant({ tenant }) {
      ensure();
      for (const name of ['sites', 'connections', 'items', 'barcodes', 'devices', 'scans', 'diffs', 'logs', 'access', 'applied', 'demo_stock', 'demo_moves']) store.remove(name, { tenant });
    },
    // For tests and the page's "sync now": run the queue and the due pulls once.
    testing: { tick, drain, pull },
  };
}
