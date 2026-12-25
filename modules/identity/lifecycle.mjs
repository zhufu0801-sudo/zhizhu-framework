import crypto from 'node:crypto';
import { fail, str, hash, now } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { passwordCheck } from '../security/credentials.mjs';

export function installLifecycle(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS suspended_members(tenant TEXT NOT NULL,user TEXT NOT NULL,role TEXT NOT NULL,departments TEXT NOT NULL,revision INTEGER NOT NULL,updated TEXT NOT NULL,PRIMARY KEY(tenant,user));
CREATE TABLE IF NOT EXISTS session_activity(token TEXT PRIMARY KEY,last_seen INTEGER NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS member_lifecycle_revisions(tenant TEXT NOT NULL,user TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(tenant,user));
CREATE TRIGGER IF NOT EXISTS removed_session_activity AFTER DELETE ON sessions BEGIN DELETE FROM session_activity WHERE token=OLD.token; END;`);
  const time=Date.now();
  db.prepare('INSERT OR IGNORE INTO session_activity(token,last_seen,created) SELECT token,?,? FROM sessions').run(time,time);
}

export function createLifecycle({ db, get, all, run, owner, member, session, audit, rate }) {
  function current(req,t,u) { if(session(req)?.id!==u.id)fail(401,'会话已失效，请重新登录');owner(member(t,u.id)); }
  function revise(t,uid,active,revision,actor) {
    const suspended=get('SELECT * FROM suspended_members WHERE tenant=? AND user=?',t,uid);
    const existing=get('SELECT role FROM members WHERE tenant=? AND user=?',t,uid);
    if(!existing&&!suspended)fail(404,'成员不存在');
    if(existing?.role==='owner'||suspended?.role==='owner')fail(403,'请先交接管理员权限，再停用账号');
    const previous=get('SELECT revision FROM member_lifecycle_revisions WHERE tenant=? AND user=?',t,uid)?.revision||0;
    if(revision!==previous)fail(409,'成员状态已变化，请刷新');
    if(active) {
      if(!suspended)return;
      run('INSERT INTO members(tenant,user,role) VALUES(?,?,?)',t,uid,suspended.role);
      for(const dep of JSON.parse(suspended.departments))if(get('SELECT id FROM departments WHERE tenant=? AND id=? AND active=1',t,dep)) {
        run('INSERT OR IGNORE INTO department_members(tenant,department,user) VALUES(?,?,?)',t,dep,uid);
        run('UPDATE departments SET revision=revision+1 WHERE id=? AND tenant=?',dep,t);
      }
      run('DELETE FROM suspended_members WHERE tenant=? AND user=?',t,uid);
    } else {
      if(suspended)return;
      const deps=all('SELECT department FROM department_members WHERE tenant=? AND user=?',t,uid).map(x=>x.department);
      run('INSERT INTO suspended_members(tenant,user,role,departments,revision,updated) VALUES(?,?,?,?,?,?)',t,uid,existing.role,JSON.stringify(deps),previous+1,now());
      run('DELETE FROM members WHERE tenant=? AND user=?',t,uid);
      for(const dep of deps)run('UPDATE departments SET revision=revision+1 WHERE id=? AND tenant=?',dep,t);
      const email=get('SELECT email FROM users WHERE id=?',uid).email;
      run("UPDATE employee_invites SET state='revoked',secret='' WHERE tenant=? AND email=? AND state='pending'",t,email);
    }
    // A password session can span enterprises; force fresh login without removing other memberships.
    run('DELETE FROM sessions WHERE user=?',uid);
    run('DELETE FROM account_tokens WHERE user=?',uid);
    run('INSERT INTO member_lifecycle_revisions(tenant,user,revision) VALUES(?,?,?) ON CONFLICT(tenant,user) DO UPDATE SET revision=excluded.revision',t,uid,previous+1);
    audit(t,actor,(active?'恢复成员访问 ':'停用成员并撤销会话 ')+uid);
  }
  return async ({req,t,u,m,p,method,body}) => {
    owner(m);
    if(method==='GET'&&!p[4])return { members:all(`SELECT u.id,u.name,u.email,m.role,1 active FROM members m JOIN users u ON u.id=m.user WHERE m.tenant=?
UNION ALL SELECT u.id,u.name,u.email,s.role,0 active FROM suspended_members s JOIN users u ON u.id=s.user WHERE s.tenant=? ORDER BY name`,t,t).map(x=>({...x,revision:get('SELECT revision FROM member_lifecycle_revisions WHERE tenant=? AND user=?',t,x.id)?.revision||0})) };
    if(method==='POST'&&p[4]==='status-preview') {
      if(!Array.isArray(body.rows)||!body.rows.length||body.rows.length>300)fail(400,'名单须为1至300人');
      const seen=new Set();
      const rows=body.rows.map(r=>{
        const email=str(r.email,200).toLowerCase();if(seen.has(email)||typeof r.active!=='boolean')fail(400,'停用名单格式无效或邮箱重复');seen.add(email);
        const user=get('SELECT id FROM users WHERE email=?',email);
        const member=user&&get('SELECT role FROM members WHERE tenant=? AND user=?',t,user.id);
        const suspended=user&&get('SELECT role,revision FROM suspended_members WHERE tenant=? AND user=?',t,user.id);
        if(!member&&!suspended)fail(400,'名单包含非本企业成员');
        if((member||suspended).role==='owner')fail(403,'请先交接管理员权限，再停用账号');
        return {user:user.id,email,active:r.active,wasActive:!!member,revision:get('SELECT revision FROM member_lifecycle_revisions WHERE tenant=? AND user=?',t,user.id)?.revision||0};
      });
      return {rows};
    }
    if(method==='PUT'&&p[4]==='status') {
      if(body.confirm!==true||!Array.isArray(body.rows)||!body.rows.length||body.rows.length>300)fail(400,'请确认成员状态变更');
      transaction(db,()=>{
        current(req,t,u);
        const seen=new Set();
        for(const row of body.rows){
          const uid=str(row.user,100);if(seen.has(uid)||typeof row.active!=='boolean'||typeof row.wasActive!=='boolean')fail(400,'成员状态格式无效');seen.add(uid);
          if(!!get('SELECT user FROM members WHERE tenant=? AND user=?',t,uid)!==row.wasActive)fail(409,'成员状态已变化，请刷新');
          revise(t,uid,row.active,row.revision,u.id);
        }
      });return {ok:true};
    }
    if(method==='POST'&&p[5]==='recovery') {
      rate('admin-recovery:'+u.id,5);
      const target=str(p[4],100),memberRow=get('SELECT role FROM members WHERE tenant=? AND user=?',t,target);
      if(!memberRow||memberRow.role==='owner')fail(403,'仅可为本企业有效的非管理员成员生成恢复链接');
      const credential=get('SELECT password FROM users WHERE id=?',u.id).password;
      if(!await passwordCheck(body.currentPassword,credential))fail(401,'请验证当前密码');
      const token=crypto.randomBytes(32).toString('hex');
      transaction(db,()=>{
        current(req,t,u);
        if(get('SELECT password FROM users WHERE id=?',u.id).password!==credential)fail(409,'账号已变化，请重新登录');
        const latest=get('SELECT role FROM members WHERE tenant=? AND user=?',t,target);
        if(!latest||latest.role==='owner')fail(409,'成员状态已变化，请刷新');
        if(get('SELECT COUNT(*) n FROM members WHERE user=?',target).n!==1||get('SELECT 1 FROM suspended_members WHERE user=?',target))fail(403,'跨企业账号请使用本人邮箱恢复密码');
        run('DELETE FROM account_tokens WHERE user=?',target);
        run('DELETE FROM sessions WHERE user=?',target);
        run('INSERT INTO account_tokens(token,user,purpose,expires,used) VALUES(?,?,?,?,0)',hash(token),target,'reset',Date.now()+15*60000);
        audit(t,u.id,'创建成员一次性密码恢复链接 '+target);
      });
      return {link:'/account#reset='+token,expires:Date.now()+15*60000};
    }
    fail(404,'接口不存在');
  };
}
