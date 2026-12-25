import crypto from 'node:crypto';import {hash,fail,now,str} from '../core/values.mjs';import {passwordHash,passwordCheck} from '../security/credentials.mjs';import {transaction} from '../storage/sqlite.mjs';
import {sessionIdle} from './service.mjs';
export function createAccount({db,get,all,run,rate,sendMail,accountOrigin,clientAddress,session,sessionIdleMinutes}){
 db.exec(`CREATE TABLE IF NOT EXISTS account_tokens(token TEXT PRIMARY KEY,user TEXT,purpose TEXT,expires INTEGER,used INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS verified_emails(user TEXT PRIMARY KEY,verified TEXT);`);
 if(sendMail&&(!accountOrigin||!/^https:\/\//.test(accountOrigin)))throw Error('邮件账号操作必须配置HTTPS公开地址');
 return async ({req,p,u,method,body})=>{
  if(p[1]!=='account')return;
  const action=p[2];
  if(action==='status'&&method==='GET')return {authenticated:!!u,configured:!!sendMail,verified:!!u&&!!get('SELECT user FROM verified_emails WHERE user=?',u.id),idleMinutes:sessionIdle(sessionIdleMinutes)};
  if(action==='sessions'&&method==='GET'){
    if(!u)fail(401,'请先登录');
    const token=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('zz_session='))?.slice(11);
    return all('SELECT s.token,s.expires,a.last_seen,a.created FROM sessions s LEFT JOIN session_activity a ON a.token=s.token WHERE s.user=? AND s.expires>? AND a.last_seen>? ORDER BY a.last_seen DESC',u.id,Date.now(),Date.now()-sessionIdle(sessionIdleMinutes)*60000).map(x=>({...x,token:undefined,id:hash(x.token),current:x.token===hash(token||'')}));
  }
  if(method!=='POST')fail(405,'仅支持POST操作');
  rate('account:'+clientAddress(req),10,60000);
  if(action==='logout-all'){
    if(!u)fail(401,'请先登录');
    run('DELETE FROM sessions WHERE user=?',u.id);return {ok:true};
  }
  if(action==='revoke-session'){
    if(!u)fail(401,'请先登录');
    const target=all('SELECT token FROM sessions WHERE user=?',u.id).find(x=>hash(x.token)===body.id);
    if(!target)fail(404,'会话不存在');run('DELETE FROM sessions WHERE token=?',target.token);return {ok:true};
  }
  if(action==='change-password'){
    if(!u)fail(401,'请先登录');
    rate('password-change:'+u.id,5,60000);
    const user=get('SELECT password FROM users WHERE id=?',u.id);
    if(!user||!await passwordCheck(body.currentPassword,user.password))fail(401,'当前密码错误');
    const password=await passwordHash(body.password);
    transaction(db,()=>{
      if(session(req)?.id!==u.id)fail(401,'会话已失效，请重新登录');
      if(run('UPDATE users SET password=? WHERE id=? AND password=?',password,u.id,user.password).changes!==1)fail(409,'账号已变化，请重新登录');
      run('DELETE FROM sessions WHERE user=?',u.id);run('DELETE FROM account_tokens WHERE user=?',u.id);
    });
    return {ok:true};
  }
  if(action==='request-reset'||action==='request-verification'){
    if(!sendMail)fail(503,'企业邮箱服务尚未配置');
    if(action==='request-verification'&&!u)fail(401,'请先登录');
    const email=action==='request-verification'?u.email:str(body.email,200).toLowerCase();
    rate('account-email:'+hash(email),3,3600000);
    const user=get('SELECT id,email FROM users WHERE email=?',email);
    if(user){
      const purpose=action==='request-reset'?'reset':'verify',token=crypto.randomBytes(32).toString('hex');
      run('DELETE FROM account_tokens WHERE expires<? OR (user=? AND purpose=?)',Date.now(),user.id,purpose);
      run('INSERT INTO account_tokens VALUES(?,?,?,?,0)',hash(token),user.id,purpose,Date.now()+15*60000);
      try{await sendMail({to:user.email,subject:purpose==='reset'?'重置企业账号密码 / パスワード再設定':'验证企业邮箱 / メール確認',text:`请仅在本人发起操作时使用此链接，15分钟内有效。\n${new URL('/account',accountOrigin).href}#${purpose}=${token}`});}
      catch{run('DELETE FROM account_tokens WHERE token=?',hash(token));}
    }
    return {ok:true,message:'如账号存在且邮件可投递，将收到操作链接'};
  }
  if(action==='reset'||action==='verify'){
    if(typeof body.token!=='string'||!/^[a-f0-9]{64}$/.test(body.token))fail(400,'链接无效或已过期');
    const token=hash(body.token), row=get('SELECT * FROM account_tokens WHERE token=? AND purpose=? AND used=0 AND expires>?',token,action,Date.now());
    if(!row)fail(400,'链接无效或已过期');
    const password=action==='reset'?await passwordHash(body.password):null;
    transaction(db,()=>{
      if(run('UPDATE account_tokens SET used=1 WHERE token=? AND used=0 AND expires>?',token,Date.now()).changes!==1)fail(400,'链接无效或已过期');
      if(action==='reset'){run('UPDATE users SET password=? WHERE id=?',password,row.user);run('DELETE FROM sessions WHERE user=?',row.user);run('DELETE FROM account_tokens WHERE user=?',row.user);}
      else run('INSERT OR REPLACE INTO verified_emails VALUES(?,?)',row.user,now());
    });
    return {ok:true};
  }
  fail(404,'接口不存在');
 };
}
