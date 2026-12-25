// ERP adapters: one per way an ERP can be reached. The connector only ever calls
//   test(conn)                    -> { ok, message, facts }  (facts: count, and system, warehouses, folder, example when known)
//   pull(conn, cursor)            -> { items: [{ code, name, unit, warehouse, org, qty, updated }], cursor }
//   push(conn, movement)          -> { ref }                 (movement.id is the idempotency key)
//   stock(conn, code, warehouse)  -> number | null           (a real-time figure, when the ERP has one)
// and reads `capabilities` to know which directions the ERP allows. Changing ERP means changing the adapter.
//
// conn = { id, tenant, config, secret, store, now }; config holds the non-secret settings, secret the
// decrypted credentials. An adapter never writes to an ERP database: writing goes through the ERP's API
// (rest, demo) or its import files (files); the database adapter is read-only by construction.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export class AdapterError extends Error {
  // retry: the ERP may accept the same call later (down, busy, network); otherwise the data must change first.
  constructor(message, { retry = true, status = 502 } = {}) {
    super(message);
    this.status = status;
    this.retry = retry;
  }
}
const stop = (message) => { throw new AdapterError(message, { retry: false, status: 400 }); };
const later = (message) => { throw new AdapterError(message, { retry: true, status: 502 }); };

// ---- shared helpers ----
// a.b[0].c paths into JSON responses.
export function pick(value, pathText) {
  if (!pathText) return value;
  let out = value;
  for (const part of String(pathText).split('.').filter(Boolean)) {
    const index = /^(.+)\[(\d+)\]$/.exec(part);
    out = out == null ? undefined : index ? out[index[1]]?.[Number(index[2])] : out[part];
  }
  return out;
}
const num = (value) => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.replace(/[,，\s]/g, '')) : NaN;
  return Number.isFinite(n) ? n : null;
};
const text = (value, max = 200) => (value === null || value === undefined ? '' : String(value).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max));
const iso = (value) => {
  if (value === null || value === undefined || value === '') return '';
  const date = value instanceof Date ? value : new Date(typeof value === 'number' && value < 1e12 ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? text(value, 40) : date.toISOString();
};
// One ERP record -> the connector's item, through the field names the company typed in.
export function mapItem(row, fields = {}) {
  const f = { code: 'code', name: 'name', unit: 'unit', warehouse: 'warehouse', org: 'org', qty: 'qty', safety: 'safety', updated: 'updated', ...fields };
  const code = text(pick(row, f.code), 60);
  if (!code) return null;
  // safety: the item's safety stock when the ERP has one (null otherwise); shortage is judged against it.
  return { code, name: text(pick(row, f.name), 120), unit: text(pick(row, f.unit), 20), warehouse: text(pick(row, f.warehouse), 60), org: text(pick(row, f.org), 60), qty: num(pick(row, f.qty)), safety: num(pick(row, f.safety)), updated: iso(pick(row, f.updated)) };
}
// {{name}} placeholders in a JSON body or a path; values are JSON-escaped in bodies and URI-escaped in paths.
export function fill(template, values, { uri = false } = {}) {
  return String(template).replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (_, key) => {
    const value = values[key] === undefined || values[key] === null ? '' : values[key];
    if (uri) return encodeURIComponent(String(value));
    return typeof value === 'number' ? String(value) : JSON.stringify(String(value)).slice(1, -1);
  });
}
// test() answers with a Chinese sentence and, beside it, what it found: the page words that in the reader's language.
const example = (item) => (item ? [item.code, item.name, item.warehouse].filter(Boolean).join(' ') : '');
const latest = (items, cursor) => items.reduce((max, item) => (item.updated && item.updated > max ? item.updated : max), cursor || '');

// ---- demo: a fictional ERP kept in the plugin's own tables, for trying everything without a real ERP ----
export const DEMO_ITEMS = Object.freeze([
  ['M-1001', '演示钢管 Φ25', '根', 'W-MAIN', 'HQ', 420],
  ['M-1002', '演示螺丝 M6', '个', 'W-MAIN', 'HQ', 12000],
  ['M-1003', '演示座布', '张', 'W-MAIN', 'HQ', 80],
  ['M-2001', '演示桌板', '张', 'W-F1', 'F1', 60],
  ['M-2002', '演示包装箱', '个', 'W-F1', 'F1', 300],
]);
// The same items under their Japanese and English names and units (DEMO_ITEMS carries the Chinese ones).
export const DEMO_NAMES = Object.freeze({
  ja: { 'M-1001': ['デモ鋼管 Φ25', '本'], 'M-1002': ['デモねじ M6', '個'], 'M-1003': ['デモ座面クロス', '枚'], 'M-2001': ['デモ天板', '枚'], 'M-2002': ['デモ梱包箱', '個'] },
  en: { 'M-1001': ['Demo steel tube Φ25', 'pc'], 'M-1002': ['Demo screw M6', 'pc'], 'M-1003': ['Demo seat cloth', 'sheet'], 'M-2001': ['Demo table top', 'sheet'], 'M-2002': ['Demo carton', 'pc'] },
});
// Safety stock of the demo items: the box runs short (300 < 400), the rest are fine.
const DEMO_SAFETY = { 'M-1001': 100, 'M-1002': 2000, 'M-1003': 50, 'M-2001': 20, 'M-2002': 400 };
const demo = {
  capabilities: { push: true, stockCheck: true, webhook: true, pull: true },
  // The connection may say which language the demo items are named in (config.lang, set by the sample data of
  // a Japanese or English company). Items seeded earlier under another language's demo name are renamed, so
  // that an assistant answering in Japanese is not handed Chinese item names; a name someone typed is left alone.
  ensure({ tenant, store, now, config }) {
    const named = DEMO_NAMES[config?.lang] || {};
    if (!store.count('demo_stock', { tenant })) {
      for (const [code, name, unit, warehouse, org, qty] of DEMO_ITEMS) store.upsert('demo_stock', { id: tenant + ':' + code + ':' + warehouse, tenant, code, name: named[code]?.[0] || name, unit: named[code]?.[1] || unit, warehouse, org, qty, updated: now() });
      return;
    }
    if (!config?.lang) return;
    for (const row of store.find('demo_stock', { tenant }, { limit: 1000 })) {
      const original = DEMO_ITEMS.find((x) => x[0] === row.code), target = named[row.code] || (original && [original[1], original[2]]);
      const known = original && [original[1], ...Object.values(DEMO_NAMES).map((names) => names[row.code]?.[0])].includes(row.name);
      if (known && target && row.name !== target[0]) store.update('demo_stock', { name: target[0], unit: target[1], updated: now() }, { id: row.id });
    }
  },
  async test(conn) {
    if (conn.config.down) later('演示 ERP 设为“停机”');
    demo.ensure(conn);
    return { ok: true, message: '已连接演示 ERP（虚构数据，' + conn.store.count('demo_stock', { tenant: conn.tenant }) + ' 个物料）', facts: { count: conn.store.count('demo_stock', { tenant: conn.tenant }) } };
  },
  async pull(conn, cursor) {
    if (conn.config.down) later('演示 ERP 设为“停机”');
    demo.ensure(conn);
    const rows = conn.store.find('demo_stock', { tenant: conn.tenant }, { limit: 1000 });
    const items = rows.filter((row) => !cursor || row.updated > cursor).map((row) => ({ code: row.code, name: row.name, unit: row.unit, warehouse: row.warehouse, org: row.org, qty: row.qty, safety: DEMO_SAFETY[row.code] ?? null, updated: row.updated }));
    return { items, cursor: latest(items, cursor) };
  },
  async push(conn, movement) {
    if (conn.config.down) later('演示 ERP 设为“停机”');
    demo.ensure(conn);
    const { store, tenant, now } = conn;
    // The same movement id is booked once, however often it arrives.
    const done = store.get('demo_moves', { id: tenant + ':' + movement.id });
    if (done) return { ref: done.ref, duplicate: true };
    const key = tenant + ':' + movement.code + ':' + movement.warehouse,
      row = store.get('demo_stock', { id: key });
    // Goods received into a warehouse that never held the item open a new stock line, as most ERPs do.
    const known = row || (movement.direction === 'in' && store.find('demo_stock', { tenant, code: movement.code }, { limit: 1 })[0]);
    if (!known) stop('演示 ERP 里没有物料 ' + movement.code + '（仓库 ' + movement.warehouse + '）');
    const qty = (row?.qty || 0) + (movement.direction === 'out' ? -movement.qty : movement.qty);
    if (qty < 0) stop('演示 ERP：库存不足，不能出库');
    const ref = 'DEMO-' + String(store.count('demo_moves', { tenant }) + 1).padStart(6, '0');
    store.transaction(() => {
      if (row) store.update('demo_stock', { qty, updated: now() }, { id: key });
      else store.insert('demo_stock', { id: key, tenant, code: known.code, name: known.name, unit: known.unit, warehouse: movement.warehouse, org: '', qty, updated: now() });
      store.insert('demo_moves', { id: tenant + ':' + movement.id, tenant, ref, created: now() });
    });
    return { ref, stock: qty };
  },
  async stock(conn, code, warehouse) {
    if (conn.config.down) later('演示 ERP 设为“停机”');
    return conn.store.get('demo_stock', { id: conn.tenant + ':' + code + ':' + warehouse })?.qty ?? null;
  },
  // One transfer document: out of one warehouse and into the other in a single booking.
  transfers: () => true,
  async transfer(conn, t) {
    if (conn.config.down) later('演示 ERP 设为“停机”');
    demo.ensure(conn);
    const { store, tenant, now } = conn;
    const done = store.get('demo_moves', { id: tenant + ':' + t.id });
    if (done) return { ref: done.ref, duplicate: true };
    const fromKey = tenant + ':' + t.code + ':' + t.from, toKey = tenant + ':' + t.code + ':' + t.to;
    const from = store.get('demo_stock', { id: fromKey }), to = store.get('demo_stock', { id: toKey });
    if (!from) stop('演示 ERP 里没有物料 ' + t.code + '（仓库 ' + t.from + '）');
    if (from.qty < t.qty) stop('演示 ERP：库存不足，不能出库');
    const ref = 'DEMO-T' + String(store.count('demo_moves', { tenant }) + 1).padStart(6, '0');
    store.transaction(() => {
      store.update('demo_stock', { qty: from.qty - t.qty, updated: now() }, { id: fromKey });
      if (to) store.update('demo_stock', { qty: to.qty + t.qty, updated: now() }, { id: toKey });
      else store.insert('demo_stock', { id: toKey, tenant, code: from.code, name: from.name, unit: from.unit, warehouse: t.to, org: '', qty: t.qty, updated: now() });
      store.insert('demo_moves', { id: tenant + ':' + t.id, tenant, ref, created: now() });
    });
    return { ref };
  },
};

// ---- rest: any ERP with an HTTP API, described by the company instead of coded ----
const MAX_BYTES = 5 * 1024 * 1024;
const tokens = new Map(); // OAuth2 client-credential tokens: connection -> { value, until }
async function authHeaders(conn) {
  const { config, secret } = conn,
    auth = config.auth || 'none';
  if (auth === 'none') return {};
  if (auth === 'header') return { [config.headerName || 'X-API-Key']: secret.token || '' };
  if (auth === 'bearer') return { Authorization: 'Bearer ' + (secret.token || '') };
  if (auth === 'basic') return { Authorization: 'Basic ' + Buffer.from((secret.username || '') + ':' + (secret.password || '')).toString('base64') };
  if (auth === 'oauth2') {
    const saved = tokens.get(conn.id);
    if (saved && saved.until > Date.now()) return { Authorization: 'Bearer ' + saved.value };
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: secret.clientId || '', client_secret: secret.clientSecret || '', ...(config.scope ? { scope: config.scope } : {}) });
    const reply = await call(config.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    const value = reply?.access_token;
    if (!value) stop('认证服务没有返回 access_token');
    tokens.set(conn.id, { value, until: Date.now() + Math.max(30, Number(reply.expires_in) || 3600) * 1000 - 60000 });
    return { Authorization: 'Bearer ' + value };
  }
  stop('认证方式无效');
}
async function call(url, { method = 'GET', headers = {}, body, timeoutMs = 15000 } = {}) {
  let response;
  try {
    response = await fetch(url, { method, headers: { Accept: 'application/json', ...headers }, body, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  } catch (error) {
    later('连不上 ERP：' + (error?.name === 'TimeoutError' ? '超时' : error?.cause?.code || error?.message || '网络错误'));
  }
  const raw = Buffer.from(await response.arrayBuffer());
  if (raw.length > MAX_BYTES) stop('ERP 返回的数据超过 5 MB，请分页或缩小范围');
  if (response.status === 401 || response.status === 403) stop('ERP 拒绝了认证（HTTP ' + response.status + '），请检查账号或密钥');
  // 409/422 and other 4xx: the ERP refused the content (no retry); 429 and 5xx: it may accept it later.
  if (response.status === 429 || response.status >= 500) later('ERP 暂时不可用（HTTP ' + response.status + '）');
  let json = null;
  if (raw.length) {
    try { json = JSON.parse(raw.toString('utf8')); } catch { if (response.ok) stop('ERP 返回的不是 JSON'); }
  }
  if (!response.ok) stop('ERP 拒绝了请求（HTTP ' + response.status + '）' + (json ? '：' + text(json.message || json.error || JSON.stringify(json), 200) : ''));
  return json;
}
const join = (base, part) => String(base).replace(/\/+$/, '') + '/' + String(part || '').replace(/^\/+/, '');
const rest = {
  capabilities: { push: true, stockCheck: true, webhook: true, pull: true },
  // An API that only reads (no write path filled in) leaves the scans to be imported by hand.
  writes: (config) => !!config.push?.path,
  async test(conn) {
    const { items } = await rest.pull(conn, '', { pages: 1 });
    return { ok: true, message: '连接成功，读到 ' + items.length + ' 个物料' + (items.length ? '（例：' + items[0].code + ' ' + items[0].name + '）' : ''), facts: { count: items.length, example: example(items[0]) } };
  },
  async pull(conn, cursor, { pages = 50 } = {}) {
    const c = conn.config,
      list = c.items || {};
    if (!list.path) stop('还没有填“读取物料”的接口路径');
    const headers = await authHeaders(conn),
      items = [];
    let page = Number(list.firstPage ?? 1),
      next = '';
    for (let n = 0; n < pages; n++) {
      const url = new URL(join(c.baseUrl, list.path));
      if (cursor && list.sinceParam) url.searchParams.set(list.sinceParam, cursor);
      if (list.pageSizeParam) url.searchParams.set(list.pageSizeParam, String(list.pageSize || 100));
      if (list.paging === 'page') url.searchParams.set(list.pageParam || 'page', String(page));
      if (list.paging === 'cursor' && next) url.searchParams.set(list.cursorParam || 'cursor', next);
      const reply = await call(url.toString(), { headers });
      const rows = pick(reply, list.listPath);
      if (!Array.isArray(rows)) stop('在 ERP 返回里找不到物料列表（列表位置：' + (list.listPath || '整个返回') + '）');
      for (const row of rows) {
        const item = mapItem(row, list.fields);
        if (item) items.push(item);
      }
      if (list.paging === 'page') { if (rows.length < (list.pageSize || 100)) break; page++; }
      else if (list.paging === 'cursor') { next = text(pick(reply, list.nextPath), 500); if (!next) break; }
      else break;
    }
    return { items, cursor: latest(items, cursor) };
  },
  async push(conn, movement) {
    const c = conn.config,
      push = c.push || {};
    if (!push.path) stop('这个连接没有配置写入接口，扫描记录只能导出');
    const headers = { 'Content-Type': 'application/json', ...(await authHeaders(conn)), [push.idempotencyHeader || 'Idempotency-Key']: movement.id };
    const values = { ...movement, qtySigned: movement.direction === 'out' ? -movement.qty : movement.qty };
    let body;
    try { body = JSON.stringify(JSON.parse(fill(push.body || '{"id":"{{id}}","code":"{{code}}","warehouse":"{{warehouse}}","direction":"{{direction}}","qty":{{qty}}}', values))); } catch { stop('写入的请求模板不是有效的 JSON'); }
    const reply = await call(join(c.baseUrl, fill(push.path, values, { uri: true })), { method: push.method || 'POST', headers, body });
    return { ref: text(pick(reply, push.refPath || 'id'), 120) || movement.id, stock: push.stockPath ? num(pick(reply, push.stockPath)) : null };
  },
  // An ERP with a transfer-order API books a transfer as one document (both warehouses served by this connection).
  transfers: (config) => !!config.transfer?.path,
  async transfer(conn, t) {
    const c = conn.config,
      spec = c.transfer || {};
    const headers = { 'Content-Type': 'application/json', ...(await authHeaders(conn)), [spec.idempotencyHeader || c.push?.idempotencyHeader || 'Idempotency-Key']: t.id };
    let body;
    try { body = JSON.stringify(JSON.parse(fill(spec.body || '{"id":"{{id}}","code":"{{code}}","from":"{{from}}","to":"{{to}}","qty":{{qty}}}', t))); } catch { stop('调拨单的请求模板不是有效的 JSON'); }
    const reply = await call(join(c.baseUrl, fill(spec.path, t, { uri: true })), { method: spec.method || 'POST', headers, body });
    return { ref: text(pick(reply, spec.refPath || 'id'), 120) || t.id };
  },
  async stock(conn, code, warehouse) {
    const s = conn.config.stock || {};
    if (!s.path) return null;
    const reply = await call(join(conn.config.baseUrl, fill(s.path, { code, warehouse }, { uri: true })), { headers: await authHeaders(conn) });
    return num(pick(reply, s.qtyPath || 'qty'));
  },
};

// ---- files: ERPs that only export and import files (CSV 取込, 出力) ----
export const filesRoot = () => path.resolve(process.env.ZHIZHU_ERP_FILES_DIR || fileURLToPath(new URL('../../erp-files/', import.meta.url)));
export function filesDir(folder) {
  const name = String(folder || '').normalize('NFC').trim();
  if (!name || name.length > 60 || /[\\/:*?"<>|\u0000-\u001f]/.test(name) || name.startsWith('.') || /[. ]$/.test(name)) stop('文件夹名应为 1–60 个字，不能含斜杠和 : * ? " < > | 等字符');
  const root = filesRoot(),
    dir = path.join(root, name);
  for (const sub of ['in', 'out', 'done']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  if (path.dirname(fs.realpathSync(dir)) !== fs.realpathSync(root)) stop('文件夹名无效');
  return dir;
}
const csvCell = (value) => {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(s) || /^[=+\-@\t]/.test(s) ? '"' + (/^[=+\-@\t]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"' : s;
};
async function encode(textValue, encoding) {
  if (!encoding || encoding === 'utf-8') return Buffer.from('﻿' + textValue, 'utf8');
  const iconv = (await import('iconv-lite')).default;
  return iconv.encode(textValue, encoding === 'gbk' ? 'gbk' : 'shift_jis');
}
export const OUT_COLUMNS = Object.freeze(['id', 'time', 'code', 'warehouse', 'direction', 'qty', 'qtySigned', 'lot', 'expiry', 'serial', 'barcode', 'device', 'worker', 'source']);
const files = {
  capabilities: { push: true, stockCheck: false, webhook: false, pull: true },
  async test(conn) {
    const dir = filesDir(conn.config.folder),
      found = fs.readdirSync(path.join(dir, 'in')).filter((name) => /\.(csv|xlsx)$/i.test(name) && !/^[~.]/.test(name));
    return { ok: true, message: '文件夹已就绪：' + dir + '。导入文件夹（in）里有 ' + found.length + ' 个表格文件；扫描记录会写到 out 文件夹', facts: { count: found.length, folder: dir } };
  },
  // Reads the newest export in in/ (the ERP's stock list), then moves it to done/ so it is read once.
  async pull(conn, cursor, { parse }) {
    const dir = filesDir(conn.config.folder),
      inbox = path.join(dir, 'in');
    const list = fs.readdirSync(inbox, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.(csv|xlsx)$/i.test(e.name) && !/^[~.]/.test(e.name))
      .map((e) => ({ name: e.name, at: fs.statSync(path.join(inbox, e.name)).mtimeMs }))
      .sort((a, b) => a.at - b.at);
    if (!list.length) return { items: [], cursor };
    const items = [];
    for (const file of list) {
      const full = path.join(inbox, file.name);
      const { sheets } = await parse(file.name, fs.readFileSync(full), conn.config.encoding || 'utf-8');
      const at = new Date(file.at).toISOString();
      for (const sheet of sheets)
        for (const record of sheet.records) {
          const item = mapItem(record, conn.config.fields);
          if (item) items.push({ ...item, updated: item.updated || at });
        }
      fs.renameSync(full, path.join(dir, 'done', new Date().toISOString().replace(/[:.]/g, '-') + '-' + file.name));
    }
    return { items, cursor: latest(items, cursor) || cursor, full: true };
  },
  // Appends the movement to today's import file in out/ (one line per scan, the id lets the ERP skip repeats).
  async push(conn, movement) {
    const dir = filesDir(conn.config.folder),
      day = movement.time.slice(0, 10).replace(/-/g, ''),
      file = path.join(dir, 'out', (conn.config.outPrefix || 'zhizhu-scans') + '-' + day + '.csv');
    const columns = conn.config.outColumns || ['id', 'time', 'code', 'warehouse', 'direction', 'qty', 'barcode', 'device', 'worker'];
    const values = { ...movement, qtySigned: movement.direction === 'out' ? -movement.qty : movement.qty };
    const line = columns.map((key) => csvCell(values[key])).join(',') + '\r\n';
    const fresh = !fs.existsSync(file);
    const bytes = fresh ? await encode(columns.join(',') + '\r\n' + line, conn.config.encoding) : (await encode(line, conn.config.encoding)).subarray(conn.config.encoding && conn.config.encoding !== 'utf-8' ? 0 : 3);
    fs.appendFileSync(file, bytes);
    return { ref: 'file:' + path.basename(file) };
  },
  async stock() { return null; },
};

// ---- database: read-only queries against the ERP's own database (never written) ----
// Only one SELECT (or WITH ... SELECT) statement, run in a read-only transaction where the database has one.
export function checkQuery(sql) {
  const q = String(sql || '').trim().replace(/;\s*$/, '');
  if (!/^(select|with)\b/i.test(q) || q.includes(';') || /\b(insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|exec|execute|call|into)\b/i.test(q.replace(/'[^']*'/g, "''")))
    stop('查询只能是一条 SELECT 语句');
  return q;
}
// :since, :code and :warehouse in a query become bound parameters (never pasted into the SQL).
function bind(q, style) {
  const names = [];
  const sql = q.replace(/:(since|code|warehouse)\b/g, (_, name) => {
    names.push(name);
    return style === 'pg' ? '$' + names.length : style === 'mysql' ? '?' : '@' + name;
  });
  return { sql, names };
}
const valueOf = (name, params) => (name === 'since' ? (params.since ? new Date(params.since) : new Date(0)) : String(params[name] ?? ''));
async function query(conn, sql, params = {}) {
  const c = conn.config,
    s = conn.secret,
    q = checkQuery(sql),
    kind = c.database || 'postgres';
  try {
    if (kind === 'postgres') {
      const { default: pg } = await import('pg');
      const client = new pg.Client({ host: c.host, port: Number(c.port) || 5432, database: c.name, user: s.username, password: s.password, ssl: c.ssl ? { rejectUnauthorized: c.ssl !== 'insecure' } : undefined, connectionTimeoutMillis: 10000, statement_timeout: 20000 });
      await client.connect();
      try {
        await client.query('BEGIN READ ONLY');
        const bound = bind(q, 'pg');
        const result = await client.query(bound.sql, bound.names.map((name) => valueOf(name, params)));
        await client.query('ROLLBACK');
        return result.rows;
      } finally { await client.end().catch(() => {}); }
    }
    if (kind === 'mysql') {
      const mysql = await import('mysql2/promise');
      const db = await mysql.createConnection({ host: c.host, port: Number(c.port) || 3306, database: c.name, user: s.username, password: s.password, ssl: c.ssl ? { rejectUnauthorized: c.ssl !== 'insecure' } : undefined, connectTimeout: 10000 });
      try {
        await db.query('START TRANSACTION READ ONLY');
        const bound = bind(q, 'mysql');
        const [rows] = await db.query({ sql: bound.sql, timeout: 20000 }, bound.names.map((name) => valueOf(name, params)));
        await db.query('ROLLBACK');
        return rows;
      } finally { await db.end().catch(() => {}); }
    }
    if (kind === 'sqlserver') {
      const { default: mssql } = await import('mssql');
      const pool = await new mssql.ConnectionPool({ server: c.host, port: Number(c.port) || 1433, database: c.name, user: s.username, password: s.password, options: { encrypt: !!c.ssl, trustServerCertificate: c.ssl === 'insecure' || !c.ssl }, connectionTimeout: 10000, requestTimeout: 20000 }).connect();
      try {
        const request = pool.request(),
          bound = bind(q, 'mssql');
        for (const name of new Set(bound.names)) request.input(name, name === 'since' ? mssql.DateTime2 : mssql.NVarChar, valueOf(name, params));
        // SQL Server has no read-only transaction for a login: the account must be read-only (db_datareader).
        const result = await request.query(bound.sql);
        return result.recordset;
      } finally { await pool.close().catch(() => {}); }
    }
  } catch (error) {
    if (error instanceof AdapterError) throw error;
    const code = error?.code || '';
    // MySQL 8's default login (caching_sha2_password) needs an encrypted connection once the server's login cache is
    // cold, e.g. after a restart: without one the driver refuses to send the password. Not a wrong password.
    if (code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' || /caching_sha2_password/.test(error?.message || ''))
      stop('MySQL 8 默认的登录方式要求加密连接：请把“加密连接”改为“加密并校验证书”，服务器用自签证书时选“加密但不校验证书”');
    if (/^(3D000|ER_BAD_DB_ERROR)$/.test(code) || /Cannot open database|database .* does not exist/i.test(error?.message || '')) stop('没有这个数据库：请核对“库名”');
    if (/ECONNREFUSED/.test(code)) later('连不上数据库：' + (c.host || '') + ' 的这个端口没有数据库在运行，请核对地址和端口');
    if (/ENOTFOUND|EAI_AGAIN/.test(code)) later('连不上数据库：找不到“' + (c.host || '') + '”这个地址');
    if (/ETIMEDOUT|ESOCKET|ETIMEOUT/.test(code)) later('连不上数据库：连接超时，请检查地址、端口和防火墙');
    if (/ELOGIN|28P01|28000|ER_ACCESS_DENIED|ER_DBACCESS/i.test(code) || /password|login failed|authentication/i.test(error?.message || '')) stop('数据库拒绝了登录，请检查只读账号');
    if (/25006|ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION|42501|ER_TABLEACCESS_DENIED/i.test(code)) stop('查询被拒绝：只能读取，且账号要有这些表的读取权限');
    if (/42P01|42703|ER_NO_SUCH_TABLE|ER_BAD_FIELD|EREQUEST|ER_PARSE_ERROR|42601/i.test(code)) stop('查询语句有误：' + text(error.message, 160));
    later('连不上数据库：' + (code || text(error?.message, 120) || '未知错误'));
  }
  stop('数据库类型无效');
}
// ---- the database wizard: what tables the read-only account can see, and the two queries built from a choice ----
const SCHEMA_SQL = {
  postgres: "SELECT table_schema AS s, table_name AS t, column_name AS c, data_type AS d FROM information_schema.columns WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema, table_name, ordinal_position",
  mysql: 'SELECT table_schema AS s, table_name AS t, column_name AS c, data_type AS d FROM information_schema.columns WHERE table_schema = DATABASE() ORDER BY table_name, ordinal_position',
  sqlserver: "SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS d FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA <> 'sys' ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION",
};
// Tables (and views) with their columns, as the account sees them. Capped so a huge ERP still answers quickly.
export async function inspectDatabase(conn) {
  const kind = conn.config.database || 'postgres';
  if (!SCHEMA_SQL[kind]) stop('数据库类型无效');
  const rows = await query(conn, SCHEMA_SQL[kind], {});
  const tables = new Map();
  for (const row of rows.slice(0, 20000)) {
    const pickCol = (k) => row[k] ?? row[k.toUpperCase()];
    const schema = String(pickCol('s') ?? ''), table = String(pickCol('t') ?? ''), key = schema + '.' + table;
    if (!tables.has(key)) { if (tables.size >= 300) continue; tables.set(key, { schema, table, columns: [] }); }
    const t = tables.get(key);
    if (t.columns.length < 200) t.columns.push({ name: String(pickCol('c') ?? ''), type: String(pickCol('d') ?? '').toLowerCase() });
  }
  return [...tables.values()];
}
const quoteName = (kind, name) => (kind === 'mysql' ? '`' + name.replace(/`/g, '``') + '`' : kind === 'sqlserver' ? '[' + name.replace(/]/g, ']]') + ']' : '"' + name.replace(/"/g, '""') + '"');
const DATE_TYPE = /date|time/;
export const MAP_KEYS = ['code', 'name', 'unit', 'warehouse', 'org', 'qty', 'safety', 'updated'];
// The read and live-stock queries for a stock table (and optionally an item table for names and units).
// Only names found in `tables` (what inspectDatabase returned) are accepted, and every name is quoted.
export function buildDatabaseQueries(kind, tables, choice) {
  const find = (ref) => tables.find((t) => t.schema === ref?.schema && t.table === ref?.table) || stop('请选择一张表');
  const stock = find(choice.stock);
  const col = (t, name, label) => { if (!name) return null; return t.columns.find((c) => c.name === name) || stop('“' + label + '”选的列不在这张表里'); };
  const table = (t) => (t.schema && !(kind === 'mysql') ? quoteName(kind, t.schema) + '.' : '') + quoteName(kind, t.table);
  const m = choice.columns || {};
  const code = col(stock, m.code, '物料编码') || stop('要选物料编码所在的列');
  const qty = col(stock, m.qty, '库存数量') || stop('要选库存数量所在的列');
  const names = choice.names?.table ? find(choice.names) : null;
  const key = names ? col(names, choice.names.key, '物料表的编码列') || stop('要选物料表里的编码列') : null;
  const fromNames = (k) => names && choice.names[k] ? col(names, choice.names[k], k) : null;
  const select = [];
  const add = (alias, prefix, c) => { if (c) select.push(prefix + '.' + quoteName(kind, c.name) + ' AS ' + alias); };
  add('code', 's', code);
  add('name', fromNames('name') ? 'n' : 's', fromNames('name') || col(stock, m.name, '名称'));
  add('unit', fromNames('unit') ? 'n' : 's', fromNames('unit') || col(stock, m.unit, '单位'));
  add('warehouse', 's', col(stock, m.warehouse, '仓库'));
  add('org', 's', col(stock, m.org, '组织'));
  add('qty', 's', qty);
  add('safety', fromNames('safety') ? 'n' : 's', fromNames('safety') || col(stock, m.safety, '安全库存'));
  const updated = col(stock, m.updated, '更新时间');
  if (updated) select.push('s.' + quoteName(kind, updated.name) + ' AS updated');
  const join = names ? ' LEFT JOIN ' + table(names) + ' n ON n.' + quoteName(kind, key.name) + ' = s.' + quoteName(kind, code.name) : '';
  // Reading only what changed needs a date or time column; without one every read takes the whole table.
  const where = updated && DATE_TYPE.test(updated.type) ? ' WHERE s.' + quoteName(kind, updated.name) + ' > :since ORDER BY s.' + quoteName(kind, updated.name) : '';
  const itemsQuery = 'SELECT ' + select.join(', ') + ' FROM ' + table(stock) + ' s' + join + where;
  const wh = col(stock, m.warehouse, '仓库');
  const stockQuery = 'SELECT s.' + quoteName(kind, qty.name) + ' AS qty FROM ' + table(stock) + ' s WHERE s.' + quoteName(kind, code.name) + ' = :code' + (wh ? ' AND s.' + quoteName(kind, wh.name) + ' = :warehouse' : '');
  return { itemsQuery: checkQuery(itemsQuery), stockQuery: checkQuery(stockQuery), incremental: !!where };
}
// A first look at what the queries read, without saving anything.
export async function previewDatabase(conn) {
  const rows = await query(conn, conn.config.itemsQuery, {});
  return { total: rows.length, items: rows.slice(0, 8).map((row) => mapItem(row)).filter(Boolean) };
}
const database = {
  capabilities: { push: false, stockCheck: true, webhook: false, pull: true },
  async test(conn) {
    const rows = await query(conn, conn.config.itemsQuery, {});
    return { ok: true, message: '只读查询成功，读到 ' + rows.length + ' 行', facts: { count: rows.length } };
  },
  async pull(conn, cursor) {
    const rows = await query(conn, conn.config.itemsQuery, { since: cursor });
    const items = rows.map((row) => mapItem(row, conn.config.fields)).filter(Boolean);
    return { items, cursor: latest(items, cursor) };
  },
  async push() { stop('数据库连接只读：扫描记录不写进 ERP 的数据库，请从页面导出后在 ERP 里导入'); },
  async stock(conn, code, warehouse) {
    if (!conn.config.stockQuery) return null;
    const rows = await query(conn, conn.config.stockQuery, { code, warehouse });
    return rows.length ? num(pick(rows[0], conn.config.fields?.qty || 'qty')) : null;
  },
};

// ---- erpnext: ERPNext (Frappe), through its own REST API ----
// What is specific to ERPNext and does not fit the generic "rest" description:
//   - stock sits in "Bin" (one line per item and warehouse), names and units in "Item";
//   - paging is by offset (limit_start / limit_page_length) and filters are JSON;
//   - a receipt, an issue and a transfer are all a "Stock Entry", told apart by its type and by which of
//     s_warehouse (from) / t_warehouse (to) is filled in; posting it with docstatus 1 books it at once;
//   - there is no idempotency header, so each entry carries "zhizhu:<id>" in its remarks and the adapter
//     looks for that mark before it posts — a scan that was booked but whose answer got lost is found, not repeated.
// The key and secret are those of an ERPNext user (User → Settings → API Access); what that user may do in
// ERPNext is what 知筑 may do.
const FRAPPE_PAGE = 500;
function frappeMessage(json) {
  // Frappe puts what the user should read in _server_messages: a JSON list of JSON strings, with HTML in them.
  try {
    const list = JSON.parse(json?._server_messages || '[]').map((one) => { try { return JSON.parse(one).message; } catch { return one; } });
    const said = list.filter(Boolean).join('；').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (said) return text(said, 300);
  } catch {}
  const last = String(json?.exception || json?.message || json?.exc_type || '').split('\n').filter(Boolean).pop() || '';
  return text(last.replace(/<[^>]*>/g, ' '), 300);
}
async function frappe(conn, resource, { method = 'GET', query = {}, body } = {}) {
  const { config, secret } = conn;
  if (!secret.clientId || !secret.clientSecret) stop('还没有填 ERPNext 的 API Key 和 API Secret');
  const url = new URL(join(config.baseUrl, resource));
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, typeof value === 'string' ? value : JSON.stringify(value));
  let response;
  try {
    response = await fetch(url, {
      method, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000), redirect: 'error',
      headers: { Accept: 'application/json', Authorization: 'token ' + secret.clientId + ':' + secret.clientSecret, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    });
  } catch (error) {
    later('连不上 ERPNext：' + (error?.name === 'TimeoutError' ? '超时' : error?.cause?.code || error?.message || '网络错误'));
  }
  const raw = Buffer.from(await response.arrayBuffer());
  if (raw.length > MAX_BYTES) stop('ERPNext 返回的数据超过 5 MB');
  let json = null;
  try { json = raw.length ? JSON.parse(raw.toString('utf8')) : null; } catch {}
  if (response.status === 401 || response.status === 403) stop('ERPNext 拒绝了认证或权限（HTTP ' + response.status + '）：请检查 API Key、API Secret 和这个用户的角色' + (frappeMessage(json) ? '。' + frappeMessage(json) : ''));
  // A site that is being updated, asleep or over its limits answers 429/502/503/504; an uncaught error is a 500.
  if (response.status === 429 || response.status >= 500) later('ERPNext 暂时不可用（HTTP ' + response.status + '）' + (frappeMessage(json) ? '：' + frappeMessage(json) : ''));
  if (!response.ok) stop('ERPNext 拒绝了请求（HTTP ' + response.status + '）' + (frappeMessage(json) ? '：' + frappeMessage(json) : ''));
  if (!json) stop('ERPNext 返回的不是 JSON（接口地址应是站点地址，例如 https://公司名.frappe.cloud）');
  return json;
}
const erpnext = {
  capabilities: { push: true, stockCheck: true, webhook: false, pull: true },
  writes: () => true,
  transfers: () => true,
  async test(conn) {
    const who = (await frappe(conn, '/api/method/frappe.auth.get_logged_user')).message;
    const { items } = await erpnext.pull(conn, '', { pages: 1 });
    return { ok: true, message: '连接成功（ERPNext 用户 ' + text(who, 80) + '），读到 ' + items.length + ' 条库存' + (items.length ? '（例：' + items[0].code + ' ' + items[0].name + '，' + items[0].warehouse + '）' : '；还没有库存时先在 ERPNext 里入一笔库'), facts: { count: items.length, system: 'ERPNext', example: example(items[0]) } };
  },
  // All stock lines, each time: ERPNext does not promise that a Bin's "modified" moves with every booking,
  // and the connector only stores the lines that changed.
  async pull(conn, cursor, { pages = 40 } = {}) {
    const bins = [];
    for (let page = 0; page < pages; page++) {
      const rows = (await frappe(conn, '/api/resource/Bin', { query: { fields: ['item_code', 'warehouse', 'actual_qty', 'stock_uom', 'modified'], order_by: 'name asc', limit_start: String(page * FRAPPE_PAGE), limit_page_length: String(FRAPPE_PAGE) } })).data;
      if (!Array.isArray(rows)) stop('ERPNext 没有返回库存列表（Bin）');
      bins.push(...rows);
      if (rows.length < FRAPPE_PAGE) break;
    }
    // Names come from Item, asked for in batches of the codes that have stock.
    const names = new Map(), codes = [...new Set(bins.map((bin) => bin.item_code).filter(Boolean))];
    for (let at = 0; at < codes.length; at += 100) {
      const rows = (await frappe(conn, '/api/resource/Item', { query: { fields: ['name', 'item_name', 'stock_uom'], filters: [['name', 'in', codes.slice(at, at + 100)]], limit_page_length: '100' } })).data || [];
      for (const row of rows) names.set(row.name, row);
    }
    const items = [];
    for (const bin of bins) {
      const code = text(bin.item_code, 60);
      if (!code) continue;
      // "modified" is the site's local time without a zone: kept as text, it still sorts.
      items.push({ code, name: text(names.get(bin.item_code)?.item_name, 120), unit: text(bin.stock_uom || names.get(bin.item_code)?.stock_uom, 20), warehouse: text(bin.warehouse, 60), org: '', qty: num(bin.actual_qty), updated: text(bin.modified, 40) });
    }
    return { items, cursor: latest(items, cursor) };
  },
  async stock(conn, code, warehouse) {
    const rows = (await frappe(conn, '/api/resource/Bin', { query: { fields: ['actual_qty'], filters: [['item_code', '=', code], ['warehouse', '=', warehouse]], limit_page_length: '1' } })).data;
    return rows?.length ? num(rows[0].actual_qty) : null;
  },
  // The entry booked for this id before, if any (submitted ones only: a cancelled entry no longer counts).
  async booked(conn, id) {
    const rows = (await frappe(conn, '/api/resource/Stock Entry', { query: { fields: ['name'], filters: [['remarks', '=', 'zhizhu:' + id], ['docstatus', '=', 1]], limit_page_length: '1' } })).data;
    return rows?.[0]?.name || '';
  },
  async book(conn, id, type, lines) {
    const before = await erpnext.booked(conn, id);
    if (before) return { ref: before, duplicate: true };
    const items = [].concat(lines).map((line) => ({ ...line, ...(line.batch_no || line.serial_no ? { use_serial_batch_fields: 1 } : {}) }));
    const entry = { stock_entry_type: type, purpose: type, docstatus: 1, remarks: 'zhizhu:' + id, ...(conn.config.company ? { company: conn.config.company } : {}), items };
    const reply = await frappe(conn, '/api/resource/Stock Entry', { method: 'POST', body: entry });
    return { ref: text(reply?.data?.name, 120) || id };
  },
  async push(conn, m) {
    const out = m.direction === 'out';
    const line = { item_code: m.code, qty: m.qty, [out ? 's_warehouse' : 't_warehouse']: m.warehouse, ...(m.lot ? { batch_no: m.lot } : {}), ...(m.serial ? { serial_no: m.serial } : {}) };
    const result = await erpnext.book(conn, m.id, out ? 'Material Issue' : 'Material Receipt', line);
    // The figure after the booking, from the ERP itself; a failure to read it does not undo the booking.
    let stock = null;
    try { stock = await erpnext.stock(conn, m.code, m.warehouse); } catch {}
    return { ...result, stock };
  },
  async transfer(conn, t) {
    return erpnext.book(conn, t.id, 'Material Transfer', { item_code: t.code, qty: t.qty, s_warehouse: t.from, t_warehouse: t.to, ...(t.lot ? { batch_no: t.lot } : {}) });
  },
  // Fictional items and an opening stock for trying 知筑 against a new ERPNext site. Only a site without any stock
  // takes them, so a company's working ERP can never receive them by a wrong click; doing it twice adds nothing.
  async trialData(conn) {
    const list = async (doctype, query) => (await frappe(conn, '/api/resource/' + doctype, { query: { limit_page_length: '100', ...query } })).data || [];
    const opened = await erpnext.booked(conn, 'trial-opening');
    if (!opened && (await list('Bin', { fields: ['name'], filters: [['actual_qty', '!=', 0]], limit_page_length: '1' })).length) stop('这个 ERPNext 站点里已经有库存。试用数据只能写进还没有库存的新站点');
    const company = conn.config.company;
    const houses = (await list('Warehouse', { fields: ['name'], filters: [['is_group', '=', 0], ...(company ? [['company', '=', company]] : [])], order_by: 'creation asc' })).map((row) => row.name);
    const main = houses.find((name) => /^Stores\b/i.test(name)) || houses[0],
      second = houses.find((name) => /^Finished Goods\b/i.test(name) && name !== main) || houses.find((name) => name !== main);
    if (!main) stop('ERPNext 里还没有仓库：请先在 ERPNext 里走完初始设置向导（填公司名）');
    const groups = (await list('Item Group', { fields: ['name'], filters: [['is_group', '=', 0]] })).map((row) => row.name),
      group = groups.find((name) => name === 'Raw Material') || groups[0] || 'All Item Groups';
    const units = (await list('UOM', { fields: ['name'], filters: [['name', 'in', ['Nos', 'Unit', 'Pcs']]] })).map((row) => row.name),
      unit = units.find((name) => name === 'Nos') || units[0] || stop('ERPNext 里没有 Nos / Unit / Pcs 这几个计量单位');
    const have = new Set((await list('Item', { fields: ['name'], filters: [['name', 'in', TRIAL_ITEMS.map((item) => item.code)]] })).map((row) => row.name));
    let created = 0;
    for (const item of TRIAL_ITEMS) {
      if (have.has(item.code)) continue;
      await frappe(conn, '/api/resource/Item', { method: 'POST', body: { item_code: item.code, item_name: item.name, description: item.name + '（知筑试用数据，虚构）', item_group: group, stock_uom: unit, is_stock_item: 1, valuation_rate: item.rate, standard_rate: item.rate } });
      created++;
    }
    // ERPNext refuses a line with quantity 0, so an item stocked in only one warehouse gets one line.
    const lines = TRIAL_ITEMS.flatMap((item) => [[main, item.qty], [second, item.second]].filter(([house, qty]) => house && qty > 0).map(([house, qty]) => ({ item_code: item.code, qty, t_warehouse: house, basic_rate: item.rate })));
    const entry = await erpnext.book(conn, 'trial-opening', 'Material Receipt', lines);
    return { created, items: TRIAL_ITEMS.length, warehouses: [main, second].filter(Boolean), ref: entry.ref, repeated: !!entry.duplicate };
  },
};
// Invented parts of a small machine builder; the codes start with ZZT so they are easy to find and remove.
export const TRIAL_ITEMS = Object.freeze([
  { code: 'ZZT-1001', name: '深沟球轴承 6204', rate: 18, qty: 400, second: 0 },
  { code: 'ZZT-1002', name: '伺服电机 750W', rate: 2100, qty: 12, second: 2 },
  { code: 'ZZT-1003', name: '直线导轨 HG20 600mm', rate: 560, qty: 40, second: 0 },
  { code: 'ZZT-1004', name: '同步带 5M-450', rate: 45, qty: 150, second: 0 },
  { code: 'ZZT-1005', name: '接近开关 M12 NPN', rate: 68, qty: 80, second: 10 },
  { code: 'ZZT-1006', name: '内六角螺栓 M6×20（100 个装）', rate: 12, qty: 300, second: 0 },
  { code: 'ZZT-2001', name: '激光打标机 整机（成品）', rate: 38000, qty: 0, second: 3 },
]);

// ---- dolibarr: Dolibarr ERP/CRM, through its own REST API (module "API/Web services (REST)") ----
// What does not fit the generic "rest" description:
//   - a movement is booked by the numeric ids of product and warehouse, so both are looked up by their ref first;
//   - a product comes with the stock of all its warehouses in one object, keyed by warehouse id;
//   - there is no idempotency header: every movement carries "zhizhu:<id>" as its inventory code, and what is
//     already booked under that code is read before anything is posted;
//   - a refused movement (not enough stock, a lot is missing) is answered with 503, like a server that is down:
//     told apart by the message, otherwise a refusal would be sent again and again;
//   - there is no transfer document. Its own stock transfer books one line out and one line in under the same
//     inventory code; the adapter does the same and can continue when only the first of the two got through.
// The key is that of a Dolibarr user; what that user may do in Dolibarr is what 知筑 may do.
const DOLI_PAGE = 200;
async function doli(conn, resource, { method = 'GET', query = {}, body, missing } = {}) {
  const { config, secret } = conn;
  if (!secret.token) stop('还没有填 Dolibarr 的 API 密钥');
  const url = new URL(join(config.baseUrl, '/api/index.php/' + resource));
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  let response;
  try {
    response = await fetch(url, {
      method, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000), redirect: 'error',
      headers: { Accept: 'application/json', DOLAPIKEY: secret.token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    });
  } catch (error) {
    later('连不上 Dolibarr：' + (error?.name === 'TimeoutError' ? '超时' : error?.cause?.code || error?.message || '网络错误'));
  }
  const raw = Buffer.from(await response.arrayBuffer());
  if (raw.length > MAX_BYTES) stop('Dolibarr 返回的数据超过 5 MB');
  let json = null, parsed = false;
  try { json = JSON.parse(raw.toString('utf8')); parsed = true; } catch {}
  // "Service Unavailable: Error when create stock movement : <what the user should read>"
  const said = text(String((parsed ? json?.error?.message : raw.toString('utf8')) || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '), 300);
  if (response.status === 404 && missing !== undefined && parsed) return missing;
  if (response.status === 404 && !parsed) stop('在这个地址上找不到 Dolibarr 的接口：请检查站点地址（装在子目录里时要写到那个目录）');
  if (response.status === 401 || response.status === 403) stop('Dolibarr 拒绝了认证或权限（HTTP ' + response.status + '）：请检查 API 密钥和这个用户的权限' + (said ? '。' + said : ''));
  const refusal = /Error when create stock movement\s*:?\s*(.*)$/i.exec(said);
  if (refusal && !/deadlock|lock wait|gone away|lost connection|too many connections/i.test(refusal[1])) stop('Dolibarr 拒绝了这笔出入库：' + (refusal[1] || '没有说明原因'));
  if (response.status === 429 || response.status >= 500) later('Dolibarr 暂时不可用（HTTP ' + response.status + '）' + (said ? '：' + said : ''));
  if (!response.ok) stop('Dolibarr 拒绝了请求（HTTP ' + response.status + '）' + (said ? '：' + said : ''));
  if (!parsed) stop('Dolibarr 返回的不是 JSON：请检查站点地址，并确认已启用“API/Web 服务（REST）”模块');
  return json;
}
const dolibarr = {
  capabilities: { push: true, stockCheck: true, webhook: false, pull: true },
  writes: () => true,
  transfers: () => true,
  async test(conn) {
    const houses = await dolibarr.houses(conn);
    const { items } = await dolibarr.pull(conn, '', { pages: 1 });
    return { ok: true, message: '连接成功（Dolibarr），' + houses.length + ' 个仓库（' + houses.slice(0, 5).map((house) => house.ref).join('、') + '），读到 ' + items.length + ' 条库存' + (items.length ? '（例：' + items[0].code + ' ' + items[0].name + '，' + items[0].warehouse + '）' : '；还没有库存时先在 Dolibarr 里入一笔库'), facts: { count: items.length, system: 'Dolibarr', warehouses: houses.slice(0, 5).map((house) => house.ref), example: example(items[0]) } };
  },
  async houses(conn) {
    const out = [];
    for (let page = 0; page < 10; page++) {
      const rows = await doli(conn, 'warehouses', { query: { limit: DOLI_PAGE, page, properties: 'id,ref' }, missing: [] });
      if (!Array.isArray(rows)) stop('Dolibarr 没有返回仓库列表');
      out.push(...rows.map((row) => ({ id: Number(row.id), ref: text(row.ref, 60) })));
      if (rows.length < DOLI_PAGE) break;
    }
    return out;
  },
  // All products each time: a product's change date does not move when its stock does, and the connector only
  // stores the lines that changed.
  async pull(conn, cursor, { pages = 50 } = {}) {
    const houses = new Map((await dolibarr.houses(conn)).map((house) => [house.id, house.ref]));
    const items = [];
    for (let page = 0; page < pages; page++) {
      const rows = await doli(conn, 'products', { query: { mode: 1, limit: DOLI_PAGE, page, sortfield: 't.rowid', includestockdata: 1, properties: 'id,ref,label,stock_warehouse,seuil_stock_alerte' }, missing: [] });
      if (!Array.isArray(rows)) stop('Dolibarr 没有返回产品列表');
      for (const row of rows) {
        const code = text(row.ref, 60), lines = Object.entries(row.stock_warehouse || {}).map(([id, line]) => ({ warehouse: houses.get(Number(id)), qty: num(line?.real) ?? 0 })).filter((line) => line.warehouse);
        if (!code) continue;
        // Dolibarr's alert level is for the product as a whole, the connector's safety stock is per warehouse. The
        // level goes to the warehouse that holds most, less what lies in the others: it is short exactly when the
        // product is, by exactly as much. The others get 0, not "unknown": the most can move to another warehouse, and
        // the old one must not keep its share. itemSafety is the level itself, to show and to say.
        const level = num(row.seuil_stock_alerte), main = lines.reduce((most, line) => (!most || line.qty > most.qty ? line : most), null), rest = lines.reduce((sum, line) => sum + (line === main ? 0 : line.qty), 0);
        for (const line of lines) items.push({ code, name: text(row.label, 120), unit: '', warehouse: line.warehouse, org: '', qty: line.qty, safety: line === main && level > 0 ? Math.max(0, level - rest) : 0, itemSafety: level > 0 ? level : 0, updated: '' });
      }
      if (rows.length < DOLI_PAGE) break;
    }
    return { items, cursor: cursor || '' };
  },
  async product(conn, code) {
    return doli(conn, 'products/ref/' + encodeURIComponent(code), { query: { includestockdata: 1 }, missing: null });
  },
  async stock(conn, code, warehouse) {
    const [row, houses] = [await dolibarr.product(conn, code), await dolibarr.houses(conn)];
    const house = houses.find((one) => one.ref === warehouse);
    if (!row || !house) return null;
    return num(row.stock_warehouse?.[house.id]?.real) ?? 0;
  },
  // What is booked under this id so far: { id of the last movement, net quantity per warehouse id }.
  async booked(conn, id, product) {
    const mark = 'zhizhu:' + String(id).replace(/[^\w:.-]/g, '_');
    const rows = await doli(conn, 'stockmovements', { query: { limit: 50, sortfield: 't.rowid', sqlfilters: "(t.inventorycode:=:'" + mark + "') and (t.fk_product:=:" + Number(product) + ')', properties: 'id,warehouse_id,qty' }, missing: [] });
    const net = new Map();
    for (const row of rows || []) net.set(Number(row.warehouse_id), (net.get(Number(row.warehouse_id)) || 0) + (num(row.qty) || 0));
    return { mark, ref: rows?.length ? String(rows.at(-1).id) : '', net };
  },
  async find(conn, code, ...warehouses) {
    const row = await dolibarr.product(conn, code);
    if (!row) stop('Dolibarr 里没有这个物料：' + code);
    const houses = await dolibarr.houses(conn);
    return [Number(row.id), ...warehouses.map((ref) => houses.find((house) => house.ref === ref)?.id ?? stop('Dolibarr 里没有这个仓库：' + ref))];
  },
  async move(conn, mark, product, warehouse, qty, type, m) {
    const batch = m.lot || m.serial || '';
    const id = await doli(conn, 'stockmovements', { method: 'POST', body: { product_id: product, warehouse_id: warehouse, qty, type, movementcode: mark, label: text(['知筑', m.device, m.worker].filter(Boolean).join(' '), 120), ...(batch ? { batch } : {}), ...(batch && m.expiry && qty > 0 ? { eatBy: m.expiry } : {}) } });
    return String(id);
  },
  async push(conn, m) {
    const [product, house] = await dolibarr.find(conn, m.code, m.warehouse);
    const before = await dolibarr.booked(conn, m.id, product);
    // 2: decrease by hand, 3: increase by hand (the names in Dolibarr's own list of movements).
    const ref = before.ref || (await dolibarr.move(conn, before.mark, product, house, m.direction === 'out' ? -m.qty : m.qty, m.direction === 'out' ? 2 : 3, m));
    // The figure after the booking, from the ERP itself; a failure to read it does not undo the booking.
    let stock = null;
    try { stock = await dolibarr.stock(conn, m.code, m.warehouse); } catch {}
    return { ref, stock, ...(before.ref ? { duplicate: true } : {}) };
  },
  async transfer(conn, t) {
    const [product, from, to] = await dolibarr.find(conn, t.code, t.from, t.to);
    const before = await dolibarr.booked(conn, t.id, product);
    // 1: out of one warehouse, 0: into the other. Each half is posted only when it is not booked yet.
    let ref = before.ref;
    if (!(before.net.get(from) < 0)) ref = await dolibarr.move(conn, before.mark, product, from, -t.qty, 1, t);
    if (!(before.net.get(to) > 0)) {
      try { ref = await dolibarr.move(conn, before.mark, product, to, t.qty, 0, t); } catch (error) {
        // The other warehouse refuses for good: the goods go back, so no half transfer stays in the ERP.
        if (!error.retry) await dolibarr.move(conn, before.mark, product, from, t.qty, 0, t);
        throw error;
      }
    }
    return { ref };
  },
};

export const ADAPTERS = Object.freeze({ demo, rest, files, database, erpnext, dolibarr });
