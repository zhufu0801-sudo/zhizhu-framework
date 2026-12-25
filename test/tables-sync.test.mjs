// Data tables from Excel: every sheet of a workbook becomes a table, and a company can keep a folder
// of Excel files synced as read-only tables. Fictional data, temporary folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { MESSAGES } from '../plugins/tables/plugin.mjs';
import { harness } from './helpers/agent.mjs';

const file = (name, content) => ({ name, base64: Buffer.from(content).toString('base64') });
async function workbook(sheets) {
  const book = new ExcelJS.Workbook();
  for (const [name, rows, setup] of sheets) {
    const sheet = book.addWorksheet(name);
    for (const row of rows) sheet.addRow(row);
    setup?.(sheet);
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
async function company(t) {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
  return { h, at: h.base + '/tables' };
}
const rowsOf = async (h, at, id) => (await h.call('owner', at + '/' + id + '/rows')).rows.map((r) => r.values);
const byName = async (h, at, name) => (await h.call('owner', at)).tables.find((x) => x.name === name);

test('从 Excel 新建：每个有数据的工作表一张表；日期、公式、合并单元格按显示的内容', async (t) => {
  const { h, at } = await company(t);
  const buffer = await workbook([
    ['客户', [['客户', '金额', '日期', '合计'], ['虚构甲', 100, new Date(Date.UTC(2026, 11, 1)), { formula: 'B2*2', result: 200 }], ['虚构乙', 50.5, new Date(Date.UTC(2026, 11, 2)), { formula: 'B3*2', result: 101 }]]],
    ['订单', [['单号', '', '备注'], ['A1', 'x', { richText: [{ text: '加' }, { text: '急' }] }], ['A2', '', '合并'], ['A3', '', '']], (sheet) => sheet.mergeCells('C3:C4')],
    ['空的', []],
    ['隐藏', [['a'], ['1']], (sheet) => { sheet.state = 'hidden'; }],
  ]);
  const made = await h.call('owner', at + '/import', 'POST', { name: '销售', file: file('销售.xlsx', buffer) });
  assert.deepEqual(made.tables.map((x) => [x.name, x.rows]), [['销售 - 客户', 2], ['销售 - 订单', 3]]);
  assert.equal(made.imported, 5);
  const customers = await byName(h, at, '销售 - 客户'),
    orders = await byName(h, at, '销售 - 订单');
  assert.deepEqual(customers.fields.map((f) => [f.name, f.type]), [['客户', 'text'], ['金额', 'number'], ['日期', 'date'], ['合计', 'number']]);
  assert.deepEqual(await rowsOf(h, at, customers.id), [{ f1: '虚构甲', f2: 100, f3: '2026-12-01', f4: 200 }, { f1: '虚构乙', f2: 50.5, f3: '2026-12-02', f4: 101 }]);
  assert.deepEqual(orders.fields.map((f) => f.name), ['单号', '列2', '备注']);
  assert.deepEqual(await rowsOf(h, at, orders.id), [{ f1: 'A1', f2: 'x', f3: '加急' }, { f1: 'A2', f3: '合并' }, { f1: 'A3', f3: '合并' }]);
  // All the sheets or none: a name already taken stops the whole import.
  assert.equal((await h.call('owner', at + '/import', 'POST', { name: '销售', file: file('销售.xlsx', buffer) }, 409)).error, MESSAGES.duplicateTable);
  assert.equal((await h.call('owner', at)).tables.length, 2);
  // Appending from the same workbook takes the sheet whose columns fit the table.
  assert.equal((await h.call('owner', at + '/' + customers.id + '/rows/import', 'POST', { file: file('销售.xlsx', buffer) })).imported, 2);
  assert.equal((await rowsOf(h, at, customers.id)).length, 4);
});

test('Excel 文件夹同步：文件变成只读的表，保存后整表更新，移走的文件留下最后的数据', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhizhu-sync-')),
    before = process.env.ZHIZHU_TABLE_SYNC_DIR;
  process.env.ZHIZHU_TABLE_SYNC_DIR = root;
  t.after(() => {
    if (before === undefined) delete process.env.ZHIZHU_TABLE_SYNC_DIR;
    else process.env.ZHIZHU_TABLE_SYNC_DIR = before;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const { h, at } = await company(t);
  const invite = await h.call('owner', h.base + '/invites', 'POST', { role: 'editor' });
  await h.call('editor', '/register', 'POST', { email: 'editor@agent.test', password: 'test-password-123', name: 'editor', invite: invite.token });

  await t.test('只有企业负责人能设置；文件夹名不能带路径', async () => {
    assert.equal((await h.call('owner', at + '/sync')).enabled, false);
    assert.equal((await h.call('editor', at + '/sync', 'PUT', { folder: '虚构公司', enabled: true }, 403)).error, MESSAGES.syncOwner);
    assert.equal((await h.call('owner', at + '/sync/run', 'POST', {}, 409)).error, MESSAGES.syncOff);
    for (const folder of ['../外面', 'a/b', 'a\\b', '..', '', '.隐藏', 'x'.repeat(61)])
      assert.equal((await h.call('owner', at + '/sync', 'PUT', { revision: 0, folder, enabled: true }, 400)).error, MESSAGES.syncFolder, folder);
    assert.equal((await h.call('owner', at + '/sync', 'PUT', { revision: 0, folder: '虚构公司', minutes: 7 }, 400)).error, MESSAGES.syncMinutes);
    const saved = await h.call('owner', at + '/sync', 'PUT', { revision: 0, folder: '虚构公司', minutes: 5, enabled: true });
    assert.deepEqual([saved.enabled, saved.path, fs.existsSync(path.join(root, '虚构公司'))], [true, path.join(root, '虚构公司'), true]);
    assert.equal((await h.call('owner', at + '/sync', 'PUT', { revision: 0, folder: '虚构公司' }, 409)).error, MESSAGES.stale);
  });

  const dir = path.join(root, '虚构公司'),
    stock = path.join(dir, '库存.xlsx');
  const touch = (target, seconds) => fs.utimesSync(target, new Date(Date.now() + seconds * 1000), new Date(Date.now() + seconds * 1000));

  await t.test('同步：每个工作表一张表，只读；临时文件和其他文件不管', async () => {
    fs.writeFileSync(stock, await workbook([
      ['仓库A', [['物料', '数量'], ['虚构钢管', 500], ['虚构座布', 120]]],
      ['仓库B', [['物料', '数量'], ['虚构桌板', 60]]],
    ]));
    fs.writeFileSync(path.join(dir, '~$库存.xlsx'), 'lock');
    fs.writeFileSync(path.join(dir, '说明.txt'), '不是表格');
    const status = await h.call('owner', at + '/sync/run', 'POST', {});
    assert.deepEqual(status.files.map((f) => [f.file, f.sheet, f.table, f.rows, f.error]), [['库存.xlsx', '仓库A', '库存 - 仓库A', 2, ''], ['库存.xlsx', '仓库B', '库存 - 仓库B', 1, '']]);
    const a = await byName(h, at, '库存 - 仓库A');
    assert.deepEqual([a.canEdit, a.synced.file, a.synced.sheet, a.synced.missing], [false, '库存.xlsx', '仓库A', false]);
    assert.deepEqual(await rowsOf(h, at, a.id), [{ f1: '虚构钢管', f2: 500 }, { f1: '虚构座布', f2: 120 }]);
    // Changes belong in Excel: the page, the import and the field editor refuse them.
    assert.equal((await h.call('owner', at + '/' + a.id + '/rows', 'POST', { values: { f1: '手改' } }, 409)).error, MESSAGES.synced);
    assert.equal((await h.call('owner', at + '/' + a.id + '/rows/import', 'POST', { file: file('a.csv', '物料,数量\nx,1\n') }, 409)).error, MESSAGES.synced);
    assert.equal((await h.call('owner', at + '/' + a.id + '/fields', 'POST', { revision: a.revision, name: '备注', type: 'text' }, 409)).error, MESSAGES.synced);
    // The assistant reads it like any other table.
    const read = await h.call('owner', h.base + '/plugins/tables/tools/tables_query', 'POST', { arguments: { table: '库存 - 仓库A', aggregate: 'sum', aggregateField: '数量' } });
    assert.equal(read.result.value, 620);
  });

  await t.test('保存后：整表换成新内容，字段跟着文件；没改的文件不重复导入', async () => {
    fs.writeFileSync(stock, await workbook([['仓库A', [['物料', '数量', '库位'], ['虚构钢管', 450, 'A-1'], ['虚构座布', 80, 'A-2'], ['虚构螺丝', 9000, 'A-3']]]]));
    touch(stock, 10);
    await h.call('owner', at + '/sync/run', 'POST', {});
    const a = await byName(h, at, '库存 - 仓库A');
    assert.deepEqual(a.fields.map((f) => [f.id, f.name]), [['f1', '物料'], ['f2', '数量'], ['f3', '库位']]);
    assert.deepEqual(await rowsOf(h, at, a.id), [{ f1: '虚构钢管', f2: 450, f3: 'A-1' }, { f1: '虚构座布', f2: 80, f3: 'A-2' }, { f1: '虚构螺丝', f2: 9000, f3: 'A-3' }]);
    // The sheet that went away keeps its table and data, marked as missing.
    const b = await byName(h, at, '库存 - 仓库B');
    assert.deepEqual([b.synced.missing, (await rowsOf(h, at, b.id)).length], [true, 1]);
    const audit = async () => (await h.call('owner', h.base + '/audit')).filter((x) => x.action.includes('从 Excel 同步数据表')).length;
    const count = await audit();
    await h.call('owner', at + '/sync/run', 'POST', {});
    assert.equal(await audit(), count, 'an unchanged file is not read again');
  });

  await t.test('坏文件：报出是哪个文件，其他表保持最后一次的好数据', async () => {
    fs.writeFileSync(path.join(dir, '坏.xlsx'), 'not a workbook');
    fs.writeFileSync(stock, 'half saved');
    touch(stock, 20);
    const status = await h.call('owner', at + '/sync/run', 'POST', {});
    assert(status.files.find((f) => f.file === '坏.xlsx').error);
    assert(status.files.find((f) => f.sheet === '仓库A').error);
    assert.match(status.lastError, /坏\.xlsx/);
    assert.equal((await rowsOf(h, at, (await byName(h, at, '库存 - 仓库A')).id)).length, 3);
  });

  await t.test('一个文件夹只给一家企业用', async () => {
    await h.call('other', '/register', 'POST', { email: 'other@agent.test', password: 'test-password-123', name: 'other', company: '另一家虚构公司' });
    const other = '/workspaces/' + (await h.call('other', '/me')).workspaces[0].id;
    await h.call('other', other + '/plugins/tables', 'PUT', { revision: 0, enabled: true });
    assert.equal((await h.call('other', other + '/tables/sync', 'PUT', { revision: 0, folder: '虚构公司', enabled: true }, 409)).error, MESSAGES.syncFolderTaken);
    assert.equal((await h.call('other', other + '/tables/sync', 'PUT', { revision: 0, folder: '另一家', enabled: true })).enabled, true);
  });
});
