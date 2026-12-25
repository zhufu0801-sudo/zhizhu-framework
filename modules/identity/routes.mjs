import { id, now, fail, str, hash } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { passwordHash, passwordCheck } from '../security/credentials.mjs';
import { VERSION } from '../core/version.mjs';
export function createIdentityRoutes({ get, all, run, db, audit, rate, issue, publicOrigin, account, sso, employees, clientAddress, guest }) {
  return async function handle({ req, res, url, p, method, body, u, t, m, aid, a, sub, resource }) {
    if(p[1]==='employee-activation')return employees.activation({req,res,p,method,body,u});
    if(p[1]==='sso')return sso.routes({req,res,url,p,method,body});
    if(p[1]==='account')return account({req,p,u,method,body});
    if (p[1] === 'health')
      return { ok: true, version: VERSION, storage: 'SQLite', modelFallback: false, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    if(p[1]==='ready' && method==='GET') {
      try { get('SELECT 1 AS ready');return {ok:true,version:VERSION}; }
      catch { fail(503,'数据库尚未就绪'); }
    }
    if (p[1] === 'guest' && !p[2] && method === 'POST') return guest.enter({ req, res, u, issue });
    if (p[1] === 'register' && method === 'POST') {
      if (publicOrigin && !body.invite)
        fail(403, '部署模式仅允许邀请注册；请在本机完成首位管理员初始化');
      rate('register:' + clientAddress(req), 8);
      const email = str(body.email, 200).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, '邮箱格式不正确');
      const name = str(body.name, 80),
        password = await passwordHash(body.password);
      if (get('SELECT id FROM users WHERE email=?', email)) fail(409, '该邮箱已注册');
      const uid = id();
      transaction(db, () => {
        run('INSERT INTO users VALUES(?,?,?,?)', uid, email, password, name);
        if (body.invite) {
          const invite = get(
            'SELECT * FROM invites WHERE token=? AND used=0 AND expires>?',
            hash(str(body.invite, 100)),
            Date.now(),
          );
          if (!invite) fail(400, '邀请码无效或已过期');
          run('INSERT INTO members VALUES(?,?,?)', invite.tenant, uid, invite.role);
          run('UPDATE invites SET used=1 WHERE token=?', invite.token);
          audit(invite.tenant, uid, '通过邀请码加入企业');
        } else {
          const tenant = id();
          run('INSERT INTO tenants(id,name) VALUES(?,?)', tenant, str(body.company, 100));
          run('INSERT INTO members VALUES(?,?,?)', tenant, uid, 'owner');
          audit(tenant, uid, '创建企业空间');
        }
      });
      issue(res, uid);
      return { ok: true };
    }
    if (p[1] === 'login' && method === 'POST') {
      rate('login:' + clientAddress(req), 12);
      const email = str(body.email, 200).toLowerCase();
      rate('login-account:' + hash(email), 12);
      const row = get('SELECT * FROM users WHERE email=?', email);
      const valid=await passwordCheck(body.password,row?.password||'00000000000000000000000000000000:'+ '0'.repeat(128));
      if (!row || !valid) fail(401, '邮箱或密码错误');
      if(get('SELECT password FROM users WHERE id=?',row.id)?.password!==row.password)fail(401,'账号已变化，请重新登录');
      if(!row.password.startsWith('scrypt-v1:')){
        const upgraded=await passwordHash(body.password);
        if(get('SELECT password FROM users WHERE id=?',row.id)?.password!==row.password)fail(401,'账号已变化，请重新登录');
        run('UPDATE users SET password=? WHERE id=? AND password=?',upgraded,row.id,row.password);
      }
      if(get('SELECT 1 FROM suspended_members WHERE user=?',row.id)&&!get('SELECT 1 FROM members WHERE user=?',row.id))fail(403,'账号已停用，请联系企业管理员');
      issue(res, row.id);
      return { ok: true };
    }
    if (!u) fail(401, '请先登录');
    if (p[1] === 'logout' && method === 'POST') {
      const token = (req.headers.cookie || '')
        .split(';')
        .map((x) => x.trim())
        .find((x) => x.startsWith('zz_session='))
        ?.slice(11);
      if (token) run('DELETE FROM sessions WHERE token=?', hash(token));
      res.setHeader('Set-Cookie', 'zz_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      return { ok: true };
    }
    if (p[1] === 'me' && u.guest) return guest.me(u);
    if (p[1] === 'me')
      return {
        user: u,
        workspaces: all(
          'SELECT t.id,t.name,m.role FROM members m JOIN tenants t ON m.tenant=t.id WHERE m.user=? AND (? IS NULL OR m.tenant=?)',
          u.id,u.ssoTenant||null,u.ssoTenant||null,
        ),
      };
    if (p[1] === 'join' && method === 'POST') {
      if(u.ssoTenant)fail(403,'SSO会话仅用于绑定企业，请使用密码登录加入其他企业');
      const inv = get(
        'SELECT * FROM invites WHERE token=? AND used=0 AND expires>?',
        hash(str(body.invite, 100)),
        Date.now(),
      );
      if (!inv) fail(400, '邀请码无效或已过期');
      if(get('SELECT 1 FROM suspended_members WHERE tenant=? AND user=?',inv.tenant,u.id))fail(403,'账号已停用，请联系企业管理员');
      transaction(db, () => {
        run('INSERT OR IGNORE INTO members VALUES(?,?,?)', inv.tenant, u.id, inv.role);
        run('UPDATE invites SET used=1 WHERE token=?', inv.token);
        audit(inv.tenant, u.id, '通过邀请码加入企业');
      });
      return { ok: true };
    }

    return undefined;
  };
}
