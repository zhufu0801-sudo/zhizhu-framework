import crypto from 'node:crypto';
import { id, fail, str, hash } from '../core/values.mjs';
import { cancellationContext, throwIfCancelled } from '../core/cancellation.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { passwordHash } from '../security/credentials.mjs';
import { parseIsolated } from '../knowledge/parsers/parse-service.mjs';

export function createEmployees({ db, get, all, run, vault, owner, member, session, issue, audit, rate, clientAddress, sendMail, accountOrigin }) {
  db.exec(`CREATE TABLE IF NOT EXISTS employee_batches(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,creator TEXT NOT NULL,payload TEXT NOT NULL,expires INTEGER NOT NULL,committed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS employee_invites(id TEXT PRIMARY KEY,batch TEXT NOT NULL,tenant TEXT NOT NULL,creator TEXT NOT NULL,email TEXT NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,department TEXT NOT NULL,token TEXT UNIQUE NOT NULL,secret TEXT NOT NULL,expires INTEGER NOT NULL,state TEXT NOT NULL,delivery TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS employee_invite_scope ON employee_invites(tenant,batch);
CREATE UNIQUE INDEX IF NOT EXISTS employee_invite_pending ON employee_invites(tenant,email) WHERE state='pending';`);
  // A crash during SMTP may have delivered mail; never silently resend it.
  run("UPDATE employee_invites SET delivery='unknown' WHERE delivery='sending'");
  const sending = new Set();
  function expire() {
    run("UPDATE employee_invites SET state='expired',secret='' WHERE state='pending' AND expires<=?", Date.now());
    run('DELETE FROM employee_batches WHERE committed=0 AND expires<=?', Date.now());
  }
  function authorized(req, t, u) {
    if (!u || session(req)?.id !== u.id) fail(401, '会话已失效，请重新登录');
    owner(member(t, u.id));
  }
  function snapshot(t) {
    return hash(JSON.stringify([
      all('SELECT id,name,revision FROM departments WHERE tenant=? AND active=1 ORDER BY id', t),
      all('SELECT u.email,m.role FROM members m JOIN users u ON u.id=m.user WHERE m.tenant=? ORDER BY u.email', t),
      all("SELECT email,id FROM employee_invites WHERE tenant=? AND state='pending' ORDER BY email", t),
    ]));
  }
  function link(token) { return '/activate#invite=' + token; }
  function listing(t, batch) {
    expire();
    const batches = all('SELECT id,expires,committed FROM employee_batches WHERE tenant=? ORDER BY expires DESC,id DESC LIMIT 20', t);
    const selected = batch || batches[0]?.id;
    const invitations = selected ? all('SELECT * FROM employee_invites WHERE tenant=? AND batch=? ORDER BY email', t, selected).map(x => ({
      id: x.id, email: x.email, name: x.name, role: x.role,
      department: get('SELECT name FROM departments WHERE id=? AND tenant=?', x.department, t)?.name || '',
      expires: x.expires, state: x.state, delivery: x.delivery,
      link: x.state === 'pending' ? link(vault.open(x.secret)) : null,
    })) : [];
    return { batches, batch: selected || '', invitations, mailConfigured: !!sendMail };
  }
  function active(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) fail(400, '激活链接无效或已过期');
    const row = get("SELECT * FROM employee_invites WHERE token=? AND state='pending' AND expires>?", hash(token), Date.now());
    if (!row) fail(400, '激活链接无效或已过期');
    // Invitations cannot outlive the authority that issued them.
    if (get('SELECT role FROM members WHERE tenant=? AND user=?', row.tenant, row.creator)?.role !== 'owner') fail(409, '邀请管理员权限已变化，请重新邀请');
    if (!get('SELECT id FROM departments WHERE tenant=? AND id=? AND active=1', row.tenant, row.department)) fail(409, '邀请部门已停用，请重新邀请');
    return row;
  }
  async function activation({ req, res, p, method, body, u }) {
    if (method !== 'POST') fail(405, '仅支持POST操作');
    rate('employee-activation:' + clientAddress(req), 12);
    const inv = active(body.token);
    const existing = get('SELECT id,email FROM users WHERE email=?', inv.email);
    if(existing&&get('SELECT 1 FROM suspended_members WHERE tenant=? AND user=?',inv.tenant,existing.id))fail(403,'账号已停用，请联系企业管理员');
    if (p[2] === 'info') return { email: inv.email, name: inv.name, role: inv.role,
      department: get('SELECT name FROM departments WHERE id=?', inv.department).name,
      company: get('SELECT name FROM tenants WHERE id=?', inv.tenant).name,
      existingAccount: !!existing, signedInEmail: u?.email || '', ssoSession: !!u?.ssoTenant };
    if (p[2] !== 'accept') fail(404, '接口不存在');
    if (u && (u.email !== inv.email || u.ssoTenant)) fail(403, '请使用受邀邮箱的密码账号登录');
    if (existing && (!u || u.id !== existing.id)) fail(401, '此邮箱已有账号，请先使用密码登录');
    const password = existing ? null : await passwordHash(body.password);
    const uid = existing?.id || id();
    transaction(db, () => {
      throwIfCancelled();
      const current = active(body.token);
      if(existing&&get('SELECT 1 FROM suspended_members WHERE tenant=? AND user=?',inv.tenant,existing.id))fail(403,'账号已停用，请联系企业管理员');
      if (existing && session(req)?.id !== existing.id) fail(401, '会话已失效，请重新登录');
      if (!existing && get('SELECT id FROM users WHERE email=?', inv.email)) fail(409, '邮箱已注册，请登录后重试');
      if (get('SELECT role FROM members WHERE tenant=? AND user=?', inv.tenant, uid)) fail(409, '已是企业成员，请联系管理员调整权限');
      if (!existing) run('INSERT INTO users(id,email,password,name) VALUES(?,?,?,?)', uid, inv.email, password, inv.name);
      run('INSERT INTO members(tenant,user,role) VALUES(?,?,?)', current.tenant, uid, current.role);
      run('INSERT INTO department_members(tenant,department,user) VALUES(?,?,?)', current.tenant, current.department, uid);
      run('UPDATE departments SET revision=revision+1 WHERE id=? AND tenant=?', current.department, current.tenant);
      run("UPDATE employee_invites SET state='accepted',secret='' WHERE id=?", current.id);
      audit(current.tenant, uid, '通过员工名单激活并加入部门');
    });
    issue(res, uid);
    return { ok: true };
  }
  async function routes({ req, u, t, m, p, method, body, url }) {
    owner(m); expire();
    if (method === 'GET' && !p[4]) return listing(t, url.searchParams.get('batch'));
    if (method === 'POST' && p[4] === 'preview') {
      rate('employee-preview:' + t, 10);
      const name = str(body.name, 200);
      if (typeof body.base64 !== 'string' || body.base64.length > 1400000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.base64)) fail(413, '名单文件无效或超过1MB');
      const rows = await parseIsolated(name, Buffer.from(body.base64, 'base64'), { roster: true, encoding: body.encoding || 'utf-8', signal: cancellationContext.getStore() });
      throwIfCancelled();
      authorized(req, t, u);
      for (const row of rows) {
        const dep = get('SELECT id FROM departments WHERE tenant=? AND name=? AND active=1', t, row.department);
        if (!dep) fail(400, `第${row.line}行部门不存在，请先创建部门`);
        row.departmentId = dep.id;
        row.action = get('SELECT 1 FROM suspended_members m JOIN users u ON u.id=m.user WHERE m.tenant=? AND u.email=?',t,row.email) ? 'suspended'
          : get('SELECT 1 FROM members m JOIN users u ON u.id=m.user WHERE m.tenant=? AND u.email=?', t, row.email) ? 'member'
          : get("SELECT 1 FROM employee_invites WHERE tenant=? AND email=? AND state='pending'", t, row.email) ? 'invited' : 'invite';
      }
      if (get('SELECT COUNT(*) n FROM employee_batches WHERE tenant=? AND committed=0', t).n >= 20) fail(429, '待确认名单过多，请稍后重试');
      const batch = id(), expires = Date.now() + 15 * 60000;
      run('INSERT INTO employee_batches(id,tenant,creator,payload,expires,committed) VALUES(?,?,?,?,?,0)', batch, t, u.id, vault.seal(JSON.stringify({ rows, stamp: snapshot(t) })), expires);
      return { batch, expires, rows };
    }
    if (method === 'POST' && p[4] === 'confirm') {
      if (body.confirm !== true) fail(400, '请确认名单和权限');
      const batch = get('SELECT * FROM employee_batches WHERE id=? AND tenant=? AND creator=?', str(body.batch, 100), t, u.id);
      if (!batch) fail(404, '名单预览不存在');
      if (batch.committed) return listing(t, batch.id);
      if (batch.expires <= Date.now()) fail(409, '预览已过期，请重新上传');
      const payload = JSON.parse(vault.open(batch.payload));
      transaction(db, () => {
        authorized(req, t, u);
        if (payload.stamp !== snapshot(t)) fail(409, '成员、部门或邀请已变化，请重新预览');
        const rows = payload.rows.filter(x => x.action === 'invite');
        if (get("SELECT COUNT(*) n FROM employee_invites WHERE tenant=? AND state='pending'", t).n + rows.length > 1000) fail(400, '待激活邀请最多1000人');
        for (const row of rows) {
          const token = crypto.randomBytes(32).toString('hex');
          run('INSERT INTO employee_invites(id,batch,tenant,creator,email,name,role,department,token,secret,expires,state,delivery) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
            id(), batch.id, t, u.id, row.email, row.name, row.role, row.departmentId, hash(token), vault.seal(token), Date.now() + 86400000, 'pending', 'unsent');
        }
        run("UPDATE employee_batches SET committed=1,payload='' WHERE id=?", batch.id);
        audit(t, u.id, `确认员工名单：新增邀请${rows.length}人`);
      });
      return listing(t, batch.id);
    }
    const inv = get('SELECT * FROM employee_invites WHERE tenant=? AND id=?', t, p[4] || '');
    if (!inv) fail(404, '邀请不存在');
    if (method === 'DELETE' && !p[5]) {
      run("UPDATE employee_invites SET state='revoked',secret='' WHERE id=? AND state='pending'", inv.id);
      audit(t, u.id, '撤销员工邀请'); return { ok: true };
    }
    if (method === 'POST' && p[5] === 'send') {
      if (!sendMail) fail(503, '企业邮箱服务尚未配置');
      rate('employee-mail:' + t, 300, 3600000);
      if (sending.has(inv.id)) fail(409, '邮件正在投递');
      if (inv.delivery === 'sent') return { ok: true, delivery: 'sent' };
      if (['failed','unknown'].includes(inv.delivery) && body.retry !== true) fail(409, '上次投递未确认，请明确重试');
      const token = vault.open(inv.secret); active(token);
      sending.add(inv.id);
      run("UPDATE employee_invites SET delivery='sending' WHERE id=?", inv.id);
      let delivery = 'sent';
      try {
        await sendMail({ to: inv.email, subject: '企业账号邀请 / 企業アカウントへの招待', text: `请核对企业、邮箱和权限后激活，链接24小时内一次有效。\n企業・メール・権限を確認してください。24時間以内に1回のみ有効です。\n${new URL(link(token), accountOrigin).href}` });
      } catch { delivery = 'failed'; }
      finally { sending.delete(inv.id); }
      run('UPDATE employee_invites SET delivery=? WHERE id=?', delivery, inv.id);
      authorized(req, t, u);
      audit(t, u.id, delivery === 'sent' ? '员工邀请邮件已提交SMTP' : '员工邀请邮件投递未确认');
      return { ok: delivery === 'sent', delivery };
    }
    fail(405, '不支持的邀请操作');
  }
  return { routes, activation };
}
