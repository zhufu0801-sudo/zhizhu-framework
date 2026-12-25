// Checks the audit ledger of every company in a data directory while the service is stopped.
//   node scripts/ledger-verify.mjs [--data <dir>]
// Exits with 1 when any record was changed or deleted or is not linked.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDB, queries } from '../modules/storage/sqlite.mjs';
import { acquireInstance } from '../modules/storage/instance.mjs';
import { createLedger } from '../modules/governance/ledger.mjs';

// The caller holds the instance lock (or knows no service is using the directory).
export function verifyLedger({ dataDir }) {
  const db = openDB(dataDir);
  try {
    const { get, all, run } = queries(db),
      // Nothing is linked or changed here: records without a link are reported as they are.
      ledger = createLedger({ db, get, all, run, owner: () => {}, adoptAtStart: false });
    return ledger.tenants().map((tenant) => ({ tenant, name: get('SELECT name FROM tenants WHERE id=?', tenant)?.name || '', ...ledger.verify(tenant) }));
  } finally { db.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--data'),
    dataDir = path.resolve(at > 0 ? process.argv[at + 1] : process.env.ZHIZHU_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data'));
  let release;
  try {
    release = await acquireInstance(dataDir);
    const results = verifyLedger({ dataDir });
    for (const r of results)
      console.log(`${r.ok ? '通过' : '发现问题'}  ${r.name || r.tenant}  记录 ${r.count} 条` + (r.head ? `  检查点 #${r.head.seq} ${r.head.hash}` : '') +
        (r.problemCount ? `  被改动或删除 ${r.problemCount} 处（首处序号 ${r.problems[0].seq}）` : '') + (r.unlinked ? `  未入链 ${r.unlinked} 条` : ''));
    if (!results.length) console.log('没有审计记录。');
    process.exitCode = results.every((r) => r.ok) ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  } finally { await release?.(); }
}
