// Tamper-evident audit ledger.
//
// Every audit record of a company is linked to the one before it: its check value
// is a SHA-256 over the previous check value and its own content. Changing or
// deleting a record afterwards breaks the chain from that point and is found by verify().
//
// What this does not do: someone who can write to the database can recompute the
// whole chain. That is why the newest check value ("checkpoint") is shown to the
// administrator, to be kept somewhere outside this system; verify() can then
// confirm that a saved checkpoint is still part of the chain.
import { id, now, hash, fail } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';

export function installLedgerSchema(db) {
  // origin: 0 written by the running service, 1 found unlinked at a later start, 2 taken over when the ledger was introduced.
  db.exec('CREATE TABLE IF NOT EXISTS audit_chain(audit TEXT PRIMARY KEY,tenant TEXT NOT NULL,seq INTEGER NOT NULL,prev TEXT NOT NULL,hash TEXT NOT NULL,origin INTEGER NOT NULL DEFAULT 0,UNIQUE(tenant,seq))');
}
export const checkValue = (prev, record, seq) => hash(JSON.stringify([prev, record.tenant, seq, record.id, record.user, record.action, record.created]));

export function createLedger({ db, get, all, run, owner, adoptAtStart = true }) {
  installLedgerSchema(db);
  const head = (t) => get('SELECT seq,hash FROM audit_chain WHERE tenant=? ORDER BY seq DESC LIMIT 1', t) || { seq: 0, hash: '' };
  function link(record, origin = 0) {
    const last = head(record.tenant),
      seq = last.seq + 1;
    run('INSERT INTO audit_chain VALUES(?,?,?,?,?,?)', record.id, record.tenant, seq, last.hash, checkValue(last.hash, record, seq), origin);
  }
  // The only way the service writes an audit record. Both statements run back to back on the
  // one connection; it may be called inside a transaction or outside of one.
  function record(t, u, action) {
    const entry = { id: id(), tenant: t, user: u, action, created: now() };
    run('INSERT INTO audits VALUES(?,?,?,?,?)', entry.id, entry.tenant, entry.user, entry.action, entry.created);
    link(entry);
  }
  // Records without a link exist after the upgrade that introduced the ledger, after a crash
  // between the two statements, or when something wrote to the table directly (the owner-recovery
  // script does). They are linked in their stored order and marked, so they stay recognisable.
  function adopt() {
    const unlinked = all('SELECT a.* FROM audits a LEFT JOIN audit_chain c ON c.audit=a.id WHERE c.audit IS NULL ORDER BY a.rowid');
    if (!unlinked.length) return 0;
    const origin = get('SELECT 1 FROM audit_chain LIMIT 1') ? 1 : 2;
    transaction(db, () => { for (const entry of unlinked) link(entry, origin); });
    return unlinked.length;
  }
  if (adoptAtStart) adopt();

  function verify(t, checkpoint) {
    const rows = all('SELECT c.seq,c.prev,c.hash,c.origin,a.id,a.tenant,a.user,a.action,a.created FROM audit_chain c LEFT JOIN audits a ON a.id=c.audit WHERE c.tenant=? ORDER BY c.seq', t),
      problems = [];
    let prev = '',
      expected = 1,
      saved;
    for (const row of rows) {
      const gap = row.seq !== expected;
      if (gap) problems.push({ seq: expected, kind: 'missing' });
      if (row.id === null) problems.push({ seq: row.seq, kind: 'deleted' });
      // After a gap the record before this one is gone, so only its own content can be checked.
      else if ((!gap && row.prev !== prev) || row.hash !== checkValue(row.prev, row, row.seq)) problems.push({ seq: row.seq, kind: 'changed' });
      if (checkpoint && row.seq === checkpoint.seq) saved = row.hash;
      prev = row.hash;
      expected = row.seq + 1;
    }
    const unlinked = get('SELECT COUNT(*) n FROM audits a LEFT JOIN audit_chain c ON c.audit=a.id WHERE a.tenant=? AND c.audit IS NULL', t).n,
      matches = checkpoint ? saved === checkpoint.hash : undefined;
    return {
      ok: !problems.length && !unlinked && matches !== false,
      count: rows.length,
      head: rows.length ? { seq: rows.at(-1).seq, hash: rows.at(-1).hash } : null,
      problems: problems.slice(0, 20),
      problemCount: problems.length,
      unlinked,
      takenOver: rows.filter((row) => row.origin === 2).length,
      linkedLater: rows.filter((row) => row.origin === 1).length,
      ...(checkpoint ? { checkpoint: { seq: checkpoint.seq, matches } } : {}),
    };
  }
  function tenants() {
    return all('SELECT DISTINCT tenant FROM audit_chain UNION SELECT DISTINCT tenant FROM audits').map((row) => row.tenant);
  }
  async function routes({ t, m, method, url }) {
    if (method !== 'GET') return undefined;
    owner(m);
    const seq = url?.searchParams.get('seq'),
      value = url?.searchParams.get('hash');
    if ((seq === null) !== (value === null)) fail(400, '检查点需要同时提供序号和校验值');
    if (seq !== null && (!/^[1-9]\d{0,9}$/.test(seq) || !/^[0-9a-f]{64}$/.test(value))) fail(400, '检查点的序号或校验值格式无效');
    return verify(t, seq === null ? undefined : { seq: Number(seq), hash: value });
  }
  return { record, verify, adopt, tenants, routes };
}
