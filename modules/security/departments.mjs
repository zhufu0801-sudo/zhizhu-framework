import { id, now, fail, str } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
export function installDepartmentSchema(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS departments(id TEXT PRIMARY KEY,tenant TEXT,name TEXT,revision INTEGER DEFAULT 1,active INTEGER DEFAULT 1);
CREATE UNIQUE INDEX IF NOT EXISTS department_names ON departments(tenant,name) WHERE active=1;
CREATE TABLE IF NOT EXISTS department_members(tenant TEXT,department TEXT,user TEXT,PRIMARY KEY(tenant,department,user));
CREATE TABLE IF NOT EXISTS doc_scope(tenant TEXT,doc TEXT,restricted INTEGER NOT NULL,PRIMARY KEY(tenant,doc));
CREATE TABLE IF NOT EXISTS doc_departments(tenant TEXT,doc TEXT,department TEXT,PRIMARY KEY(tenant,doc,department));
CREATE TRIGGER IF NOT EXISTS removed_member_departments AFTER DELETE ON members BEGIN DELETE FROM department_members WHERE tenant=OLD.tenant AND user=OLD.user; END;
`);
}
// Administrators/editors manage all enterprise knowledge. Employee visibility is a union of active departments.
export function departmentAllowed(get, t, doc, role, user) {
  if (role !== 'member') return true;
  if (!get('SELECT restricted FROM doc_scope WHERE tenant=? AND doc=?', t, doc)?.restricted)
    return true;
  if (!user) return false;
  return !!get(
    `SELECT 1 ok FROM doc_departments a JOIN departments d ON d.id=a.department AND d.tenant=a.tenant AND d.active=1 JOIN department_members m ON m.department=d.id AND m.tenant=d.tenant JOIN members u ON u.tenant=m.tenant AND u.user=m.user WHERE a.tenant=? AND a.doc=? AND m.user=? LIMIT 1`,
    t,
    doc,
    user,
  );
}
export function createDepartmentRoutes({ db, get, all, run, owner, audit }) {
  return async ({ t, m, u, p, method, body }) => {
    owner(m);
    if (method === 'GET')
      return {
        departments: all(
          'SELECT id,name,revision FROM departments WHERE tenant=? AND active=1 ORDER BY name',
          t,
        ),
        members: all(
          'SELECT u.id,u.name,u.email,m.role FROM members m JOIN users u ON u.id=m.user WHERE m.tenant=?',
          t,
        ),
        assignments: all('SELECT department,user FROM department_members WHERE tenant=?', t),
      };
    if (p[4] === 'documents' && method === 'PUT') {
      const doc = get(
        'SELECT id,version FROM docs WHERE tenant=? AND assistant=? AND id=? AND deleted=0',
        t,
        body.assistant,
        body.doc,
      );
      if (!doc) fail(404, '资料不存在');
      if (body.version !== doc.version) fail(409, '资料已变化，请刷新');
      if (
        typeof body.restricted !== 'boolean' ||
        !Array.isArray(body.departments) ||
        body.departments.length > 100
      )
        fail(400, '部门范围无效');
      const ids = [...new Set(body.departments)];
      for (const did of ids)
        if (
          typeof did !== 'string' ||
          !get('SELECT id FROM departments WHERE tenant=? AND id=? AND active=1', t, did)
        )
          fail(400, '部门不存在或属于其他企业');
      transaction(db, () => {
        run(
          'INSERT INTO doc_scope VALUES(?,?,?) ON CONFLICT(tenant,doc) DO UPDATE SET restricted=excluded.restricted',
          t,
          doc.id,
          body.restricted ? 1 : 0,
        );
        run('DELETE FROM doc_departments WHERE tenant=? AND doc=?', t, doc.id);
        if (body.restricted)
          for (const did of ids) run('INSERT INTO doc_departments VALUES(?,?,?)', t, doc.id, did);
        run(
          'UPDATE docs SET version=version+1,updated=? WHERE tenant=? AND id=?',
          now(),
          t,
          doc.id,
        );
        audit(t, u.id, '更新资料部门范围');
      });
      return { ok: true };
    }
    if (method === 'POST' && !p[4]) {
      const name = str(body.name, 80);
      if (get('SELECT id FROM departments WHERE tenant=? AND name=? AND active=1', t, name))
        fail(409, '部门名称已存在');
      if (get('SELECT COUNT(*) n FROM departments WHERE tenant=? AND active=1', t).n >= 100)
        fail(400, '部门最多100个');
      const did = id();
      run('INSERT INTO departments(id,tenant,name) VALUES(?,?,?)', did, t, name);
      audit(t, u.id, '创建部门');
      return { id: did };
    }
    const d = get('SELECT * FROM departments WHERE id=? AND tenant=? AND active=1', p[4] || '', t);
    if (!d) fail(404, '部门不存在');
    if (body.revision !== d.revision) fail(409, '部门已变化，请刷新');
    if (method === 'PUT') {
      if (!Array.isArray(body.users) || body.users.length > 1000) fail(400, '成员列表无效');
      const users = [...new Set(body.users)];
      for (const uid of users)
        if (
          typeof uid !== 'string' ||
          !get('SELECT user FROM members WHERE tenant=? AND user=?', t, uid)
        )
          fail(400, '成员不属于本企业');
      transaction(db, () => {
        run('DELETE FROM department_members WHERE tenant=? AND department=?', t, d.id);
        for (const uid of users) run('INSERT INTO department_members VALUES(?,?,?)', t, d.id, uid);
        run('UPDATE departments SET revision=revision+1 WHERE id=?', d.id);
        audit(t, u.id, '更新部门成员');
      });
      return { ok: true };
    }
    if (method === 'DELETE') {
      transaction(db, () => {
        run('UPDATE departments SET active=0,revision=revision+1 WHERE id=?', d.id);
        run('DELETE FROM department_members WHERE tenant=? AND department=?', t, d.id);
        audit(t, u.id, '停用部门，保留资料限制');
      });
      return { ok: true };
    }
    fail(405, '不支持的部门操作');
  };
}
