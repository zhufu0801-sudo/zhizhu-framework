// Bundled plugin: simple data tables a company keeps inside 知筑.
//
// People build tables, add fields and edit records on the plugin page. The
// assistant reads them through read-only tools and can only propose a change:
// a write tool runs after a person approved the request.
//
// Almost everything goes through the restricted plugin context (ctx.store,
// ctx.fail, ...). As a bundled plugin it uses two things of the core: the
// isolated parser for an uploaded CSV/XLSX file, so that a malformed file cannot
// hurt the server, and the key store, so that the contents of the records are
// encrypted in the database file like the core's own imported records.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIsolated } from '../../modules/knowledge/parsers/parse-service.mjs';
import { compileFormula, FormulaError } from './formula.mjs';

// Excel folder sync: each company gets one sub-folder of this directory. Only the person running the
// server decides the directory (ZHIZHU_TABLE_SYNC_DIR); a company administrator only names its sub-folder,
// so no company can make the server read files outside it.
const syncRoot = () => path.resolve(process.env.ZHIZHU_TABLE_SYNC_DIR || fileURLToPath(new URL('../../excel-sync/', import.meta.url)));
export const SYNC = Object.freeze({ files: 50, fileBytes: 10 * 1024 * 1024, minutes: [1, 5, 15, 60] });

// Sample data shipped with the plugin (see demo/index.json for where each pack comes from and its license).
const DEMO = new URL('./demo/', import.meta.url),
  LANGUAGES = ['zh-CN', 'ja', 'en'];
const demoPacks = () => JSON.parse(fs.readFileSync(new URL('index.json', DEMO), 'utf8')).packs;

export const LIMITS = Object.freeze({
  tables: 50, fields: 30, rows: 5000, text: 2000, name: 40, description: 200, options: 50, option: 40,
  pageSize: 1000, filters: 5, links: 50, files: 10, fileBytes1: 5 * 1024 * 1024, tableFiles: 1000, views: 20, reminders: 10, history: 50, batch: 500, search: 100, rowChars: 20000, fileBytes: 5 * 1024 * 1024, exportChars: 12 * 1024 * 1024,
});
// multi: several options; link: records of another table; file: attachments; formula: worked out on reading.
// rollup: worked out on reading from another table's records that link to this one (count, sum, average, min, max).
export const FIELD_TYPES = Object.freeze(['text', 'number', 'date', 'select', 'checkbox', 'multi', 'link', 'file', 'formula', 'rollup']);
const COMPARE = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'empty', 'notempty'];
export const OPERATORS = Object.freeze({
  text: ['contains', 'eq', 'ne', 'empty', 'notempty'],
  select: ['eq', 'ne', 'contains', 'empty', 'notempty'],
  number: COMPARE,
  date: COMPARE,
  checkbox: ['eq'],
  multi: ['contains', 'eq', 'empty', 'notempty'],
  link: ['contains', 'empty', 'notempty'],
  file: ['empty', 'notempty'],
  formula: ['contains', ...COMPARE],
  rollup: COMPARE,
});
const ACCESS = ['all', 'admin'],
  ROW_ACCESS = ['all', 'own'],
  ASSISTANT = ['none', 'read', 'write'],
  AGGREGATES = ['count', 'sum', 'avg', 'min', 'max'];

// Every message the plugin page can receive. The page carries the Japanese and
// English wording under the same Chinese text; a test keeps the two in step.
export const MESSAGES = Object.freeze({
  manage: '只有管理员和编辑者可以管理数据表',
  noTable: '没有这张数据表',
  noEdit: '你没有修改这张表的权限',
  stale: '数据表已变化，请刷新后重试',
  tableName: '表名应为 1–40 个字，且不含特殊字符',
  duplicateTable: '已有同名的数据表',
  tableLimit: '数据表数量已达上限（50 张）',
  description: '说明不能超过 200 字',
  settings: '可见范围、修改范围或助手权限的取值无效',
  confirm: '请输入表名以确认删除',
  fieldName: '字段名应为 1–40 个字，且不含特殊字符',
  duplicateField: '已有同名的字段',
  fieldLimit: '字段数量已达上限（30 个）',
  fieldType: '字段类型无效',
  options: '单选字段需要 1–50 个不重复的选项，每个不超过 40 字',
  optionsOnlySelect: '只有单选字段可以设置选项',
  noField: '没有这个字段',
  move: '字段顺序无效',
  rowObject: '记录内容应为对象',
  noRow: '没有这条记录',
  rowLimit: '记录数量已达上限（5000 条）',
  batch: '一次最多修改 500 条、新增 500 条记录',
  required: '请填写：',
  rowTooBig: '一条记录的内容过多',
  vText: '应为文字',
  vTextLong: '文字不能超过 2000 字',
  vChars: '含有不支持的字符',
  vNumber: '应为数字',
  vDate: '应为日期，例如 2026-01-31',
  vOption: '不在可选项里',
  vBoolean: '应为是或否',
  filter: '筛选条件无效',
  filterCount: '筛选条件最多 5 个',
  filterOp: '这个字段不支持这种筛选方式',
  filterNumber: '筛选值应为数字',
  filterDate: '筛选值应为日期，例如 2026-01-31',
  filterBoolean: '筛选值应为 true 或 false',
  search: '搜索内容不能超过 100 字',
  sort: '排序字段无效',
  paging: '分页参数无效',
  file: '请选择 CSV 或 XLSX 文件',
  fileSize: '文件不能超过 5MB',
  fileColumns: '文件的列数超过上限（30 列）',
  fileNoMatch: '文件里没有和字段同名的列',
  fileRows: '导入后记录数量会超过上限（5000 条）',
  exportSize: '数据太多，无法一次导出',
  method: '不支持这种操作',
  noPack: '没有这个示例数据包',
  packLimit: '载入后数据表数量会超过上限（50 张）',
  synced: '这张表从 Excel 同步，请在 Excel 里修改后保存',
  syncOwner: '只有企业负责人可以设置 Excel 同步',
  syncFolder: '文件夹名应为 1–60 个字，不能含斜杠和 : * ? " < > | 等字符',
  syncFolderTaken: '这个文件夹已被另一家企业使用，请换一个名字',
  syncMinutes: '同步间隔无效',
  syncOff: '还没有开启 Excel 同步',
  syncBusy: '正在同步，请稍后再试',
  syncNames: '文件里的工作表名称重复，或者和已有的数据表重名',
  linkTable: '关联字段要选一张已有的数据表',
  vLink: '关联的记录不存在',
  vLinkCount: '最多关联 50 条记录',
  vFile: '附件不存在',
  vFileCount: '一格最多 10 个附件',
  formulaWrite: '公式字段由公式算出，不能直接填写',
  rollupWrite: '汇总字段由别的表算出，不能直接填写',
  rollupSpec: '汇总字段要选：哪张表、那张表里关联到这张表的字段、怎么算（计数、合计、平均、最小、最大），除了计数还要选算哪个数字字段',
  rollupLater: '汇总字段要在表建好以后再加',
  flowSpec: '状态流转只能在单选字段的选项之间设：每个选项能改成哪些选项',
  lockSpec: '字段权限只能是：所有人可改、成员只读、成员不可见',
  lockTitle: '用来显示记录名称的字段（第一个文字类字段）不能对成员隐藏',
  locked: '这个字段只有管理员和编辑者可以修改：',
  flowCorrection: '更正要写明原因，而且只有企业管理员能更正',
  formula: '公式无效：',
  fieldInFormula: '有公式字段用到这个字段，请先改公式：',
  attachment: '附件应为 1 个不超过 5MB 的文件',
  attachmentLimit: '这张表的附件数量已达上限（1000 个）',
  noFile: '没有这个附件',
  views: '视图设置无效',
  viewLimit: '视图最多 20 个',
  reminders: '提醒设置无效：要选日期字段，提前 0–365 天',
  reminderLimit: '提醒最多 10 个',
});
const M = MESSAGES;
// Field types a table view can be grouped by.
const GROUPABLE = ['select', 'checkbox', 'text', 'number', 'date', 'link', 'multi'];

const TRUE = new Set(['true', '1', 'yes', 'y', 'on', '是', '对', 'はい', '✓', '✔', '○']),
  FALSE = new Set(['false', '0', 'no', 'n', 'off', '否', '不', 'いいえ', '×']);
const collator = new Intl.Collator(['zh-CN', 'ja', 'en'], { numeric: true });
const isAdmin = (role) => role === 'owner' || role === 'editor';
const fold = (text) => String(text).normalize('NFKC').toLowerCase();
const nameKey = (name) => fold(name).trim();
const blank = (value) => value === undefined || value === null || value === '';
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

// Stored values: text and select as strings, numbers as numbers, dates as YYYY-MM-DD,
// a ticked checkbox as true. An empty cell is simply absent from the record.
function toNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) && Math.abs(raw) <= 1e15 ? raw : NaN;
  if (typeof raw !== 'string') return NaN;
  let text = raw.normalize('NFKC').trim();
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) text = text.replaceAll(',', '');
  if (!/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d{1,3})?$/i.test(text)) return NaN;
  const value = Number(text);
  return Number.isFinite(value) && Math.abs(value) <= 1e15 ? value : NaN;
}
function toDate(raw) {
  if (typeof raw !== 'string') return null;
  const match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(raw.normalize('NFKC').trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number),
    date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 2200 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return match[1] + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}
function toBoolean(raw) {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') raw = String(raw);
  if (typeof raw !== 'string') return null;
  const text = fold(raw).trim();
  return TRUE.has(text) ? true : FALSE.has(text) ? false : null;
}
// { value } for an acceptable cell (undefined: empty), { reason } otherwise.
function coerce(field, raw) {
  if (blank(raw)) return { value: undefined };
  if (field.type === 'formula') return { reason: M.formulaWrite };
  if (field.type === 'rollup') return { reason: M.rollupWrite };
  if (field.type === 'multi' || field.type === 'link' || field.type === 'file') {
    const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,，、\n]/) : null;
    if (!list || list.some((x) => typeof x !== 'string')) return { reason: field.type === 'multi' ? M.vOption : field.type === 'link' ? M.vLink : M.vFile };
    const items = [...new Set(list.map((x) => x.normalize('NFC').trim()).filter(Boolean))];
    if (!items.length) return { value: undefined };
    if (field.type === 'multi') return items.every((x) => field.options.includes(x)) ? { value: field.options.filter((x) => items.includes(x)) } : { reason: M.vOption };
    if (items.length > (field.type === 'link' ? LIMITS.links : LIMITS.files)) return { reason: field.type === 'link' ? M.vLinkCount : M.vFileCount };
    return { value: items };
  }
  if (field.type === 'checkbox') {
    const value = toBoolean(raw);
    if (value === null) return typeof raw === 'string' && !raw.trim() ? { value: undefined } : { reason: M.vBoolean };
    return { value: value || undefined };
  }
  if (field.type === 'number') {
    if (typeof raw === 'string' && !raw.trim()) return { value: undefined };
    const value = toNumber(raw);
    return Number.isNaN(value) ? { reason: M.vNumber } : { value };
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) raw = String(raw);
  if (typeof raw !== 'string') return { reason: M.vText };
  const text = raw.replace(/\r\n?/g, '\n').trim();
  if (!text) return { value: undefined };
  if (field.type === 'date') {
    const value = toDate(text);
    return value ? { value } : { reason: M.vDate };
  }
  if (field.type === 'select') return field.options.includes(text) ? { value: text } : { reason: M.vOption };
  if (text.length > LIMITS.text) return { reason: M.vTextLong };
  if (CONTROL.test(text)) return { reason: M.vChars };
  return { value: text };
}
// How a stored value reads as text (search, CSV, grouping).
const display = (value) => (blank(value) ? '' : value === true ? 'true' : Array.isArray(value) ? value.map((x) => (x && typeof x === 'object' ? x.name || x.label || '' : x)).join('、') : String(value));

function order(field, descending) {
  const direction = descending ? -1 : 1;
  return (a, b) => {
    let x = a.values[field.id],
      y = b.values[field.id];
    if (field.type === 'checkbox') [x, y] = [x === true ? 1 : 0, y === true ? 1 : 0];
    // Empty cells go last whichever way the column is sorted.
    else if (blank(x) || blank(y)) return blank(x) === blank(y) ? a.no - b.no : blank(x) ? 1 : -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y));
    return c ? c * direction : a.no - b.no;
  };
}

const csvCell = (text) => (/[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text);
// A spreadsheet program would run a cell that starts like a formula; an apostrophe makes it plain text.
const guard = (text) => (/^[=+\-@\t\r]/.test(text) ? "'" + text : text);
const unguard = (text) => (/^'[=+\-@]/.test(text) ? text.slice(1) : text);

export function install(ctx) {
  const { store, fail } = ctx,
    vault = ctx.core.vault;
  // What a record holds, as it is kept in the database and back.
  const seal = (values) => vault.seal(JSON.stringify(values));
  const open = (data) => JSON.parse(vault.open(data));

  // Declared on first use, so an installation where no company uses data tables keeps a database without them.
  let declared = false;
  function ensure() {
    if (declared) return;
    store.define(
      'tables',
      {
        id: 'TEXT', tenant: 'TEXT', name: 'TEXT', name_key: 'TEXT', description: 'TEXT', fields: 'TEXT', next_field: 'INTEGER', next_no: 'INTEGER',
        view_access: 'TEXT', edit_access: 'TEXT', assistant: 'TEXT', revision: 'INTEGER',
        // 'own': people who are not administrators or editors see and change only the records they added themselves.
        row_access: 'TEXT', created: 'TEXT', created_by: 'TEXT', updated: 'TEXT',
        // Set for a table that mirrors a sheet of a synced Excel file: the key of its sync_files row.
        source: 'TEXT',
        // Saved views (filters, sort, columns, board or calendar) and date reminders, as JSON.
        views: 'TEXT', reminders: 'TEXT',
      },
      { primaryKey: ['id'], notNull: ['tenant', 'name', 'name_key', 'fields'], indexes: [['tenant', 'name_key']] },
    );
    store.define(
      'rows',
      { id: 'TEXT', tenant: 'TEXT', table_id: 'TEXT', no: 'INTEGER', data: 'TEXT', created: 'TEXT', updated: 'TEXT', updated_by: 'TEXT', created_by: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'table_id', 'no', 'data'], indexes: [['tenant', 'table_id', 'no']] },
    );
    // One row per approved request that was carried out, so the same approval never writes twice.
    store.define(
      'applied',
      { id: 'TEXT', tenant: 'TEXT', result: 'TEXT', created: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'result'], indexes: [['tenant']] },
    );
    // Excel folder sync: one settings row per company, one row per file sheet that became a table.
    store.define(
      'sync_settings',
      { tenant: 'TEXT', folder: 'TEXT', folder_key: 'TEXT', enabled: 'INTEGER', minutes: 'INTEGER', last_run: 'TEXT', last_error: 'TEXT', updated_by: 'TEXT', revision: 'INTEGER' },
      { primaryKey: ['tenant'], notNull: ['folder', 'folder_key'], indexes: [['folder_key']] },
    );
    store.define(
      'sync_files',
      { id: 'TEXT', tenant: 'TEXT', file: 'TEXT', sheet: 'TEXT', table_id: 'TEXT', signature: 'TEXT', synced: 'TEXT', error: 'TEXT', missing: 'INTEGER', rows: 'INTEGER' },
      { primaryKey: ['id'], notNull: ['tenant', 'file'], indexes: [['tenant']] },
    );
    // Attachments of file fields: the bytes sealed like the records.
    store.define(
      'files',
      { id: 'TEXT', tenant: 'TEXT', table_id: 'TEXT', name: 'TEXT', type: 'TEXT', size: 'INTEGER', data: 'TEXT', created: 'TEXT', created_by: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'table_id', 'data'], indexes: [['tenant', 'table_id']] },
    );
    // What was changed in a record, by whom and when; the before and after values sealed.
    store.define(
      'history',
      { id: 'TEXT', tenant: 'TEXT', table_id: 'TEXT', row_id: 'TEXT', no: 'INTEGER', at: 'TEXT', by_name: 'TEXT', action: 'TEXT', data: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'table_id', 'row_id'], indexes: [['tenant', 'row_id']] },
    );
    // Reminders already sent: one per reminder, record and date.
    store.define('reminded', { id: 'TEXT', tenant: 'TEXT', created: 'TEXT' }, { primaryKey: ['id'], notNull: ['tenant'], indexes: [['tenant']] });
    declared = true;
  }

  const changed = (tenant) => {
    try { ctx.events.emit(tenant, 'record_changed'); } catch {}
  };

  // ---- live: what changed in a table and who else has it open, for the page (long poll) ----
  // Kept in memory per table: a sequence number, the last LIVE.keep changes, the requests waiting for the next
  // one, and where each person's cursor is. A page asks "anything after n?"; the answer comes at once when there
  // is, otherwise when something happens or after LIVE.waitMs. After a restart the numbers start again: a page
  // that is ahead of them reloads.
  const LIVE = { waitMs: 20000, keep: 200, here: 45000, waiters: 300, tables: 2000 };
  const live = new Map();
  function feed(tenant, tableId) {
    const key = tenant + ':' + tableId;
    let f = live.get(key);
    if (!f) {
      if (live.size >= LIVE.tables) live.clear();
      f = { seq: 0, events: [], waiters: new Set(), here: new Map() };
      live.set(key, f);
    }
    return f;
  }
  const wake = (f) => { for (const go of f.waiters) go(); f.waiters.clear(); };
  // kind: 'row' (one record added, changed or deleted), 'reload' (many records at once), 'schema' (fields, views, settings, the table itself).
  function touch(tenant, tableId, kind, row = '', by = '') {
    const f = feed(tenant, tableId);
    f.seq += 1;
    f.events.push({ seq: f.seq, kind, row, by });
    if (f.events.length > LIVE.keep) f.events.splice(0, f.events.length - LIVE.keep);
    wake(f);
  }
  const present = (f) => {
    const now = Date.now();
    for (const [user, p] of f.here) if (now - p.at > LIVE.here) f.here.delete(user);
    return [...f.here.entries()].map(([user, p]) => ({ user, name: p.name, row: p.row, field: p.field }));
  };
  async function liveRoute(table, method, body, query, user) {
    const f = feed(table.tenant, table.id);
    if (method === 'POST') {
      // Where this person is now: a cell (row and field), or just on the table.
      const row = typeof body.row === 'string' && body.row.length <= 80 ? body.row : '', field = typeof body.field === 'string' && body.field.length <= 20 ? body.field : '';
      if (body.leave === true) f.here.delete(user.id); else f.here.set(user.id, { name: String(user.name || '').slice(0, 40), row, field, at: Date.now() });
      wake(f);
      return { ok: true };
    }
    if (method !== 'GET') fail(405, M.method);
    const since = integer(query.since, -1, -1, 1e12);
    const mark = f.here.get(user.id);
    if (mark) mark.at = Date.now(); else f.here.set(user.id, { name: String(user.name || '').slice(0, 40), row: '', field: '', at: Date.now() });
    const answer = () => {
      const oldest = f.events[0]?.seq ?? f.seq + 1;
      // A page that missed changes (or comes from before a restart) reloads instead of applying a part.
      const reload = since > f.seq || (since >= 0 && since < oldest - 1);
      return { seq: f.seq, reload, events: reload || since < 0 ? [] : f.events.filter((e) => e.seq > since), here: present(f).filter((p) => p.user !== user.id) };
    };
    const herePrint = () => JSON.stringify(present(f).filter((p) => p.user !== user.id));
    const seen = typeof query.here === 'string' ? query.here : '';
    if (since < 0 || since !== f.seq || herePrint() !== seen) return { ...answer(), herePrint: herePrint() };
    if (f.waiters.size >= LIVE.waiters) return { ...answer(), herePrint: herePrint() };
    await new Promise((resolve) => {
      const timer = setTimeout(() => { f.waiters.delete(go); resolve(); }, LIVE.waitMs);
      const go = () => { clearTimeout(timer); resolve(); };
      f.waiters.add(go);
    });
    return { ...answer(), herePrint: herePrint() };
  }
  const parse = (row) => ({ ...row, fields: JSON.parse(row.fields) });
  const allTables = (tenant) => store.find('tables', { tenant }, { limit: 200 }).map(parse).sort((a, b) => collator.compare(a.name, b.name));
  function getTable(tenant, id) {
    const row = typeof id === 'string' && id.length <= 80 ? store.get('tables', { id, tenant }) : undefined;
    return row ? parse(row) : undefined;
  }
  const canView = (table, role) => isAdmin(role) || table.view_access === 'all';
  const canEdit = (table, role) => !table.source && (isAdmin(role) || (table.view_access === 'all' && table.edit_access === 'all'));
  const countRows = (table) => store.count('rows', { tenant: table.tenant, table_id: table.id });
  // A table set to "each person sees their own records": administrators and editors still see everything.
  // 9: field permissions. 'read' — members see the field but cannot change it; 'hide' — members do not see it at all:
  // not its values, its history, the exports and searches, nor what the assistant reads for them. Administrators and
  // editors see everything. A formula naming a hidden field, and a rollup of a field hidden in its table, are hidden
  // with it (they would show it worked out). The field that names a record (links show it) cannot be hidden.
  const FORMULA_NAMES = /[{｛]\s*([^}｝]+?)\s*[}｝]/g;
  const titleField = (fields) => fields.find((x) => x.type !== 'file' && x.type !== 'link') || fields[0];
  function forRole(table, role) {
    if (!table || isAdmin(role) || !table.fields.some((f) => f.lock)) return table;
    const hidden = new Set(table.fields.filter((f) => f.lock === 'hide').map((f) => f.id));
    for (const f of table.fields)
      if (f.type === 'rollup' && f.of && getTable(table.tenant, f.table)?.fields.find((x) => x.id === f.of)?.lock === 'hide') hidden.add(f.id);
    for (let grew = true; grew; ) {
      grew = false;
      const names = table.fields.filter((f) => hidden.has(f.id)).map((f) => nameKey(f.name));
      for (const f of table.fields)
        if (f.type === 'formula' && !hidden.has(f.id) && [...String(f.expr).matchAll(FORMULA_NAMES)].some((m) => names.includes(nameKey(m[1])))) { hidden.add(f.id); grew = true; }
    }
    return { ...table, fields: table.fields.filter((f) => !hidden.has(f.id)), full: table, hiddenIds: hidden, readOnlyIds: new Set(table.fields.filter((f) => f.lock === 'read').map((f) => f.id)) };
  }
  const ownOnly = (table, role) => table.row_access === 'own' && !isAdmin(role);
  const mayTouch = (table, role, userId, row) => !ownOnly(table, role) || (row.created_by || row.createdBy) === userId;
  const visibleRows = (table, role, userId, rows) => (ownOnly(table, role) ? rows.filter((row) => row.createdBy === userId) : rows);
  const view = (table, role) => ({
    id: table.id, name: table.name, description: table.description || '', fields: table.fields,
    viewAccess: table.view_access, editAccess: table.edit_access, rowAccess: table.row_access === 'own' ? 'own' : 'all', assistant: table.assistant, revision: table.revision,
    rows: countRows(table), updated: table.updated, canEdit: canEdit(table, role), canManage: isAdmin(role),
    synced: table.source ? syncedView(table) : null,
    // A member's views leave out what names a field hidden from them (a filter, the sort, a grouping).
    views: jsonList(table.views).map((v) => (table.hiddenIds ? { ...v, filters: (v.filters || []).filter((x) => !table.hiddenIds.has(x.field)), ...(table.hiddenIds.has(v.sort) ? { sort: '' } : {}), ...(table.hiddenIds.has(v.group) ? { group: '' } : {}) } : v)),
    reminders: jsonList(table.reminders),
    // For a link field: the name of the table it points to.
    targets: Object.fromEntries(table.fields.filter((f) => f.type === 'link').map((f) => [f.id, store.get('tables', { id: f.table, tenant: table.tenant })?.name || ''])),
    // Rollups left empty because the table they read is more closed than this one (or gone): the page says why.
    closedRollups: table.fields.filter((f) => f.type === 'rollup' && !((src) => src && rollupOpen(table, src))(getTable(table.tenant, f.table))).map((f) => f.id),
  });
  const jsonList = (text) => { try { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  function syncedView(table) {
    const link = store.get('sync_files', { id: table.source, tenant: table.tenant });
    return link ? { file: link.file, sheet: link.sheet || '', synced: link.synced || '', missing: link.missing === 1, error: link.error || '' } : { file: '', sheet: '', synced: '', missing: true, error: '' };
  }
  function loadRows(table) {
    const out = [];
    for (let offset = 0; ; offset += 1000) {
      const batch = store.find('rows', { tenant: table.tenant, table_id: table.id }, { orderBy: 'no', limit: 1000, offset });
      for (const row of batch) out.push(rowView(row));
      if (batch.length < 1000) return out;
    }
  }

  function cleanName(value, message) {
    if (typeof value !== 'string') fail(400, message);
    const text = value.normalize('NFC').trim();
    if (!text || text.length > LIMITS.name || CONTROL.test(text) || /[\r\n\t]/.test(text)) fail(400, message);
    return text;
  }
  function cleanDescription(value) {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string' || value.trim().length > LIMITS.description || CONTROL.test(value)) fail(400, M.description);
    return value.trim();
  }
  function cleanOptions(value) {
    if (!Array.isArray(value) || !value.length || value.length > LIMITS.options) fail(400, M.options);
    const options = value.map((option) => (typeof option === 'string' ? option.normalize('NFC').trim() : ''));
    if (options.some((option) => !option || option.length > LIMITS.option || CONTROL.test(option) || /[\r\n\t]/.test(option)) || new Set(options).size !== options.length)
      fail(400, M.options);
    return options;
  }
  // `others`: the fields this one must not share a name with.
  // self: the id of the table the field goes into (a rollup reads the records of another table that link to it).
  function cleanField(spec, others, tenant, self) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) fail(400, M.fieldName);
    const name = cleanName(spec.name, M.fieldName);
    if (others.some((field) => nameKey(field.name) === nameKey(name))) fail(409, M.duplicateField);
    if (!FIELD_TYPES.includes(spec.type)) fail(400, M.fieldType);
    if (spec.type === 'multi') return { name, type: 'multi', options: cleanOptions(spec.options) };
    if (spec.type === 'link') {
      const target = typeof spec.table === 'string' && tenant ? store.get('tables', { id: spec.table, tenant }) : null;
      if (!target) fail(400, M.linkTable);
      return { name, type: 'link', table: target.id };
    }
    if (spec.type === 'formula') return { name, type: 'formula', expr: checkFormula(spec.expr, others) };
    if (spec.type === 'rollup') {
      if (!self || !tenant) fail(400, M.rollupLater);
      const source = typeof spec.table === 'string' ? getTable(tenant, spec.table) : null;
      const fields = source ? source.fields : [];
      const link = fields.find((f) => f.id === spec.link && f.type === 'link' && f.table === self);
      const fn = AGGREGATES.includes(spec.fn) ? spec.fn : '';
      // A number, or a formula worked out to one (an order's amount is often 单价 × 数量).
      const of = fn === 'count' ? '' : fields.find((f) => f.id === spec.of && (f.type === 'number' || f.type === 'formula'))?.id;
      if (!source || source.id === self || !link || !fn || (fn !== 'count' && !of)) fail(400, M.rollupSpec);
      return { name, type: 'rollup', table: source.id, link: link.id, fn, ...(of ? { of } : {}) };
    }
    if (spec.type !== 'select') {
      if (spec.options !== undefined && !(Array.isArray(spec.options) && !spec.options.length)) fail(400, M.optionsOnlySelect);
      return { name, type: spec.type };
    }
    const options = cleanOptions(spec.options), flow = cleanFlow(spec.flow, options);
    return { name, type: 'select', options, ...(flow ? { flow } : {}) };
  }
  // E2: the moves a choice field allows, e.g. an order's 状态: { 待审批: [已批准], 已批准: [生产中], … }.
  // Undefined/null = no rule. Options named nowhere in it may not be left once set (they are end states).
  function cleanFlow(value, options) {
    if (value === undefined || value === null) return null;
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, M.flowSpec);
    const out = {};
    for (const [from, to] of Object.entries(value)) {
      if (!options.includes(from) || !Array.isArray(to) || to.some((x) => !options.includes(x) || x === from) || new Set(to).size !== to.length) fail(400, M.flowSpec);
      if (to.length) out[from] = to;
    }
    return Object.keys(out).length ? out : null;
  }
  // Whether a choice may change from `before` to `after` under the field's rule. Setting it for the first time is free
  // (records come in at any stage, e.g. imported from the old system); clearing it is a move like any other.
  const flowAllows = (field, before, after) => !field.flow || before === undefined || before === null || before === '' || (field.flow[before] || []).includes(after);
  const flowNext = (field, before) => (field.flow?.[before] || []);

  function checkFormula(expr, fields) {
    try { compileFormula(expr, fields); } catch (error) { if (error instanceof FormulaError) fail(400, M.formula + error.message); throw error; }
    return String(expr).trim();
  }
  function createTable(tenant, userName, input, access = {}) {
    const name = cleanName(input.name, M.tableName),
      description = cleanDescription(input.description),
      specs = input.fields ?? [];
    if (!Array.isArray(specs)) fail(400, M.fieldName);
    if (specs.length > LIMITS.fields) fail(409, M.fieldLimit);
    const fields = [];
    for (const spec of specs) fields.push({ id: 'f' + (fields.length + 1), ...cleanField(spec, fields, tenant) });
    const table = {
      id: ctx.id(), tenant, name, name_key: nameKey(name), description, fields: JSON.stringify(fields), next_field: fields.length + 1, next_no: 1,
      view_access: access.view ?? 'all', edit_access: access.edit ?? 'admin', row_access: access.row ?? 'all', assistant: access.assistant ?? 'read',
      revision: 1, created: ctx.now(), created_by: userName, updated: ctx.now(),
    };
    if (store.count('tables', { tenant }) >= LIMITS.tables) fail(409, M.tableLimit);
    if (store.get('tables', { tenant, name_key: table.name_key })) fail(409, M.duplicateTable);
    store.insert('tables', table);
    return parse(table);
  }
  // Applies `input` (cell values keyed through `resolve`) on top of a record's present values.
  // `table` is needed for link and file fields: what they point to must exist.
  // options.correction: an administrator's correction (with its reason) may leave a status rule aside.
  function merge(current, input, resolve, where = '', table = null, options = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, M.rowObject);
    const next = { ...current },
      touched = [];
    for (const [key, raw] of Object.entries(input)) {
      const field = resolve(key),
        result = coerce(field, raw);
      if (table?.readOnlyIds?.has(field.id) && JSON.stringify(current[field.id] ?? null) !== JSON.stringify(result.value ?? null)) fail(403, where + M.locked + '“' + field.name + '”');
      if (result.reason) fail(400, where + '“' + field.name + '”：' + result.reason);
      if (result.value && (field.type === 'link' || field.type === 'file')) {
        const ok = table && result.value.every((ref) => {
          const found = typeof ref === 'string' && ref.length <= 80 && store.get(field.type === 'link' ? 'rows' : 'files', { id: ref, tenant: table.tenant });
          return found && found.table_id === (field.type === 'link' ? field.table : table.id);
        });
        if (!ok) fail(400, where + '“' + field.name + '”：' + (field.type === 'link' ? M.vLink : M.vFile));
      }
      if (result.value === undefined ? !(field.id in next) : JSON.stringify(next[field.id]) === JSON.stringify(result.value)) continue;
      // E2: the same rule for every way in (page, paste, flows, the assistant, data sync), written here once.
      if (field.type === 'select' && field.flow && !options.correction && !flowAllows(field, current[field.id], result.value ?? '')) {
        const allowed = flowNext(field, current[field.id]);
        fail(409, where + '“' + field.name + '”不能从“' + current[field.id] + '”改成“' + (result.value ?? '空') + '”：' + (allowed.length ? '下一步只能是 ' + allowed.map((x) => '“' + x + '”').join('、') : '“' + current[field.id] + '”已经是最后一步') + '。录错了请由企业管理员用“更正”修改并写明原因。');
      }
      if (result.value === undefined) delete next[field.id];
      else next[field.id] = result.value;
      touched.push(field.name);
    }
    if (JSON.stringify(next).length > LIMITS.rowChars) fail(400, where + M.rowTooBig);
    return { data: seal(next), touched };
  }
  const byId = (table) => (id) => table.fields.find((field) => field.id === id) || fail(400, M.noField);
  // Inserts records that were already checked and returns the number of the first one. Runs inside the caller's transaction.
  function insertChecked(table, records, userName, userId = '') {
    const fresh = getTable(table.tenant, table.id);
    if (!fresh) fail(404, M.noTable);
    if (countRows(fresh) + records.length > LIMITS.rows) fail(409, records.length > 1 ? M.fileRows : M.rowLimit);
    const at = ctx.now();
    let no = fresh.next_no;
    for (const data of records) store.insert('rows', { id: ctx.id(), tenant: table.tenant, table_id: table.id, no: no++, data, created: at, updated: at, updated_by: userName, created_by: userId });
    store.update('tables', { next_no: no, updated: at }, { id: table.id, tenant: table.tenant });
    return fresh.next_no;
  }
  const insertRows = (table, records, userName, userId = '') => {
    const first = store.transaction(() => insertChecked(table, records, userName, userId));
    // Many at once (an import): pages reload. One: remember() tells them which.
    if (records.length > 1) touch(table.tenant, table.id, 'reload');
    return first;
  };
  const rowView = (row) => ({ id: row.id, no: row.no, values: open(row.data), updated: row.updated, updatedBy: row.updated_by || '', createdBy: row.created_by || '' });
  // Rows as they are read: formula fields worked out (today in the company's day), link and file cells with their labels.
  // The day where the server runs (the company's day), not the UTC day: in Japan those differ until 9:00.
  const today = () => { const d = new Date(ctx.now()); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  // A rollup is shown only where it tells nobody more than they may see: the other table is open to everyone who
  // can see this one (to all members, its records not limited to their own; to the assistant when this table is).
  const rollupOpen = (table, source) =>
    (table.view_access !== 'all' || (source.view_access === 'all' && source.row_access !== 'own')) && (table.assistant === 'none' || source.assistant !== 'none');
  // Rollup values by row id, for the rollup fields of `table`: { fieldId: Map(rowId → number) }.
  function rollups(table) {
    const out = {};
    for (const f of table.fields.filter((x) => x.type === 'rollup')) {
      const source = getTable(table.tenant, f.table), map = new Map();
      // null: not worked out (the other table is gone, changed, or more closed than this one): shown empty.
      out[f.id] = null;
      if (!source || !rollupOpen(table, source) || !source.fields.some((x) => x.id === f.link && x.type === 'link' && x.table === table.id)) continue;
      const ofField = source.fields.find((x) => x.id === f.of && (x.type === 'number' || x.type === 'formula'));
      if (f.fn !== 'count' && !ofField) continue;
      // A formula of the other table is worked out on its stored values (a rollup there is not, so none can loop).
      let formula = null;
      if (ofField?.type === 'formula') { try { formula = compileFormula(ofField.expr, source.fields); } catch { continue; } }
      out[f.id] = map;
      const seen = new Map(), day = today();
      for (const row of loadRows(source)) {
        const refs = row.values[f.link];
        if (!Array.isArray(refs)) continue;
        const n = f.fn === 'count' ? 1 : formula ? formula.run(row.values, day) : row.values[f.of];
        if (f.fn !== 'count' && typeof n !== 'number') continue;
        for (const ref of new Set(refs)) { const list = seen.get(ref) || []; list.push(n); seen.set(ref, list); }
      }
      const round = (x) => Math.round(x * 1e6) / 1e6;
      for (const [ref, list] of seen) {
        const sum = list.reduce((a, b) => a + b, 0);
        map.set(ref, round(f.fn === 'count' || f.fn === 'sum' ? sum : f.fn === 'avg' ? sum / list.length : f.fn === 'min' ? Math.min(...list) : Math.max(...list)));
      }
    }
    return out;
  }
  function enrich(table, rows) {
    const rolled = rollups(table);
    const formulas = table.fields.filter((f) => f.type === 'formula').map((f) => {
      try { return [f, compileFormula(f.expr, table.fields)]; } catch { return [f, null]; }
    });
    const labels = new Map();
    for (const f of table.fields.filter((x) => x.type === 'link')) {
      if (labels.has(f.table)) continue;
      const target = getTable(table.tenant, f.table), map = new Map();
      if (target) {
        const first = target.fields.find((x) => x.type !== 'file' && x.type !== 'link') || target.fields[0];
        for (const row of loadRows(target)) map.set(row.id, (first && display(row.values[first.id])) || '#' + row.no);
      }
      labels.set(f.table, map);
    }
    const fileNames = new Map();
    if (table.fields.some((f) => f.type === 'file')) for (const file of store.find('files', { tenant: table.tenant, table_id: table.id }, { limit: LIMITS.tableFiles })) fileNames.set(file.id, { id: file.id, name: file.name, type: file.type, size: file.size });
    const day = today();
    for (const row of rows) {
      // Before formulas, so a formula can use a rollup. A count with no linking records is 0; the others stay empty.
      for (const [fid, map] of Object.entries(rolled)) {
        if (map?.has(row.id)) row.values[fid] = map.get(row.id);
        else if (map && table.fields.find((x) => x.id === fid).fn === 'count') row.values[fid] = 0;
        else delete row.values[fid];
      }
      for (const [f, formula] of formulas) {
        const value = formula ? formula.run(row.values, day) : undefined;
        if (value === undefined) delete row.values[f.id];
        else row.values[f.id] = value;
      }
      const shownLabels = {};
      for (const f of table.fields) {
        const v = row.values[f.id];
        if (!Array.isArray(v)) continue;
        if (f.type === 'link') shownLabels[f.id] = v.map((ref) => ({ id: ref, label: labels.get(f.table)?.get(ref) ?? '' }));
        if (f.type === 'file') shownLabels[f.id] = v.map((ref) => fileNames.get(ref) || { id: ref, name: '', type: '', size: 0 });
      }
      if (Object.keys(shownLabels).length) row.labels = shownLabels;
      if (table.hiddenIds) for (const id of table.hiddenIds) delete row.values[id];
    }
    return rows;
  }
  // The text of a cell: link and file cells by their labels.
  const cellText = (row, f) => (row.labels?.[f.id] ? row.labels[f.id].map((x) => x.label ?? x.name).join('、') : display(row.values[f.id]));
  const rowByNo = (table, no) => store.find('rows', { tenant: table.tenant, table_id: table.id, no }, { limit: 1 })[0];
  function updateRow(table, row, data, userName) {
    const at = ctx.now();
    store.update('rows', { data, updated: at, updated_by: userName }, { id: row.id, tenant: table.tenant });
    store.update('tables', { updated: at }, { id: table.id, tenant: table.tenant });
  }
  // ---- record history and what other parts of 知筑 hear of a change ----
  function remember(table, rowId, no, action, before, after, by) {
    table = table.full || table; // a member's view of the table leaves hidden fields out; the record keeps them all
    const changes = [];
    for (const f of table.fields) {
      if (f.type === 'formula' || f.type === 'rollup') continue;
      const a = before?.[f.id], b = after?.[f.id];
      if (JSON.stringify(a) === JSON.stringify(b)) continue;
      // Attachments are kept by name: the file itself may be gone later.
      const keep = (v) => (f.type === 'file' && Array.isArray(v) ? v.map((ref) => store.get('files', { id: ref, tenant: table.tenant })?.name || ref) : v ?? null);
      changes.push({ field: f.id, name: f.name, before: keep(a), after: keep(b) });
    }
    if (!changes.length && action === 'update') return;
    store.insert('history', { id: ctx.id(), tenant: table.tenant, table_id: table.id, row_id: rowId, no, at: ctx.now(), by_name: by || '', action, data: vault.seal(JSON.stringify(changes)) });
    touch(table.tenant, table.id, 'row', rowId, by || '');
    const all = store.find('history', { tenant: table.tenant, row_id: rowId }, { orderBy: 'at', limit: 200 });
    for (const old of all.slice(0, Math.max(0, all.length - LIMITS.history))) store.remove('history', { id: old.id, tenant: table.tenant });
  }
  // Flows (the core's automation) hear of records added and changed (and, from the page's delete, deleted); `source` keeps a flow from triggering itself.
  // by: who made the change (a user id), so a flow can tell that person what came of it.
  function signal(table, rowId, no, action, before, after, source, by = '') {
    table = table.full || table; // a member's view of the table leaves hidden fields out; the record keeps them all
    try {
      const named = (values) => (values ? Object.fromEntries(table.fields.map((f) => [f.name, values[f.id]]).filter(([, v]) => v !== undefined)) : null);
      ctx.core.flows?.record(table.tenant, { table: table.id, tableName: table.name, row: rowId, no, action, before: named(before), after: named(after), source, by });
    } catch (error) { ctx.log('flow_signal_failed', String(error?.message || error)); }
  }
  // Attachments no record points to any more go: when a cell lets go of them, and with the record.
  function dropFiles(table, before, after) {
    for (const f of table.fields.filter((x) => x.type === 'file')) {
      const keep = new Set(after?.[f.id] || []);
      for (const ref of before?.[f.id] || []) if (!keep.has(ref)) store.remove('files', { id: ref, tenant: table.tenant });
    }
  }
  function saveStructure(table, set) {
    const at = ctx.now();
    store.update('tables', { ...set, revision: table.revision + 1, updated: at }, { id: table.id, tenant: table.tenant });
    touch(table.tenant, table.id, 'schema');
    return getTable(table.tenant, table.id);
  }

  // filters: [{ field, op, value }], all must hold. `resolve` turns the field reference into a field.
  function matcher(table, filters, resolve, search) {
    if (!Array.isArray(filters)) fail(400, M.filter);
    if (filters.length > LIMITS.filters) fail(400, M.filterCount);
    const tests = filters.map((filter) => {
      if (!filter || typeof filter !== 'object' || Array.isArray(filter)) fail(400, M.filter);
      const field = resolve(filter.field),
        op = filter.op,
        id = field.id;
      if (!OPERATORS[field.type].includes(op)) fail(400, M.filterOp);
      if (op === 'empty') return (row) => blank(row.values[id]) || (Array.isArray(row.values[id]) && !row.values[id].length);
      if (op === 'notempty') return (row) => !blank(row.values[id]) && !(Array.isArray(row.values[id]) && !row.values[id].length);
      if (field.type === 'checkbox') {
        const wanted = toBoolean(filter.value);
        if (wanted === null) fail(400, M.filterBoolean);
        return (row) => (row.values[id] === true) === wanted;
      }
      // A formula compares as a number or a date when both sides are one, as text otherwise.
      if (field.type === 'formula' && op !== 'contains') {
        if (typeof filter.value !== 'string' && typeof filter.value !== 'number') fail(400, M.filter);
        const asNumber = toNumber(String(filter.value)), asDate = toDate(String(filter.value)), asText = fold(filter.value).trim();
        return (row) => {
          const value = row.values[id];
          if (blank(value)) return op === 'ne';
          const [x, y] = typeof value === 'number' && !Number.isNaN(asNumber) ? [value, asNumber] : asDate && toDate(String(value)) ? [value, asDate] : [fold(display(value)), asText];
          const c = x < y ? -1 : x > y ? 1 : 0;
          return op === 'eq' ? c === 0 : op === 'ne' ? c !== 0 : op === 'gt' ? c > 0 : op === 'gte' ? c >= 0 : op === 'lt' ? c < 0 : c <= 0;
        };
      }
      if (field.type === 'number' || field.type === 'rollup' || field.type === 'date') {
        const wanted = field.type !== 'date' ? toNumber(filter.value) : toDate(typeof filter.value === 'string' ? filter.value : '');
        if (wanted === null || Number.isNaN(wanted)) fail(400, field.type !== 'date' ? M.filterNumber : M.filterDate);
        const compare = (value) => (value < wanted ? -1 : value > wanted ? 1 : 0);
        return (row) => {
          const value = row.values[id];
          if (blank(value)) return op === 'ne';
          const c = compare(value);
          return op === 'eq' ? c === 0 : op === 'ne' ? c !== 0 : op === 'gt' ? c > 0 : op === 'gte' ? c >= 0 : op === 'lt' ? c < 0 : c <= 0;
        };
      }
      if (typeof filter.value !== 'string' && typeof filter.value !== 'number') fail(400, M.filter);
      const wanted = fold(filter.value).trim();
      if (wanted.length > LIMITS.text) fail(400, M.filter);
      if (field.type === 'multi' && op === 'eq') return (row) => (row.values[id] || []).some((x) => fold(x) === wanted);
      if (op === 'contains') return (row) => fold(cellText(row, field)).includes(wanted);
      return (row) => (fold(display(row.values[id])) === wanted) === (op === 'eq');
    });
    if (search !== undefined && (typeof search !== 'string' || search.length > LIMITS.search)) fail(400, M.search);
    const needle = search ? fold(search).trim() : '';
    return (row) => tests.every((test) => test(row)) && (!needle || table.fields.some((field) => fold(cellText(row, field)).includes(needle)));
  }
  function integer(value, fallback, min, max) {
    if (value === undefined || value === '') return fallback;
    const n = typeof value === 'number' ? value : /^\d{1,9}$/.test(String(value)) ? Number(value) : NaN;
    if (!Number.isSafeInteger(n) || n < min || n > max) fail(400, M.paging);
    return n;
  }

  // An uploaded file as { columns, records }; every cell is a string. Each file starts a parser process, so one person's imports are paced.
  async function readFile(file, userId) {
    if (!file || typeof file !== 'object' || typeof file.name !== 'string' || typeof file.base64 !== 'string' || !/\.(csv|xlsx)$/i.test(file.name) || file.name.length > 150)
      fail(400, M.file);
    if (file.base64.length > Math.ceil(LIMITS.fileBytes / 3) * 4 + 4) fail(413, M.fileSize);
    const buffer = Buffer.from(file.base64, 'base64');
    if (!buffer.length) fail(400, M.file);
    if (buffer.length > LIMITS.fileBytes) fail(413, M.fileSize);
    ctx.core.rate('tables-file:' + userId, 30);
    // Every visible sheet of a workbook that has data (one for a CSV file).
    const { sheets } = await parseIsolated(file.name, buffer, { workbook: true, encoding: typeof file.encoding === 'string' ? file.encoding : 'utf-8' });
    if (sheets.some((sheet) => sheet.columns.length > LIMITS.fields)) fail(400, M.fileColumns);
    return sheets;
  }
  // A column is a number or a date only when every filled cell in it is one.
  function inferFields(columns, records) {
    return columns.map((column) => {
      const values = records.map((record) => record[column]).filter((value) => value.trim());
      const type = values.length && values.every((value) => !Number.isNaN(toNumber(value))) ? 'number' : values.length && values.every((value) => toDate(value)) ? 'date' : 'text';
      return { name: column, type };
    });
  }
  // The table name for one sheet: the given name alone for a single sheet, "name - sheet" otherwise.
  const sheetTableName = (base, sheet, count) => (count > 1 && sheet ? base.slice(0, Math.max(1, LIMITS.name - 3 - Math.min(sheet.length, 20))) + ' - ' + sheet.slice(0, 20) : base).replace(/[\r\n\t]+/g, ' ').trim().slice(0, LIMITS.name);
  // Checks the file's records against the fields in `pairs` ([column, field]) and returns them ready to store.
  function fileRecords(records, pairs) {
    return records.map((record, index) => {
      const input = {};
      for (const [column, field] of pairs) input[field.id] = field.type === 'text' || field.type === 'select' ? unguard(record[column]) : record[column];
      return merge({}, input, (id) => pairs.find(([, field]) => field.id === id)[1], '第 ' + (index + 1) + ' 条记录').data;
    });
  }
  function exportCsv(table, role, userId) {
    const lines = [table.fields.map((field) => csvCell(guard(field.name))).join(',')];
    let size = 0;
    for (const row of enrich(table, visibleRows(table, role, userId, loadRows(table)))) {
      const line = table.fields
        .map((field) => {
          const value = row.values[field.id];
          if (field.type === 'checkbox') return value === true ? 'true' : 'false';
          return csvCell(['number', 'date'].includes(field.type) ? display(value) : guard(cellText(row, field)));
        })
        .join(',');
      size += line.length;
      if (size > LIMITS.exportChars) fail(413, M.exportSize);
      lines.push(line);
    }
    // The byte-order mark lets spreadsheet programs recognise UTF-8.
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  // ---- saved views and date reminders ----
  function cleanViews(table, list) {
    if (!Array.isArray(list)) fail(400, M.views);
    if (list.length > LIMITS.views) fail(400, M.viewLimit);
    const field = (fieldId, types) => { const f = table.fields.find((x) => x.id === fieldId); return f && (!types || types.includes(f.type)) ? f.id : ''; };
    return list.map((v) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) fail(400, M.views);
      const name = cleanName(v.name, M.views);
      if (!['grid', 'board', 'calendar', 'gallery', 'form', 'gantt'].includes(v.kind)) fail(400, M.views);
      const filters = Array.isArray(v.filters) ? v.filters : fail(400, M.views);
      const q = typeof v.q === 'string' ? v.q.trim().slice(0, LIMITS.search) : '';
      matcher(table, filters, byId(table), q);
      const out = {
        id: typeof v.id === 'string' && /^[\w-]{1,40}$/.test(v.id) ? v.id : ctx.id(), name, kind: v.kind, q,
        filters: filters.map((f) => ({ field: f.field, op: f.op, ...(f.value !== undefined ? { value: String(f.value) } : {}) })),
        sort: v.sort ? field(v.sort) || fail(400, M.views) : '', desc: v.desc === true,
        hidden: (Array.isArray(v.hidden) ? v.hidden : []).filter((x) => field(x)),
      };
      if (v.kind === 'board') out.group = field(v.group, ['select']) || fail(400, M.views);
      if (v.kind === 'calendar') out.date = field(v.date, ['date', 'formula']) || fail(400, M.views);
      // A Gantt chart: each record a bar from its start date to its end date (one day when it has no end),
      // coloured by a choice field when one is picked.
      if (v.kind === 'gantt') {
        out.start = field(v.start, ['date', 'formula']) || fail(400, M.views);
        out.end = v.end ? field(v.end, ['date', 'formula']) || fail(400, M.views) : '';
        out.group = v.group ? field(v.group, ['select']) || fail(400, M.views) : '';
      }
      // A table grouped by one field, each group with its count; groups can be folded on the page.
      if (v.kind === 'grid' && v.group) out.group = field(v.group, GROUPABLE) || fail(400, M.views);
      // Cards with a picture from an attachment field.
      if (v.kind === 'gallery') out.cover = v.cover ? field(v.cover, ['file']) || fail(400, M.views) : '';
      // A form for adding records: the fields not hidden, which of them must be filled in, a line above it.
      if (v.kind === 'form') {
        out.required = (Array.isArray(v.required) ? v.required : []).filter((x) => field(x) && !out.hidden.includes(x) && !['formula', 'rollup'].includes(table.fields.find((f) => f.id === x)?.type));
        out.note = typeof v.note === 'string' ? v.note.trim().slice(0, 500) : '';
        // 9: a public link: anyone with it may add a record through this form, without signing in. The token is kept
        // while the form stays public; turning it off and on again makes a new one (the old link stops working).
        if (v.public === true || (typeof v.public === 'string' && v.public)) {
          if (table.source) fail(409, M.synced);
          const before = jsonList(table.views).find((x) => x.id === out.id && x.kind === 'form' && x.public);
          out.public = before?.public || ctx.id().replace(/-/g, '') + ctx.id().replace(/-/g, '').slice(0, 8);
        }
      }
      return out;
    });
  }
  function cleanReminders(table, list) {
    if (!Array.isArray(list)) fail(400, M.reminders);
    if (list.length > LIMITS.reminders) fail(400, M.reminderLimit);
    return list.map((r) => {
      const f = r && table.fields.find((x) => x.id === r.field && (x.type === 'date' || x.type === 'formula'));
      const days = Number(r?.days);
      if (!f || !Number.isInteger(days) || days < 0 || days > 365) fail(400, M.reminders);
      return { id: typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : ctx.id(), field: f.id, days, to: r.to === 'members' ? 'members' : 'admins', label: typeof r.label === 'string' ? r.label.trim().slice(0, 40) : '', enabled: r.enabled !== false };
    });
  }
  // A record whose date is within `days` from today gets one notice per reminder and date (in the bell, and by
  // email or push as each person chose). Checked every quarter of an hour.
  let remindersChecked = 0;
  function checkReminders(force = false) {
    if (!force && Date.now() - remindersChecked < (ctx.core?.tableReminderMs ?? 15 * 60000)) return 0;
    remindersChecked = Date.now();
    const notify = ctx.core.notifications?.notify;
    if (!notify) return 0;
    const day = today();
    let sent = 0;
    const everyTable = [];
    for (let offset = 0; ; offset += 1000) { const page = store.find('tables', {}, { limit: 1000, offset }); everyTable.push(...page); if (page.length < 1000) break; }
    for (const raw of everyTable) {
      const list = jsonList(raw.reminders).filter((r) => r.enabled);
      if (!list.length || !ctx.settings(raw.tenant).enabled) continue;
      const table = parse(raw), rows = enrich(table, loadRows(table));
      const first = table.fields.find((f) => ['text', 'select', 'number'].includes(f.type));
      for (const r of list) {
        const f = table.fields.find((x) => x.id === r.field);
        if (!f) continue;
        const hits = [];
        for (const row of rows) {
          const date = toDate(String(row.values[f.id] ?? ''));
          if (!date) continue;
          const left = Math.round((Date.parse(date) - Date.parse(day)) / 86400000);
          if (left < 0 || left > r.days) continue;
          const key = table.tenant + '|' + r.id + '|' + row.id + '|' + date;
          if (store.get('reminded', { id: key })) continue;
          store.insert('reminded', { id: key, tenant: table.tenant, created: ctx.now() });
          hits.push({ row, date, left });
        }
        if (!hits.length) continue;
        const users = r.to === 'members' && table.view_access === 'all'
          ? ctx.core.all("SELECT user FROM members WHERE tenant=? AND role<>'implementer'", table.tenant).map((x) => x.user)
          : ctx.core.all("SELECT user FROM members WHERE tenant=? AND role IN ('owner','editor')", table.tenant).map((x) => x.user);
        const head = r.label || f.name;
        const lines = (inDays, today) => hits.slice(0, 10).map((h) => '#' + h.row.no + (first ? ' ' + display(h.row.values[first.id]) : '') + ' · ' + f.name + ' ' + h.date + (h.left ? inDays(h.left) : today)).join('\n') + (hits.length > 10 ? '\n… ' + hits.length : '');
        const body = { 'zh-CN': lines((n) => '（' + n + ' 天后）', '（今天）'), ja: lines((n) => '（' + n + ' 日後）', '（今日）'), en: lines((n) => ' (in ' + n + ' days)', ' (today)') };
        notify(table.tenant, users, { kind: 'plugin', link: '/plugins/tables/index.html', body, title: { 'zh-CN': '数据表提醒：' + table.name + ' · ' + head + '（' + hits.length + ' 条）', ja: 'データ表のお知らせ：' + table.name + ' · ' + head + '（' + hits.length + ' 件）', en: 'Data table reminder: ' + table.name + ' · ' + head + ' (' + hits.length + ')' } });
        sent += hits.length;
      }
    }
    return sent;
  }

  // ---- what flows may do with records: read them, add one, change one (as "流程") ----
  const forFlows = {
    list(tenant) {
      ensure();
      return allTables(tenant).filter((t) => !t.source).map((t) => ({ id: t.id, name: t.name, fields: t.fields.map(({ id, name, type, options }) => ({ id, name, type, ...(options ? { options } : {}) })) }));
    },
    read(tenant, tableId, rowId) {
      ensure();
      const table = getTable(tenant, tableId), row = table && store.get('rows', { id: String(rowId), tenant });
      if (!table || !row || row.table_id !== table.id) return null;
      const r = enrich(table, [rowView(row)])[0];
      return { id: r.id, no: r.no, values: r.values, named: Object.fromEntries(table.fields.map((f) => [f.name, r.labels?.[f.id] ? cellText(r, f) : r.values[f.id]]).filter(([, v]) => v !== undefined)) };
    },
    recent(tenant, tableId, limit = 20) {
      ensure();
      const table = getTable(tenant, tableId);
      if (!table) return [];
      const first = table.fields.find((f) => ['text', 'select', 'number', 'date'].includes(f.type));
      return loadRows(table).slice(-limit).reverse().map((r) => ({ id: r.id, no: r.no, label: first ? display(r.values[first.id]) : '' }));
    },
    update(tenant, tableId, rowId, values, by, source = 'flow') {
      ensure();
      const table = getTable(tenant, tableId) || fail(404, M.noTable);
      if (table.source) fail(409, M.synced);
      const row = store.get('rows', { id: String(rowId), tenant });
      if (!row || row.table_id !== table.id) fail(404, M.noRow);
      const before = open(row.data), { data, touched } = merge(before, values, byId(table), '', table);
      if (!touched.length) return { changed: [] };
      store.transaction(() => updateRow(table, row, data, by));
      const after = open(data);
      remember(table, row.id, row.no, 'update', before, after, by);
      changed(tenant);
      signal(table, row.id, row.no, 'update', before, after, source);
      return { changed: touched, no: row.no };
    },
    create(tenant, tableId, values, by, source = 'flow') {
      ensure();
      const table = getTable(tenant, tableId) || fail(404, M.noTable);
      if (table.source) fail(409, M.synced);
      const { data } = merge({}, values, byId(table), '', table);
      const no = insertRows(table, [data], by), added = rowView(rowByNo(table, no));
      remember(table, added.id, no, 'create', null, added.values, by);
      changed(tenant);
      signal(table, added.id, no, 'create', null, added.values, source);
      return { id: added.id, no };
    },
  };
  ctx.core.flows?.provideTables(forFlows);
  // The same tables for data sync: every record as people see it (a link by its label, several choices joined),
  // and writes that start neither flows nor another sync. Tables that mirror an Excel folder are read only.
  ctx.core.sync?.provideSource('tables', '数据表', {
    tables(tenant) {
      ensure();
      return allTables(tenant).map((t) => ({ id: t.id, name: t.name, readOnly: !!t.source, fields: t.fields.map(({ id, name, type }) => ({ id, name, type, ...(type === 'rollup' ? { fixed: true } : {}) })) }));
    },
    rows(tenant, tableId) {
      ensure();
      const table = getTable(tenant, tableId) || fail(404, M.noTable);
      return enrich(table, loadRows(table)).map((r) => ({ id: r.id, values: Object.fromEntries(table.fields.map((f) => [f.id, r.labels?.[f.id] ? cellText(r, f) : display(r.values[f.id])])) }));
    },
    update: (tenant, tableId, rowId, values, by) => forFlows.update(tenant, tableId, rowId, values, by, 'sync'),
    create: (tenant, tableId, values, by) => forFlows.create(tenant, tableId, values, by, 'sync'),
    remove(tenant, tableId, rowId, by) {
      ensure();
      const table = getTable(tenant, tableId) || fail(404, M.noTable);
      if (table.source) fail(409, M.synced);
      const row = store.get('rows', { id: String(rowId), tenant });
      if (!row || row.table_id !== table.id) fail(404, M.noRow);
      const before = open(row.data);
      remember(table, row.id, row.no, 'delete', before, null, by);
      dropFiles(table, before, null);
      store.remove('rows', { id: row.id, tenant });
      store.update('tables', { updated: ctx.now() }, { id: table.id, tenant });
      changed(tenant);
      return { deleted: true };
    },
  });

  // ---- Excel folder sync. Files in the company's folder become read-only tables; a saved change replaces the table's records. ----
  const FOLDER_BAD = /[\\/:*?"<>|\u0000-\u001f]/;
  function cleanFolder(value) {
    const text = typeof value === 'string' ? value.normalize('NFC').trim() : '';
    if (!text || text.length > 60 || FOLDER_BAD.test(text) || /^\.+$/.test(text) || text.startsWith('.') || /[. ]$/.test(text)) fail(400, M.syncFolder);
    return text;
  }
  // The company's folder, created when missing; it must really lie inside the sync root (no links out of it).
  function syncDir(folder) {
    const root = syncRoot(),
      dir = path.join(root, cleanFolder(folder));
    fs.mkdirSync(dir, { recursive: true });
    const realRoot = fs.realpathSync(root),
      realDir = fs.realpathSync(dir);
    if (path.dirname(realDir) !== realRoot) fail(400, M.syncFolder);
    return realDir;
  }
  function syncStatus(tenant) {
    const settings = store.get('sync_settings', { tenant }),
      files = store.find('sync_files', { tenant }, { limit: 1000 }).sort((a, b) => collator.compare(a.file + '#' + (a.sheet || ''), b.file + '#' + (b.sheet || '')));
    return {
      root: syncRoot(),
      folder: settings?.folder || '',
      path: settings ? path.join(syncRoot(), settings.folder) : '',
      enabled: settings?.enabled === 1,
      minutes: settings?.minutes || 5,
      lastRun: settings?.last_run || '',
      lastError: settings?.last_error || '',
      revision: settings?.revision || 0,
      running: syncing === tenant,
      files: files.map((row) => ({ file: row.file, sheet: row.sheet || '', table: row.table_id ? getTable(tenant, row.table_id)?.name || '' : '', rows: row.rows || 0, synced: row.synced || '', error: row.error || '', missing: row.missing === 1 })),
    };
  }
  // Copies one sheet into its table: the fields follow the file's columns (kept by name), the records are replaced.
  function applySheet(tenant, id, file, sheet, wanted, signature) {
    const link = store.get('sync_files', { id, tenant });
    let table = link?.table_id ? getTable(tenant, link.table_id) : undefined;
    const fields = inferFields(sheet.columns, sheet.records);
    store.transaction(() => {
      if (!table) {
        let name = wanted.replace(CONTROL, '').trim().slice(0, LIMITS.name) || 'Excel';
        if (store.get('tables', { tenant, name_key: nameKey(name) })) name = name.slice(0, LIMITS.name - 8) + ' (Excel)';
        if (store.get('tables', { tenant, name_key: nameKey(name) })) fail(409, M.duplicateTable);
        table = createTable(tenant, 'Excel', { name, description: ('从 Excel 同步：' + file + (sheet.name ? ' / ' + sheet.name : '')).slice(0, LIMITS.description), fields }, { assistant: 'read' });
        store.update('tables', { source: id }, { id: table.id, tenant });
      } else {
        let next = table.next_field;
        const list = fields.map((field) => {
          const old = table.fields.find((other) => nameKey(other.name) === nameKey(field.name));
          return { id: old ? old.id : 'f' + next++, name: field.name, type: field.type };
        });
        store.remove('rows', { tenant, table_id: table.id });
        store.update('tables', { fields: JSON.stringify(list), next_field: next, next_no: 1, revision: table.revision + 1, updated: ctx.now(), source: id }, { id: table.id, tenant });
        touch(tenant, table.id, 'schema');
      }
      table = getTable(tenant, table.id);
      insertChecked(table, fileRecords(sheet.records, sheet.columns.map((column, i) => [column, table.fields[i]])), 'Excel');
      store.upsert('sync_files', { id, tenant, file, sheet: sheet.name, table_id: table.id, signature, synced: ctx.now(), error: '', missing: 0, rows: sheet.records.length });
    });
    return table;
  }
  let syncing = '';
  async function runSync(tenant) {
    ensure();
    if (syncing) fail(409, M.syncBusy);
    const settings = store.get('sync_settings', { tenant });
    if (!settings || settings.enabled !== 1) fail(409, M.syncOff);
    syncing = tenant;
    const updated = [],
      problems = [];
    try {
      const dir = syncDir(settings.folder),
        entries = fs.readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isFile() && /\.(xlsx|csv)$/i.test(entry.name) && !/^[~.]/.test(entry.name))
          .map((entry) => entry.name)
          .sort(collator.compare)
          .slice(0, SYNC.files);
      const known = store.find('sync_files', { tenant }, { limit: 1000 }),
        seen = new Set();
      for (const file of entries) {
        const full = path.join(dir, file),
          stat = fs.statSync(full),
          signature = stat.size + ':' + Math.round(stat.mtimeMs),
          mine = known.filter((row) => row.file === file);
        // Unchanged since the last good read (a sheet that has gone from the file stays marked as missing).
        const live = mine.filter((row) => row.missing !== 1);
        if (live.length && live.every((row) => row.signature === signature && !row.error)) {
          for (const row of mine) seen.add(row.id);
          continue;
        }
        try {
          if (stat.size > SYNC.fileBytes) fail(413, '表格文件不能超过 10 MB');
          const { sheets } = await parseIsolated(file, fs.readFileSync(full), { workbook: true });
          if (!store.get('sync_settings', { tenant, enabled: 1 })) return syncStatus(tenant);
          const base = file.replace(/\.(xlsx|csv)$/i, '');
          if (sheets.some((sheet) => sheet.columns.length > LIMITS.fields)) fail(400, M.fileColumns);
          for (const sheet of sheets) {
            const id = tenant + ':' + file + '#' + sheet.name;
            seen.add(id);
            const table = applySheet(tenant, id, file, sheet, sheetTableName(base, sheet.name, sheets.length), signature);
            updated.push(table.name + '（' + sheet.records.length + ' 条）');
          }
          store.remove('sync_files', { id: tenant + ':' + file + '#!', tenant });
        } catch (error) {
          // The tables keep their last good data; the file is tried again at the next round (it may have been half saved).
          if (!Number.isInteger(error?.status)) ctx.log('table_sync_failed', String(error?.message || error));
          const message = Number.isInteger(error?.status) ? error.message : '文件读取失败，可能正在保存或已损坏';
          for (const row of mine) {
            seen.add(row.id);
            store.update('sync_files', { error: message }, { id: row.id, tenant });
          }
          if (!mine.length) {
            const id = tenant + ':' + file + '#!';
            seen.add(id);
            store.upsert('sync_files', { id, tenant, file, sheet: '', table_id: '', signature: '', synced: '', error: message, missing: 0, rows: 0 });
          }
          problems.push(file + '：' + message);
        }
      }
      // A file or sheet that is gone keeps its table (nothing is deleted on its own); the page says the source is missing.
      for (const row of known) {
        if (seen.has(row.id)) continue;
        if (!row.table_id) store.remove('sync_files', { id: row.id, tenant });
        else if (row.missing !== 1) store.update('sync_files', { missing: 1 }, { id: row.id, tenant });
      }
      store.update('sync_settings', { last_run: ctx.now(), last_error: problems.join('；').slice(0, 1000) }, { tenant });
      if (updated.length) {
        ctx.audit(tenant, settings.updated_by, '从 Excel 同步数据表：' + updated.join('、').slice(0, 800));
        changed(tenant);
      }
    } catch (error) {
      if (!Number.isInteger(error?.status)) throw error;
      store.update('sync_settings', { last_run: ctx.now(), last_error: error.message }, { tenant });
    } finally {
      syncing = '';
    }
    return syncStatus(tenant);
  }
  async function syncRoute(tenant, role, user, method, action, body) {
    if (!isAdmin(role)) fail(403, M.manage);
    if (!action && method === 'GET') return syncStatus(tenant);
    if (role !== 'owner') fail(403, M.syncOwner);
    if (action === 'run' && method === 'POST') return runSync(tenant);
    if (action || method !== 'PUT') fail(405, M.method);
    const before = store.get('sync_settings', { tenant });
    if ((body.revision ?? 0) !== (before?.revision || 0)) fail(409, M.stale);
    const folder = body.folder === undefined && before ? before.folder : cleanFolder(body.folder),
      folderKey = nameKey(folder),
      minutes = body.minutes === undefined ? before?.minutes || 5 : SYNC.minutes.includes(body.minutes) ? body.minutes : fail(400, M.syncMinutes),
      enabled = typeof body.enabled === 'boolean' ? body.enabled : before?.enabled === 1;
    // One folder serves one company: another company's folder is never read for this one.
    if (store.find('sync_settings', { folder_key: folderKey }, { limit: 10 }).some((row) => row.tenant !== tenant)) fail(409, M.syncFolderTaken);
    syncDir(folder);
    store.upsert('sync_settings', { tenant, folder, folder_key: folderKey, enabled: enabled ? 1 : 0, minutes, last_run: before?.last_run || '', last_error: before?.last_error || '', updated_by: user.id, revision: (before?.revision || 0) + 1 });
    ctx.audit(tenant, user.id, (enabled ? '开启' : '关闭') + ' Excel 同步（文件夹 ' + folder + '，每 ' + minutes + ' 分钟）');
    return syncStatus(tenant);
  }
  // Every minute: the companies whose interval has passed.
  async function tick() {
    ensure();
    try { checkReminders(); } catch (error) { ctx.log('table_reminders_failed', String(error?.message || error)); }
    for (const row of store.find('sync_settings', { enabled: 1 }, { limit: 1000 })) {
      if (syncing) return;
      if (row.last_run && Date.now() - Date.parse(row.last_run) < row.minutes * 60000 - 5000) continue;
      try { await runSync(row.tenant); } catch (error) { ctx.log('table_sync_failed', String(error?.message || error)); }
    }
  }
  let timer = null;

  async function route(request) {
    ensure();
    const { tenant, method, body, query } = request,
      role = request.member.role,
      user = request.user,
      [tableId, section, itemId, extra] = request.path;
    const admin = () => isAdmin(role) || fail(403, M.manage);

    if (!tableId) {
      if (method === 'GET')
        return { tables: allTables(tenant).filter((table) => canView(table, role)).map((table) => view(forRole(table, role), role)), canManage: isAdmin(role), limits: LIMITS, types: FIELD_TYPES, operators: OPERATORS };
      if (method === 'POST') {
        admin();
        // Who may view and change it can be chosen when it is made (else: all view, administrators and editors change).
        const pick = (value, allowed) => (value === undefined ? undefined : allowed.includes(value) ? value : fail(400, M.settings));
        const table = createTable(tenant, user.name, body, { view: pick(body.viewAccess, ACCESS), edit: pick(body.editAccess, ACCESS), row: pick(body.rowAccess, ROW_ACCESS) });
        ctx.audit(tenant, user.id, '新建数据表 ' + table.name + (table.edit_access === 'all' ? '（全体成员可以添加和修改记录' + (table.row_access === 'own' ? '，各人只看自己添加的' : '') + '）' : ''));
        return view(table, role);
      }
      fail(405, M.method);
    }
    if (tableId === 'demo' && !section) {
      admin();
      const packs = demoPacks(),
        existing = new Set(allTables(tenant).map((table) => table.name_key));
      if (method === 'GET')
        return {
          packs: packs.map(({ file, licenseFile, ...pack }) => ({
            ...pack,
            // Per language: which of the pack's tables this company already has under that name.
            tables: pack.tables.map((table) => ({ ...table, exists: Object.fromEntries(LANGUAGES.map((lang) => [lang, existing.has(nameKey(table.name[lang]))])) })),
          })),
        };
      if (method !== 'POST') fail(405, M.method);
      const info = packs.find((pack) => pack.id === body.pack) || fail(404, M.noPack),
        lang = LANGUAGES.includes(body.lang) ? body.lang : 'zh-CN';
      const wanted = JSON.parse(fs.readFileSync(new URL(info.file, DEMO), 'utf8')).tables,
        missing = wanted.filter((table) => !existing.has(nameKey(table.name[lang])));
      // All of the missing tables or none: half a sample company would only confuse.
      if (existing.size + missing.length > LIMITS.tables) fail(409, M.packLimit);
      const created = store.transaction(() =>
        missing.map((source) => {
          const table = createTable(tenant, user.name, {
            name: source.name[lang],
            description: source.description[lang],
            fields: source.fields.map((field) => ({ name: field.name[lang], type: field.type, ...(field.options ? { options: field.options.map((option) => option[lang]) } : {}) })),
          });
          const resolve = byId(table);
          // A select cell holds the position of its option, so that one file serves every language.
          const records = source.rows.map((row) => merge({}, Object.fromEntries(table.fields.map((field, i) => [field.id, field.type === 'select' && row[i] !== null ? field.options[row[i]] : row[i]])), resolve).data);
          insertChecked(table, records, user.name, user.id);
          return { name: table.name, rows: records.length };
        }),
      );
      if (created.length) {
        ctx.audit(tenant, user.id, '载入示例数据 ' + info.id + '（新建 ' + created.length + ' 张数据表）');
        changed(tenant);
      }
      return { created, skipped: wanted.filter((table) => !missing.includes(table)).map((table) => table.name[lang]) };
    }
    if (tableId === 'sync') return syncRoute(tenant, role, user, method, section, body);
    if (tableId === 'import' && !section) {
      if (method !== 'POST') fail(405, M.method);
      admin();
      const name = cleanName(body.name, M.tableName),
        description = cleanDescription(body.description);
      if (store.get('tables', { tenant, name_key: nameKey(name) })) fail(409, M.duplicateTable);
      const sheets = await readFile(body.file, user.id);
      // Each sheet becomes its own table; all of them or none.
      const names = sheets.map((sheet) => cleanName(sheetTableName(name, sheet.name, sheets.length), M.tableName));
      if (new Set(names.map(nameKey)).size !== names.length) fail(409, M.syncNames);
      for (const other of names) if (store.get('tables', { tenant, name_key: nameKey(other) })) fail(409, M.duplicateTable);
      if (store.count('tables', { tenant }) + sheets.length > LIMITS.tables) fail(409, M.tableLimit);
      const made = store.transaction(() =>
        sheets.map((sheet, index) => {
          const table = createTable(tenant, user.name, { name: names[index], description, fields: inferFields(sheet.columns, sheet.records) });
          const first = insertChecked(table, fileRecords(sheet.records, sheet.columns.map((column, i) => [column, table.fields[i]])), user.name, user.id);
          return { table, first, rows: sheet.records.length };
        }),
      );
      for (const item of made) ctx.audit(tenant, user.id, '从文件新建数据表 ' + item.table.name + '（' + item.rows + ' 条记录）');
      changed(tenant);
      const total = made.reduce((sum, item) => sum + item.rows, 0);
      return { ...view(getTable(tenant, made[0].table.id), role), imported: total, first: made[0].first, tables: made.map((item) => ({ id: item.table.id, name: item.table.name, rows: item.rows })) };
    }

    const table = forRole(getTable(tenant, tableId), role);
    if (!table || !canView(table, role)) fail(404, M.noTable);
    const current = () => {
      if (body.revision !== table.revision) fail(409, M.stale);
    };
    const editor = () => (table.source ? fail(409, M.synced) : canEdit(table, role) || fail(403, M.noEdit));

    if (!section) {
      if (method === 'GET') return view(table, role);
      if (method === 'PUT') {
        admin();
        current();
        const set = {};
        if (body.name !== undefined) {
          set.name = cleanName(body.name, M.tableName);
          set.name_key = nameKey(set.name);
          const same = store.get('tables', { tenant, name_key: set.name_key });
          if (same && same.id !== table.id) fail(409, M.duplicateTable);
        }
        if (body.description !== undefined) set.description = cleanDescription(body.description);
        for (const [key, column, allowed] of [['viewAccess', 'view_access', ACCESS], ['editAccess', 'edit_access', ACCESS], ['rowAccess', 'row_access', ROW_ACCESS], ['assistant', 'assistant', ASSISTANT]]) {
          if (body[key] === undefined) continue;
          if (!allowed.includes(body[key])) fail(400, M.settings);
          set[column] = body[key];
        }
        const saved = saveStructure(table, set);
        const access = ['view_access', 'edit_access', 'row_access', 'assistant'].filter((column) => (saved[column] || '') !== (table[column] || ''));
        const who = { all: '全体成员', admin: '仅管理员和编辑者' },
          assistant = { none: '不能读', read: '只能读', write: '可读并可提出写入' };
        ctx.audit(tenant, user.id, '修改数据表 ' + table.name + ' 的设置' + (saved.name !== table.name ? '（改名为 ' + saved.name + '）' : '') + (access.length ? '（谁能看：' + who[saved.view_access] + '；谁能改：' + who[saved.edit_access] + (saved.row_access === 'own' ? '；成员只看自己添加的记录' : '') + '；助手：' + assistant[saved.assistant] + '）' : ''));
        return view(saved, role);
      }
      if (method === 'DELETE') {
        admin();
        if (body.confirm !== table.name) fail(400, M.confirm);
        const rows = countRows(table);
        store.transaction(() => {
          store.remove('rows', { tenant, table_id: table.id });
          store.remove('tables', { id: table.id, tenant });
        });
        ctx.audit(tenant, user.id, '删除数据表 ' + table.name + '（' + rows + ' 条记录）');
        touch(tenant, table.id, 'schema');
        changed(tenant);
        return { deleted: true };
      }
      fail(405, M.method);
    }

    if (section === 'fields' && !extra) {
      admin();
      if (table.source) fail(409, M.synced);
      current();
      if (!itemId) {
        if (method !== 'POST') fail(405, M.method);
        if (table.fields.length >= LIMITS.fields) fail(409, M.fieldLimit);
        const field = { id: 'f' + table.next_field, ...cleanField(body, table.fields, tenant, table.id) };
        const saved = saveStructure(table, { fields: JSON.stringify([...table.fields, field]), next_field: table.next_field + 1 });
        ctx.audit(tenant, user.id, '数据表 ' + table.name + ' 新增字段 ' + field.name);
        return view(saved, role);
      }
      const index = table.fields.findIndex((field) => field.id === itemId);
      if (index < 0) fail(404, M.noField);
      const field = table.fields[index];
      if (method === 'PUT') {
        const fields = [...table.fields],
          next = { ...field };
        if (body.name !== undefined) {
          next.name = cleanName(body.name, M.fieldName);
          if (fields.some((other, i) => i !== index && nameKey(other.name) === nameKey(next.name))) fail(409, M.duplicateField);
        }
        if (body.options !== undefined) {
          if (field.type !== 'select' && field.type !== 'multi') fail(400, M.optionsOnlySelect);
          next.options = cleanOptions(body.options);
        }
        if (body.flow !== undefined || (field.flow && body.options !== undefined)) {
          if (field.type !== 'select') fail(400, M.flowSpec);
          // A rule given now is checked as it is; options taken away leave the saved rule with them.
          const kept = body.flow !== undefined ? body.flow : Object.fromEntries(Object.entries(field.flow).filter(([from]) => next.options.includes(from)).map(([from, to]) => [from, to.filter((x) => next.options.includes(x))]));
          const flow = cleanFlow(kept, next.options);
          if (flow) next.flow = flow;
          else delete next.flow;
        }
        if (body.expr !== undefined) {
          if (field.type !== 'formula') fail(400, M.fieldType);
          next.expr = checkFormula(body.expr, fields.filter((other) => other.id !== field.id));
        }
        if (body.lock !== undefined) {
          if (!['', 'read', 'hide'].includes(body.lock)) fail(400, M.lockSpec);
          if (body.lock) next.lock = body.lock;
          else delete next.lock;
        }
        fields[index] = next;
        // Formulas name fields: a renamed field is renamed in them too.
        if (next.name !== field.name)
          for (let i = 0; i < fields.length; i++)
            if (fields[i].type === 'formula') fields[i] = { ...fields[i], expr: fields[i].expr.replace(/[{｛]\s*([^}｝]+?)\s*[}｝]/g, (all, name) => (nameKey(name) === nameKey(field.name) ? '{' + next.name + '}' : all)) };
        if (body.move !== undefined) {
          const target = index + body.move;
          if (![-1, 1].includes(body.move) || target < 0 || target >= fields.length) fail(400, M.move);
          [fields[index], fields[target]] = [fields[target], fields[index]];
        }
        if (titleField(fields)?.lock === 'hide') fail(400, M.lockTitle);
        const saved = saveStructure(table, { fields: JSON.stringify(fields) });
        if ((next.lock || '') !== (field.lock || '')) ctx.audit(tenant, user.id, '数据表 ' + table.name + ' 的字段 ' + next.name + ' 权限改为：' + ({ '': '所有人可改', read: '成员只读', hide: '成员不可见' })[next.lock || '']);
        if (next.name !== field.name) ctx.audit(tenant, user.id, '数据表 ' + table.name + ' 的字段 ' + field.name + ' 改名为 ' + next.name);
        return view(saved, role);
      }
      if (method === 'DELETE') {
        const using = table.fields.filter((other) => other.type === 'formula' && other.id !== field.id && [...other.expr.matchAll(/[{｛]\s*([^}｝]+?)\s*[}｝]/g)].some((m) => nameKey(m[1]) === nameKey(field.name)));
        if (using.length) fail(409, M.fieldInFormula + using.map((f) => f.name).join('、'));
        if (field.type === 'file') for (const row of loadRows(table)) dropFiles(table, row.values, null);
        // The column's contents go with it: nothing of a removed field stays in the records.
        const saved = store.transaction(() => {
          for (const row of loadRows(table)) {
            if (!(field.id in row.values)) continue;
            delete row.values[field.id];
            store.update('rows', { data: seal(row.values) }, { id: row.id, tenant });
          }
          return saveStructure(table, { fields: JSON.stringify(table.fields.filter((other) => other.id !== field.id)) });
        });
        ctx.audit(tenant, user.id, '数据表 ' + table.name + ' 删除字段 ' + field.name);
        changed(tenant);
        return view(saved, role);
      }
      fail(405, M.method);
    }

    if (section === 'rows' && !extra) {
      if (!itemId) {
        if (method === 'GET') {
          const limit = integer(query.limit, 50, 1, LIMITS.pageSize),
            offset = integer(query.offset, 0, 0, 1e8);
          let filters = [];
          if (query.filters) {
            try { filters = JSON.parse(query.filters); } catch { fail(400, M.filter); }
          }
          const all = enrich(table, visibleRows(table, role, user.id, loadRows(table))),
            rows = all.filter(matcher(table, filters, byId(table), query.q));
          if (query.sort) rows.sort(order(table.fields.find((field) => field.id === query.sort) || fail(400, M.sort), query.desc === '1'));
          return { total: all.length, matched: rows.length, offset, limit, rows: rows.slice(offset, offset + limit) };
        }
        if (method === 'POST') {
          editor();
          const { data } = merge({}, body.values ?? {}, byId(table), '', table);
          // Sent from a form view: what the form marks as required must be filled in.
          if (body.form !== undefined) {
            const filled = open(data);
            const form = jsonList(table.views).find((v) => v.id === body.form && v.kind === 'form') || fail(400, M.views);
            const missing = (form.required || []).map((id) => table.fields.find((f) => f.id === id)).filter((f) => f && (filled[f.id] === undefined || filled[f.id] === '' || filled[f.id] === false || (Array.isArray(filled[f.id]) && !filled[f.id].length)));
            if (missing.length) fail(400, M.required + missing.map((f) => f.name).join('、'));
          }
          const no = insertRows(table, [data], user.name, user.id);
          const added = rowView(rowByNo(table, no));
          remember(table, added.id, no, 'create', null, added.values, user.name);
          changed(tenant);
          signal(table, added.id, no, 'create', null, added.values, 'page', user.id);
          return { no, row: enrich(table, [added])[0] };
        }
        fail(405, M.method);
      }
      // Several records at once, as a block pasted into the table: every value is checked first, then all are
      // written together or none. updates: [{ id, values }], creates: [{ values }].
      if (itemId === 'batch') {
        if (method !== 'POST') fail(405, M.method);
        editor();
        const updates = Array.isArray(body.updates) ? body.updates : [], creates = Array.isArray(body.creates) ? body.creates : [];
        if (updates.length + creates.length < 1 || updates.length > LIMITS.batch || creates.length > LIMITS.batch) fail(400, M.batch);
        const planned = updates.map((u, i) => {
          const stored = typeof u?.id === 'string' && u.id.length <= 80 ? store.get('rows', { id: u.id, tenant }) : undefined;
          if (!stored || stored.table_id !== table.id || !mayTouch(table, role, user.id, stored)) fail(404, M.noRow);
          const before = open(stored.data), { data, touched } = merge(before, u.values ?? {}, byId(table), '第 ' + (i + 1) + ' 条记录', table);
          return { stored, before, data, touched };
        });
        const fresh = creates.map((c, i) => merge({}, c?.values ?? {}, byId(table), '第 ' + (updates.length + i + 1) + ' 条记录', table).data);
        const added = [];
        store.transaction(() => {
          for (const p of planned) if (p.touched.length) updateRow(table, p.stored, p.data, user.name);
          for (const data of fresh) added.push(insertChecked(table, [data], user.name, user.id));
        });
        for (const p of planned) {
          if (!p.touched.length) continue;
          const after = open(p.data);
          remember(table, p.stored.id, p.stored.no, 'update', p.before, after, user.name);
          dropFiles(table, p.before, after);
          signal(table, p.stored.id, p.stored.no, 'update', p.before, after, 'page', user.id);
        }
        for (const no of added) {
          const row = rowView(rowByNo(table, no));
          remember(table, row.id, no, 'create', null, row.values, user.name);
          signal(table, row.id, no, 'create', null, row.values, 'page', user.id);
        }
        if (planned.some((p) => p.touched.length) || added.length) changed(tenant);
        return { updated: planned.filter((p) => p.touched.length).length, created: added.length, first: added[0] ?? null };
      }
      if (itemId === 'import') {
        if (method !== 'POST') fail(405, M.method);
        editor();
        const sheets = await readFile(body.file, user.id);
        const fresh = getTable(tenant, table.id);
        // From a workbook, the sheet whose columns match the most fields of this table.
        const matches = (sheet) => sheet.columns.filter((column) => fresh?.fields.some((other) => nameKey(other.name) === nameKey(column))).length;
        const { columns, records } = sheets.reduce((best, sheet) => (matches(sheet) > matches(best) ? sheet : best), sheets[0]);
        if (!fresh || !canEdit(fresh, role)) fail(404, M.noTable);
        const pairs = [],
          skipped = [];
        for (const column of columns) {
          const field = fresh.fields.find((other) => nameKey(other.name) === nameKey(column) && !['link', 'file', 'formula', 'rollup'].includes(other.type));
          if (field) pairs.push([column, field]);
          else skipped.push(column);
        }
        if (!pairs.length) fail(400, M.fileNoMatch);
        const first = insertRows(fresh, fileRecords(records, pairs), user.name, user.id);
        ctx.audit(tenant, user.id, '向数据表 ' + fresh.name + ' 导入 ' + records.length + ' 条记录');
        changed(tenant);
        return { imported: records.length, first, skipped };
      }
      const stored = typeof itemId === 'string' && itemId.length <= 80 ? store.get('rows', { id: itemId, tenant }) : undefined;
      if (!stored || stored.table_id !== table.id || !mayTouch(table, role, user.id, stored)) fail(404, M.noRow);
      if (method === 'GET') return { row: enrich(table, [rowView(stored)])[0] };
      editor();
      if (method === 'PUT') {
        const before = open(stored.data);
        // E2: a correction steps outside the status rule: administrators only, with the reason kept in the history.
        const correction = body.correction === undefined ? '' : String(body.correction).trim().slice(0, 200);
        if (body.correction !== undefined && (!correction || role !== 'owner')) fail(403, M.flowCorrection);
        const { data, touched } = merge(before, body.values ?? {}, byId(table), '', table, { correction: !!correction });
        if (touched.length) {
          updateRow(table, stored, data, user.name);
          const after = open(data);
          remember(table, stored.id, stored.no, correction ? 'correct' : 'update', before, after, user.name + (correction ? '（更正：' + correction + '）' : ''));
          dropFiles(table, before, after);
          changed(tenant);
          signal(table, stored.id, stored.no, 'update', before, after, 'page', user.id);
        }
        return { row: enrich(table, [rowView(store.get('rows', { id: stored.id, tenant }))])[0] };
      }
      if (method === 'DELETE') {
        const before = open(stored.data);
        // As flows read a record (a link shown by the linked record's label), taken while it still exists.
        const last = enrich(table, [rowView(stored)])[0];
        const lastNamed = Object.fromEntries(table.fields.map((f) => [f.name, last.labels?.[f.id] ? cellText(last, f) : last.values[f.id]]).filter(([, v]) => v !== undefined));
        remember(table, stored.id, stored.no, 'delete', before, null, user.name);
        dropFiles(table, before, null);
        store.remove('rows', { id: stored.id, tenant });
        store.update('tables', { updated: ctx.now() }, { id: table.id, tenant });
        ctx.audit(tenant, user.id, '删除数据表 ' + table.name + ' 的第 ' + stored.no + ' 号记录');
        changed(tenant);
        try { ctx.core.flows?.record(tenant, { table: table.id, tableName: table.name, row: stored.id, no: stored.no, action: 'delete', before: lastNamed, after: null, source: 'page', by: user.id }); } catch (error) { ctx.log('flow_signal_failed', String(error?.message || error)); }
        return { deleted: true };
      }
      fail(405, M.method);
    }

    if (section === 'rows' && itemId && extra === 'history' && method === 'GET') {
      const own = store.get('rows', { id: String(itemId), tenant });
      if (ownOnly(table, role) && (!own || own.created_by !== user.id)) fail(404, M.noRow);
      const list = store.find('history', { tenant, row_id: String(itemId) }, { orderBy: 'at', desc: true, limit: LIMITS.history }).filter((h) => h.table_id === table.id);
      // Links and attachments read by name, as far as what they point to still exists.
      const names = new Map();
      const label = (f, v) => {
        if (!Array.isArray(v) || !f) return v;
        if (f.type !== 'link') return v;
        if (!names.has(f.table)) {
          const target = getTable(tenant, f.table), map = new Map(), first = target?.fields.find((x) => !['file', 'link'].includes(x.type));
          if (target) for (const r of loadRows(target)) map.set(r.id, (first && display(r.values[first.id])) || '#' + r.no);
          names.set(f.table, map);
        }
        return v.map((ref) => names.get(f.table).get(ref) || '（已删除）');
      };
      return { history: list.map((h) => ({ at: h.at, by: h.by_name, action: h.action, no: h.no, changes: JSON.parse(vault.open(h.data)).filter((c) => !table.hiddenIds?.has(c.field)).map((c) => { const f = table.fields.find((x) => x.id === c.field); return { ...c, before: label(f, c.before), after: label(f, c.after) }; }) })) };
    }
    // Saved views: shared by everyone who can see the table; set by administrators and editors.
    // Changes and who else is here, for the open page.
    if (section === 'live' && !itemId) return liveRoute(table, method, body, query, user);
    if (section === 'views' && !itemId && method === 'PUT') {
      admin();
      const views = cleanViews(table, body.views);
      saveStructure(table, { views: JSON.stringify(views) });
      ctx.audit(tenant, user.id, '修改数据表 ' + table.name + ' 的视图（' + views.length + ' 个）');
      return view(getTable(tenant, table.id), role);
    }
    if (section === 'reminders' && !itemId && method === 'PUT') {
      admin();
      const reminders = cleanReminders(table, body.reminders);
      saveStructure(table, { reminders: JSON.stringify(reminders) });
      ctx.audit(tenant, user.id, '修改数据表 ' + table.name + ' 的到期提醒（' + reminders.length + ' 个）');
      return view(getTable(tenant, table.id), role);
    }
    if (section === 'files') {
      if (!itemId && method === 'POST') {
        editor();
        const file = body.file;
        if (!file || typeof file.name !== 'string' || typeof file.base64 !== 'string' || !file.name.trim() || file.name.length > 150 || file.base64.length > Math.ceil(LIMITS.fileBytes1 / 3) * 4 + 4) fail(400, M.attachment);
        const bytes = Buffer.from(file.base64, 'base64');
        if (!bytes.length || bytes.length > LIMITS.fileBytes1) fail(400, M.attachment);
        if (store.count('files', { tenant, table_id: table.id }) >= LIMITS.tableFiles) fail(409, M.attachmentLimit);
        ctx.core.rate('tables-attach:' + user.id, 60);
        const type = typeof file.type === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type.slice(0, 100) : 'application/octet-stream';
        const saved = { id: ctx.id(), tenant, table_id: table.id, name: file.name.replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_').trim().slice(0, 150), type, size: bytes.length, data: vault.seal(file.base64), created: ctx.now(), created_by: user.name };
        store.insert('files', saved);
        return { id: saved.id, name: saved.name, type: saved.type, size: saved.size };
      }
      if (itemId && method === 'GET') {
        const file = store.get('files', { id: String(itemId), tenant });
        if (!file || file.table_id !== table.id) fail(404, M.noFile);
        return { name: file.name, type: file.type, size: file.size, base64: vault.open(file.data) };
      }
      fail(405, M.method);
    }
    if (section === 'export' && !itemId) {
      if (method !== 'GET') fail(405, M.method);
      const csv = exportCsv(table, role, user.id);
      ctx.audit(tenant, user.id, '导出数据表 ' + table.name);
      return { filename: table.name.replace(/[\\/:*?"<>|]/g, '_') + '.csv', csv };
    }
    return undefined;
  }

  // ---- Tools for the assistant. Tables the company did not open to the assistant do not exist for it. ----
  function assistantTable(tenant, role, name, write = false) {
    ensure();
    const row = typeof name === 'string' && name.trim() ? store.get('tables', { tenant, name_key: nameKey(name) }) : undefined,
      table = row && parse(row);
    if (!table || table.assistant === 'none' || !canView(table, role)) fail(404, '没有这张数据表，或助手无权读取。请先用 tables_list 确认表名');
    if (write && table.assistant !== 'write') fail(403, '这张表不允许通过助手写入');
    if (write && table.source) fail(409, M.synced);
    return forRole(table, role);
  }
  const byName = (table) => (name) => table.fields.find((field) => nameKey(field.name) === nameKey(String(name))) || fail(400, '没有字段“' + String(name).slice(0, LIMITS.name) + '”。请先用 tables_list 确认字段名');
  const clip = (value) => (typeof value === 'string' && value.length > 300 ? value.slice(0, 300) + '…' : value);
  function parseValues(text) {
    let values;
    try { values = JSON.parse(text); } catch { fail(400, 'values 应为 JSON 对象，键是字段名'); }
    if (!values || typeof values !== 'object' || Array.isArray(values)) fail(400, 'values 应为 JSON 对象，键是字段名');
    if (!Object.keys(values).length) fail(400, '没有可写入的内容');
    return values;
  }
  // Carries out an approved write once: a repeated call with the same approval returns the first outcome.
  function once(tenant, approval, work) {
    const id = tenant + ':' + approval.id;
    return store.transaction(() => {
      const before = store.get('applied', { id });
      if (before) return { ...JSON.parse(before.result), alreadyApplied: true };
      const result = work();
      store.insert('applied', { id, tenant, result: JSON.stringify(result), created: ctx.now() });
      return result;
    });
  }

  const tools = {
    tables_list({ tenant, member }) {
      ensure();
      return {
        tables: allTables(tenant)
          .filter((table) => table.assistant !== 'none' && canView(table, member.role))
          .map((table) => forRole(table, member.role))
          .map((table) => ({
            name: table.name,
            description: table.description || '',
            records: countRows(table),
            writable: table.assistant === 'write',
            fields: table.fields.map((field) => ({ name: field.name, type: field.type, ...(field.options ? { options: field.options } : {}), ...(field.expr ? { formula: field.expr } : {}) })),
          })),
      };
    },
    // Same work as a grouped query, with the second table required; kept as its own tool so the query
    // tool stays small and the model sees "compare" as a separate thing it can do.
    tables_compare(request) {
      return tools.tables_query(request);
    },
    tables_query({ tenant, member, user, arguments: args }) {
      const table = assistantTable(tenant, member.role, args.table),
        field = byName(table);
      const filters = [];
      for (const prefix of ['filter', 'filter2']) {
        if (args[prefix + 'Field'] === undefined) continue;
        filters.push({ field: args[prefix + 'Field'], op: args[prefix + 'Op'] ?? 'eq', value: args[prefix + 'Value'] ?? '' });
      }
      const rows = enrich(table, visibleRows(table, member.role, user?.id, loadRows(table))).filter(matcher(table, filters, field));
      if (args.aggregate !== undefined) {
        if (!AGGREGATES.includes(args.aggregate)) fail(400, '统计方式无效');
        const measured = args.aggregate === 'count' ? null : args.aggregateField === undefined ? fail(400, '请填写 aggregateField') : field(args.aggregateField);
        if (measured && ['sum', 'avg'].includes(args.aggregate) && !['number', 'rollup'].includes(measured.type)) fail(400, '求和与平均只能用于数字字段');
        if (measured && !['number', 'date'].includes(measured.type)) fail(400, '最小和最大只能用于数字或日期字段');
        const compute = (subset) => {
          if (!measured) return subset.length;
          const values = subset.map((row) => row.values[measured.id]).filter((value) => !blank(value));
          if (!values.length) return null;
          if (args.aggregate === 'sum' || args.aggregate === 'avg') {
            const sum = values.reduce((a, b) => a + b, 0);
            return Number((args.aggregate === 'sum' ? sum : sum / values.length).toFixed(6));
          }
          return values.reduce((a, b) => ((args.aggregate === 'min' ? b < a : b > a) ? b : a));
        };
        const base = { table: table.name, matched: rows.length, aggregate: args.aggregate, ...(measured ? { field: measured.name } : {}) };
        if (args.groupBy === undefined) return args.joinTable === undefined ? { ...base, value: compute(rows) } : fail(400, '对照另一张表时要同时填 groupBy');
        const grouped = field(args.groupBy),
          groups = new Map();
        for (const row of rows) {
          const key = grouped.type === 'checkbox' ? String(row.values[grouped.id] === true) : display(row.values[grouped.id]);
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(row);
        }
        let entries = [...groups].map(([key, subset]) => ({ key, records: subset.length, value: compute(subset) }));
        let join = null;
        // Set this table's groups against another table, e.g. stock summed per product against the
        // products' safety stock, so "what is short" is one call instead of one lookup per product.
        if (args.joinTable !== undefined) {
          const other = assistantTable(tenant, member.role, args.joinTable),
            otherField = byName(other),
            on = otherField(args.joinOn ?? grouped.name),
            wanted = String(args.joinFields ?? '').split(/[,，、]/).map((name) => name.trim()).filter(Boolean);
          if (wanted.length > 5) fail(400, 'joinFields 最多 5 个字段');
          const shown = wanted.map(otherField),
            having = args.havingField === undefined ? null : otherField(args.havingField);
          if (args.havingOp !== undefined && !having) fail(400, '请填写 havingField');
          if (having && having.type !== 'number') fail(400, 'havingField 必须是数字字段');
          const lookup = new Map();
          for (const row of visibleRows(other, member.role, user?.id, loadRows(other))) {
            const key = on.type === 'checkbox' ? String(row.values[on.id] === true) : display(row.values[on.id]);
            if (key && !lookup.has(key)) lookup.set(key, row);
          }
          if (args.joinAll === true) {
            const present = new Set(entries.map((entry) => entry.key)),
              empty = ['count', 'sum'].includes(args.aggregate) ? 0 : null;
            for (const key of lookup.keys()) if (!present.has(key)) entries.push({ key, records: 0, value: empty });
          }
          const test = { lt: (a, b) => a < b, lte: (a, b) => a <= b, gt: (a, b) => a > b, gte: (a, b) => a >= b, eq: (a, b) => a === b, ne: (a, b) => a !== b }[args.havingOp ?? 'lt'];
          entries = entries.flatMap((entry) => {
            const row = lookup.get(entry.key),
              joined = row ? Object.fromEntries(shown.map((f) => [f.name, f.type === 'checkbox' ? row.values[f.id] === true : blank(row.values[f.id]) ? null : clip(row.values[f.id])])) : null;
            if (!having) return [{ ...entry, joined }];
            const limitValue = row?.values[having.id];
            if (typeof entry.value !== 'number' || typeof limitValue !== 'number' || !test(entry.value, limitValue)) return [];
            return [{ ...entry, joined: { ...joined, [having.name]: limitValue }, difference: Number((entry.value - limitValue).toFixed(6)) }];
          });
          join = { table: other.name, on: on.name, ...(having ? { having: having.name + ' ' + (args.havingOp ?? 'lt') } : {}) };
        }
        entries.sort((a, b) => collator.compare(a.key, b.key));
        // "The 10 products with the least stock": order the groups by their value and keep the first ones,
        // so the model does not have to read every group.
        if (args.groupOrder === 'valueAsc' || args.groupOrder === 'valueDesc') {
          const sign = args.groupOrder === 'valueAsc' ? 1 : -1;
          entries.sort((a, b) => (a.value === null) - (b.value === null) || sign * (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
        }
        if ((args.groupOrder === 'differenceAsc' || args.groupOrder === 'differenceDesc') && args.joinTable !== undefined) {
          const sign = args.groupOrder === 'differenceAsc' ? 1 : -1;
          entries.sort((a, b) => (a.difference === undefined) - (b.difference === undefined) || sign * ((a.difference ?? 0) - (b.difference ?? 0)));
        }
        const list = entries.map(({ key, ...rest }) => ({ group: clip(key), ...rest })),
          keep = Math.min(args.limit ?? 200, 200);
        return { ...base, groupBy: grouped.name, ...(join ? { join } : {}), groupCount: list.length, groups: list.slice(0, keep), groupsTruncated: list.length > keep };
      }
      if (args.sortField !== undefined) rows.sort(order(field(args.sortField), args.sortDescending === true));
      const offset = args.offset ?? 0,
        limit = args.limit ?? 50,
        records = [];
      let size = 0;
      for (const row of rows.slice(offset, offset + limit)) {
        // An empty cell is left out, except a checkbox: unticked is an answer ("no"), so it is stated.
        const record = { recordNo: row.no, values: Object.fromEntries(table.fields.filter((f) => f.type === 'checkbox' || !blank(row.values[f.id])).map((f) => [f.name, f.type === 'checkbox' ? row.values[f.id] === true : row.labels?.[f.id] ? clip(cellText(row, f)) : Array.isArray(row.values[f.id]) ? row.values[f.id] : clip(row.values[f.id])])) };
        size += JSON.stringify(record).length;
        if (size > 150000) break;
        records.push(record);
      }
      return { table: table.name, matched: rows.length, offset, returned: records.length, more: offset + records.length < rows.length, records };
    },
    tables_add_record({ tenant, member, user, arguments: args, approval }) {
      const table = assistantTable(tenant, member.role, args.table, true);
      const { data } = merge({}, parseValues(args.values), byName(table), '', table);
      const result = once(tenant, approval, () => ({ added: true, table: table.name, recordNo: insertChecked(table, [data], user.name, user.id) }));
      if (!result.alreadyApplied) {
        const added = rowView(rowByNo(table, result.recordNo));
        remember(table, added.id, added.no, 'create', null, added.values, user.name);
        changed(tenant);
        signal(table, added.id, added.no, 'create', null, added.values, 'assistant', user.id);
      }
      return result;
    },
    tables_update_record({ tenant, member, user, arguments: args, approval }) {
      const table = assistantTable(tenant, member.role, args.table, true);
      const values = parseValues(args.values);
      const result = once(tenant, approval, () => {
        const row = rowByNo(table, args.recordNo);
        if (!row || !mayTouch(table, member.role, user?.id, row)) fail(404, '没有这个编号的记录');
        const before = open(row.data), { data, touched } = merge(before, values, byName(table), '', table);
        if (touched.length) {
          updateRow(table, row, data, user.name);
          remember(table, row.id, row.no, 'update', before, open(data), user.name);
          signal(table, row.id, row.no, 'update', before, open(data), 'assistant', user.id);
        }
        return { updated: true, table: table.name, recordNo: row.no, changedFields: touched };
      });
      if (!result.alreadyApplied) changed(tenant);
      return result;
    },
  };

  // Other plugins read tables through the data_tables slot: an industry plugin turns sheets a company imported
  // (or keeps in sync from an Excel folder) into its own structures. Read only; the consumer checks who may see what.
  const SLOT_PAGE = 500;
  function slotTable(tenant, name) {
    const row = typeof name === 'string' && name.trim() ? store.get('tables', { tenant, name_key: nameKey(name) }) : undefined;
    if (!row) fail(404, M.noTable);
    return parse(row);
  }
  const slots = {
    data_tables({ tenant, operation, arguments: args }) {
      ensure();
      if (operation === 'list')
        return {
          tables: allTables(tenant).map((table) => ({
            name: table.name, description: table.description || '', fields: table.fields.map(({ name, type }) => ({ name, type })),
            rows: countRows(table), revision: table.revision, updated: table.updated || table.created, viewAccess: table.view_access,
            synced: table.source ? syncedView(table).file : '',
          })),
        };
      if (operation === 'read') {
        const table = slotTable(tenant, args.table),
          offset = integer(args.offset, 0, 0, LIMITS.rows),
          limit = integer(args.limit, SLOT_PAGE, 1, SLOT_PAGE),
          names = Object.fromEntries(table.fields.map((field) => [field.id, field.name]));
        const page = store.find('rows', { tenant, table_id: table.id }, { orderBy: 'no', limit, offset }).map((row) => {
          const values = {};
          for (const [key, value] of Object.entries(open(row.data))) if (names[key] !== undefined) values[names[key]] = value;
          return { no: row.no, values };
        });
        return { name: table.name, fields: table.fields.map(({ name, type }) => ({ name, type })), total: countRows(table), offset, rows: page, updated: table.updated || table.created, viewAccess: table.view_access };
      }
      fail(400, '数据表不支持这个操作');
    },
  };

  // ---- 9: public forms (no sign-in) ----
  // /hooks/tables/<company>/form?k=<token>: GET the form, POST { k, values, website } to add a record. Only the form's
  // own fields that a member could fill (no formulas, files, links, or fields closed to members). Each record is
  // written as "公开表单" with its history, and flows hear of it as from a form. Limits: 20 a link in 10 minutes,
  // 300 a link a day; a filled "website" box (invisible to people) is treated as a robot and dropped quietly.
  const formHits = new Map();
  function publicForm(tenant, token) {
    if (typeof token !== 'string' || !/^[0-9a-f]{40}$/.test(token)) return null;
    for (const table of allTables(tenant)) {
      const v = jsonList(table.views).find((x) => x.kind === 'form' && x.public === token);
      if (v && !table.source) {
        const closed = forRole(table, 'member'), shown = new Set(closed.fields.map((f) => f.id));
        const fields = table.fields.filter((f) => shown.has(f.id) && !(v.hidden || []).includes(f.id) && !['formula', 'rollup', 'file', 'link'].includes(f.type) && f.lock !== 'read');
        return { table, view: v, fields, required: (v.required || []).filter((id) => fields.some((f) => f.id === id)) };
      }
    }
    return null;
  }
  function formLimit(token) {
    const at = ctx.now ? Date.parse(ctx.now()) : Date.now(), day = new Date(at).toLocaleDateString('sv-SE');
    let hit = formHits.get(token);
    if (!hit || hit.day !== day) hit = { day, today: 0, recent: [] };
    hit.recent = hit.recent.filter((t) => at - t < 600000);
    if (hit.recent.length >= 20 || hit.today >= 300) return false;
    hit.recent.push(at); hit.today++;
    formHits.set(token, hit);
    if (formHits.size > 2000) formHits.clear();
    return true;
  }
  const json = (status, value) => ({ status, type: 'application/json; charset=utf-8', body: JSON.stringify(value) });
  async function formHook({ tenant, method, query, body }) {
    ensure();
    let input = {};
    if (method === 'POST') { try { input = JSON.parse(body.toString('utf8') || '{}'); } catch { return json(400, { error: M.rowObject }); } }
    const form = publicForm(tenant, method === 'POST' ? input.k : query.k);
    if (!form) return json(404, { error: '这个表单不存在或已停止公开' });
    const { table, view: v, fields, required } = form;
    if (method === 'GET') return json(200, { title: v.name, table: table.name, note: v.note || '', required, fields: fields.map(({ id, name, type, options }) => ({ id, name, type, ...(options ? { options } : {}) })) });
    if (input.website) return json(200, { ok: true });
    if (!formLimit(v.public)) return json(429, { error: '提交太频繁，请稍后再试' });
    try {
      const allowed = (key) => fields.find((f) => f.id === key) || fail(400, M.noField);
      const { data } = merge({}, input.values, allowed, '', forRole(table, 'member'));
      const filled = open(data), missing = required.map((id) => fields.find((f) => f.id === id)).filter((f) => filled[f.id] === undefined || filled[f.id] === '' || filled[f.id] === false || (Array.isArray(filled[f.id]) && !filled[f.id].length));
      if (missing.length) fail(400, M.required + missing.map((f) => f.name).join('、'));
      const no = insertRows(table, [data], '公开表单', ''), added = rowView(rowByNo(table, no));
      remember(table, added.id, no, 'create', null, added.values, '公开表单');
      changed(tenant);
      signal(table, added.id, no, 'create', null, added.values, 'form');
      return json(200, { ok: true, no });
    } catch (error) {
      if (!Number.isInteger(error?.status)) throw error;
      return json(error.status, { error: error.message });
    }
  }

  return {
    routes: { tables: route },
    webhooks: { form: formHook },
    tools,
    slots,
    start() {
      clearInterval(timer);
      timer = setInterval(() => { tick().catch((error) => ctx.log('table_sync_failed', String(error?.message || error))); }, ctx.core?.tableSyncIntervalMs || 60000);
      timer.unref?.();
    },
    close() { clearInterval(timer); },
    // Names of customers and suppliers for the privacy shield: the columns the company chose for its business
    // objects, columns called 客户 / 仕入先 …, and the name column of customer or supplier lists.
    partyNames({ tenant, chosen, PARTY_FIELD, PARTY_TABLE, NAME_FIELD }) {
      ensure();
      const out = [];
      for (const table of allTables(tenant)) {
        const text = table.fields.filter((f) => ['text', 'select', 'multi'].includes(f.type)),
          list = PARTY_TABLE.test(table.name.trim()),
          fields = text.filter((f) => PARTY_FIELD.test(f.name.trim()) || (list && NAME_FIELD.test(f.name.trim())) || chosen.some((c) => c.table === table.id && c.field === f.id));
        if (fields.length) for (const row of loadRows(table)) for (const f of fields) out.push(...[row.values[f.id]].flat());
      }
      return out;
    },
    testing: { checkReminders: () => { ensure(); return checkReminders(true); } },
    // Table structures without any records: what an implementer carries from one company to the next.
    exportConfig({ tenant }) {
      ensure();
      // A link points at a table of this company only: elsewhere it becomes a text field. A rollup reads the
      // links of another table, so it is left out (it can be added again there once the link exists).
      return { tables: allTables(tenant).map((table) => ({ name: table.name, description: table.description || '', fields: table.fields.filter((f) => f.type !== 'rollup').map(({ name, type, options, expr }) => ({ name, type: type === 'link' ? 'text' : type, ...(options ? { options } : {}), ...(expr ? { expr } : {}) })) })) };
    },
    // Creates the tables that do not exist here yet, empty and closed: visible to administrators and editors only,
    // not readable by the assistant. Opening them is the company's decision. Existing tables are left alone.
    importConfig({ tenant, data, apply, userId }) {
      ensure();
      const changes = [],
        notes = [];
      let count = store.count('tables', { tenant });
      for (const item of Array.isArray(data?.tables) ? data.tables.slice(0, LIMITS.tables * 2) : []) {
        const label = typeof item?.name === 'string' ? item.name.trim().slice(0, LIMITS.name) : '';
        if (!label) { notes.push('文件里有一张数据表的名称无效，已跳过'); continue; }
        if (store.get('tables', { tenant, name_key: nameKey(label) })) { notes.push('数据表 ' + label + ' 已存在，未改动'); continue; }
        if (count >= LIMITS.tables) { notes.push('数据表数量已达上限，未创建 ' + label); continue; }
        try {
          if (apply) {
            createTable(tenant, '', { name: item.name, description: item.description, fields: item.fields }, { view: 'admin', edit: 'admin', assistant: 'none' });
            ctx.audit(tenant, userId, '导入配置：新建数据表 ' + label);
          } else {
            // Same checks as creating it, without writing.
            cleanName(item.name, M.tableName);
            cleanDescription(item.description);
            const fields = [];
            if (!Array.isArray(item.fields ?? []) || (item.fields ?? []).length > LIMITS.fields) fail(400, M.fieldLimit);
            for (const spec of item.fields ?? []) fields.push(cleanField(spec, fields));
          }
        } catch (error) {
          if (!Number.isInteger(error?.status)) throw error;
          notes.push('数据表 ' + label + ' 的结构无效，已跳过');
          continue;
        }
        count++;
        changes.push('新建数据表 ' + label + '（空表；仅管理员和编辑者可见，助手不能读取，需由企业设置）');
      }
      return { changes, notes };
    },
    purgeTenant({ tenant }) {
      ensure();
      store.transaction(() => {
        for (const name of ['rows', 'tables', 'applied', 'sync_files', 'sync_settings']) store.remove(name, { tenant });
      });
    },
  };
}
