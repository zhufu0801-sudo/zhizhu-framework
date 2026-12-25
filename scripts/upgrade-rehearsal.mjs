// Upgrade rehearsal: opens a COPY of the newest backup made by backup-data.mjs with this version of
// the code, so that the database upgrade runs on the copy and not on the real data folder.
// The copy is checked (schema version, SQLite integrity, audit ledger, how many records of each
// kind there are before and after) and then deleted. Nothing is listened on and no background work
// runs: the check happens before the program's event loop gets a turn, and the process exits.
// Only counts are reported; no content of the copy is shown.
//   node scripts/upgrade-rehearsal.mjs              (newest backup in <drive>\zhizhu-backups)
//   node scripts/upgrade-rehearsal.mjs --from <dir> (a particular backup folder)
//   add --keep to keep the copy afterwards; --report <file> writes the summary elsewhere
// What this does not cover: work the new version would start in the background after starting
// (re-indexing, queued jobs). It stops before any of that.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const COUNTED = ['tenants', 'users', 'members', 'assistants', 'docs', 'releases', 'audits', 'chats', 'tests'];

// Child: open the copy with the new code, check it, print one JSON line, exit at once.
if (args[0] === '--child') {
  const dataDir = path.resolve(args[1]);
  const file = path.join(dataDir, 'zhizhu.sqlite');
  const count = (db) => Object.fromEntries(COUNTED.map((table) => {
    try { return [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n]; } catch { return [table, null]; }
  }));
  const result = {};
  try {
    const before = new DatabaseSync(file, { readOnly: true });
    try {
      const has = before.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
      result.schemaBefore = has ? before.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v || 0 : 0;
      result.countsBefore = count(before);
    } finally { before.close(); }
    const { createApp } = await import('../modules/application.mjs');
    const { SCHEMA_VERSION } = await import('../modules/storage/sqlite.mjs');
    const app = createApp({ dataDir });
    const db = app.db;
    result.schemaAfter = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v;
    result.schemaExpected = SCHEMA_VERSION;
    result.integrity = db.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]).join('; ');
    result.countsAfter = count(db);
    // Per company: whether its audit ledger is intact. Company names are not passed on.
    const { verifyLedger } = await import('./ledger-verify.mjs');
    const ledger = verifyLedger({ dataDir });
    result.ledger = { ok: ledger.every((x) => x.ok), companies: ledger.length, failed: ledger.filter((x) => !x.ok).length };
    result.ok = true;
  } catch (error) {
    result.ok = false;
    result.error = String(error?.message || error).slice(0, 500);
  }
  fs.writeSync(1, JSON.stringify(result) + '\n');
  process.exit(result.ok ? 0 : 1);
}

const lines = [];
const say = (line = '') => { console.log(line); lines.push(line); };
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const backupsRoot = path.resolve(process.env.ZHIZHU_MANUAL_BACKUP_DIR || path.join(path.parse(root).root, 'zhizhu-backups'));
let copyRoot;

try {
  say('==== upgrade rehearsal ' + new Date().toISOString() + ' · 知筑 ' + version);
  let source = option('--from');
  if (!source) {
    const found = fs.existsSync(backupsRoot)
      ? fs.readdirSync(backupsRoot).filter((name) => /^data-\d{8}-\d{6}$/.test(name)).sort()
      : [];
    if (!found.length) throw new Error('没有找到备份。请先停止服务并运行 backup-data.cmd，备份会放在 ' + backupsRoot);
    source = path.join(backupsRoot, found.at(-1));
  }
  source = path.resolve(source);
  if (!fs.existsSync(path.join(source, 'zhizhu.sqlite'))) throw new Error('这个文件夹里没有数据库文件 zhizhu.sqlite：' + source);
  const real = path.resolve(root, process.env.ZHIZHU_DATA_DIR || 'data');
  if (source === real) throw new Error('不能直接拿正式数据目录演练，请先备份');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  copyRoot = path.join(backupsRoot, 'rehearsal-' + stamp);
  const copy = path.join(copyRoot, 'data');
  fs.cpSync(source, copy, { recursive: true, errorOnExist: true, force: false });
  say('备份：' + source);
  say('副本：' + copy + (args.includes('--keep') ? '（保留）' : '（检查后删除）'));

  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('ZHIZHU_')) delete env[name];
  const child = spawnSync(process.execPath, [path.join(root, 'scripts', 'upgrade-rehearsal.mjs'), '--child', copy], { cwd: root, env, encoding: 'utf8', timeout: 300000, windowsHide: true });
  const line = (child.stdout || '').trim().split('\n').filter((l) => l.startsWith('{')).at(-1);
  if (!line) throw new Error('检查没有返回结果' + (child.error ? '：' + child.error.message : '') + (child.stderr ? '；' + child.stderr.trim().slice(0, 500) : ''));
  const r = JSON.parse(line);
  if (!r.ok) throw new Error('新版本打不开这份数据：' + r.error);
  say('');
  say(`数据库结构：${r.schemaBefore} → ${r.schemaAfter}（本版本应为 ${r.schemaExpected}）`);
  say('SQLite 完整性检查：' + r.integrity);
  say(`账本校验：${r.ledger.ok ? '通过' : '未通过'}（${r.ledger.companies} 家公司${r.ledger.failed ? '，' + r.ledger.failed + ' 家未通过' : ''}）`);
  say('记录数（升级前 → 升级后）：');
  for (const table of COUNTED) say(`  ${table}: ${r.countsBefore[table] ?? '无此表'} → ${r.countsAfter[table] ?? '无此表'}`);
  const lost = COUNTED.filter((t) => r.countsBefore[t] != null && r.countsAfter[t] != null && r.countsAfter[t] < r.countsBefore[t] && t !== 'audits');
  const passed = r.schemaAfter === r.schemaExpected && r.integrity === 'ok' && r.ledger.ok && !lost.length;
  say('');
  say(passed ? '结论：通过。这份数据可以用 ' + version + ' 打开，升级后结构正确、记录没有减少。' : '结论：没有通过，请把这份报告发给 Claude。' + (lost.length ? ' 记录减少：' + lost.join('、') : ''));
  if (!passed) process.exitCode = 1;
} catch (error) {
  say('');
  say('演练没有完成：' + error.message);
  process.exitCode = 1;
} finally {
  if (copyRoot && !args.includes('--keep')) {
    try { fs.rmSync(copyRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); say('副本已删除。'); }
    catch (error) { say('副本没能删除，请手动删除：' + copyRoot + '（' + error.message + '）'); }
  }
  try {
    const report = path.resolve(option('--report') || path.join(root, 'work', 'checks', 'upgrade-rehearsal.txt'));
    fs.mkdirSync(path.dirname(report), { recursive: true });
    fs.writeFileSync(report, lines.join('\r\n') + '\r\n');
  } catch {}
}
