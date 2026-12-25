// E6 灰度发布: the newest published version goes to a few named people first; everyone else keeps the version before
// it. The administrator then makes it everyone's (全员使用) or ends the trial (结束灰度). Answers record which version
// gave them (chats and agent runs keep the release id), so the two groups' results can be compared.
//
// Resolved per person where an answer is made (context.answer, agent.ask and the portal's view of the assistant).
// A publish or rollback after the trial began changes the stable version; the trial then no longer applies.
import { fail, now } from '../core/values.mjs';

export function createCanary(context) {
  const { db, get, all, run, audit } = context;
  db.exec('CREATE TABLE IF NOT EXISTS assistant_canary(tenant TEXT NOT NULL,assistant TEXT NOT NULL,release TEXT NOT NULL,stable TEXT NOT NULL,users TEXT NOT NULL,created TEXT NOT NULL,created_by TEXT NOT NULL,PRIMARY KEY(tenant,assistant))');
  const rowOf = (t, aid) => get('SELECT * FROM assistant_canary WHERE tenant=? AND assistant=?', t, aid);
  // The assistant as this person gets it: the trial version for the people in it, otherwise unchanged.
  function view(t, a, userId) {
    if (!a?.release) return a;
    const row = rowOf(t, a.id);
    if (!row || row.stable !== a.release) return a;
    return JSON.parse(row.users).includes(userId) ? { ...a, release: row.release } : a;
  }
  const versionOf = (t, id) => get('SELECT version FROM releases WHERE id=? AND tenant=?', id, t)?.version;
  function status(t, aid) {
    const a = get('SELECT id,release FROM assistants WHERE id=? AND tenant=? AND deleted=0', aid, t) || fail(404, '助手不存在');
    const row = rowOf(t, aid);
    if (!row) return { active: false };
    const users = JSON.parse(row.users);
    const names = new Map(all('SELECT id,name,email FROM users WHERE id IN (' + users.map(() => '?').join(',') + ')', ...users).map((u) => [u.id, u.name || u.email]));
    // Answers since the trial began, per group, with how many were marked wrong: the comparison the decision needs.
    const counts = (release) => {
      const c = get("SELECT COUNT(*) n,SUM(CASE WHEN feedback IN ('有误','不全','过期','无关') THEN 1 ELSE 0 END) bad FROM (SELECT c.feedback FROM chats c JOIN chat_context x ON x.chat=c.id WHERE c.tenant=? AND c.assistant=? AND x.version=? AND c.created>=? UNION ALL SELECT feedback FROM agent_runs WHERE tenant=? AND assistant=? AND version=? AND created>=?)", t, aid, release, row.created, t, aid, release, row.created);
      return { answers: c.n || 0, marked: c.bad || 0 };
    };
    return { active: row.stable === a.release, release: { id: row.release, version: versionOf(t, row.release) }, stable: { id: row.stable, version: versionOf(t, row.stable) },
      users: users.map((id) => ({ id, name: names.get(id) || '?' })), since: row.created, trial: counts(row.release), others: counts(row.stable) };
  }
  function start(t, u, aid, users) {
    const a = get('SELECT id,name,release FROM assistants WHERE id=? AND tenant=? AND deleted=0', aid, t) || fail(404, '助手不存在');
    if (!a.release) fail(409, '助手尚未发布');
    if (rowOf(t, aid)) fail(409, '这个助手已经在灰度中，请先结束或全员使用');
    const current = versionOf(t, a.release);
    const previous = get('SELECT id,version FROM releases WHERE tenant=? AND assistant=? AND version<? ORDER BY version DESC LIMIT 1', t, aid, current) || fail(409, '还没有更早的发布版本可以留给其他人：第一次发布不能灰度');
    const list = [...new Set(Array.isArray(users) ? users.map(String) : [])];
    if (!list.length || list.length > 50) fail(400, '请选择 1–50 个先试用的人');
    for (const id of list) if (!get("SELECT 1 FROM members WHERE tenant=? AND user=? AND role<>'implementer'", t, id)) fail(400, '试用的人必须是企业成员');
    db.exec('BEGIN');
    try {
      run('UPDATE assistants SET release=? WHERE id=? AND tenant=?', previous.id, aid, t);
      run('INSERT INTO assistant_canary VALUES(?,?,?,?,?,?,?)', t, aid, a.release, previous.id, JSON.stringify(list), now(), u.id);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    audit(t, u.id, '灰度发布「' + a.name + '」v' + current + '：先给 ' + list.length + ' 人试用，其他人继续用 v' + previous.version);
    return status(t, aid);
  }
  function promote(t, u, aid) {
    const row = rowOf(t, aid) || fail(404, '这个助手没有在灰度中');
    const a = get('SELECT name,release FROM assistants WHERE id=? AND tenant=?', aid, t);
    if (row.stable !== a.release) { run('DELETE FROM assistant_canary WHERE tenant=? AND assistant=?', t, aid); fail(409, '灰度开始后又发布或回滚过，这次灰度已失效'); }
    db.exec('BEGIN');
    try {
      run('UPDATE assistants SET release=? WHERE id=? AND tenant=?', row.release, aid, t);
      run('DELETE FROM assistant_canary WHERE tenant=? AND assistant=?', t, aid);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    audit(t, u.id, '灰度结束，全员使用「' + a.name + '」v' + versionOf(t, row.release));
    return { active: false, release: row.release };
  }
  function end(t, u, aid) {
    const row = rowOf(t, aid) || fail(404, '这个助手没有在灰度中');
    run('DELETE FROM assistant_canary WHERE tenant=? AND assistant=?', t, aid);
    audit(t, u.id, '结束灰度：所有人继续用 v' + versionOf(t, row.stable) + '（试用的 v' + versionOf(t, row.release) + ' 不再使用）');
    return { active: false };
  }
  return { view, status, start, promote, end };
}
