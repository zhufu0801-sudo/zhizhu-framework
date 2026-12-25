import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { harness } from './helpers/agent.mjs';
import { verifyLedger } from '../scripts/ledger-verify.mjs';
import { checkValue } from '../modules/governance/ledger.mjs';

test('审计账本：每条记录链接上一条，改动和删除都能查出', async (t) => {
  const h = await harness(t),
    ledger = h.base + '/ledger',
    db = () => h.db();
  // A few more administrative actions so the chain has some length.
  for (const name of ['甲', '乙', '丙']) await h.call('owner', h.base + '/assistants', 'POST', { name, mission: '测试', grounded: true });
  const audits = () => db().prepare('SELECT a.id,a.action,c.seq,c.hash,c.prev FROM audits a JOIN audit_chain c ON c.audit=a.id WHERE a.tenant=? ORDER BY c.seq').all(h.tenant);

  await t.test('正常情况：全部入链，校验通过，企业管理员能看到最新检查点', async () => {
    const rows = audits(),
      result = await h.call('owner', ledger);
    assert(rows.length >= 4);
    assert.deepEqual([result.ok, result.count, result.problemCount, result.unlinked, result.takenOver, result.linkedLater], [true, rows.length, 0, 0, 0, 0]);
    assert.deepEqual(result.head, { seq: rows.at(-1).seq, hash: rows.at(-1).hash });
    assert.deepEqual(rows.map((r) => r.seq), rows.map((_, i) => i + 1));
    assert.deepEqual([rows[0].prev, rows[1].prev === rows[0].hash, /^[0-9a-f]{64}$/.test(rows[0].hash)], ['', true, true]);
    await h.call('member', ledger, 'GET', undefined, 403);
    // The record list shows where each entry sits in the chain.
    const listed = await h.call('owner', h.base + '/audit');
    assert.deepEqual([listed[0].seq, listed[0].hash], [rows.at(-1).seq, rows.at(-1).hash]);
  });

  await t.test('改动一条记录的内容：指出是哪一条', async () => {
    const victim = audits()[1];
    db().prepare('UPDATE audits SET action=? WHERE id=?').run('被改过的内容', victim.id);
    let result = await h.call('owner', ledger);
    assert.deepEqual([result.ok, result.problems], [false, [{ seq: 2, kind: 'changed' }]]);
    // Recomputing that record's own check value only moves the break to the next record.
    const row = db().prepare('SELECT * FROM audits WHERE id=?').get(victim.id);
    db().prepare('UPDATE audit_chain SET hash=? WHERE audit=?').run(checkValue(victim.prev, row, 2), victim.id);
    result = await h.call('owner', ledger);
    assert.deepEqual([result.ok, result.problems], [false, [{ seq: 3, kind: 'changed' }]]);
    db().prepare('UPDATE audits SET action=? WHERE id=?').run(victim.action, victim.id);
    db().prepare('UPDATE audit_chain SET hash=? WHERE audit=?').run(victim.hash, victim.id);
    assert.equal((await h.call('owner', ledger)).ok, true);
  });

  await t.test('删除记录：留下链条时指出被删，连链条一起删时指出缺号', async () => {
    const rows = audits(),
      victim = db().prepare('SELECT * FROM audits WHERE id=?').get(rows[2].id),
      link = db().prepare('SELECT * FROM audit_chain WHERE audit=?').get(victim.id);
    db().prepare('DELETE FROM audits WHERE id=?').run(victim.id);
    assert.deepEqual((await h.call('owner', ledger)).problems, [{ seq: 3, kind: 'deleted' }]);
    db().prepare('DELETE FROM audit_chain WHERE audit=?').run(victim.id);
    assert.deepEqual((await h.call('owner', ledger)).problems, [{ seq: 3, kind: 'missing' }]);
    db().prepare('INSERT INTO audits VALUES(?,?,?,?,?)').run(victim.id, victim.tenant, victim.user, victim.action, victim.created);
    db().prepare('INSERT INTO audit_chain VALUES(?,?,?,?,?,?)').run(link.audit, link.tenant, link.seq, link.prev, link.hash, link.origin);
    assert.equal((await h.call('owner', ledger)).ok, true);
  });

  await t.test('从末尾截掉记录：链本身看不出，靠保存在系统外的检查点发现', async () => {
    const saved = (await h.call('owner', ledger)).head;
    const good = await h.call('owner', ledger + '?seq=' + saved.seq + '&hash=' + saved.hash);
    assert.deepEqual([good.ok, good.checkpoint], [true, { seq: saved.seq, matches: true }]);
    const last = audits().at(-1),
      record = db().prepare('SELECT * FROM audits WHERE id=?').get(last.id),
      link = db().prepare('SELECT * FROM audit_chain WHERE audit=?').get(last.id);
    db().prepare('DELETE FROM audits WHERE id=?').run(last.id);
    db().prepare('DELETE FROM audit_chain WHERE audit=?').run(last.id);
    assert.equal((await h.call('owner', ledger)).ok, true);
    const cut = await h.call('owner', ledger + '?seq=' + saved.seq + '&hash=' + saved.hash);
    assert.deepEqual([cut.ok, cut.checkpoint], [false, { seq: saved.seq, matches: false }]);
    db().prepare('INSERT INTO audits VALUES(?,?,?,?,?)').run(record.id, record.tenant, record.user, record.action, record.created);
    db().prepare('INSERT INTO audit_chain VALUES(?,?,?,?,?,?)').run(link.audit, link.tenant, link.seq, link.prev, link.hash, link.origin);
    // A checkpoint whose value differs from the chain at that position.
    assert.equal((await h.call('owner', ledger + '?seq=1&hash=' + 'a'.repeat(64))).ok, false);
    await h.call('owner', ledger + '?seq=1', 'GET', undefined, 400);
    await h.call('owner', ledger + '?seq=0&hash=' + 'a'.repeat(64), 'GET', undefined, 400);
    await h.call('owner', ledger + '?seq=1&hash=xyz', 'GET', undefined, 400);
  });

  await t.test('绕过服务直接写入的记录：运行中报告未入链，重启后入链并留下标记', async () => {
    db().prepare('INSERT INTO audits VALUES(?,?,?,?,?)').run('direct-insert', h.tenant, 'someone', '直接写进数据库的记录', new Date().toISOString());
    const running = await h.call('owner', ledger);
    assert.deepEqual([running.ok, running.unlinked, running.problemCount], [false, 1, 0]);
    await h.restart([]);
    const after = await h.call('owner', ledger);
    assert.deepEqual([after.ok, after.unlinked, after.linkedLater, after.takenOver], [true, 0, 1, 0]);
  });

  await t.test('各企业的链相互独立；离线校验脚本给出同样的结论', async () => {
    await h.call('other', '/register', 'POST', { email: 'other@ledger.test', password: 'test-password-123', name: 'other', company: '另一家' });
    const otherTenant = (await h.call('other', '/me')).workspaces[0].id;
    const other = await h.call('other', '/workspaces/' + otherTenant + '/ledger');
    assert.deepEqual([other.ok, other.head?.seq ?? 0, other.count], [true, other.count, db().prepare('SELECT COUNT(*) n FROM audits WHERE tenant=?').get(otherTenant).n]);
    await h.call('other', ledger, 'GET', undefined, 403);
    const victim = audits()[0];
    await h.stop();
    let offline = verifyLedger({ dataDir: h.dataDir });
    assert.deepEqual(offline.map((r) => r.ok), offline.map(() => true));
    assert(offline.some((r) => r.tenant === h.tenant && r.name === 'fixture' && r.count >= 5));
    const raw = new DatabaseSync(path.join(h.dataDir, 'zhizhu.sqlite'));
    raw.prepare("UPDATE audits SET created='2000-01-01T00:00:00.000Z' WHERE id=?").run(victim.id);
    raw.close();
    offline = verifyLedger({ dataDir: h.dataDir });
    assert.deepEqual(offline.find((r) => r.tenant === h.tenant).problems, [{ seq: 1, kind: 'changed' }]);
    assert.equal(offline.find((r) => r.tenant === otherTenant).ok, true);
  });
});

test('升级到带账本的版本：已有的审计记录按原顺序纳入并标明', async (t) => {
  const h = await harness(t);
  await h.call('owner', h.base + '/assistants', 'POST', { name: '甲', mission: '测试', grounded: true });
  const before = h.db().prepare('SELECT id FROM audits WHERE tenant=? ORDER BY rowid').all(h.tenant).map((x) => x.id);
  await h.stop();
  const raw = new DatabaseSync(path.join(h.dataDir, 'zhizhu.sqlite'));
  raw.exec("DROP TABLE audit_chain; DELETE FROM schema_migrations WHERE version>22; INSERT OR IGNORE INTO schema_migrations(version,applied) VALUES(22,'fixture')");
  raw.close();
  await h.restart([]);
  const result = await h.call('owner', h.base + '/ledger');
  assert.deepEqual([result.ok, result.count, result.takenOver, result.linkedLater], [true, before.length, before.length, 0]);
  assert.deepEqual(h.db().prepare('SELECT audit FROM audit_chain WHERE tenant=? ORDER BY seq').all(h.tenant).map((x) => x.audit), before);
  // New records continue the same chain.
  await h.call('owner', h.base + '/assistants', 'POST', { name: '乙', mission: '测试', grounded: true });
  const later = await h.call('owner', h.base + '/ledger');
  assert.deepEqual([later.ok, later.count, later.takenOver], [true, before.length + 1, before.length]);
});
