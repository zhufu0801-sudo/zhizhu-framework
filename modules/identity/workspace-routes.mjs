import { id, now, fail, enumOf, hash } from '../core/values.mjs';
import crypto from 'node:crypto';
import {passwordCheck} from '../security/credentials.mjs';
import {transaction} from '../storage/sqlite.mjs';
export function createMemberRoutes({ db, get, all, run, audit, owner, member, rate, session }) {
  return async function handle({ req, res, url, p, method, body, u, t, m, aid, a, sub, resource }) {
    if (resource === 'members') {
      owner(m);
      if (method === 'GET')
        return all(
          'SELECT u.id,u.name,u.email,m.role FROM members m JOIN users u ON m.user=u.id WHERE m.tenant=?',
          t,
        );
      if (method === 'DELETE') {
        const target = get('SELECT role FROM members WHERE tenant=? AND user=?', t, p[4]);
        if (!target || target.role === 'owner') fail(400, '不能移除管理员或不存在的成员');
        run('DELETE FROM members WHERE tenant=? AND user=?', t, p[4]);
        audit(t, u.id, '移除成员 ' + p[4]);
        return { ok: true };
      }
      if (method === 'PUT') {
        const role = enumOf(body.role, ['owner','editor', 'member', 'implementer']);
        const target=get('SELECT role FROM members WHERE tenant=? AND user=?',t,p[4]);
        if(!target)fail(404,'成员不存在');
        const sensitive=role==='owner'||target.role==='owner';
        let password;
        if(sensitive){
          rate('owner-change:'+u.id,5);
          password=get('SELECT password FROM users WHERE id=?',u.id)?.password;
          if(!password||!await passwordCheck(body.currentPassword,password))fail(401,'请验证当前密码');
        }
        transaction(db,()=>{
          owner(member(t,u.id));
          if(session(req)?.id!==u.id)fail(401,'会话已失效，请重新登录');
          if(password&&get('SELECT password FROM users WHERE id=?',u.id)?.password!==password)fail(409,'账号已变化，请重新登录');
          const latest=get('SELECT role FROM members WHERE tenant=? AND user=?',t,p[4]);
          if(latest?.role!==target.role)fail(409,'成员角色已变化，请刷新');
          if(latest.role==='owner'&&role!=='owner'&&get("SELECT COUNT(*) n FROM members WHERE tenant=? AND role='owner'",t).n<=1)fail(409,'不能撤销最后一位企业管理员');
          run('UPDATE members SET role=? WHERE tenant=? AND user=?',role,t,p[4]);
          audit(t,u.id,'调整成员 '+p[4]+'：'+target.role+' → '+role);
        });
        return { ok: true };
      }
    }
    if (resource === 'invites' && method === 'POST') {
      owner(m);
      const token = crypto.randomBytes(24).toString('hex'),
        role = enumOf(body.role, ['editor', 'member', 'implementer']);
      run(
        'INSERT INTO invites VALUES(?,?,?,?,0)',
        hash(token),
        t,
        role,
        Date.now() + 86400000,
      );
      audit(t, u.id, '创建 24 小时一次性邀请码' + (role === 'implementer' ? '（实施维护）' : ''));
      return { token, expires: Date.now() + 86400000 };
    }
    return undefined;
  };
}
