// Data sync: rules that keep two tables the same, record by record.
//
// A rule names two tables (A and B), the field on each side that tells which records belong together (the key),
// pairs of fields to keep equal, and a direction: A to B, B to A, or both ways.
//
//   tables   知筑's own data tables, and what bundled plugins offer as a source: the company's Teable tables,
//            the ERP's stock (read only), ...  A table's id is "<source>:<its id>"; 知筑's own are bare ids.
//   one way  the side written to mirrors the other: a paired field changed there is put back at the next run.
//   both     each side is compared with what was seen at the last run. Changed on one side: copied to the other.
//            Changed on both, or different the first time the two meet: the side the rule names as leading wins.
//   new      a record whose key the other side does not have is added there (when the direction goes that way).
//   deleted  not carried over unless the rule says so. Without it, a record deleted on one side stays on the
//            other and is not added back (one way: the mirrored side gets it back).
//
// A run reads both tables whole, compares, and writes the differences (at most LIMITS.writes a run; the rest
// follows at the next). Rules run at their interval, and a few seconds after 知筑 hears that one of the two
// tables changed. What a run writes starts neither flows nor other rules: a chain A → B → C needs a rule A → C.
// Values are compared as text; "40" and "40.00" are the same number.

import crypto from 'node:crypto';
import { id, now, fail } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';

export const LIMITS = Object.freeze({ rules: 30, pairs: 30, rows: 5000, writes: 300, name: 80, sample: 20 });
const DIRECTIONS = ['a2b', 'b2a', 'both'];
const FIXED = ['formula', 'link', 'file']; // field types a run cannot fill in

export function installSyncSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS sync_rules(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,definition TEXT NOT NULL,owner TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,state TEXT NOT NULL DEFAULT '{}',due INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL,updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS sync_rules_tenant ON sync_rules(tenant);
    CREATE TABLE IF NOT EXISTS sync_links(rule TEXT NOT NULL,key TEXT NOT NULL,a TEXT NOT NULL,b TEXT NOT NULL,PRIMARY KEY(rule,key));`);
}

// One value as it is compared: trimmed text, a number in one spelling.
export const plain = (value) => {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(plain).filter(Boolean).join('、');
  const text = (typeof value === 'object' ? String(value.title ?? value.name ?? value.label ?? JSON.stringify(value)) : String(value)).trim();
  return /^-?\d+(?:\.\d+)?$/.test(text) && text.length <= 15 ? String(Number(text)) : text;
};
const digest = (values) => crypto.createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 24);

// What a run would do, from the two tables and what was seen last time. Pure: nothing is read or written here.
//   def    { direction, lead, deletes, pairs: [[fieldA, fieldB], ...] }  (pairs[0] is the key pair)
//   rowsA, rowsB  [{ id, values: { fieldId: value } }]
//   links  Map key → { a, b }  (digest of the paired values on each side at the last run, '' when it was absent)
// Returns { actions, links (as they stand if nothing is written), stats }.
// An action: { op: 'update'|'create'|'remove', side, key, id?, values?, link: { a, b } } - link is what to keep once done.
export function plan(def, rowsA, rowsB, links) {
  const stats = { same: 0, toA: 0, toB: 0, addA: 0, addB: 0, removeA: 0, removeB: 0, conflicts: 0, missing: 0, noKey: 0, duplicates: [] };
  const index = (rows, at) => {
    const map = new Map();
    for (const row of rows) {
      const key = plain(row.values[def.pairs[0][at]]);
      if (!key) { stats.noKey += 1; continue; }
      if (map.has(key)) { if (map.get(key)) stats.duplicates.push(key); map.set(key, null); continue; }
      map.set(key, row);
    }
    return map;
  };
  const A = index(rowsA, 0), B = index(rowsB, 1), actions = [], next = new Map();
  const picked = (row, at) => def.pairs.map((pair) => plain(row.values[pair[at]]));
  const toA = def.direction !== 'a2b', toB = def.direction !== 'b2a';
  const filled = (values, at, from) => Object.fromEntries(def.pairs.map((pair, i) => [pair[at], from[i]]).filter(([, v], i) => i === 0 || v !== ''));
  for (const key of new Set([...A.keys(), ...B.keys(), ...links.keys()])) {
    const a = A.get(key), b = B.get(key), base = links.get(key);
    // A key that several records share on one side cannot be matched: it is left alone and reported.
    if (a === null || b === null) { if (base) next.set(key, base); continue; }
    if (a && b) {
      const va = picked(a, 0), vb = picked(b, 1), ha = digest(va), hb = digest(vb);
      if (ha === hb) { stats.same += 1; next.set(key, { a: ha, b: hb }); continue; }
      let from;
      if (def.direction === 'a2b') from = 'a';
      else if (def.direction === 'b2a') from = 'b';
      else {
        const ca = !base || base.a !== ha, cb = !base || base.b !== hb;
        from = ca && !cb ? 'a' : cb && !ca ? 'b' : def.lead;
        if (ca && cb) stats.conflicts += 1;
      }
      const source = from === 'a' ? va : vb, target = from === 'a' ? vb : va, at = from === 'a' ? 1 : 0;
      const values = Object.fromEntries(def.pairs.map((pair, i) => [pair[at], source[i]]).filter((_, i) => i > 0 && source[i] !== target[i]));
      actions.push({ op: 'update', side: from === 'a' ? 'b' : 'a', key, id: (from === 'a' ? b : a).id, values, link: { a: from === 'a' ? ha : hb, b: from === 'a' ? ha : hb } });
      stats[from === 'a' ? 'toB' : 'toA'] += 1;
      if (base) next.set(key, base);
      continue;
    }
    if (!a && !b) continue; // gone from both: the link is forgotten
    const only = a ? 'a' : 'b', row = a || b, values = picked(row, a ? 0 : 1), h = digest(values);
    const wasBoth = !!(base && base.a && base.b), other = only === 'a' ? 'b' : 'a';
    const flows = only === 'a' ? toB : toA;      // may this record be added to the other side
    const mirrors = def.direction === (only === 'a' ? 'a2b' : 'b2a'); // the other side mirrors this one
    if (wasBoth && !mirrors) {
      // It was on both sides and the other side no longer has it: deleted there.
      const follows = def.deletes && (only === 'a' ? toA : toB);
      if (follows) { actions.push({ op: 'remove', side: only, key, id: row.id, link: null }); stats[only === 'a' ? 'removeA' : 'removeB'] += 1; }
      else stats.missing += 1;
      next.set(key, base);
      continue;
    }
    if (flows) {
      actions.push({ op: 'create', side: other, key, values: filled(values, only === 'a' ? 1 : 0, values), link: { a: h, b: h } });
      stats[other === 'a' ? 'addA' : 'addB'] += 1;
      if (base) next.set(key, base);
    } else next.set(key, only === 'a' ? { a: h, b: '' } : { a: '', b: h });
  }
  stats.duplicates = [...new Set(stats.duplicates)].slice(0, 5);
  return { actions, links: next, stats };
}

export function createSync(context, { intervalMs = 15000 } = {}) {
  const { db, get, all, run, audit } = context;
  installSyncSchema(db);
  const sources = new Map();
  const json = (text, fallback) => { try { return text ? JSON.parse(text) : fallback; } catch { return fallback; } };
  const editor = (m) => (['owner', 'editor'].includes(m.role) ? null : fail(403, '只有管理员和编辑者可以管理数据同步'));
  const str = (value, max) => (typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : fail(400, '字段无效'));
  const sourceOf = (tableId) => { const text = String(tableId), at = text.indexOf(':'); return at < 0 ? { source: sources.get('tables'), bare: text } : { source: sources.get(text.slice(0, at)), bare: text.slice(at + 1) }; };
  const reason = (error, fallback) => (Number.isInteger(error?.status) ? String(error.message) : fallback).slice(0, 300);

  // Every table a rule may name, source by source. A source that cannot be reached is listed with its reason.
  async function catalog(t, userId) {
    const tables = [], problems = [];
    for (const [name, source] of sources) {
      try {
        for (const x of (await source.adapter.tables(t, userId)).slice(0, 50)) tables.push({ id: name === 'tables' ? x.id : name + ':' + x.id, name: name === 'tables' ? x.name : source.title + ' · ' + x.name, source: name, readOnly: !!x.readOnly, canRemove: !x.readOnly && typeof source.adapter.remove === 'function', fields: x.fields.slice(0, 200).map((f) => ({ id: String(f.id), name: String(f.name), type: String(f.type || 'text'), fixed: FIXED.includes(f.type) || !!f.fixed })) });
      } catch (error) {
        if (!Number.isInteger(error?.status)) console.error(JSON.stringify({ event: 'sync_source_failed', source: name, error: String(error?.message || error).slice(0, 200) }));
        problems.push({ source: name, title: source.title, error: reason(error, '读不到这个来源的表') });
      }
    }
    return { tables, problems };
  }

  function clean(body, tables) {
    const name = str(body?.name, LIMITS.name);
    const a = tables.find((x) => x.id === body?.a) || fail(400, '请选择表 A'), b = tables.find((x) => x.id === body?.b) || fail(400, '请选择表 B');
    if (a.id === b.id) fail(400, '两边不能是同一张表');
    const direction = DIRECTIONS.includes(body?.direction) ? body.direction : fail(400, '请选择同步方向');
    const lead = body?.lead === 'b' ? 'b' : 'a', deletes = body?.deletes === true;
    const minutes = Number(body?.minutes ?? 10);
    if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440) fail(400, '间隔应为 1–1440 分钟');
    const writes = { a: direction !== 'a2b', b: direction !== 'b2a' };
    if (writes.a && a.readOnly) fail(400, '“' + a.name + '”只能读，不能往里写：请把方向改成从它同步到另一张表');
    if (writes.b && b.readOnly) fail(400, '“' + b.name + '”只能读，不能往里写：请把方向改成从它同步到另一张表');
    const field = (table, fid, what) => table.fields.find((f) => f.id === fid) || fail(400, what + '在“' + table.name + '”里不存在');
    const list = Array.isArray(body?.pairs) ? body.pairs : fail(400, '请选择对应的字段');
    if (!list.length || list.length > LIMITS.pairs) fail(400, '对应的字段须为 1–' + LIMITS.pairs + ' 对（第一对是用来对上记录的关键字段）');
    const seenA = new Set(), seenB = new Set();
    const pairs = list.map((pair, i) => {
      if (!pair?.[0] || !pair?.[1]) fail(400, i ? '有一对字段只选了一边' : '请选择两边用来对上记录的关键字段');
      const fa = field(a, pair?.[0], i ? '字段' : '关键字段'), fb = field(b, pair?.[1], i ? '字段' : '关键字段');
      if (seenA.has(fa.id) || seenB.has(fb.id)) fail(400, '同一个字段只能对应一次：' + (seenA.has(fa.id) ? fa.name : fb.name));
      seenA.add(fa.id); seenB.add(fb.id);
      // The key is written only when a record is added; the others whenever they differ.
      if (writes.a && fa.fixed) fail(400, '“' + a.name + '”的“' + fa.name + '”是算出来的或关联、附件字段，不能被写入');
      if (writes.b && fb.fixed) fail(400, '“' + b.name + '”的“' + fb.name + '”是算出来的或关联、附件字段，不能被写入');
      return [fa.id, fb.id];
    });
    if (deletes && ((writes.a && !a.canRemove) || (writes.b && !b.canRemove))) fail(400, '有一边不支持删除记录，不能勾“删除也同步”');
    return { name, enabled: body?.enabled === true, definition: { a: a.id, b: b.id, direction, lead, deletes, minutes, pairs } };
  }

  const view = (row) => ({ id: row.id, name: row.name, enabled: !!row.enabled, revision: row.revision, ...json(row.definition, {}), state: json(row.state, {}), updated: row.updated });
  const rowsOf = async (t, tableId, userId) => {
    const { source, bare } = sourceOf(tableId);
    if (!source) fail(409, '这张表的来源现在不可用');
    const rows = await source.adapter.rows(t, bare, userId);
    if (rows.length > LIMITS.rows) fail(409, '表超过 ' + LIMITS.rows + ' 条记录，不能同步');
    return rows;
  };
  const linksOf = (ruleId) => new Map(all('SELECT key,a,b FROM sync_links WHERE rule=?', ruleId).map((x) => [x.key, { a: x.a, b: x.b }]));
  // The figures behind the text, so a page in another language can say the same thing.
  const brief = (stats) => Object.fromEntries(['addA', 'addB', 'toA', 'toB', 'removeA', 'removeB', 'same', 'conflicts', 'missing', 'noKey'].map((k) => [k, stats[k] || 0]).concat([['duplicates', (stats.duplicates || []).slice(0, 5)]]));
  const describe = (stats) => {
    const parts = [];
    if (stats.addB || stats.toB || stats.removeB) parts.push('表 B：新增 ' + stats.addB + '，更新 ' + stats.toB + (stats.removeB ? '，删除 ' + stats.removeB : ''));
    if (stats.addA || stats.toA || stats.removeA) parts.push('表 A：新增 ' + stats.addA + '，更新 ' + stats.toA + (stats.removeA ? '，删除 ' + stats.removeA : ''));
    if (!parts.length) parts.push('两边一致，没有要写的');
    parts.push('一致 ' + stats.same + ' 条');
    if (stats.conflicts) parts.push('两边内容冲突 ' + stats.conflicts + ' 条（按领先的一边）');
    if (stats.missing) parts.push('一边已删除、另一边保留 ' + stats.missing + ' 条');
    if (stats.noKey) parts.push('关键字段为空、没有同步 ' + stats.noKey + ' 条');
    if (stats.duplicates.length) parts.push('关键字段重复、没有同步：' + stats.duplicates.join('、'));
    return parts.join('；');
  };

  // A rule that stops working is told to the people who manage it once, when it goes from working to failing
  // (not at every retry). The status page lists rules that are failing for as long as they are.
  function failed(row, state) {
    if (json(row.state, {}).ok === false) return;
    const notify = context.notifications?.notify;
    if (!notify) return;
    const users = [...new Set([row.owner, ...all("SELECT user FROM members WHERE tenant=? AND role IN ('owner','editor')", row.tenant).map((x) => x.user)])];
    try {
      notify(row.tenant, users, { kind: 'alert', link: '/sync', matter: 'sync:' + row.id, body: String(state.error || '').slice(0, 300),
        title: { 'zh-CN': '数据同步出错：' + row.name, ja: 'データ同期でエラー：' + row.name, en: 'Data sync failed: ' + row.name } });
    } catch (error) { console.error(JSON.stringify({ event: 'sync_notice_failed', error: String(error?.message || error).slice(0, 200) })); }
  }
  const running = new Set();
  // One run of a rule. dry: only say what would be done.
  async function execute(row, { dry = false } = {}) {
    const def = json(row.definition, null), t = row.tenant;
    if (!def) fail(409, '规则内容无效');
    if (running.has(row.id)) fail(409, '这条规则正在同步，请稍后再试');
    running.add(row.id);
    try {
      const [rowsA, rowsB] = [await rowsOf(t, def.a, row.owner), await rowsOf(t, def.b, row.owner)];
      const { actions, links, stats } = plan(def, rowsA, rowsB, linksOf(row.id));
      if (dry) return { stats, text: describe(stats), sample: actions.slice(0, LIMITS.sample).map((x) => ({ op: x.op, side: x.side, key: x.key, fields: x.values ? Object.keys(x.values).length : 0 })), more: Math.max(0, actions.length - LIMITS.sample) };
      const by = '数据同步（' + row.name + '）', failures = [];
      let done = 0;
      for (const action of actions.slice(0, LIMITS.writes)) {
        const tableId = action.side === 'a' ? def.a : def.b, { source, bare } = sourceOf(tableId);
        try {
          if (action.op === 'update') await source.adapter.update(t, bare, action.id, action.values, by, row.owner);
          else if (action.op === 'create') await source.adapter.create(t, bare, action.values, by, row.owner);
          else await source.adapter.remove(t, bare, action.id, by, row.owner);
          if (action.link) links.set(action.key, action.link); else links.delete(action.key);
          done += 1;
        } catch (error) {
          if (!Number.isInteger(error?.status)) console.error(JSON.stringify({ event: 'sync_write_failed', rule: row.id, error: String(error?.message || error).slice(0, 300) }));
          failures.push('“' + action.key.slice(0, 40) + '”：' + reason(error, '没有写成'));
          if (failures.length >= 5) break; // something is wrong with the destination: stop, try again next time
        }
      }
      transaction(db, () => {
        run('DELETE FROM sync_links WHERE rule=?', row.id);
        for (const [key, link] of links) run('INSERT INTO sync_links(rule,key,a,b) VALUES(?,?,?,?)', row.id, key, link.a, link.b);
      });
      const left = actions.length - done - failures.length;
      const state = { at: now(), ok: !failures.length, text: describe(stats), stats: brief(stats), written: done, left: Math.max(0, left), error: failures.join('；').slice(0, 600) };
      run('UPDATE sync_rules SET state=?,due=0 WHERE id=?', JSON.stringify(state), row.id);
      if (!state.ok) failed(row, state);
      if (done) audit(t, row.owner, by + '：写了 ' + done + ' 条。' + state.text.slice(0, 300));
      return state;
    } finally { running.delete(row.id); }
  }
  // A run that could not even read the tables: the reason is kept on the rule, and it is tried again at its interval.
  async function attempt(row) {
    try { return await execute(row); } catch (error) {
      if (!Number.isInteger(error?.status)) console.error(JSON.stringify({ event: 'sync_failed', rule: row.id, error: String(error?.message || error).slice(0, 300) }));
      const state = { at: now(), ok: false, text: '', written: 0, left: 0, error: reason(error, '同步没有完成') };
      run('UPDATE sync_rules SET state=?,due=0 WHERE id=?', JSON.stringify(state), row.id);
      failed(row, state);
      return state;
    }
  }
  let ticking = false;
  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      for (const row of all('SELECT * FROM sync_rules WHERE enabled=1')) {
        const def = json(row.definition, {}), last = Date.parse(json(row.state, {}).at || '') || 0;
        if ((row.due && row.due <= Date.now()) || Date.now() - last >= (def.minutes || 10) * 60000) await attempt(row);
      }
    } finally { ticking = false; }
  }
  const timer = setInterval(() => { tick().catch((error) => console.error(JSON.stringify({ event: 'sync_tick_failed', error: String(error?.message || error).slice(0, 300) }))); }, intervalMs);
  timer.unref?.();

  async function routes({ t, m, u, method, p, body: b }) {
    const [, , , , ruleId, section] = p;
    editor(m);
    if (!ruleId) {
      if (method === 'GET') return { rules: all('SELECT * FROM sync_rules WHERE tenant=? ORDER BY created', t).map(view), ...(await catalog(t, u.id)), limits: LIMITS };
      if (method === 'POST') {
        if (get('SELECT COUNT(*) n FROM sync_rules WHERE tenant=?', t).n >= LIMITS.rules) fail(409, '同步规则数量已达上限（' + LIMITS.rules + ' 条）');
        const c = clean(b, (await catalog(t, u.id)).tables), rid = id(), at = now();
        // A new rule waits for someone to look at what it would do: it starts turned off.
        run('INSERT INTO sync_rules(id,tenant,name,enabled,definition,owner,revision,created,updated) VALUES(?,?,?,0,?,?,1,?,?)', rid, t, c.name, JSON.stringify(c.definition), u.id, at, at);
        audit(t, u.id, '新建数据同步规则：' + c.name);
        return view(get('SELECT * FROM sync_rules WHERE id=?', rid));
      }
      fail(405, '不支持的请求方式');
    }
    const row = get('SELECT * FROM sync_rules WHERE id=? AND tenant=?', String(ruleId), t) || fail(404, '同步规则不存在');
    if (!section) {
      if (method === 'GET') return view(row);
      if (method === 'PUT') {
        if (b?.revision !== row.revision) fail(409, '规则已被别人改过，请刷新后再改');
        const old = json(row.definition, {});
        // Only turning it on or off: the rule itself is kept as it is (its tables may be unreachable right now).
        const c = b?.only === 'enabled' ? { name: row.name, enabled: b.enabled === true, definition: old } : clean(b, (await catalog(t, u.id)).tables);
        const d = c.definition, remapped = d.a !== old.a || d.b !== old.b || JSON.stringify(d.pairs) !== JSON.stringify(old.pairs);
        transaction(db, () => {
          run('UPDATE sync_rules SET name=?,enabled=?,definition=?,owner=?,revision=revision+1,due=?,updated=? WHERE id=?', c.name, c.enabled ? 1 : 0, JSON.stringify(d), u.id, c.enabled ? Date.now() : 0, now(), row.id);
          // Other tables or other fields: what was seen before says nothing about them.
          if (remapped) run('DELETE FROM sync_links WHERE rule=?', row.id);
        });
        audit(t, u.id, (c.enabled ? (row.enabled ? '修改' : '启用') : row.enabled ? '停用' : '修改') + '数据同步规则：' + c.name);
        return view(get('SELECT * FROM sync_rules WHERE id=?', row.id));
      }
      if (method === 'DELETE') {
        transaction(db, () => { run('DELETE FROM sync_links WHERE rule=?', row.id); run('DELETE FROM sync_rules WHERE id=?', row.id); });
        audit(t, u.id, '删除数据同步规则：' + row.name);
        return { ok: true };
      }
    }
    if (section === 'preview' && method === 'POST') return execute(row, { dry: true });
    if (section === 'run' && method === 'POST') { await attempt(row); return view(get('SELECT * FROM sync_rules WHERE id=?', row.id)); }
    fail(404, '没有这个接口');
  }

  return {
    routes,
    // A bundled plugin's tables as something rules can name. adapter (every function may be async):
    //   tables(tenant, userId) → [{ id, name, readOnly?, fields: [{ id, name, type }] }]   userId: who is looking
    //   rows(tenant, tableId, userId) → [{ id, values: { fieldId: value } }]   every record, values as shown to people;
    //     userId is the rule's owner, so a source can refuse what that person may not see
    //   update(tenant, tableId, rowId, values, by, userId), create(tenant, tableId, values, by, userId),
    //   remove(tenant, tableId, rowId, by, userId) (optional) - an empty text clears a field.
    // What these write must not be reported back as a change (neither to flows nor to changed() below).
    provideSource(name, title, adapter) {
      if (!/^[a-z](?:-?[a-z0-9]){1,39}$/.test(name) || ['tables', 'rows'].some((k) => typeof adapter?.[k] !== 'function')) throw Error('同步来源无效');
      sources.set(name, { title: String(title).slice(0, 40), adapter });
    },
    // Somebody (not a run) changed a record of this table: rules that name it run in a few seconds.
    changed(tenant, tableId) {
      for (const row of all('SELECT id,definition FROM sync_rules WHERE tenant=? AND enabled=1', String(tenant))) {
        const def = json(row.definition, {});
        if (def.a === tableId || def.b === tableId) run('UPDATE sync_rules SET due=? WHERE id=? AND due=0', Date.now() + 3000, row.id);
      }
    },
    tick,
    // Enabled rules whose last run failed (for the status page).
    failing: (tenant) => all('SELECT state FROM sync_rules WHERE tenant=? AND enabled=1', String(tenant)).filter((x) => json(x.state, {}).ok === false).length,
    close() { clearInterval(timer); },
  };
}
