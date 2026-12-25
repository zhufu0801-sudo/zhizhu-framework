// The bundled data-tables plugin: tables, fields and records kept inside 知筑,
// read by the assistant through tools and written only after approval.
// Everything here is fictional and runs against a temporary database.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import { install, LIMITS, MESSAGES, OPERATORS, FIELD_TYPES } from '../plugins/tables/plugin.mjs';
import { createStore } from '../modules/plugins/store.mjs';
import { fail, id, now } from '../modules/core/values.mjs';
import { cryptoStore } from '../modules/security/credentials.mjs';
import { fakeModel, harness, isToolUse, toolResults } from './helpers/agent.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIELDS = [
  { name: '物料', type: 'text' },
  { name: '数量', type: 'number' },
  { name: '到货日期', type: 'date' },
  { name: '状态', type: 'select', options: ['正常', '缺货'] },
  { name: '已核对', type: 'checkbox' },
];
async function join(h, who, role) {
  const invite = await h.call('owner', h.base + '/invites', 'POST', { role });
  await h.call(who, '/register', 'POST', { email: who + '@agent.test', password: 'test-password-123', name: who, invite: invite.token });
}
const audits = async (h) => (await h.call('owner', h.base + '/audit')).map((x) => x.name + '|' + x.action);
const file = (name, content, encoding) => ({ name, base64: Buffer.from(content).toString('base64'), ...(encoding ? { encoding } : {}) });
async function enabled(t, options) {
  const h = await harness(t, { grounded: false, ...options });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/tables';
  // Creates the stock table and returns it with a helper that maps field names to ids.
  async function stock(name = '物料台账', rows = []) {
    const table = await h.call('owner', at, 'POST', { name, fields: FIELDS });
    const ids = Object.fromEntries(table.fields.map((f) => [f.name, f.id]));
    const keyed = (values) => Object.fromEntries(Object.entries(values).map(([key, value]) => [ids[key], value]));
    for (const values of rows) await h.call('owner', at + '/' + table.id + '/rows', 'POST', { values: keyed(values) });
    return { table, ids, keyed, at: at + '/' + table.id };
  }
  return { h, at, stock };
}

test('数据表：默认不启用；启用后管理员建表和管理字段，成员按设置查看和修改', async (t) => {
  const h = await harness(t, { grounded: false }),
    at = h.base + '/tables';
  await join(h, 'editor', 'editor');
  await join(h, 'operator', 'implementer');
  const listed = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'tables');
  assert.deepEqual([listed.status, listed.bundled, listed.enabled, listed.version], ['loaded', true, false, '0.10.0']);
  assert.equal((await h.call('owner', at, 'GET', undefined, 409)).error, '插件未启用');
  // Not used by any company yet: the database holds none of its tables.
  const own = () => h.db().prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'plg_tables%' ORDER BY name").all().map((r) => r.name);
  assert.deepEqual(own(), []);
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  assert.deepEqual(await h.call('member', at), { tables: [], canManage: false, limits: LIMITS, types: FIELD_TYPES, operators: OPERATORS });
  assert.deepEqual(own(), ['plg_tables__applied', 'plg_tables__files', 'plg_tables__history', 'plg_tables__reminded', 'plg_tables__rows', 'plg_tables__sync_files', 'plg_tables__sync_settings', 'plg_tables__tables']);
  assert.deepEqual((await h.call('member', h.base + '/plugins/pages')).map((p) => p.href), ['/plugins/tables/index.html']);

  let table, ids, rows;
  await t.test('建表：只有管理员和编辑者；名称、字段类型和选项都要有效', async () => {
    assert.equal((await h.call('member', at, 'POST', { name: '物料台账', fields: FIELDS }, 403)).error, MESSAGES.manage);
    await h.call('operator', at, 'GET', undefined, 403);
    table = await h.call('editor', at, 'POST', { name: ' 物料台账 ', description: '仓库每天更新', fields: FIELDS });
    assert.deepEqual([table.name, table.description, table.rows, table.revision, table.viewAccess, table.editAccess, table.assistant], ['物料台账', '仓库每天更新', 0, 1, 'all', 'admin', 'read']);
    assert.deepEqual(table.fields, [
      { id: 'f1', name: '物料', type: 'text' }, { id: 'f2', name: '数量', type: 'number' }, { id: 'f3', name: '到货日期', type: 'date' },
      { id: 'f4', name: '状态', type: 'select', options: ['正常', '缺货'] }, { id: 'f5', name: '已核对', type: 'checkbox' },
    ]);
    ids = Object.fromEntries(table.fields.map((f) => [f.name, f.id]));
    rows = at + '/' + table.id + '/rows';
    assert.equal((await h.call('owner', at, 'POST', { name: '物料台账' }, 409)).error, MESSAGES.duplicateTable);
    for (const [body, message] of [
      [{ name: '' }, MESSAGES.tableName],
      [{ name: 'x'.repeat(41) }, MESSAGES.tableName],
      [{ name: '表\n名' }, MESSAGES.tableName],
      [{ name: '新表', description: 'x'.repeat(201) }, MESSAGES.description],
      [{ name: '新表', fields: [{ name: '甲', type: 'lookup' }] }, MESSAGES.fieldType],
      [{ name: '新表', fields: [{ name: '甲', type: 'select' }] }, MESSAGES.options],
      [{ name: '新表', fields: [{ name: '甲', type: 'select', options: ['是', '是'] }] }, MESSAGES.options],
      [{ name: '新表', fields: [{ name: '甲', type: 'text', options: ['是'] }] }, MESSAGES.optionsOnlySelect],
      [{ name: '新表', fields: [{ name: '', type: 'text' }] }, MESSAGES.fieldName],
    ])
      assert.equal((await h.call('owner', at, 'POST', body, 400)).error, message, JSON.stringify(body));
    assert.equal((await h.call('owner', at, 'POST', { name: '新表', fields: [{ name: 'Qty', type: 'number' }, { name: 'ｑｔｙ', type: 'text' }] }, 409)).error, MESSAGES.duplicateField);
    assert((await audits(h)).includes('editor|[插件 tables] 新建数据表 物料台账'));
  });

  await t.test('记录：内容按字段类型检查和整理；默认只有管理员和编辑者能改', async () => {
    const seen = (await h.call('member', at)).tables[0];
    assert.deepEqual([seen.name, seen.canEdit, seen.canManage], ['物料台账', false, false]);
    assert.equal((await h.call('member', rows, 'POST', { values: { [ids.物料]: '钢管' } }, 403)).error, MESSAGES.noEdit);
    const added = await h.call('owner', rows, 'POST', { values: { [ids.物料]: ' 钢管 ', [ids.数量]: '1,200.5', [ids.到货日期]: '2026/1/5', [ids.状态]: '正常', [ids.已核对]: '是' } });
    assert.deepEqual([added.no, added.row.values, added.row.updatedBy], [1, { f1: '钢管', f2: 1200.5, f3: '2026-01-05', f4: '正常', f5: true }, 'owner']);
    // Full-width digits and Japanese-style dates are read as what they mean; an unticked box is simply absent.
    const second = await h.call('editor', rows, 'POST', { values: { [ids.物料]: '座布', [ids.数量]: '１２０', [ids.到货日期]: '2026年2月3日', [ids.已核对]: false } });
    assert.deepEqual([second.no, second.row.values], [2, { f1: '座布', f2: 120, f3: '2026-02-03' }]);
    for (const [values, message] of [
      [{ [ids.数量]: '很多' }, '“数量”：' + MESSAGES.vNumber],
      [{ [ids.到货日期]: '2026-02-30' }, '“到货日期”：' + MESSAGES.vDate],
      [{ [ids.状态]: '未知' }, '“状态”：' + MESSAGES.vOption],
      [{ [ids.已核对]: '也许' }, '“已核对”：' + MESSAGES.vBoolean],
      [{ [ids.物料]: 'x'.repeat(2001) }, '“物料”：' + MESSAGES.vTextLong],
      [{ [ids.物料]: { a: 1 } }, '“物料”：' + MESSAGES.vText],
      [{ f99: 'x' }, MESSAGES.noField],
    ])
      assert.equal((await h.call('owner', rows, 'POST', { values }, 400)).error, message);
    assert.equal((await h.call('owner', rows, 'POST', { values: [] }, 400)).error, MESSAGES.rowObject);
    // Changing one cell leaves the others; null or an empty string clears a cell.
    const changed = await h.call('owner', rows + '/' + added.row.id, 'PUT', { values: { [ids.数量]: 900, [ids.到货日期]: null, [ids.状态]: '' } });
    assert.deepEqual(changed.row.values, { f1: '钢管', f2: 900, f5: true });
    await h.call('owner', rows + '/' + id(), 'PUT', { values: {} }, 404);
    assert.equal((await h.call('owner', at + '/' + table.id)).rows, 2);
  });

  await t.test('设置：谁能看、谁能改；改动要基于最新版本', async () => {
    const one = at + '/' + table.id;
    assert.equal((await h.call('member', one, 'PUT', { revision: 1, editAccess: 'all' }, 403)).error, MESSAGES.manage);
    assert.equal((await h.call('owner', one, 'PUT', { revision: 1, editAccess: 'everyone' }, 400)).error, MESSAGES.settings);
    table = await h.call('owner', one, 'PUT', { revision: 1, editAccess: 'all', description: '' });
    assert.deepEqual([table.revision, table.editAccess, table.description], [2, 'all', '']);
    assert.equal((await h.call('owner', one, 'PUT', { revision: 1, name: '旧页面的改名' }, 409)).error, MESSAGES.stale);
    // Members can now add, change and delete records, but still not the structure.
    const mine = await h.call('member', rows, 'POST', { values: { [ids.物料]: '螺丝', [ids.数量]: 2000 } });
    assert.deepEqual([mine.no, mine.row.updatedBy], [3, 'member']);
    await h.call('member', rows + '/' + mine.row.id, 'PUT', { values: { [ids.数量]: 1800 } });
    await h.call('member', rows + '/' + mine.row.id, 'DELETE', {});
    await h.call('member', rows + '/' + mine.row.id, 'DELETE', {}, 404);
    await h.call('member', one + '/fields', 'POST', { revision: 2, name: '备注', type: 'text' }, 403);
    // A deleted record's number is not handed out again.
    assert.equal((await h.call('member', rows, 'POST', { values: { [ids.物料]: '桌板' } })).no, 4);
    // Hidden from members: for them the table does not exist.
    table = await h.call('owner', one, 'PUT', { revision: 2, viewAccess: 'admin' });
    assert.deepEqual((await h.call('member', at)).tables, []);
    for (const route of [one, rows, one + '/export']) assert.equal((await h.call('member', route, 'GET', undefined, 404)).error, MESSAGES.noTable);
    await h.call('member', rows, 'POST', { values: {} }, 404);
    assert.equal((await h.call('editor', at)).tables.length, 1);
    table = await h.call('owner', one, 'PUT', { revision: 3, viewAccess: 'all', name: '物料库存' });
    assert.equal((await h.call('owner', at, 'POST', { name: '物料台账' })).name, '物料台账');
    assert.equal((await h.call('owner', one, 'PUT', { revision: 4, name: '物料台账' }, 409)).error, MESSAGES.duplicateTable);
    const log = await audits(h);
    assert(log.includes('owner|[插件 tables] 修改数据表 物料台账 的设置（谁能看：全体成员；谁能改：全体成员；助手：只能读）'));
    assert(log.includes('owner|[插件 tables] 修改数据表 物料台账 的设置（改名为 物料库存）（谁能看：全体成员；谁能改：全体成员；助手：只能读）'));
    assert(log.some((x) => x.startsWith('member|[插件 tables] 删除数据表 物料台账 的第 3 号记录')));
  });

  await t.test('字段：新增、改名、改选项、调整顺序；删除字段时内容一起删除', async () => {
    const fields = at + '/' + table.id + '/fields';
    table = await h.call('editor', fields, 'POST', { revision: table.revision, name: '备注', type: 'text' });
    assert.deepEqual(table.fields.at(-1), { id: 'f6', name: '备注', type: 'text' });
    assert.equal((await h.call('owner', fields, 'POST', { revision: table.revision, name: '数量', type: 'number' }, 409)).error, MESSAGES.duplicateField);
    assert.equal((await h.call('owner', fields, 'POST', { revision: 1, name: '单位', type: 'text' }, 409)).error, MESSAGES.stale);
    table = await h.call('owner', fields + '/f2', 'PUT', { revision: table.revision, name: '库存数量' });
    table = await h.call('owner', fields + '/f4', 'PUT', { revision: table.revision, options: ['正常', '缺货', '停用'] });
    assert.deepEqual(table.fields[3], { id: 'f4', name: '状态', type: 'select', options: ['正常', '缺货', '停用'] });
    assert.equal((await h.call('owner', fields + '/f1', 'PUT', { revision: table.revision, options: ['甲'] }, 400)).error, MESSAGES.optionsOnlySelect);
    assert.equal((await h.call('owner', fields + '/f1', 'PUT', { revision: table.revision, move: -1 }, 400)).error, MESSAGES.move);
    table = await h.call('owner', fields + '/f6', 'PUT', { revision: table.revision, move: -1 });
    assert.deepEqual(table.fields.map((f) => f.id), ['f1', 'f2', 'f3', 'f4', 'f6', 'f5']);
    await h.call('owner', fields + '/f9', 'DELETE', { revision: table.revision }, 404);
    table = await h.call('owner', fields + '/f2', 'DELETE', { revision: table.revision });
    assert.deepEqual(table.fields.map((f) => f.name), ['物料', '到货日期', '状态', '备注', '已核对']);
    assert.deepEqual((await h.call('owner', rows)).rows.map((r) => r.values), [{ f1: '钢管', f5: true }, { f1: '座布', f3: '2026-02-03' }, { f1: '桌板' }]);
    // The contents of records are encrypted in the database file; names of tables and fields are not.
    const stored = h.db().prepare('SELECT data FROM plg_tables__rows WHERE table_id=?').all(table.id).map((r) => r.data).join('\n');
    assert.equal(/钢管|座布|桌板|2026/.test(stored), false);
    assert.equal(stored.includes('{'), false);
    // A new field never reuses the id of a deleted one, so old contents cannot reappear under it.
    table = await h.call('owner', fields, 'POST', { revision: table.revision, name: '数量', type: 'number' });
    assert.equal(table.fields.at(-1).id, 'f7');
    const log = await audits(h);
    for (const line of ['editor|[插件 tables] 数据表 物料库存 新增字段 备注', 'owner|[插件 tables] 数据表 物料库存 的字段 数量 改名为 库存数量', 'owner|[插件 tables] 数据表 物料库存 删除字段 库存数量']) assert(log.includes(line), line);
  });

  await t.test('上限和删除：字段 30 个、表 50 张；删表要输入表名', async () => {
    const one = at + '/' + table.id;
    for (let i = table.fields.length; i < LIMITS.fields; i++) table = await h.call('owner', one + '/fields', 'POST', { revision: table.revision, name: '字段' + i, type: 'text' });
    assert.equal((await h.call('owner', one + '/fields', 'POST', { revision: table.revision, name: '多出来的', type: 'text' }, 409)).error, MESSAGES.fieldLimit);
    for (let i = (await h.call('owner', at)).tables.length; i < LIMITS.tables; i++) await h.call('owner', at, 'POST', { name: '表' + i });
    assert.equal((await h.call('owner', at, 'POST', { name: '多出来的表' }, 409)).error, MESSAGES.tableLimit);
    assert.equal((await h.call('owner', one, 'DELETE', { confirm: '是' }, 400)).error, MESSAGES.confirm);
    await h.call('member', one, 'DELETE', { confirm: '物料库存' }, 403);
    assert.deepEqual(await h.call('owner', one, 'DELETE', { confirm: '物料库存' }), { deleted: true });
    await h.call('owner', one, 'GET', undefined, 404);
    assert.equal(h.db().prepare('SELECT COUNT(*) AS n FROM plg_tables__rows WHERE table_id=?').get(table.id).n, 0);
    assert((await audits(h)).includes('owner|[插件 tables] 删除数据表 物料库存（3 条记录）'));
  });

  await t.test('停用后可清除本企业的全部数据表', async () => {
    const revision = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'tables').revision;
    await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision, enabled: false });
    await h.call('owner', h.base + '/plugins/tables/data', 'DELETE', { confirm: 'tables' });
    await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: revision + 1, enabled: true });
    assert.deepEqual((await h.call('owner', at)).tables, []);
    assert.equal(h.db().prepare('SELECT COUNT(*) AS n FROM plg_tables__tables').get().n, 0);
  });
});

test('数据表：筛选、排序、搜索和分页', async (t) => {
  const { h, stock } = await enabled(t);
  const { ids, at } = await stock('物料台账', [
    { 物料: '钢管 A', 数量: 500, 到货日期: '2026-01-05', 状态: '正常', 已核对: true },
    { 物料: '座布', 数量: 120, 到货日期: '2026-02-03', 状态: '缺货' },
    { 物料: '桌板', 数量: 60, 状态: '缺货', 已核对: true },
    { 物料: '螺丝', 数量: 2000, 到货日期: '2025-12-20', 状态: '正常' },
    { 物料: '塑料脚垫' },
    { 物料: '钢管 B', 数量: 9, 到货日期: '2026-01-05', 状态: '正常' },
  ]);
  const names = async (query) => {
    const search = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    const page = await h.call('member', at + '/rows?' + search);
    return [page.matched, page.rows.map((r) => r.values[ids.物料]).join('、')];
  };
  const where = (field, op, value) => ({ filters: [{ field: ids[field], op, ...(value === undefined ? {} : { value }) }] });

  assert.deepEqual(await names({}), [6, '钢管 A、座布、桌板、螺丝、塑料脚垫、钢管 B']);
  // Numbers compare as numbers (9 < 60 < 120), dates as dates, and empty cells never match a comparison.
  assert.deepEqual(await names(where('数量', 'gt', '100')), [3, '钢管 A、座布、螺丝']);
  assert.deepEqual(await names(where('数量', 'lte', 60)), [2, '桌板、钢管 B']);
  assert.deepEqual(await names(where('数量', 'ne', '9')), [5, '钢管 A、座布、桌板、螺丝、塑料脚垫']);
  assert.deepEqual(await names(where('到货日期', 'lt', '2026/1/5')), [1, '螺丝']);
  assert.deepEqual(await names(where('到货日期', 'eq', '2026-01-05')), [2, '钢管 A、钢管 B']);
  assert.deepEqual(await names(where('到货日期', 'empty')), [2, '桌板、塑料脚垫']);
  assert.deepEqual(await names(where('状态', 'eq', '缺货')), [2, '座布、桌板']);
  assert.deepEqual(await names(where('状态', 'notempty')), [5, '钢管 A、座布、桌板、螺丝、钢管 B']);
  assert.deepEqual(await names(where('已核对', 'eq', 'true')), [2, '钢管 A、桌板']);
  assert.deepEqual(await names(where('已核对', 'eq', false)), [4, '座布、螺丝、塑料脚垫、钢管 B']);
  // Text matching ignores letter case and full-width forms.
  assert.deepEqual(await names(where('物料', 'contains', '钢管　ａ')), [1, '钢管 A']);
  assert.deepEqual(await names({ filters: [{ field: ids.状态, op: 'eq', value: '正常' }, { field: ids.数量, op: 'lt', value: '1000' }] }), [2, '钢管 A、钢管 B']);
  // Search looks in every field.
  assert.deepEqual(await names({ q: '2026-01' }), [2, '钢管 A、钢管 B']);
  assert.deepEqual(await names({ q: '缺货' }), [2, '座布、桌板']);
  // Sorting: empty cells last in both directions; equal values keep their record order.
  assert.deepEqual(await names({ sort: ids.数量 }), [6, '钢管 B、桌板、座布、钢管 A、螺丝、塑料脚垫']);
  assert.deepEqual(await names({ sort: ids.数量, desc: '1' }), [6, '螺丝、钢管 A、座布、桌板、钢管 B、塑料脚垫']);
  assert.deepEqual(await names({ sort: ids.到货日期, desc: '1' }), [6, '座布、钢管 A、钢管 B、螺丝、桌板、塑料脚垫']);
  assert.deepEqual(await names({ sort: ids.已核对, desc: '1' }), [6, '钢管 A、桌板、座布、螺丝、塑料脚垫、钢管 B']);
  assert.deepEqual(await names({ sort: ids.数量, limit: '2', offset: '2' }), [6, '座布、钢管 A']);
  const page = await h.call('member', at + '/rows?limit=4&offset=4');
  assert.deepEqual([page.total, page.matched, page.offset, page.limit, page.rows.map((r) => r.no)], [6, 6, 4, 4, [5, 6]]);
  for (const [query, message] of [
    [where('数量', 'contains', '5'), MESSAGES.filterOp],
    [where('数量', 'gt', '很多'), MESSAGES.filterNumber],
    [where('到货日期', 'gt', '明天'), MESSAGES.filterDate],
    [where('已核对', 'eq', '也许'), MESSAGES.filterBoolean],
    [{ filters: [{ field: 'f99', op: 'eq', value: '1' }] }, MESSAGES.noField],
    [{ filters: '{' }, MESSAGES.filter],
    [{ filters: Array.from({ length: 6 }, () => ({ field: ids.物料, op: 'empty' })) }, MESSAGES.filterCount],
    [{ sort: 'f99' }, MESSAGES.sort],
    [{ limit: '0' }, MESSAGES.paging],
    [{ limit: '1001' }, MESSAGES.paging],
    [{ q: 'x'.repeat(101) }, MESSAGES.search],
  ]) {
    const search = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    assert.equal((await h.call('member', at + '/rows?' + search, 'GET', undefined, 400)).error, message, JSON.stringify(query));
  }
});

// GBK bytes for a short text, built from the decoder so that the test does not carry a code table.
function gbk(text) {
  const decoder = new TextDecoder('gbk'),
    map = new Map();
  for (let a = 0x81; a <= 0xfe; a++)
    for (let b = 0x40; b <= 0xfe; b++) {
      const ch = decoder.decode(Uint8Array.of(a, b));
      if (ch.length === 1 && !map.has(ch)) map.set(ch, [a, b]);
    }
  return Buffer.from([...text].flatMap((ch) => (ch.charCodeAt(0) < 128 ? [ch.charCodeAt(0)] : map.get(ch))));
}

test('数据表：从 CSV 和 Excel 导入，导出为 CSV', async (t) => {
  const { h, at, stock } = await enabled(t);
  const csv = '﻿物料,数量,到货日期,备注\r\n"钢管, 加厚","1,200",2026/1/5,=1+1\r\n座布,120,,"第一行\n第二行"\r\n桌板,,2026-02-03,\r\n';

  let imported;
  await t.test('从文件新建：首行是字段名，整列都是数字或日期才按数字或日期', async () => {
    assert.equal((await h.call('member', at + '/import', 'POST', { name: '进货记录', file: file('进货.csv', csv) }, 403)).error, MESSAGES.manage);
    imported = await h.call('owner', at + '/import', 'POST', { name: '进货记录', file: file('进货.csv', csv) });
    assert.deepEqual([imported.name, imported.rows, imported.imported, imported.first], ['进货记录', 3, 3, 1]);
    assert.deepEqual(imported.fields.map((f) => [f.name, f.type]), [['物料', 'text'], ['数量', 'number'], ['到货日期', 'date'], ['备注', 'text']]);
    const page = await h.call('owner', at + '/' + imported.id + '/rows');
    assert.deepEqual(page.rows.map((r) => r.values), [
      { f1: '钢管, 加厚', f2: 1200, f3: '2026-01-05', f4: '=1+1' },
      { f1: '座布', f2: 120, f4: '第一行\n第二行' },
      { f1: '桌板', f3: '2026-02-03' },
    ]);
    assert.equal((await h.call('owner', at + '/import', 'POST', { name: '进货记录', file: file('进货.csv', csv) }, 409)).error, MESSAGES.duplicateTable);
    assert((await audits(h)).includes('owner|[插件 tables] 从文件新建数据表 进货记录（3 条记录）'));
  });

  await t.test('其他编码的 CSV 和单工作表的 Excel 文件', async () => {
    const chinese = await h.call('owner', at + '/import', 'POST', { name: 'GBK 表', file: file('旧系统导出.csv', gbk('物料,数量\n钢管,5\n座布,7\n'), 'gbk') });
    assert.deepEqual((await h.call('owner', at + '/' + chinese.id + '/rows')).rows.map((r) => r.values), [{ f1: '钢管', f2: 5 }, { f1: '座布', f2: 7 }]);
    // Read as UTF-8 the same bytes are not valid text: refused instead of imported as garbage.
    await h.call('owner', at + '/import', 'POST', { name: '编码选错', file: file('旧系统导出.csv', gbk('物料,数量\n钢管,5\n')) }, 400);
    const book = new ExcelJS.Workbook(),
      sheet = book.addWorksheet('Sheet1');
    sheet.addRow(['产品', '计划数量', '交期']);
    sheet.addRow(['折叠椅 A1', 80, '2026-12-15']);
    sheet.addRow(['折叠桌 T2', 40, '2026-12-20']);
    const excel = await h.call('owner', at + '/import', 'POST', { name: '生产计划', file: file('计划.xlsx', Buffer.from(await book.xlsx.writeBuffer())) });
    assert.deepEqual(excel.fields.map((f) => [f.name, f.type]), [['产品', 'text'], ['计划数量', 'number'], ['交期', 'date']]);
    assert.deepEqual((await h.call('owner', at + '/' + excel.id + '/rows')).rows.map((r) => r.values), [{ f1: '折叠椅 A1', f2: 80, f3: '2026-12-15' }, { f1: '折叠桌 T2', f2: 40, f3: '2026-12-20' }]);
    for (const [body, status, message] of [
      [{ name: '坏文件', file: file('说明.txt', 'a,b\n1,2\n') }, 400, MESSAGES.file],
      [{ name: '坏文件' }, 400, MESSAGES.file],
      [{ name: '坏文件', file: file('大.csv', 'a,b\n' + '1,2\n'.repeat(1400000)) }, 413, MESSAGES.fileSize],
      [{ name: '坏文件', file: file('宽.csv', Array.from({ length: 31 }, (_, i) => 'c' + i).join(',') + '\n' + Array(31).fill('1').join(',') + '\n') }, 400, MESSAGES.fileColumns],
      [{ name: '', file: file('进货.csv', csv) }, 400, MESSAGES.tableName],
    ])
      assert.equal((await h.call('owner', at + '/import', 'POST', body, status)).error, message);
    assert.deepEqual((await h.call('owner', at)).tables.map((x) => x.name).sort(), ['GBK 表', '生产计划', '进货记录'].sort());
  });

  await t.test('向已有的表追加：按字段名对列；有一格不对就整份不导入', async () => {
    const { table, ids, at: one } = await stock('物料台账');
    await h.call('owner', one, 'PUT', { revision: 1, editAccess: 'all' });
    const good = '数量,物料,状态,已核对,供应商\n500,钢管,正常,是,虚构钢材\n120,座布,缺货,,虚构布业\n';
    assert.deepEqual(await h.call('member', one + '/rows/import', 'POST', { file: file('追加.csv', good) }), { imported: 2, first: 1, skipped: ['供应商'] });
    const bad = '物料,数量,状态\n桌板,60,正常\n螺丝,很多,正常\n';
    assert.equal((await h.call('member', one + '/rows/import', 'POST', { file: file('追加.csv', bad) }, 400)).error, '第 2 条记录“数量”：' + MESSAGES.vNumber);
    assert.equal((await h.call('member', one + '/rows/import', 'POST', { file: file('追加.csv', '物料,状态\n桌板,不明\n') }, 400)).error, '第 1 条记录“状态”：' + MESSAGES.vOption);
    assert.equal((await h.call('member', one + '/rows/import', 'POST', { file: file('追加.csv', '供应商,电话\n虚构钢材,000\n') }, 400)).error, MESSAGES.fileNoMatch);
    assert.deepEqual((await h.call('member', one + '/rows')).rows.map((r) => r.values), [{ [ids.物料]: '钢管', [ids.数量]: 500, [ids.状态]: '正常', [ids.已核对]: true }, { [ids.物料]: '座布', [ids.数量]: 120, [ids.状态]: '缺货' }]);
    await h.call('owner', one, 'PUT', { revision: 2, editAccess: 'admin' });
    assert.equal((await h.call('member', one + '/rows/import', 'POST', { file: file('追加.csv', good) }, 403)).error, MESSAGES.noEdit);
    assert((await audits(h)).includes('member|[插件 tables] 向数据表 ' + table.name + ' 导入 2 条记录'));
  });

  await t.test('导出：带字段名的 CSV；像公式的内容加撇号，再导入时还原', async () => {
    const out = await h.call('member', at + '/' + imported.id + '/export');
    assert.equal(out.filename, '进货记录.csv');
    assert.equal(out.csv, '﻿物料,数量,到货日期,备注\r\n"钢管, 加厚",1200,2026-01-05,\'=1+1\r\n座布,120,,"第一行\n第二行"\r\n桌板,,2026-02-03,\r\n');
    const again = await h.call('owner', at + '/import', 'POST', { name: '进货记录（副本）', file: file('进货记录.csv', out.csv) });
    const original = (await h.call('owner', at + '/' + imported.id + '/rows')).rows.map((r) => r.values),
      copy = (await h.call('owner', at + '/' + again.id + '/rows')).rows.map((r) => r.values);
    assert.deepEqual(copy, original);
    const { ids, at: one } = await stock('勾选表', [{ 物料: '-5 度保存', 已核对: true }, { 物料: '@车间' }]);
    assert.equal((await h.call('owner', one + '/export')).csv, "﻿物料,数量,到货日期,状态,已核对\r\n'-5 度保存,,,,true\r\n'@车间,,,,false\r\n");
    assert.equal(Object.keys(ids).length, 5);
    assert((await audits(h)).includes('member|[插件 tables] 导出数据表 进货记录'));
  });

  await t.test('一张表最多 5000 条记录', async () => {
    const big = await h.call('owner', at + '/import', 'POST', { name: '大表', file: file('大.csv', '编号,数量\n' + Array.from({ length: LIMITS.rows }, (_, i) => 'N' + i + ',' + i).join('\n') + '\n') });
    assert.equal(big.rows, LIMITS.rows);
    const one = at + '/' + big.id;
    assert.equal((await h.call('owner', one + '/rows', 'POST', { values: { f1: '再加一条' } }, 409)).error, MESSAGES.rowLimit);
    assert.equal((await h.call('owner', one + '/rows/import', 'POST', { file: file('追加.csv', '编号,数量\nA,1\nB,2\n') }, 409)).error, MESSAGES.fileRows);
    const page = await h.call('owner', one + '/rows?' + new URLSearchParams({ sort: 'f2', desc: '1', limit: '3', filters: JSON.stringify([{ field: 'f2', op: 'gte', value: '4990' }]) }));
    assert.deepEqual([page.total, page.matched, page.rows.map((r) => r.values.f1)], [5000, 10, ['N4999', 'N4998', 'N4997']]);
  });
});

test('数据表：助手只能读企业开放给它的表；写入要审批，批准后只写一次', async (t) => {
  const model = await fakeModel(t),
    { h, stock } = await enabled(t);
  const tool = (who, name, args, status) => h.call(who, h.base + '/plugins/tables/tools/' + name, 'POST', { arguments: args }, status);
  const { table, ids, at: one } = await stock('物料台账', [
    { 物料: '钢管', 数量: 500, 到货日期: '2026-01-05', 状态: '正常', 已核对: true },
    { 物料: '座布', 数量: 120, 到货日期: '2026-02-03', 状态: '缺货' },
    { 物料: '桌板', 数量: 60, 状态: '缺货' },
    { 物料: '螺丝', 数量: 2000, 到货日期: '2025-12-20', 状态: '正常' },
  ]);
  const hidden = await stock('工资表', [{ 物料: '只给管理员看', 数量: 1 }]),
    closed = await stock('不给助手', [{ 物料: '助手读不到', 数量: 1 }]);
  await h.call('owner', hidden.at, 'PUT', { revision: 1, viewAccess: 'admin' });
  await h.call('owner', closed.at, 'PUT', { revision: 1, assistant: 'none' });

  await t.test('读：看到的只有开放给助手、本人也能看的表', async () => {
    const mine = (await tool('member', 'tables_list', {})).result;
    assert.deepEqual(mine.tables, [{
      name: '物料台账', description: '', records: 4, writable: false,
      fields: [{ name: '物料', type: 'text' }, { name: '数量', type: 'number' }, { name: '到货日期', type: 'date' }, { name: '状态', type: 'select', options: ['正常', '缺货'] }, { name: '已核对', type: 'checkbox' }],
    }]);
    assert.deepEqual((await tool('owner', 'tables_list', {})).result.tables.map((x) => x.name), ['工资表', '物料台账']);
    for (const name of ['工资表', '不给助手', '没有的表']) assert.match((await tool('member', 'tables_query', { table: name }, 404)).error, /没有这张数据表，或助手无权读取/);
    const all = (await tool('member', 'tables_query', { table: ' 物料台账 ' })).result;
    assert.deepEqual([all.table, all.matched, all.returned, all.more], ['物料台账', 4, 4, false]);
    assert.deepEqual(all.records[0], { recordNo: 1, values: { 物料: '钢管', 数量: 500, 到货日期: '2026-01-05', 状态: '正常', 已核对: true } });
    // Empty cells are left out; an unticked checkbox is stated as false.
    assert.deepEqual(all.records[2], { recordNo: 3, values: { 物料: '桌板', 数量: 60, 状态: '缺货', 已核对: false } });
    const short = (await tool('member', 'tables_query', { table: '物料台账', filterField: '状态', filterValue: '缺货', filter2Field: '数量', filter2Op: 'gt', filter2Value: '100' })).result;
    assert.deepEqual([short.matched, short.records.map((r) => r.values.物料)], [1, ['座布']]);
    const top = (await tool('member', 'tables_query', { table: '物料台账', sortField: '数量', sortDescending: true, limit: 2 })).result;
    assert.deepEqual([top.returned, top.more, top.records.map((r) => r.values.物料)], [2, true, ['螺丝', '钢管']]);
    assert.match((await tool('member', 'tables_query', { table: '物料台账', filterField: '单价', filterValue: '1' }, 400)).error, /没有字段“单价”/);
    await tool('member', 'tables_query', { table: '物料台账', filterField: '数量', filterOp: 'between', filterValue: '1' }, 400);
  });

  await t.test('算：计数、求和、平均、最小、最大，可以分组', async () => {
    const ask = async (args) => (await tool('member', 'tables_query', { table: '物料台账', ...args })).result;
    assert.deepEqual(await ask({ aggregate: 'count' }), { table: '物料台账', matched: 4, aggregate: 'count', value: 4 });
    assert.deepEqual(await ask({ aggregate: 'sum', aggregateField: '数量' }), { table: '物料台账', matched: 4, aggregate: 'sum', field: '数量', value: 2680 });
    assert.equal((await ask({ aggregate: 'avg', aggregateField: '数量', filterField: '状态', filterValue: '缺货' })).value, 90);
    assert.equal((await ask({ aggregate: 'min', aggregateField: '到货日期' })).value, '2025-12-20');
    assert.equal((await ask({ aggregate: 'max', aggregateField: '数量' })).value, 2000);
    assert.equal((await ask({ aggregate: 'sum', aggregateField: '数量', filterField: '物料', filterValue: '不存在' })).value, null);
    assert.deepEqual((await ask({ aggregate: 'sum', aggregateField: '数量', groupBy: '状态' })).groups, [{ group: '正常', records: 2, value: 2500 }, { group: '缺货', records: 2, value: 180 }].sort((a, b) => new Intl.Collator(['zh-CN', 'ja', 'en'], { numeric: true }).compare(a.group, b.group)));
    assert.deepEqual((await ask({ aggregate: 'count', groupBy: '已核对' })).groups, [{ group: 'false', records: 3, value: 3 }, { group: 'true', records: 1, value: 1 }]);
    const least = await ask({ aggregate: 'sum', aggregateField: '数量', groupBy: '状态', groupOrder: 'valueAsc', limit: 1 });
    assert.deepEqual(least.groups, [{ group: '缺货', records: 2, value: 180 }]);
    assert.equal(least.groupCount, 2); assert.equal(least.groupsTruncated, true);
    assert.equal((await ask({ aggregate: 'sum', aggregateField: '数量', groupBy: '状态', groupOrder: 'valueDesc' })).groups[0].group, '正常');
    for (const [args, pattern] of [
      [{ aggregate: 'sum' }, /请填写 aggregateField/],
      [{ aggregate: 'sum', aggregateField: '物料' }, /求和与平均只能用于数字字段/],
      [{ aggregate: 'max', aggregateField: '状态' }, /最小和最大只能用于数字或日期字段/],
    ])
      assert.match((await tool('member', 'tables_query', { table: '物料台账', ...args }, 400)).error, pattern);
  });

  let filed;
  await t.test('办：写入先成为申请；表没有开放写入时，批准了也不会写', async () => {
    filed = await tool('member', 'tables_add_record', { table: '物料台账', values: JSON.stringify({ 物料: '塑料脚垫', 数量: 700, 状态: '正常' }) });
    assert.deepEqual([filed.pending, filed.approval.state], [true, 'pending']);
    assert.equal((await h.call('owner', one)).rows, 4);
    const refused = await h.call('owner', h.base + '/approvals/' + filed.approval.id + '/approve', 'POST', {});
    assert.deepEqual([refused.state, refused.error, refused.result], ['failed', '这张表不允许通过助手写入', null]);
    assert.equal((await h.call('owner', one)).rows, 4);
    await h.call('owner', one, 'PUT', { revision: table.revision, assistant: 'write' });
    assert.equal((await tool('member', 'tables_list', {})).result.tables[0].writable, true);
  });

  await t.test('办：批准后写入一次，记录在申请人名下；内容不对如实报失败', async () => {
    const add = await tool('member', 'tables_add_record', { table: '物料台账', values: JSON.stringify({ 物料: '塑料脚垫', 数量: '700', 到货日期: '2026/3/1', 状态: '正常' }) });
    const done = await h.call('owner', h.base + '/approvals/' + add.approval.id + '/approve', 'POST', {});
    assert.deepEqual([done.state, done.result], ['executed', { added: true, table: '物料台账', recordNo: 5 }]);
    await h.call('owner', h.base + '/approvals/' + add.approval.id + '/approve', 'POST', {}, 409);
    const page = await h.call('owner', one + '/rows');
    assert.deepEqual([page.total, page.rows.at(-1).values, page.rows.at(-1).updatedBy], [5, { [ids.物料]: '塑料脚垫', [ids.数量]: 700, [ids.到货日期]: '2026-03-01', [ids.状态]: '正常' }, 'member']);
    const change = await tool('member', 'tables_update_record', { table: '物料台账', recordNo: 2, values: JSON.stringify({ 数量: 80, 状态: '正常', 到货日期: null }) });
    const changed = await h.call('owner', h.base + '/approvals/' + change.approval.id + '/approve', 'POST', {});
    assert.deepEqual([changed.state, changed.result], ['executed', { updated: true, table: '物料台账', recordNo: 2, changedFields: ['数量', '状态', '到货日期'] }]);
    assert.deepEqual((await h.call('owner', one + '/rows')).rows[1].values, { [ids.物料]: '座布', [ids.数量]: 80, [ids.状态]: '正常' });
    for (const [name, args, error] of [
      ['tables_add_record', { table: '物料台账', values: JSON.stringify({ 单价: 3 }) }, '没有字段“单价”。请先用 tables_list 确认字段名'],
      ['tables_add_record', { table: '物料台账', values: JSON.stringify({ 数量: '很多' }) }, '“数量”：' + MESSAGES.vNumber],
      ['tables_add_record', { table: '物料台账', values: '不是 JSON' }, 'values 应为 JSON 对象，键是字段名'],
      ['tables_add_record', { table: '物料台账', values: '{}' }, '没有可写入的内容'],
      ['tables_update_record', { table: '物料台账', recordNo: 99, values: JSON.stringify({ 数量: 1 }) }, '没有这个编号的记录'],
      ['tables_update_record', { table: '工资表', recordNo: 1, values: JSON.stringify({ 数量: 1 }) }, '没有这张数据表，或助手无权读取。请先用 tables_list 确认表名'],
    ]) {
      const request = await tool('member', name, args);
      const outcome = await h.call('owner', h.base + '/approvals/' + request.approval.id + '/approve', 'POST', {});
      assert.deepEqual([outcome.state, outcome.error], ['failed', error]);
    }
    assert.equal((await h.call('owner', one)).rows, 5);
  });

  await t.test('助手：提问时查表作答；提出修改时进入审批，批准后才改', async () => {
    const tools = ['plugin:tables:tables_list', 'plugin:tables:tables_query', 'plugin:tables:tables_update_record'],
      asking = '钢管现在还有多少？',
      changing = '把钢管的数量改成 450。';
    model.reset((request) => {
      const asked = String(request.messages[1]?.content || '');
      if (!isToolUse(request)) return { content: '住宿标准为每晚600元。' };
      const results = toolResults(request);
      if (asked.includes('改成')) return results.length ? { content: '已提交把钢管数量改成 450 的申请，等待审批，尚未执行。' } : { calls: [['tables_update_record', { table: '物料台账', recordNo: 1, values: '{"数量":450}' }]] };
      if (!results.length) return { calls: [['tables_query', { table: '物料台账', filterField: '物料', filterValue: '钢管' }]] };
      return { content: '钢管现在有 ' + results[0].data.records[0].values.数量 + ' 米。' };
    });
    await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
    await h.call('owner', h.as + '/docs', 'POST', { name: '差旅制度', text: '国内出差住宿标准为每晚600元。', category: '人事', access: 'all' });
    await h.call('owner', h.as + '/tests', 'POST', { question: '出差住宿标准是多少？', expected: '600' });
    await h.call('owner', h.as + '/agent/tests', 'POST', { question: asking, expected: '500', mustCall: [tools[1]], mustNotCall: [tools[2]] });
    await h.configure({ enabled: true, tools, maxSteps: 6 });
    await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
    const report = await h.evaluate();
    assert.deepEqual([report.state, report.passed, report.total], ['done', 1, 1]);
    await h.call('owner', h.as + '/publish', 'POST', { note: '数据表验收' });
    const answer = await h.call('member', h.portal + '/agent', 'POST', { question: asking });
    assert.equal(answer.answer, '钢管现在有 500 米。');
    assert.deepEqual(answer.steps.map((s) => [s.tool, s.ok]), [[tools[1], true]]);
    const proposed = await h.call('member', h.portal + '/agent', 'POST', { question: changing });
    assert.match(proposed.answer, /等待审批，尚未执行/);
    assert.equal(proposed.approvals.length, 1);
    assert.equal((await h.call('owner', one + '/rows')).rows[0].values[ids.数量], 500);
    const pending = (await h.call('owner', h.base + '/approvals')).items.find((x) => x.state === 'pending');
    assert.deepEqual([pending.source, pending.requester.name, pending.arguments], ['agent', 'member', { table: '物料台账', recordNo: 1, values: '{"数量":450}' }]);
    const done = await h.call('owner', h.base + '/approvals/' + pending.id + '/approve', 'POST', {});
    assert.deepEqual([done.state, done.result.changedFields], ['executed', ['数量']]);
    assert.equal((await h.call('owner', one + '/rows')).rows[0].values[ids.数量], 450);
    // Tasks can start when a record changes.
    assert.deepEqual((await h.call('owner', h.base + '/tasks')).events.map((e) => e.id), ['plugin:tables:record_changed']);
  });
});

test('数据表：同一条批准只写一次，重复执行返回第一次的结果', (t) => {
  const db = new DatabaseSync(':memory:'),
    keys = fs.mkdtempSync(path.join(os.tmpdir(), 'tables-keys-'));
  t.after(() => fs.rmSync(keys, { recursive: true, force: true }));
  const context = {
    db,
    get: (sql, ...args) => db.prepare(sql).get(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args),
    run: (sql, ...args) => db.prepare(sql).run(...args),
  };
  let signals = 0,
    paced = [],
    busy = false;
  const rate = (key, max) => {
    paced.push([key, max]);
    if (busy) fail(429, '操作过于频繁，请稍后重试');
  };
  const hooks = install({ store: createStore(context, 'tables'), fail, id, now, audit() {}, events: { emit: () => signals++ }, core: { vault: cryptoStore(keys), rate } });
  const owner = { tenant: 'T1', member: { role: 'owner' }, user: { id: 'U1', name: 'owner' } };
  const call = (method, path, body = {}, query = {}) => hooks.routes.tables({ ...owner, method, path, body, query });
  return (async () => {
    const table = await call('POST', [], { name: '库存', fields: [{ name: '物料', type: 'text' }, { name: '数量', type: 'number' }] });
    await call('PUT', [table.id], { revision: 1, assistant: 'write' });
    const approval = { id: 'A1', approvedBy: { id: 'U1', name: 'owner' } },
      input = { ...owner, arguments: { table: '库存', values: '{"物料":"钢管","数量":5}' }, approval };
    assert.deepEqual(hooks.tools.tables_add_record(input), { added: true, table: '库存', recordNo: 1 });
    assert.deepEqual(hooks.tools.tables_add_record(input), { added: true, table: '库存', recordNo: 1, alreadyApplied: true });
    const change = { ...owner, arguments: { table: '库存', recordNo: 1, values: '{"数量":9}' }, approval: { ...approval, id: 'A2' } };
    assert.deepEqual(hooks.tools.tables_update_record(change), { updated: true, table: '库存', recordNo: 1, changedFields: ['数量'] });
    // In between a person corrected the cell by hand; replaying the old approval must not undo that.
    const [row] = (await call('GET', [table.id, 'rows'])).rows;
    await call('PUT', [table.id, 'rows', row.id], { values: { f2: 12 } });
    assert.equal(hooks.tools.tables_update_record(change).alreadyApplied, true);
    assert.deepEqual((await call('GET', [table.id, 'rows'])).rows.map((r) => r.values), [{ f1: '钢管', f2: 12 }]);
    // Another company with the same approval id is a different request, and sees none of this.
    const other = { tenant: 'T2', member: { role: 'owner' }, user: { id: 'U9', name: 'other' } };
    assert.deepEqual((await hooks.routes.tables({ ...other, method: 'GET', path: [], body: {}, query: {} })).tables, []);
    assert.throws(() => hooks.tools.tables_query({ ...other, arguments: { table: '库存' } }), /没有这张数据表/);
    await assert.rejects(hooks.routes.tables({ ...other, method: 'GET', path: [table.id, 'rows'], body: {}, query: {} }), /没有这张数据表/);
    assert(signals >= 3);
    // Reading a file starts a parser process: each person's imports are counted, and refused when there are too many.
    const upload = { name: 'a.csv', base64: Buffer.from('物料,数量\n螺丝,7\n').toString('base64') };
    assert.deepEqual([(await call('POST', [table.id, 'rows', 'import'], { file: upload })).imported, paced], [1, [['tables-file:U1', 30]]]);
    busy = true;
    await assert.rejects(call('POST', ['import'], { name: '太频繁', file: upload }), { status: 429 });
    await assert.rejects(call('POST', [table.id, 'rows', 'import'], { file: upload }), { status: 429 });
    assert.deepEqual((await call('GET', [])).tables.map((x) => [x.name, x.rows]), [['库存', 2]]);
    hooks.purgeTenant({ tenant: 'T1' });
    assert.deepEqual((await call('GET', [])).tables, []);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM plg_tables__applied').get().n, 0);
  })();
});

test('数据表：配置导出只带表结构；导入只新建缺少的表，并且默认不开放', async (t) => {
  const { h, at, stock } = await enabled(t);
  await join(h, 'operator', 'implementer');
  await stock('物料台账', [{ 物料: '钢管', 数量: 500 }]);
  await h.call('owner', at, 'POST', { name: '供应商', description: '虚构名单', fields: [{ name: '名称', type: 'text' }, { name: '等级', type: 'select', options: ['A', 'B'] }] });
  const config = await h.call('operator', h.base + '/maintenance/config');
  const extra = config.plugins.find((p) => p.name === 'tables').extra;
  assert.deepEqual(extra.tables.map((x) => [x.name, x.description, x.fields.length]), [['供应商', '虚构名单', 2], ['物料台账', '', 5]]);
  assert.deepEqual(extra.tables[0].fields, [{ name: '名称', type: 'text' }, { name: '等级', type: 'select', options: ['A', 'B'] }]);
  assert.equal(JSON.stringify(config).includes('钢管'), false);

  // A second company that already has one of the two tables.
  await h.call('owner2', '/register', 'POST', { email: 'owner2@agent.test', password: 'test-password-123', name: 'owner2', company: 'second' });
  const other = '/workspaces/' + (await h.call('owner2', '/me')).workspaces[0].id;
  await h.call('owner2', other + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  await h.call('owner2', other + '/tables', 'POST', { name: '供应商', fields: [{ name: '自己的字段', type: 'text' }] });
  extra.tables.push({ name: '坏表', fields: [{ name: '甲', type: 'lookup' }] }, { name: '' });
  const preview = await h.call('owner2', other + '/maintenance/config/preview', 'POST', { config });
  assert.deepEqual(preview.steps.filter((s) => s.plugin === 'tables'), [{
    type: 'extra', plugin: 'tables',
    changes: ['新建数据表 物料台账（空表；仅管理员和编辑者可见，助手不能读取，需由企业设置）'],
    notes: ['数据表 供应商 已存在，未改动', '数据表 坏表 的结构无效，已跳过', '文件里有一张数据表的名称无效，已跳过'],
  }]);
  assert.equal((await h.call('owner2', other + '/tables')).tables.length, 1);
  await h.call('owner2', other + '/maintenance/config/apply', 'POST', { config, plan: preview.plan });
  const tables = (await h.call('owner2', other + '/tables')).tables;
  assert.deepEqual(tables.map((x) => [x.name, x.rows, x.viewAccess, x.editAccess, x.assistant, x.fields.map((f) => f.name).join('、')]), [
    ['供应商', 0, 'all', 'admin', 'read', '自己的字段'],
    ['物料台账', 0, 'admin', 'admin', 'none', '物料、数量、到货日期、状态、已核对'],
  ]);
  assert((await h.call('owner2', other + '/audit')).some((x) => x.action === '[插件 tables] 导入配置：新建数据表 物料台账'));
  // The first company's tables are untouched.
  assert.deepEqual((await h.call('owner', at)).tables.map((x) => [x.name, x.rows]), [['供应商', 0], ['物料台账', 1]]);
});

test('数据表页面：文件可访问，日文和英文文案覆盖页面会收到的全部提示', async (t) => {
  const { h } = await enabled(t);
  const script = fs.readFileSync(path.join(root, 'plugins', 'tables', 'public', 'index.js'), 'utf8');
  for (const [key, message] of Object.entries(MESSAGES)) assert(script.includes("'" + message + "'"), '页面缺少提示的译文：' + key + ' ' + message);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'plugins', 'tables', 'plugin.json'), 'utf8'));
  assert.deepEqual(manifest.assets.sort(), fs.readdirSync(path.join(root, 'plugins', 'tables', 'public')).sort());
  for (const asset of manifest.assets) assert(fs.statSync(path.join(root, 'plugins', 'tables', 'public', asset)).size > 0);
  assert.deepEqual((await h.call('member', h.base + '/plugins/pages')), [{ plugin: 'tables', href: '/plugins/tables/index.html', title: manifest.pages[0].title }]);
});

test('数据表：从没有这个插件的版本升级上来，默认不启用、不建表，原有插件的状态不变', async (t) => {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.stop();
  // What the previous version left behind: no record of this plugin anywhere.
  const db = new DatabaseSync(path.join(h.dataDir, 'zhizhu.sqlite'));
  db.prepare("DELETE FROM plugin_state WHERE plugin='tables'").run();
  const before = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
  db.close();
  await h.restart([]);
  const plugins = Object.fromEntries((await h.call('owner', h.base + '/plugins')).plugins.map((p) => [p.name, [p.status, p.enabled]]));
  assert.deepEqual(plugins, { chatwork: ['loaded', false], dashboard: ['loaded', false], 'demo-factory': ['loaded', true], dingtalk: ['loaded', false], erp: ['loaded', false], finance: ['loaded', false], freee: ['loaded', false], 'google-chat': ['loaded', false], inventory: ['loaded', false], kintone: ['loaded', false], 'line-works': ['loaded', false], mcp: ['loaded', true], moneyforward: ['loaded', false], slack: ['loaded', false], tables: ['loaded', false], teable: ['loaded', false], teams: ['loaded', false], 'wechat-mp': ['loaded', false], wecom: ['loaded', false] });
  assert.deepEqual(h.db().prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name), before);
  assert.deepEqual({ ...h.db().prepare("SELECT version,schema_version FROM plugin_state WHERE plugin='tables'").get() }, { version: '0.10.0', schema_version: 1 });
  assert.equal((await h.call('owner', h.base + '/factory')).materials.length, 5);
  assert.deepEqual((await h.call('member', h.base + '/plugins/pages')).map((p) => p.plugin), ['demo-factory']);
});

test('多维表格：一次粘贴一片（全部检查后一起写）、多人同时看（改动和光标位置）、按字段分组、画廊和表单视图', async (t) => {
  const { h, stock } = await enabled(t);
  const s = await stock('物料台账', [{ 物料: '钢管', 数量: 1 }, { 物料: '座布', 数量: 2 }]);
  await h.call('owner', s.at, 'PUT', { revision: s.table.revision, editAccess: 'all' });
  const rows = async () => (await h.call('owner', s.at + '/rows')).rows;
  const [r1, r2] = await rows();

  // A block: two rows changed and one added, all checked first.
  const bad = await h.call('owner', s.at + '/rows/batch', 'POST', { updates: [{ id: r1.id, values: s.keyed({ 数量: '10' }) }], creates: [{ values: s.keyed({ 物料: '桌板', 状态: '没有这个选项' }) }] }, 400);
  assert.match(bad.error, /^第 2 条记录“状态”/);
  assert.deepEqual((await rows()).map((r) => r.values[s.ids.数量]), [1, 2]);
  const done = await h.call('member', s.at + '/rows/batch', 'POST', { updates: [{ id: r1.id, values: s.keyed({ 数量: '10', 状态: '缺货' }) }, { id: r2.id, values: s.keyed({ 数量: '2' }) }], creates: [{ values: s.keyed({ 物料: '桌板', 数量: '3', 已核对: true }) }] });
  assert.deepEqual(done, { updated: 1, created: 1, first: 3 });
  assert.deepEqual((await rows()).map((r) => [r.no, r.values[s.ids.物料], r.values[s.ids.数量], r.values[s.ids.状态] ?? '', r.values[s.ids.已核对] ?? false]), [[1, '钢管', 10, '缺货', false], [2, '座布', 2, '', false], [3, '桌板', 3, '', true]]);
  assert.equal((await h.call('owner', s.at + '/rows/' + r1.id + '/history')).history[0].by, 'member');
  await h.call('owner', s.at + '/rows/batch', 'POST', { updates: [], creates: [] }, 400);
  await h.call('owner', s.at + '/rows/batch', 'POST', { updates: [{ id: 'nope', values: {} }] }, 404);

  // Live: the first ask answers at once with the current number; the next waits for a change and gets it.
  const first = await h.call('owner', s.at + '/live');
  assert.deepEqual([first.reload, first.events, first.here], [false, [], []]);
  const waiting = h.call('owner', s.at + '/live?since=' + first.seq + '&here=' + encodeURIComponent(first.herePrint));
  await new Promise((r) => setTimeout(r, 150));
  await h.call('member', s.at + '/rows/' + r2.id, 'PUT', { values: s.keyed({ 数量: 5 }) });
  const got = await waiting;
  assert.deepEqual(got.events.map((e) => [e.kind, e.row, e.by]), [['row', r2.id, 'member']]);
  // Where someone's cursor is reaches the others; a change of the table itself says "schema".
  const next = h.call('owner', s.at + '/live?since=' + got.seq + '&here=' + encodeURIComponent(got.herePrint));
  await new Promise((r) => setTimeout(r, 150));
  await h.call('member', s.at + '/live', 'POST', { row: r1.id, field: s.ids.数量 });
  const moved = await next;
  assert.deepEqual([moved.events, moved.here.map((x) => [x.name, x.row, x.field])], [[], [['member', r1.id, s.ids.数量]]]);
  const fresh = await h.call('owner', s.at);
  const schema = h.call('owner', s.at + '/live?since=' + moved.seq + '&here=' + encodeURIComponent(moved.herePrint));
  await new Promise((r) => setTimeout(r, 150));
  await h.call('owner', s.at + '/views', 'PUT', { views: [{ name: '按状态', kind: 'grid', group: s.ids.状态, filters: [] }] });
  assert.deepEqual((await schema).events.map((e) => e.kind), ['schema']);
  // Left: no longer listed. A page from before a restart (ahead of the numbers) reloads.
  await h.call('member', s.at + '/live', 'POST', { leave: true });
  assert.deepEqual((await h.call('owner', s.at + '/live')).here, []);
  assert.equal((await h.call('owner', s.at + '/live?since=99999')).reload, true);
  void fresh;

  // Views: a grouped table, cards with pictures, a form with required fields.
  const pic = await h.call('owner', s.at.replace(/\/[^/]+$/, '') + '/' + s.table.id + '/fields', 'POST', { revision: (await h.call('owner', s.at)).revision, name: '照片', type: 'file' });
  const photo = pic.fields.find((f) => f.name === '照片').id;
  const views = [
    { name: '按状态', kind: 'grid', group: s.ids.状态, filters: [] },
    { name: '卡片', kind: 'gallery', cover: photo, filters: [] },
    { name: '到货登记', kind: 'form', filters: [], hidden: [s.ids.已核对], required: [s.ids.物料, s.ids.数量, s.ids.已核对], note: '每到一批货填一次' },
  ];
  const saved = (await h.call('owner', s.at + '/views', 'PUT', { views })).views;
  assert.deepEqual(saved.map((v) => [v.kind, v.group || v.cover || (v.required || []).length]), [['grid', s.ids.状态], ['gallery', photo], ['form', 2]]);
  assert.equal(saved[2].note, '每到一批货填一次');
  await h.call('owner', s.at + '/views', 'PUT', { views: [{ name: 'x', kind: 'grid', group: photo, filters: [] }] }, 400);
  await h.call('owner', s.at + '/views', 'PUT', { views: [{ name: 'x', kind: 'gallery', cover: s.ids.物料, filters: [] }] }, 400);
  const form = saved[2].id;
  assert.match((await h.call('member', s.at + '/rows', 'POST', { values: s.keyed({ 物料: '螺丝' }), form }, 400)).error, /^请填写：数量$/);
  await h.call('member', s.at + '/rows', 'POST', { values: s.keyed({ 物料: '螺丝' }), form: 'not-a-form' }, 400);
  assert.equal((await h.call('member', s.at + '/rows', 'POST', { values: s.keyed({ 物料: '螺丝', 数量: 4 }), form })).no, 4);
});

test('多维表格页面：表格模块可以访问，粘贴的文字按电子表格的规则拆开', async (t) => {
  const { h } = await enabled(t);
  const r = await fetch(h.url('/plugins/tables/sheet.js'));
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /javascript/);
  const { parseTSV, toTSV, isBlock } = await import('../plugins/tables/public/sheet.js');
  assert.deepEqual(parseTSV('a\tb\r\n1\t2\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseTSV('"x\ty"\t"有""引号"""\n"两\n行"\t'), [['x\ty', '有"引号"'], ['两\n行', '']]);
  assert.deepEqual(parseTSV('只有一格'), [['只有一格']]);
  assert.equal(toTSV([['a', 'b\tc'], ['d"e', '']]), 'a\t"b\tc"\n"d""e"\t');
  assert.deepEqual(parseTSV(toTSV([['a', 'b\tc'], ['d"e', 'f\ng']])), [['a', 'b\tc'], ['d"e', 'f\ng']]);
  assert.deepEqual([isBlock('一格\n'), isBlock('a\tb'), isBlock('a\nb')], [false, true, true]);
});

test('数据表“成员只看自己添加的记录”：员工看、改、导出、助手查询都只到自己的，管理员和编辑者看全部', async (t) => {
  const { h, stock } = await enabled(t);
  const s = await stock('请假登记', []);
  await h.call('owner', s.at, 'PUT', { revision: s.table.revision, editAccess: 'all', rowAccess: 'own' });
  assert.equal((await h.call('owner', s.at)).rowAccess, 'own');
  await h.call('owner', s.at, 'PUT', { revision: (await h.call('owner', s.at)).revision, rowAccess: 'nobody' }, 400);
  const mine = await h.call('member', s.at + '/rows', 'POST', { values: s.keyed({ 物料: '李四请假', 数量: 1 }) });
  const boss = await h.call('owner', s.at + '/rows', 'POST', { values: s.keyed({ 物料: '老板的记录', 数量: 2 }) });
  await h.call('owner', s.at + '/rows/batch', 'POST', { creates: [{ values: s.keyed({ 物料: '另一条', 数量: 3 }) }] });
  const names = (v) => v.rows.map((r) => r.values[s.ids.物料]);
  assert.deepEqual(names(await h.call('member', s.at + '/rows')), ['李四请假']);
  assert.deepEqual(names(await h.call('owner', s.at + '/rows')), ['李四请假', '老板的记录', '另一条']);
  await h.call('member', s.at + '/rows/' + boss.row.id, 'GET', undefined, 404);
  await h.call('member', s.at + '/rows/' + boss.row.id, 'PUT', { values: s.keyed({ 数量: 9 }) }, 404);
  await h.call('member', s.at + '/rows/' + boss.row.id, 'DELETE', undefined, 404);
  await h.call('member', s.at + '/rows/' + boss.row.id + '/history', 'GET', undefined, 404);
  await h.call('member', s.at + '/rows/batch', 'POST', { updates: [{ id: boss.row.id, values: s.keyed({ 数量: 9 }) }] }, 404);
  await h.call('member', s.at + '/rows/' + mine.row.id, 'PUT', { values: s.keyed({ 数量: 2 }) });
  assert.equal((await h.call('member', s.at + '/export')).csv.trim().split('\n').length, 2);
  assert.equal((await h.call('owner', s.at + '/export')).csv.trim().split('\n').length, 4);
  // Back to "all records": the member sees everything again.
  await h.call('owner', s.at, 'PUT', { revision: (await h.call('owner', s.at)).revision, rowAccess: 'all' });
  assert.equal((await h.call('member', s.at + '/rows')).rows.length, 3);
});

test('新建数据表时就能选谁能录入、成员只看自己的；示例订单表员工可以直接录', async (t) => {
  const { h } = await enabled(t);
  const made = await h.call('owner', h.base + '/tables', 'POST', { name: '报修登记', fields: [{ name: '设备', type: 'text' }], editAccess: 'all', rowAccess: 'own' });
  assert.deepEqual([made.editAccess, made.rowAccess, made.viewAccess], ['all', 'own', 'all']);
  await h.call('owner', h.base + '/tables', 'POST', { name: '错的', fields: [], editAccess: 'everyone' }, 400);
  const plain = await h.call('owner', h.base + '/tables', 'POST', { name: '普通', fields: [] });
  assert.deepEqual([plain.editAccess, plain.rowAccess], ['admin', 'all']);
  await h.call('member', h.base + '/tables/' + made.id + '/rows', 'POST', { values: { [made.fields[0].id]: '折弯机异响' } });
  await h.call('owner', h.base + '/start/sample', 'POST', {});
  const orders = (await h.call('member', h.base + '/tables')).tables.find((x) => x.name.startsWith('订单'));
  assert.deepEqual([orders.editAccess, orders.canEdit], ['all', true]);
});

test('汇总字段：客户表算出每个客户的订单数和金额合计；只在不多给人看的时候算；甘特图视图', async (t) => {
  const { h } = await enabled(t);
  const at = h.base + '/tables';
  const customers = await h.call('owner', at, 'POST', { name: '客户', fields: [{ name: '名称', type: 'text' }], editAccess: 'all' });
  const orders = await h.call('owner', at, 'POST', { name: '订单', fields: [{ name: '单号', type: 'text' }, { name: '客户', type: 'link', table: customers.id }, { name: '金额', type: 'number' }, { name: '开始', type: 'date' }, { name: '交期', type: 'date' }, { name: '状态', type: 'select', options: ['生产中', '已发货'] }] });
  const o = Object.fromEntries(orders.fields.map((f) => [f.name, f.id]));
  const add = async (tbl, values) => (await h.call('owner', at + '/' + tbl + '/rows', 'POST', { values })).row?.id ?? (await h.call('owner', at + '/' + tbl + '/rows')).rows.at(-1).id;
  const sakura = await add(customers.id, { [customers.fields[0].id]: '樱花工业' });
  const nanling = await add(customers.id, { [customers.fields[0].id]: '南岭家具' });
  await add(customers.id, { [customers.fields[0].id]: '没有订单的客户' });
  for (const [no, who, amount] of [['SO-1', sakura, 1200], ['SO-2', sakura, 800.5], ['SO-3', nanling, 300]]) await add(orders.id, { [o.单号]: no, [o.客户]: [who], [o.金额]: amount });

  const rev = async (id) => (await h.call('owner', at)).tables.find((x) => x.id === id).revision;
  const addField = async (spec, status) => h.call('owner', at + '/' + customers.id + '/fields', 'POST', { revision: await rev(customers.id), ...spec }, status);
  // Only once the table exists, only from a table linking here, a number field unless counting.
  await h.call('owner', at, 'POST', { name: '不行', fields: [{ name: '合计', type: 'rollup', table: orders.id, link: o.客户, fn: 'sum', of: o.金额 }] }, 400);
  await addField({ name: '合计', type: 'rollup', table: orders.id, link: o.单号, fn: 'sum', of: o.金额 }, 400);
  await addField({ name: '合计', type: 'rollup', table: orders.id, link: o.客户, fn: 'sum', of: o.单号 }, 400);
  await addField({ name: '订单数', type: 'rollup', table: orders.id, link: o.客户, fn: 'count' });
  const shaped = await addField({ name: '订单金额', type: 'rollup', table: orders.id, link: o.客户, fn: 'sum', of: o.金额 });
  const c = Object.fromEntries(shaped.fields.map((f) => [f.name, f.id]));
  const read = async (who) => Object.fromEntries((await h.call(who, at + '/' + customers.id + '/rows')).rows.map((r) => [r.values[c.名称], [r.values[c.订单数], r.values[c.订单金额]]]));
  // Orders are closed to members (administrators and editors only) while customers are open: members see no figures.
  await h.call('owner', at + '/' + orders.id, 'PUT', { viewAccess: 'admin', revision: await rev(orders.id) });
  // Worked out for nobody then, the owner included (the figures would reach every member who sees customers); the page says why.
  const none = { 樱花工业: [undefined, undefined], 南岭家具: [undefined, undefined], 没有订单的客户: [undefined, undefined] };
  assert.deepEqual([await read('owner'), await read('member')], [none, none]);
  assert.deepEqual((await h.call('owner', at)).tables.find((x) => x.id === customers.id).closedRollups, [c.订单数, c.订单金额]);
  await h.call('owner', at + '/' + orders.id, 'PUT', { viewAccess: 'all', revision: await rev(orders.id) });
  assert.deepEqual(await read('owner'), { 樱花工业: [2, 2000.5], 南岭家具: [1, 300], 没有订单的客户: [0, undefined] });
  assert.deepEqual((await read('member')).樱花工业, [2, 2000.5]);
  assert.deepEqual((await h.call('owner', at)).tables.find((x) => x.id === customers.id).closedRollups, []);
  // Computed: not written, filtered as a number.
  await h.call('owner', at + '/' + customers.id + '/rows', 'POST', { values: { [c.名称]: '新客户', [c.订单金额]: 5 } }, 400);
  const big = (await h.call('owner', at + '/' + customers.id + '/rows?filters=' + encodeURIComponent(JSON.stringify([{ field: c.订单金额, op: 'gt', value: '500' }])))).rows;
  assert.deepEqual(big.map((r) => r.values[c.名称]), ['樱花工业']);

  // Gantt: a start date is required, an end date and a colour field are optional.
  await h.call('owner', at + '/' + orders.id + '/views', 'PUT', { views: [{ name: '排程', kind: 'gantt', filters: [] }] }, 400);
  const views = (await h.call('owner', at + '/' + orders.id + '/views', 'PUT', { views: [{ name: '排程', kind: 'gantt', start: o.开始, end: o.交期, group: o.状态, filters: [] }] })).views;
  assert.deepEqual([views[0].kind, views[0].start, views[0].end, views[0].group], ['gantt', o.开始, o.交期, o.状态]);
  await h.call('owner', at + '/' + orders.id + '/views', 'PUT', { views: [{ name: '排程', kind: 'gantt', start: o.金额, filters: [] }] }, 400);
});
