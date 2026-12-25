// Teable (https://github.com/teableio/teable), the company's own instance, through its REST API with a
// personal access token. One project (base) per company: the assistant reads its tables and records, and
// adds or changes a record only after approval. Teable itself is not modified; this file only calls it.
//   GET   {base}/api/base/{baseId}/table                 tables of the project
//   GET   {base}/api/table/{tableId}/field               fields of a table
//   GET   {base}/api/table/{tableId}/record?take&skip&cellFormat=text   records, fields keyed by name, values as
//         Teable shows them (a date as 2026-12-15 in the field's own time zone, a link as the linked record's title)
//   POST  {base}/api/table/{tableId}/record              { records: [{ fields }], fieldKeyType, typecast }
//   PATCH {base}/api/table/{tableId}/record/{recordId}   { record: { fields }, fieldKeyType, typecast }
//   PATCH {base}/api/table/{tableId}/record              { records: [{ id, fields }], fieldKeyType, typecast }
//
// On a timer, when the company turned it on: the ERP's stock is copied into the "ERP 库存" table, and chosen tables
// are read again and compared with what was seen last time, so that a record added, changed or deleted in Teable
// can start a flow in 知筑. Teable is asked, it does not call back: a change is noticed at the next look, not at
// once (the free self-hosted edition has no automations to call out with; its workflow API answers 402).
// A flow may also write a record of a watched table; what it wrote is recorded as seen, so it starts nothing.
//   GET   {base}/api/table/{tableId}/record/{recordId}?cellFormat=text   one record as Teable shows it
//   DELETE {base}/api/table/{tableId}/record/{recordId}                 (data sync, when a rule carries deletions over)
import crypto from 'node:crypto';

const PAGE = 200,           // records asked for at a time
  SCAN = 2000,              // records looked through for one question
  MAX_LIMIT = 200,
  WATCH_MAX = 5,            // tables watched for changes
  CHANGES_MAX = 20,         // records of one table handed to flows after one look
  STALE_MS = 24 * 3600000,  // after this long without a look, what changed meanwhile is not reported
  COMPUTED = new Set(['formula', 'rollup', 'conditionalRollup', 'createdTime', 'lastModifiedTime', 'createdBy', 'lastModifiedBy', 'autoNumber', 'button']);

// http is accepted only for an address on this machine or the company's own network: a self-hosted Teable
// next to 知筑 has no certificate of its own. Anything else must be https.
export function apiOrigin(value) {
  let u;
  try { u = new URL(String(value || '').trim()); } catch { return ''; }
  if (u.username || u.password) return '';
  if (u.protocol === 'https:') return u.origin;
  if (u.protocol !== 'http:') return '';
  const h = u.hostname;
  const local = h === 'localhost' || h === '[::1]' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h);
  return local ? u.origin : '';
}

// A cell in plain form for the model and the page: text, number, true/false, or a list of texts.
export function plainCell(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(plainCell).filter((x) => x !== '');
  if (typeof value === 'object') return String(value.title ?? value.name ?? value.text ?? value.email ?? value.id ?? '');
  return value;
}
export const plainRecord = (record) => ({ id: record.id, ...Object.fromEntries(Object.entries(record.fields || {}).map(([k, v]) => [k, plainCell(v)])) });

export function install(ctx) {
  const { fail, store } = ctx, core = ctx.core;
  let declared = false, timer = null;
  function ensure() {
    if (declared) return;
    store.define('applied', { id: 'TEXT', tenant: 'TEXT', result: 'TEXT', created: 'TEXT' }, { primaryKey: ['id'] });
    // What the company turned on, and how the last run went.
    store.define('auto', { tenant: 'TEXT', sync_on: 'INTEGER', sync_minutes: 'INTEGER', sync_last: 'TEXT', sync_note: 'TEXT', sync_error: 'TEXT', sync_by: 'TEXT', watch: 'TEXT', watch_seconds: 'INTEGER', watch_last: 'TEXT', watch_note: 'TEXT', watch_error: 'TEXT' }, { primaryKey: ['tenant'] });
    // Each record of a watched table as it was at the last look (values sealed like 知筑's own table data).
    store.define('snap', { id: 'TEXT', tenant: 'TEXT', tbl: 'TEXT', rec: 'TEXT', no: 'INTEGER', hash: 'TEXT', data: 'TEXT', miss: 'INTEGER' }, { primaryKey: ['id'], indexes: [['tenant', 'tbl']] });
    declared = true;
  }
  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    const baseId = String(s.config.baseId || '').trim();
    return { origin: apiOrigin(s.config.baseUrl), publicUrl: apiOrigin(s.config.publicUrl), baseId: /^[A-Za-z0-9_-]{3,60}$/.test(baseId) ? baseId : '', token: String(s.secrets.token || '').trim() };
  };
  async function call(tenant, method, path, { query, body } = {}) {
    const c = configOf(tenant);
    if (!c.origin || !c.baseId || !c.token) fail(409, 'Teable 插件还没有填写接口地址、项目 ID 和访问令牌');
    let response;
    try {
      response = await fetch(c.origin + path + (query ? '?' + new URLSearchParams(query) : ''), {
        method, redirect: 'error', signal: AbortSignal.timeout(25000),
        headers: { Authorization: 'Bearer ' + c.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { fail(502, '连不上 Teable，请检查接口地址，或 Teable 是否在运行'); }
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403) fail(502, 'Teable 拒绝了访问令牌：令牌无效、已过期，或没有这个项目、这项操作的权限');
    if (response.status === 404) fail(404, 'Teable 里没有这个项目、表或记录');
    if (!response.ok) fail(502, 'Teable 返回错误：' + String(data.message || response.status).slice(0, 300));
    return data;
  }
  const listOf = (data, key) => (Array.isArray(data) ? data : Array.isArray(data?.[key]) ? data[key] : []);
  const tablesOf = async (tenant) => listOf(await call(tenant, 'GET', '/api/base/' + encodeURIComponent(configOf(tenant).baseId) + '/table'), 'tables').map((t) => ({ id: String(t.id), name: String(t.name || '') }));
  async function tableNamed(tenant, name) {
    const wanted = String(name || '').trim(), tables = await tablesOf(tenant);
    return tables.find((t) => t.name === wanted) || tables.find((t) => t.name.toLowerCase() === wanted.toLowerCase()) || fail(404, 'Teable 项目里没有叫“' + wanted.slice(0, 60) + '”的表。现有的表：' + tables.map((t) => t.name).join('、').slice(0, 400));
  }
  const rawFields = async (tenant, tableId) => listOf(await call(tenant, 'GET', '/api/table/' + encodeURIComponent(tableId) + '/field'), 'fields');
  const fieldsOf = async (tenant, tableId) => (await rawFields(tenant, tableId)).map((f) => ({ name: String(f.name || ''), type: String(f.type || ''), ...(COMPUTED.has(f.type) || f.isComputed ? { computed: true } : {}) }));
  // A field as flows know fields: what cannot be filled in is told apart, a single select brings its choices.
  const flowField = (f) => {
    const type = COMPUTED.has(f.type) || f.isComputed ? 'formula' : f.type === 'link' ? 'link' : f.type === 'attachment' ? 'file' : f.type === 'singleSelect' ? 'select' : 'text';
    const options = type === 'select' ? (Array.isArray(f.options?.choices) ? f.options.choices.map((c) => String(c?.name ?? '')).filter(Boolean).slice(0, 100) : []) : [];
    // A select whose choices are not told is filled in as text (Teable takes the choice by its name).
    return { id: String(f.id || f.name), name: String(f.name || ''), ...(options.length ? { type, options } : { type: type === 'select' ? 'text' : type }) };
  };
  function parseFields(text, fields) {
    let value;
    try { value = JSON.parse(text); } catch { fail(400, 'fields 须是 JSON 对象，例如 {"品名":"钢管","数量":100}'); }
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length || Object.keys(value).length > 100) fail(400, 'fields 须是 JSON 对象，例如 {"品名":"钢管","数量":100}');
    for (const key of Object.keys(value)) {
      const field = fields.find((f) => f.name === key) || fail(400, '表里没有“' + key.slice(0, 60) + '”这个字段。字段有：' + fields.map((f) => f.name).join('、').slice(0, 400));
      if (field.computed) fail(400, '“' + key.slice(0, 60) + '”是自动计算的字段，不能填写');
    }
    return value;
  }
  // The same approved request never writes twice (a retry after a lost reply would otherwise add a second record).
  async function once(tenant, approval, work) {
    ensure();
    const id = tenant + ':' + approval.id, before = store.get('applied', { id });
    if (before) return { ...JSON.parse(before.result), alreadyApplied: true };
    const result = await work();
    store.insert('applied', { id, tenant, result: JSON.stringify(result), created: ctx.now() });
    return result;
  }

  const tools = {
    async teable_tables({ tenant }) {
      const tables = (await tablesOf(tenant)).slice(0, 50), out = [];
      for (const t of tables) out.push({ table: t.name, fields: await fieldsOf(tenant, t.id).catch((error) => [{ error: error.message }]) });
      // Where people open this project in Teable itself (the page shows it in a frame, or links to it).
      const c = configOf(tenant);
      return { openAt: c.publicUrl ? c.publicUrl + '/base/' + c.baseId : '', tables: out };
    },
    async teable_records({ tenant, arguments: args }) {
      const table = await tableNamed(tenant, args.table), limit = Math.min(MAX_LIMIT, args.limit || 50);
      const keyword = String(args.keyword || '').trim().toLowerCase(), field = String(args.field || '').trim(), value = String(args.value ?? '').trim();
      if (!!field !== !!value) fail(400, 'field 和 value 要一起填');
      const found = [];
      let total = 0, scanned = 0, complete = false;
      for (let skip = 0; skip < SCAN; skip += PAGE) {
        const page = listOf(await call(tenant, 'GET', '/api/table/' + encodeURIComponent(table.id) + '/record', { query: { take: PAGE, skip, fieldKeyType: 'name', cellFormat: 'text' } }), 'records');
        scanned += page.length;
        for (const record of page.map(plainRecord)) {
          if (field && !(field in record ? [].concat(record[field]).some((x) => String(x) === value) : false)) continue;
          if (keyword && !Object.entries(record).some(([k, v]) => k !== 'id' && [].concat(v).some((x) => String(x).toLowerCase().includes(keyword)))) continue;
          total += 1;
          if (found.length < limit) found.push(record);
        }
        if (page.length < PAGE) { complete = true; break; }
      }
      // Said plainly when the table is longer than what was read, so a count is never taken for the whole table.
      return { table: table.name, total, count: found.length, records: found, ...(complete ? {} : { note: '这张表超过 ' + scanned + ' 条，只查了前 ' + scanned + ' 条' }) };
    },
    async teable_add_record({ tenant, arguments: args, approval }) {
      const table = await tableNamed(tenant, args.table), fields = parseFields(args.fields, await fieldsOf(tenant, table.id));
      return once(tenant, approval, async () => {
        const data = await call(tenant, 'POST', '/api/table/' + encodeURIComponent(table.id) + '/record', { body: { records: [{ fields }], fieldKeyType: 'name', typecast: true } });
        const record = listOf(data, 'records')[0];
        return { added: true, table: table.name, record: record ? plainRecord(record) : {} };
      });
    },
    async teable_update_record({ tenant, arguments: args, approval }) {
      const table = await tableNamed(tenant, args.table), fields = parseFields(args.fields, await fieldsOf(tenant, table.id));
      const recordId = String(args.recordId).trim();
      if (!/^[A-Za-z0-9_-]{3,60}$/.test(recordId)) fail(400, '记录 id 无效，先用 teable_records 查到这条记录');
      return once(tenant, approval, async () => {
        const record = await call(tenant, 'PATCH', '/api/table/' + encodeURIComponent(table.id) + '/record/' + encodeURIComponent(recordId), { body: { record: { fields }, fieldKeyType: 'name', typecast: true } });
        return { updated: true, table: table.name, record: record?.id ? plainRecord(record) : { id: recordId } };
      });
    },
  };

  // ERP stock copied into one Teable table: at an administrator's request from the Teable page (the page reads
  // the stock from the ERP plugin with the administrator's own rights and hands it over), or on a timer the
  // company turned on (read as the optional data category "erp_stock"). One row per item and warehouse: existing rows are updated, new ones added,
  // rows no longer in the ERP are left alone. The table must already exist in Teable with these fields.
  const STOCK_TABLE = 'ERP 库存', STOCK_FIELDS = ['物料编码', '品名', '仓库', '库存', '单位', 'ERP 更新时间'];
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  async function syncStock(tenant, list, userId, automatic = false) {
    if (!Array.isArray(list) || !list.length || list.length > SCAN) fail(400, '要同步的库存须为 1–' + SCAN + ' 行');
    const rows = new Map();
    for (const r of list) {
      const code = text(r?.code, 80), warehouse = text(r?.warehouse, 80), qty = Number(r?.qty);
      if (!code || !Number.isFinite(qty)) fail(400, '每行库存要有物料编码和数量');
      rows.set(code + '\n' + warehouse, { 物料编码: code, 品名: text(r.name, 200), 仓库: warehouse, 库存: qty, 单位: text(r.unit, 20), 'ERP 更新时间': text(r.updated, 40) });
    }
    const table = (await tablesOf(tenant)).find((t) => t.name === STOCK_TABLE) || fail(409, '请先在 Teable 的项目里建一张叫“' + STOCK_TABLE + '”的表，字段：' + STOCK_FIELDS.join('、'));
    const names = (await fieldsOf(tenant, table.id)).map((f) => f.name), missing = STOCK_FIELDS.filter((f) => !names.includes(f));
    if (missing.length) fail(409, 'Teable 的“' + STOCK_TABLE + '”表缺少字段：' + missing.join('、'));
    const at = '/api/table/' + encodeURIComponent(table.id) + '/record', existing = new Map();
    for (let skip = 0; skip < SCAN * 5; skip += PAGE) {
      const page = listOf(await call(tenant, 'GET', at, { query: { take: PAGE, skip, fieldKeyType: 'name' } }), 'records');
      for (const record of page) existing.set(text(record.fields?.物料编码, 80) + '\n' + text(record.fields?.仓库, 80), record);
      if (page.length < PAGE) break;
    }
    const create = [], update = [];
    let unchanged = 0;
    for (const [key, fields] of rows) {
      const before = existing.get(key);
      if (!before) create.push({ fields });
      else if (STOCK_FIELDS.some((f) => String(before.fields?.[f] ?? '') !== String(fields[f] ?? ''))) update.push({ id: before.id, fields });
      else unchanged += 1;
    }
    for (let i = 0; i < create.length; i += 100) await call(tenant, 'POST', at, { body: { records: create.slice(i, i + 100), fieldKeyType: 'name', typecast: true } });
    for (let i = 0; i < update.length; i += 100) await call(tenant, 'PATCH', at, { body: { records: update.slice(i, i + 100), fieldKeyType: 'name', typecast: true } });
    // A timed run that found nothing to write leaves no line in the audit log.
    if (!automatic || create.length || update.length) ctx.audit(tenant, userId, (automatic ? '定时' : '') + '把 ERP 库存同步到 Teable：新增 ' + create.length + ' 行，更新 ' + update.length + ' 行');
    return { table: STOCK_TABLE, created: create.length, updated: update.length, unchanged };
  }

  // ---- on a timer: ERP stock into Teable, and watched tables compared with the last look ----
  const autoOf = (tenant) => { ensure(); return store.get('auto', { tenant }) || { tenant, sync_on: 0, sync_minutes: 10, sync_last: '', sync_note: '', sync_error: '', sync_by: '', watch: '[]', watch_seconds: 60, watch_last: '', watch_note: '', watch_error: '' }; };
  const saveAuto = (row) => store.upsert('auto', row);
  const watched = (row) => { try { const list = JSON.parse(row.watch || '[]'); return Array.isArray(list) ? list : []; } catch { return []; } };
  const reason = (error, fallback) => (Number.isInteger(error?.status) ? String(error.message) : fallback).slice(0, 300);
  // One run at a time per company: a look that overlapped another would report the same change twice.
  const chains = new Map();
  function exclusive(tenant, work) {
    const next = (chains.get(tenant) || Promise.resolve()).then(work, work);
    chains.set(tenant, next.catch(() => {}));
    return next;
  }
  const erpReady = (tenant) => ctx.slots.ready(tenant, 'erp_stock');
  async function runSync(tenant) {
    const row = autoOf(tenant);
    try {
      if (!erpReady(tenant)) fail(409, '没有可读的 ERP 库存：请启用“ERP 连接与扫码”插件');
      const items = [];
      let total = 0;
      for (let offset = 0; offset < SCAN; offset += 500) {
        const page = await ctx.slots.call(tenant, 'erp_stock', 'list', { offset, limit: 500 });
        total = page.total;
        items.push(...page.items.filter((i) => i.qty !== null && i.qty !== undefined));
        if (!page.items.length || offset + page.items.length >= page.total) break;
      }
      if (!items.length) { saveAuto({ ...autoOf(tenant), sync_last: ctx.now(), sync_note: 'ERP 里还没有库存数据', sync_error: '' }); return; }
      const done = await syncStock(tenant, items.slice(0, SCAN), row.sync_by, true);
      saveAuto({ ...autoOf(tenant), sync_last: ctx.now(), sync_error: '', sync_note: '新增 ' + done.created + ' 行，更新 ' + done.updated + ' 行，没有变化 ' + done.unchanged + ' 行' + (total > SCAN ? '（ERP 有 ' + total + ' 行，只同步前 ' + SCAN + ' 行）' : '') });
    } catch (error) {
      if (!Number.isInteger(error?.status)) ctx.log('teable_sync_failed', String(error?.message || error));
      saveAuto({ ...autoOf(tenant), sync_last: ctx.now(), sync_error: reason(error, '同步没有完成') });
    }
  }
  const snapId = (tenant, tbl, rec) => tenant + ':' + tbl + ':' + rec;
  const canon = (named) => JSON.stringify(Object.keys(named).sort().map((key) => [key, named[key]]));
  const digest = (textValue) => crypto.createHash('sha256').update(textValue).digest('hex').slice(0, 32);
  const sealed = (named) => core.vault.seal(JSON.stringify(named));
  const unsealed = (data) => { try { return JSON.parse(core.vault.open(data)); } catch { return {}; } };
  function snapshot(tenant, tbl) {
    const out = [];
    for (let offset = 0; ; offset += 1000) {
      const page = store.find('snap', { tenant, tbl }, { limit: 1000, offset, orderBy: 'id' });
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }
  // One table: read it whole, compare with the last look, keep the new state. Returns what changed.
  // quiet: the first look (or one after a long pause) only records the state.
  async function look(tenant, w, quiet) {
    const fields = await rawFields(tenant, w.id), rows = new Map();
    for (let skip = 0; ; skip += PAGE) {
      if (skip >= SCAN) fail(409, '“' + w.name + '”超过 ' + SCAN + ' 条记录，不能监视');
      const page = listOf(await call(tenant, 'GET', '/api/table/' + encodeURIComponent(w.id) + '/record', { query: { take: PAGE, skip, fieldKeyType: 'name', cellFormat: 'text' } }), 'records');
      for (const record of page) { const { id, ...named } = plainRecord(record); rows.set(String(id), { no: Number.isSafeInteger(record.autoNumber) ? record.autoNumber : 0, named }); }
      if (page.length < PAGE) break;
    }
    const before = new Map(snapshot(tenant, w.id).map((row) => [row.rec, row])), changes = [];
    store.transaction(() => {
      for (const [rec, row] of rows) {
        const hash = digest(canon(row.named)), old = before.get(rec), id = snapId(tenant, w.id, rec);
        if (old && old.hash === hash) { if (old.miss) store.update('snap', { miss: 0 }, { id }); continue; }
        store.upsert('snap', { id, tenant, tbl: w.id, rec, no: row.no, hash, data: sealed(row.named), miss: 0 });
        if (!quiet) changes.push({ action: old ? 'update' : 'create', row: rec, no: row.no, before: old ? unsealed(old.data) : null, after: row.named });
      }
      // A record that was not in this read is dropped only when the next read misses it too: a record moving
      // between pages while Teable is being edited must not come back as a "new" one.
      // So a deletion is reported one look later than it happened.
      for (const [rec, old] of before) {
        if (rows.has(rec)) continue;
        if (!old.miss) { store.update('snap', { miss: 1 }, { id: old.id }); continue; }
        store.remove('snap', { id: old.id });
        if (!quiet) changes.push({ action: 'delete', row: rec, no: old.no, before: unsealed(old.data), after: null });
      }
    });
    w.meta = fields.slice(0, 100).map(flowField);
    w.fields = w.meta.map((f) => f.name);
    w.seen = true;
    return changes;
  }
  async function runWatch(tenant) {
    const row = autoOf(tenant), list = watched(row);
    if (!list.length) return;
    const stale = !row.watch_last || Date.now() - Date.parse(row.watch_last) > STALE_MS, notes = [], errors = [];
    let told = 0;
    for (const w of list) {
      try {
        const changes = await look(tenant, w, stale || !w.seen);
        for (const change of changes.slice(0, CHANGES_MAX)) { toFlows?.(tenant, { ...change, table: w.id, tableName: w.name }); told += 1; }
        if (changes.length > CHANGES_MAX) notes.push('“' + w.name + '”一次变了 ' + changes.length + ' 条，只把前 ' + CHANGES_MAX + ' 条交给流程');
      } catch (error) {
        if (!Number.isInteger(error?.status)) ctx.log('teable_watch_failed', String(error?.message || error));
        errors.push('“' + w.name + '”：' + reason(error, '没有读到'));
      }
    }
    if (told) { try { ctx.events.emit(tenant, 'records_changed'); } catch {} }
    const now = autoOf(tenant);
    // The list may have been edited while Teable was being read: only tables still on it keep what was learnt.
    const kept = watched(now).map((x) => list.find((w) => w.id === x.id) || x);
    // watch_note: the last time something was found (when, how many, and what was left out).
    saveAuto({ ...now, watch: JSON.stringify(kept), watch_last: ctx.now(), watch_note: told ? JSON.stringify({ at: ctx.now(), count: told, more: notes.join('；').slice(0, 300) }) : now.watch_note || '', watch_error: errors.join('；').slice(0, 500) });
  }
  const due = (last, ms) => !last || Date.now() - Date.parse(last) >= ms;
  // Looks come faster (every FAST_S seconds) while someone has the Teable page open, and for a few minutes after
  // a change was found: that is when people wait for the other side. Otherwise at the interval the company chose.
  const FAST_S = 10, HOT_MS = 5 * 60000, alive = new Map();
  const hot = (row) => {
    if (Date.now() - (alive.get(row.tenant) || 0) < 90000) return true;
    try { const found = JSON.parse(row.watch_note || 'null'); return !!found?.at && Date.now() - Date.parse(found.at) < HOT_MS; } catch { return false; }
  };
  const lookEvery = (row) => (hot(row) ? Math.min(FAST_S, row.watch_seconds) : row.watch_seconds) * 1000;
  async function tick() {
    ensure();
    for (const row of store.find('auto', {}, { limit: 1000 })) {
      if (!ctx.settings(row.tenant).enabled) continue;
      if (row.sync_on && due(row.sync_last, row.sync_minutes * 60000)) await exclusive(row.tenant, () => runSync(row.tenant));
      if (watched(row).length && due(row.watch_last, lookEvery(row))) await exclusive(row.tenant, () => runWatch(row.tenant));
    }
  }
  function autoView(tenant) {
    const row = autoOf(tenant);
    return {
      erp: erpReady(tenant),
      sync: { on: !!row.sync_on, minutes: row.sync_minutes, last: row.sync_last || '', note: row.sync_note || '', error: row.sync_error || '' },
      watch: { tables: watched(row).map((w) => w.name), seconds: row.watch_seconds, last: row.watch_last || '', found: (() => { try { const f = JSON.parse(row.watch_note || 'null'); return f && f.at ? { at: String(f.at), count: Number(f.count) || 0, more: String(f.more || '') } : null; } catch { return null; } })(), error: row.watch_error || '' },
      limits: { tables: WATCH_MAX, changes: CHANGES_MAX, records: SCAN },
    };
  }
  async function saveSettings(tenant, body, user) {
    const row = autoOf(tenant), sync = body?.sync, watch = body?.watch;
    if (sync && typeof sync === 'object') {
      const minutes = Number(sync.minutes ?? row.sync_minutes);
      if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440) fail(400, '同步间隔应为 1–1440 分钟');
      if (sync.on === true && !erpReady(tenant)) fail(409, '没有可读的 ERP 库存：请先启用“ERP 连接与扫码”插件');
      Object.assign(row, { sync_on: sync.on === true ? 1 : 0, sync_minutes: minutes, ...(sync.on === true && !row.sync_on ? { sync_by: user.id, sync_last: '', sync_error: '' } : {}) });
    }
    if (watch && typeof watch === 'object') {
      const seconds = Number(watch.seconds ?? row.watch_seconds);
      if (!Number.isSafeInteger(seconds) || seconds < 30 || seconds > 3600) fail(400, '检查间隔应为 30–3600 秒');
      const names = Array.isArray(watch.tables) ? [...new Set(watch.tables.map((n) => String(n).trim()).filter(Boolean))] : fail(400, '请选择要监视的表');
      if (names.length > WATCH_MAX) fail(400, '最多监视 ' + WATCH_MAX + ' 张表');
      const all = names.length ? await tablesOf(tenant) : [], old = watched(row);
      const list = names.map((name) => { const t = all.find((x) => x.name === name) || fail(404, 'Teable 项目里没有叫“' + name.slice(0, 60) + '”的表'); return old.find((w) => w.id === t.id) ? { ...old.find((w) => w.id === t.id), name: t.name } : { id: t.id, name: t.name, fields: [], seen: false }; });
      for (const gone of old.filter((w) => !list.some((x) => x.id === w.id))) store.remove('snap', { tenant, tbl: gone.id });
      Object.assign(row, { watch: JSON.stringify(list), watch_seconds: seconds, ...(list.length ? {} : { watch_note: '', watch_error: '' }) });
    }
    saveAuto(row);
    ctx.audit(tenant, user.id, 'Teable 定时设置：ERP 库存同步' + (row.sync_on ? '每 ' + row.sync_minutes + ' 分钟' : '关') + '；监视 ' + (watched(row).map((w) => w.name).join('、') || '无'));
  }
  // The first look and the first copy happen at once, so the page can say how they went.
  const runNow = (tenant) => exclusive(tenant, async () => { const row = autoOf(tenant); if (row.sync_on) await runSync(tenant); if (watched(row).length) await runWatch(tenant); });

  // What a flow wrote into Teable, read back and kept as the state last seen: the next look finds nothing new in it.
  async function seenNow(tenant, w, recordId) {
    const record = await call(tenant, 'GET', '/api/table/' + encodeURIComponent(w.id) + '/record/' + encodeURIComponent(recordId), { query: { fieldKeyType: 'name', cellFormat: 'text' } });
    const { id, ...named } = plainRecord(record), no = Number.isSafeInteger(record.autoNumber) ? record.autoNumber : 0;
    store.upsert('snap', { id: snapId(tenant, w.id, recordId), tenant, tbl: w.id, rec: recordId, no, hash: digest(canon(named)), data: sealed(named), miss: 0 });
    return { no, named };
  }
  // Values a flow gives (by field id) as Teable takes them (by field name). Empty ones are left as they are.
  function flowValues(w, values) {
    const fields = {};
    for (const [key, value] of Object.entries(values || {})) {
      const f = (w.meta || []).find((x) => x.id === key) || fail(400, 'Teable 的“' + w.name + '”表里没有这个字段了，请重新保存流程');
      if (['formula', 'link', 'file'].includes(f.type)) fail(400, '“' + f.name + '”不能由流程填写');
      if (String(value ?? '') !== '') fields[f.name] = String(value);
    }
    return fields;
  }
  const watchedTable = (tenant, tableId) => watched(autoOf(tenant)).find((x) => x.id === tableId) || fail(409, '这张 Teable 表已经不在监视的表里，流程不能写它');
  // Watched tables as triggers of flows, and as tables flows may write (with the plugin's token, as the flow's maker).
  const toFlows = core?.flows?.provideRecordSource?.('teable', 'Teable', {
    list(tenant) {
      if (!ctx.settings(tenant).enabled) return [];
      return watched(autoOf(tenant)).map((w) => ({ id: w.id, name: w.name, fields: w.meta || (w.fields || []).map((name) => ({ id: name, name, type: 'text' })) }));
    },
    // One at a time with the looks: a look that read the table just before this write must not take the write for a change.
    update: (tenant, tableId, rowId, values, by, userId) => exclusive(tenant, async () => {
      if (!ctx.settings(tenant).enabled) fail(409, 'Teable 插件未启用');
      const w = watchedTable(tenant, String(tableId)), recordId = String(rowId), fields = flowValues(w, values);
      const old = store.get('snap', { id: snapId(tenant, w.id, recordId) }), before = old ? unsealed(old.data) : {};
      if (!Object.keys(fields).length) return { changed: [], no: old?.no ?? 0 };
      await call(tenant, 'PATCH', '/api/table/' + encodeURIComponent(w.id) + '/record/' + encodeURIComponent(recordId), { body: { record: { fields }, fieldKeyType: 'name', typecast: true } });
      const now = await seenNow(tenant, w, recordId);
      const changed = Object.keys(fields).filter((name) => JSON.stringify(before[name] ?? '') !== JSON.stringify(now.named[name] ?? ''));
      if (changed.length) ctx.audit(tenant, String(userId || ''), String(by || '流程').slice(0, 80) + ' 修改了 Teable“' + w.name + '”的第 ' + now.no + ' 号记录：' + changed.join('、').slice(0, 200));
      return { changed, no: now.no };
    }),
    create: (tenant, tableId, values, by, userId) => exclusive(tenant, async () => {
      if (!ctx.settings(tenant).enabled) fail(409, 'Teable 插件未启用');
      const w = watchedTable(tenant, String(tableId)), fields = flowValues(w, values);
      if (!Object.keys(fields).length) fail(400, '至少要填一个字段');
      const made = listOf(await call(tenant, 'POST', '/api/table/' + encodeURIComponent(w.id) + '/record', { body: { records: [{ fields }], fieldKeyType: 'name', typecast: true } }), 'records')[0];
      if (!made?.id) fail(502, 'Teable 没有返回新增的记录');
      const now = await seenNow(tenant, w, String(made.id));
      ctx.audit(tenant, String(userId || ''), String(by || '流程').slice(0, 80) + ' 在 Teable“' + w.name + '”里新增了第 ' + now.no + ' 号记录');
      return { no: now.no, id: String(made.id) };
    }),
    read(tenant, tableId, rowId) {
      ensure();
      const row = store.get('snap', { id: snapId(tenant, String(tableId), String(rowId)) });
      return row && row.tenant === tenant ? { id: row.rec, no: row.no, named: unsealed(row.data) } : null;
    },
    recent(tenant, tableId, n) {
      ensure();
      const w = watched(autoOf(tenant)).find((x) => x.id === tableId);
      if (!w) return [];
      return store.find('snap', { tenant, tbl: w.id }, { orderBy: 'no', desc: true, limit: Math.min(50, n) }).map((row) => ({ id: row.rec, no: row.no, label: String(unsealed(row.data)[(w.fields || [])[0]] ?? '').slice(0, 60) }));
    },
  });

  // Every table of the project for data sync: read whole, written with the token. What a run writes into a
  // watched table is recorded as seen (a deleted record is forgotten), so it starts no flow.
  const fieldCache = new Map();
  async function syncFields(tenant, tableId) {
    const key = tenant + ':' + tableId, hit = fieldCache.get(key);
    if (hit && Date.now() - hit.at < 60000) return hit.fields;
    const fields = (await rawFields(tenant, tableId)).slice(0, 200).map(flowField);
    if (fieldCache.size > 200) fieldCache.clear();
    fieldCache.set(key, { at: Date.now(), fields });
    return fields;
  }
  const isWatched = (tenant, tableId) => watched(autoOf(tenant)).find((x) => x.id === tableId);
  async function syncValues(tenant, tableId, values) {
    const fields = await syncFields(tenant, tableId), out = {};
    for (const [key, value] of Object.entries(values || {})) {
      const f = fields.find((x) => x.id === key) || fail(400, 'Teable 的表里没有这个字段了，请重新保存同步规则');
      if (['formula', 'link', 'file'].includes(f.type)) fail(400, '“' + f.name + '”不能被写入');
      out[f.name] = String(value ?? '') === '' ? null : String(value);
    }
    return out;
  }
  const active = (tenant) => (ctx.settings(tenant).enabled ? null : fail(409, 'Teable 插件未启用'));
  core?.sync?.provideSource?.('teable', 'Teable', {
    async tables(tenant) {
      if (!ctx.settings(tenant).enabled) return [];
      const out = [];
      for (const t of (await tablesOf(tenant)).slice(0, 20)) out.push({ id: t.id, name: t.name, fields: await syncFields(tenant, t.id) });
      return out;
    },
    async rows(tenant, tableId) {
      active(tenant);
      const byName = new Map((await syncFields(tenant, tableId)).map((f) => [f.name, f.id])), rows = [];
      for (let skip = 0; ; skip += PAGE) {
        if (skip >= SCAN) fail(409, '这张 Teable 表超过 ' + SCAN + ' 条记录，不能同步');
        const page = listOf(await call(tenant, 'GET', '/api/table/' + encodeURIComponent(tableId) + '/record', { query: { take: PAGE, skip, fieldKeyType: 'name', cellFormat: 'text' } }), 'records');
        for (const record of page) { const { id, ...named } = plainRecord(record); rows.push({ id: String(id), values: Object.fromEntries(Object.entries(named).filter(([name]) => byName.has(name)).map(([name, value]) => [byName.get(name), value])) }); }
        if (page.length < PAGE) break;
      }
      return rows;
    },
    update: (tenant, tableId, rowId, values) => exclusive(tenant, async () => {
      active(tenant);
      const fields = await syncValues(tenant, tableId, values);
      if (!Object.keys(fields).length) return { changed: [] };
      await call(tenant, 'PATCH', '/api/table/' + encodeURIComponent(tableId) + '/record/' + encodeURIComponent(rowId), { body: { record: { fields }, fieldKeyType: 'name', typecast: true } });
      const w = isWatched(tenant, tableId);
      if (w) await seenNow(tenant, w, String(rowId));
      return { changed: Object.keys(fields) };
    }),
    create: (tenant, tableId, values) => exclusive(tenant, async () => {
      active(tenant);
      const fields = Object.fromEntries(Object.entries(await syncValues(tenant, tableId, values)).filter(([, v]) => v !== null));
      const made = listOf(await call(tenant, 'POST', '/api/table/' + encodeURIComponent(tableId) + '/record', { body: { records: [{ fields }], fieldKeyType: 'name', typecast: true } }), 'records')[0];
      if (!made?.id) fail(502, 'Teable 没有返回新增的记录');
      const w = isWatched(tenant, tableId);
      if (w) await seenNow(tenant, w, String(made.id));
      return { id: String(made.id) };
    }),
    remove: (tenant, tableId, rowId) => exclusive(tenant, async () => {
      active(tenant);
      await call(tenant, 'DELETE', '/api/table/' + encodeURIComponent(tableId) + '/record/' + encodeURIComponent(rowId));
      store.remove('snap', { id: snapId(tenant, tableId, String(rowId)) });
      return { deleted: true };
    }),
  });

  async function route({ tenant, method, body, member, user, path }) {
    const admin = () => (['owner', 'editor'].includes(member.role) ? null : fail(403, '只有管理员和编辑者可以设置 Teable 的同步和监视'));
    if (path[0] === 'sync-stock' && path.length === 1 && method === 'POST') {
      if (!['owner', 'editor'].includes(member.role)) fail(403, '只有管理员和编辑者可以把 ERP 库存同步到 Teable');
      return syncStock(tenant, body?.rows, user.id);
    }
    if (path[0] === 'auto' && path.length === 1) {
      admin();
      if (method === 'GET') return autoView(tenant);
      if (method === 'PUT') { await saveSettings(tenant, body, user); await runNow(tenant); return autoView(tenant); }
    }
    if (path[0] === 'auto' && path[1] === 'run' && path.length === 2 && method === 'POST') { admin(); await runNow(tenant); return autoView(tenant); }
    // The Teable page is open somewhere in this company: look at the watched tables more often for now.
    if (path[0] === 'alive' && path.length === 1 && method === 'POST') { alive.set(tenant, Date.now()); return { fast: FAST_S }; }
    fail(404, '没有这个接口');
  }

  return {
    routes: { teable: route },
    tools,
    start() {
      clearInterval(timer);
      timer = setInterval(() => { tick().catch((error) => ctx.log('teable_tick_failed', String(error?.message || error))); }, 10000);
      timer.unref?.();
    },
    close() { clearInterval(timer); },
    purgeTenant({ tenant }) {
      ensure();
      for (const name of ['applied', 'auto', 'snap']) store.remove(name, { tenant });
    },
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (!c.origin) fail(400, '接口地址须以 https:// 开头；Teable 和知筑在同一台服务器或同一内网时可以用 http://');
      if (!c.baseId) fail(400, '请填写项目 ID（Teable 地址栏里 /base/ 后面以 bse 开头的一段）');
      if (!c.token) fail(400, '请填写访问令牌');
      const tables = await tablesOf(tenant);
      return { message: '已连接 Teable：项目里有 ' + tables.length + ' 张表' + (tables.length ? '（' + tables.slice(0, 8).map((t) => t.name).join('、') + (tables.length > 8 ? ' 等' : '') + '）' : '') };
    },
  };
}
