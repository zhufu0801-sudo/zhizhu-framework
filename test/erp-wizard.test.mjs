// The ERP connection wizard, database way: queries are built only from names the account can see, quoted for each
// kind of database; the routes check what they are given and save nothing. Fictional names only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDatabaseQueries, checkQuery } from '../plugins/erp/adapters.mjs';
import { harness } from './helpers/agent.mjs';

const TABLES = [
  { schema: 'dbo', table: 't_stock', columns: [{ name: 'item_cd', type: 'varchar' }, { name: 'wh_cd', type: 'varchar' }, { name: 'qty', type: 'decimal' }, { name: 'upd_dt', type: 'datetime2' }, { name: 'memo', type: 'varchar' }] },
  { schema: 'dbo', table: 'm_item', columns: [{ name: 'item_cd', type: 'varchar' }, { name: 'item_nm', type: 'nvarchar' }, { name: 'unit_cd', type: 'nvarchar' }, { name: 'safety_qty', type: 'decimal' }] },
  { schema: 'dbo', table: 'odd]name', columns: [{ name: 'x"y`z', type: 'varchar' }, { name: 'q', type: 'int' }] },
];

test('ERP 向导：按选择生成查询，三种数据库各自加引号，只接受看得到的表和列', () => {
  const choice = { stock: { schema: 'dbo', table: 't_stock' }, columns: { code: 'item_cd', warehouse: 'wh_cd', qty: 'qty', updated: 'upd_dt' }, names: { schema: 'dbo', table: 'm_item', key: 'item_cd', name: 'item_nm', unit: 'unit_cd' } };
  const ms = buildDatabaseQueries('sqlserver', TABLES, choice);
  assert.equal(ms.itemsQuery, 'SELECT s.[item_cd] AS code, n.[item_nm] AS name, n.[unit_cd] AS unit, s.[wh_cd] AS warehouse, s.[qty] AS qty, s.[upd_dt] AS updated FROM [dbo].[t_stock] s LEFT JOIN [dbo].[m_item] n ON n.[item_cd] = s.[item_cd] WHERE s.[upd_dt] > :since ORDER BY s.[upd_dt]');
  assert.equal(ms.stockQuery, 'SELECT s.[qty] AS qty FROM [dbo].[t_stock] s WHERE s.[item_cd] = :code AND s.[wh_cd] = :warehouse');
  assert.equal(ms.incremental, true);
  const pg = buildDatabaseQueries('postgres', TABLES, choice);
  assert.match(pg.itemsQuery, /^SELECT s\."item_cd" AS code, n\."item_nm" AS name/);
  assert.match(pg.itemsQuery, /FROM "dbo"\."t_stock" s LEFT JOIN "dbo"\."m_item" n/);
  const my = buildDatabaseQueries('mysql', TABLES, choice);
  assert.match(my.itemsQuery, /FROM `t_stock` s LEFT JOIN `m_item` n ON n\.`item_cd` = s\.`item_cd`/);

  // No date column: every read takes the whole table, and it says so.
  const whole = buildDatabaseQueries('postgres', TABLES, { stock: { schema: 'dbo', table: 't_stock' }, columns: { code: 'item_cd', qty: 'qty', updated: 'memo' } });
  assert.equal(whole.incremental, false);
  assert(!whole.itemsQuery.includes(':since'));

  // Odd names are quoted, never pasted as they are.
  const odd = buildDatabaseQueries('sqlserver', TABLES, { stock: { schema: 'dbo', table: 'odd]name' }, columns: { code: 'x"y`z', qty: 'q' } });
  assert.match(odd.itemsQuery, /FROM \[dbo\]\.\[odd\]\]name\] s/);
  assert.equal(checkQuery(odd.itemsQuery), odd.itemsQuery);
  assert.match(buildDatabaseQueries('postgres', TABLES, { stock: { schema: 'dbo', table: 'odd]name' }, columns: { code: 'x"y`z', qty: 'q' } }).itemsQuery, /s\."x""y`z" AS code/);
  assert.match(buildDatabaseQueries('mysql', TABLES, { stock: { schema: 'dbo', table: 'odd]name' }, columns: { code: 'x"y`z', qty: 'q' } }).itemsQuery, /s\.`x"y``z` AS code/);

  // Anything not in the list is refused.
  assert.throws(() => buildDatabaseQueries('postgres', TABLES, { stock: { schema: 'dbo', table: 'secrets' }, columns: { code: 'item_cd', qty: 'qty' } }), /请选择一张表/);
  assert.throws(() => buildDatabaseQueries('postgres', TABLES, { stock: { schema: 'dbo', table: 't_stock' }, columns: { code: 'item_cd; DROP TABLE t_stock', qty: 'qty' } }), /不在这张表里/);
  // Safety stock from the item table: read with the stock, as "safety".
  const withSafety = buildDatabaseQueries('sqlserver', TABLES, { ...choice, names: { ...choice.names, safety: 'safety_qty' } });
  assert.match(withSafety.itemsQuery, /s\.\[qty\] AS qty, n\.\[safety_qty\] AS safety, s\.\[upd_dt\] AS updated/);
  assert.throws(() => buildDatabaseQueries('postgres', TABLES, { stock: { schema: 'dbo', table: 't_stock' }, columns: { code: 'item_cd' } }), /库存数量/);
});

test('ERP 向导接口：只有企业负责人能用，参数不全时说清楚，连不上时如实报告，不保存任何东西', async (t) => {
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/plugins/erp', 'PUT', { revision: 0, enabled: true });
  const wz = h.base + '/erp/wizard';
  await h.call('member', wz + '/schema', 'POST', { config: { database: 'postgres', host: '127.0.0.1' }, secret: { username: 'r' } }, 403);
  assert.equal((await h.call('owner', wz + '/schema', 'POST', { config: { database: 'oracle', host: 'x' } }, 400)).error, '数据库类型无效');
  assert.equal((await h.call('owner', wz + '/schema', 'POST', { config: { database: 'postgres', host: '' } }, 400)).error, '要填写数据库地址');
  assert.equal((await h.call('owner', wz + '/schema', 'POST', { config: { database: 'postgres', host: '127.0.0.1', port: 99999 }, secret: { username: 'r' } }, 400)).error, '端口无效');
  assert.equal((await h.call('owner', wz + '/schema', 'POST', { config: { database: 'postgres', host: '127.0.0.1' } }, 400)).error, '要填写只读账号');
  // Port 9 has nothing listening: a plain “cannot reach” rather than a crash.
  const refused = await h.call('owner', wz + '/schema', 'POST', { config: { database: 'postgres', host: '127.0.0.1', port: 9, name: 'zz' }, secret: { username: 'r', password: 'x' } }, 502);
  assert.match(refused.error, /连不上数据库/);
  assert.equal((await h.call('owner', h.base + '/erp')).connections.length, 0);
});
