// Scoped storage for plugins. A plugin never receives the database handle or
// writes SQL: it declares tables and uses equality-based row operations, and
// every table lives under its own prefix in the main SQLite file, so plugin
// data is covered by the existing encrypted backup without extra steps.
import { transaction } from '../storage/sqlite.mjs';

const IDENT = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const TYPES = new Set(['TEXT', 'INTEGER', 'REAL']);
const MAX_LIMIT = 1000;

export const tablePrefix = (pluginName) => 'plg_' + pluginName.replaceAll('-', '_') + '__';
// Names are validated first, then always quoted, so SQL keywords such as "order" are usable as column names.
const q = (name) => '"' + name + '"';

function ident(value, what) {
  if (typeof value !== 'string' || value.length > 30 || !IDENT.test(value)) throw Error('插件存储：' + what + ' 名称无效');
  return value;
}
function bind(value) {
  if (value === null || typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  throw Error('插件存储：仅支持字符串、数字、布尔值和 null');
}

export function createStore({ db, get, all, run }, pluginName) {
  const prefix = tablePrefix(pluginName);
  const defined = new Map();
  function table(name) {
    const entry = defined.get(name);
    if (!entry) throw Error('插件存储：表未定义 ' + name);
    return entry;
  }
  function column(entry, name) {
    if (!entry.columns.has(name)) throw Error('插件存储：列未定义 ' + name);
    return name;
  }
  function condition(entry, where) {
    if (!where || typeof where !== 'object' || Array.isArray(where)) throw Error('插件存储：条件应为对象');
    const clauses = [],
      values = [];
    for (const [name, value] of Object.entries(where)) {
      column(entry, name);
      if (value === null) clauses.push(q(name) + ' IS NULL');
      else {
        clauses.push(q(name) + '=?');
        values.push(bind(value));
      }
    }
    return { sql: clauses.length ? ' WHERE ' + clauses.join(' AND ') : '', values, empty: !clauses.length };
  }
  function assignments(entry, row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('插件存储：数据行应为对象');
    const names = Object.keys(row);
    if (!names.length) throw Error('插件存储：数据行为空');
    for (const name of names) column(entry, name);
    return { names, values: names.map((name) => bind(row[name])) };
  }

  const api = {
    define(name, columns, options = {}) {
      ident(name, '表');
      if (!columns || typeof columns !== 'object' || Array.isArray(columns)) throw Error('插件存储：列定义应为对象');
      const entries = Object.entries(columns);
      if (!entries.length || entries.length > 40) throw Error('插件存储：每张表须有 1–40 列');
      for (const [col, type] of entries) {
        ident(col, '列');
        if (!TYPES.has(type)) throw Error('插件存储：列类型须为 TEXT / INTEGER / REAL');
      }
      const map = new Map(entries);
      const primaryKey = [...(options.primaryKey || [])],
        notNull = new Set(options.notNull || []);
      for (const col of [...primaryKey, ...notNull]) if (!map.has(col)) throw Error('插件存储：主键或非空列未定义 ' + col);
      const real = q(prefix + name);
      const existing = all('PRAGMA table_info(' + real + ')');
      if (!existing.length) {
        db.exec(
          'CREATE TABLE ' + real + '(' +
            entries.map(([col, type]) => q(col) + ' ' + type + (notNull.has(col) || primaryKey.includes(col) ? ' NOT NULL' : '')).join(',') +
            (primaryKey.length ? ',PRIMARY KEY(' + primaryKey.map(q).join(',') + ')' : '') +
            ')',
        );
      } else {
        const present = new Set(existing.map((c) => c.name));
        for (const [col, type] of entries) {
          if (present.has(col)) continue;
          if (notNull.has(col) || primaryKey.includes(col)) throw Error('插件存储：已有表不能新增非空或主键列 ' + col);
          db.exec('ALTER TABLE ' + real + ' ADD COLUMN ' + q(col) + ' ' + type);
        }
      }
      for (const index of options.indexes || []) {
        if (!Array.isArray(index) || !index.length) throw Error('插件存储：索引应为列名数组');
        for (const col of index) if (!map.has(col)) throw Error('插件存储：索引列未定义 ' + col);
        db.exec('CREATE INDEX IF NOT EXISTS ' + q(prefix + name + '__' + index.join('_')) + ' ON ' + real + '(' + index.map(q).join(',') + ')');
      }
      defined.set(name, { real, columns: map, primaryKey });
    },
    insert(name, row) {
      const entry = table(name),
        { names, values } = assignments(entry, row);
      run('INSERT INTO ' + entry.real + '(' + names.map(q).join(',') + ') VALUES(' + names.map(() => '?').join(',') + ')', ...values);
    },
    upsert(name, row) {
      const entry = table(name),
        { names, values } = assignments(entry, row);
      if (!entry.primaryKey.length) throw Error('插件存储：upsert 需要主键');
      run('INSERT OR REPLACE INTO ' + entry.real + '(' + names.map(q).join(',') + ') VALUES(' + names.map(() => '?').join(',') + ')', ...values);
    },
    get(name, where = {}) {
      const entry = table(name),
        c = condition(entry, where);
      const row = get('SELECT * FROM ' + entry.real + c.sql + ' LIMIT 1', ...c.values);
      return row ? { ...row } : undefined;
    },
    find(name, where = {}, options = {}) {
      const entry = table(name),
        c = condition(entry, where);
      const order = options.orderBy === undefined ? [] : [].concat(options.orderBy).map((col) => column(entry, col));
      const limit = options.limit ?? 200,
        offset = options.offset ?? 0;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw Error('插件存储：limit 须在 1–' + MAX_LIMIT);
      if (!Number.isSafeInteger(offset) || offset < 0) throw Error('插件存储：offset 无效');
      return all(
        'SELECT * FROM ' + entry.real + c.sql +
          (order.length ? ' ORDER BY ' + order.map((col) => q(col) + (options.desc ? ' DESC' : '')).join(',') : '') +
          ' LIMIT ? OFFSET ?',
        ...c.values, limit, offset,
      ).map((row) => ({ ...row }));
    },
    count(name, where = {}) {
      const entry = table(name),
        c = condition(entry, where);
      return get('SELECT COUNT(*) AS n FROM ' + entry.real + c.sql, ...c.values).n;
    },
    update(name, set, where) {
      const entry = table(name),
        { names, values } = assignments(entry, set),
        c = condition(entry, where);
      if (c.empty) throw Error('插件存储：update 需要条件');
      return Number(run('UPDATE ' + entry.real + ' SET ' + names.map((n) => q(n) + '=?').join(',') + c.sql, ...values, ...c.values).changes);
    },
    remove(name, where) {
      const entry = table(name),
        c = condition(entry, where);
      if (c.empty) throw Error('插件存储：remove 需要条件');
      return Number(run('DELETE FROM ' + entry.real + c.sql, ...c.values).changes);
    },
    transaction(work) {
      if (typeof work !== 'function') throw Error('插件存储：transaction 需要函数');
      return transaction(db, work);
    },
  };
  return Object.freeze(api);
}

// Operator-only helpers; never handed to plugin code.
export function pluginTables(all, pluginName) {
  const prefix = tablePrefix(pluginName);
  return all("SELECT name FROM sqlite_master WHERE type='table' AND substr(name,1,?)=? ORDER BY name", prefix.length, prefix).map((r) => r.name);
}
export function dropPluginTables(db, all, pluginName) {
  const names = pluginTables(all, pluginName);
  for (const name of names) db.exec('DROP TABLE ' + q(name.replaceAll('"', '""')));
  return names;
}
