import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';

test('员工停用恢复、批量原子性、密码恢复及会话隔离',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zz-people-')),app=createApp({dataDir:dir}),cookies={};
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;
 async function api(w,p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookies[w]||'','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookies[w]=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 const password='fixture-password';
 try{
 await api('o','/register','POST',{email:'owner@example.test',password,name:'owner',company:'fixture'});
 const me=await api('o','/me'),tenant=me.workspaces[0].id,base='/workspaces/'+tenant;
 const inv=await api('o',base+'/invites','POST',{role:'editor'});
 await api('m','/register','POST',{email:'member@example.test',password,name:'member',invite:inv.token});
 const uid=(await api('m','/me')).user.id;
 const dep=await api('o',base+'/departments','POST',{name:'fixture-department'});
 await api('o',base+'/departments/'+dep.id,'PUT',{revision:1,users:[uid]});
 const preview=async active=>(await api('o',base+'/people/status-preview','POST',{rows:[{email:'member@example.test',active}]})).rows;
 await t.test('静态入口经HTTP可加载，非管理员与跨企业成员不能管理',async()=>{
 for(const p of ['/people','/people.js'])assert.equal((await fetch(origin+p)).status,200);
 await api('m',base+'/people','GET',undefined,403);
 await api('o',base+'/people/status-preview','POST',{rows:[{email:'foreign@example.test',active:false}]},400);
 await api('o',base+'/people/status-preview','POST',{rows:[{email:'owner@example.test',active:false}]},403);
 });
 let old;
 await t.test('批量失败整体回滚；停用清会话、令牌及部门授权',async()=>{
 old=await preview(false);
 await api('o',base+'/people/status','PUT',{confirm:true,rows:[...old,{user:me.user.id,wasActive:true,active:false,revision:0}]},403);
 assert(app.db.prepare('SELECT user FROM members WHERE tenant=? AND user=?').get(tenant,uid));
 app.db.prepare('INSERT INTO account_tokens VALUES(?,?,?,?,0)').run('fixture-reset',uid,'reset',Date.now()+60000);
 await api('o',base+'/people/status','PUT',{confirm:true,rows:old});
 await api('m','/me','GET',undefined,401);
 await api('m','/login','POST',{email:'member@example.test',password},403);
 assert.equal(app.db.prepare('SELECT COUNT(*) n FROM account_tokens WHERE user=?').get(uid).n,0);
 assert.equal(app.db.prepare('SELECT COUNT(*) n FROM department_members WHERE user=?').get(uid).n,0);
 });
 await t.test('恢复原角色和有效部门，旧预览无法重放',async()=>{
 await api('o',base+'/people/status','PUT',{confirm:true,rows:await preview(true)});
 await api('m','/login','POST',{email:'member@example.test',password});
 assert.equal((await api('m','/me')).workspaces[0].role,'editor');
 assert(app.db.prepare('SELECT user FROM department_members WHERE user=? AND department=?').get(uid,dep.id));
 await api('o',base+'/people/status','PUT',{confirm:true,rows:old},409);
 });
 await t.test('无SMTP恢复需管理员密码，链接仅用一次且撤销旧会话',async()=>{
 await api('o',base+'/people/'+uid+'/recovery','POST',{currentPassword:'wrong'},401);
 const recovery=await api('o',base+'/people/'+uid+'/recovery','POST',{currentPassword:password});
 await api('m','/me','GET',undefined,401);
 const token=new URLSearchParams(recovery.link.split('#')[1]).get('reset');
 await api('anon','/account/reset','POST',{token,password:'new-fixture-password'});
 await api('anon','/account/reset','POST',{token,password:'other-fixture-password'},400);
 await api('m','/login','POST',{email:'member@example.test',password:'new-fixture-password'});
 });
 await t.test('只列出和撤销本人的会话；闲置30分钟失效',async()=>{
 await api('m2','/login','POST',{email:'member@example.test',password:'new-fixture-password'});
 const sessions=await api('m','/account/sessions');assert.equal(sessions.length,2);assert(sessions.every(s=>!('token' in s)));
 await api('o','/account/revoke-session','POST',{id:sessions[0].id},404);
 await api('m','/account/logout-all','POST',{});await api('m2','/me','GET',undefined,401);
 await api('m','/login','POST',{email:'member@example.test',password:'new-fixture-password'});
 app.db.prepare('UPDATE session_activity SET last_seen=? WHERE token IN (SELECT token FROM sessions WHERE user=?)').run(Date.now()-31*60000,uid);
 await api('m','/me','GET',undefined,401);
 // What a page asks by itself (live updates, "still open" pings) does not keep the session going.
 await api('m','/login','POST',{email:'member@example.test',password:'new-fixture-password'});
 app.db.prepare('UPDATE session_activity SET last_seen=? WHERE token IN (SELECT token FROM sessions WHERE user=?)').run(Date.now()-20*60000,uid);
 const quiet=await fetch(origin+'/api/me',{headers:{Origin:origin,Cookie:cookies.m,'X-Zhizhu-Background':'1'}});assert.equal(quiet.status,200);
 assert(Date.now()-app.db.prepare('SELECT MAX(last_seen) t FROM session_activity WHERE token IN (SELECT token FROM sessions WHERE user=?)').get(uid).t>19*60000);
 await api('m','/me');
 assert(Date.now()-app.db.prepare('SELECT MAX(last_seen) t FROM session_activity WHERE token IN (SELECT token FROM sessions WHERE user=?)').get(uid).t<60000);
 });
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('闲置多久退出可以由部署的人设定：默认 30 分钟；设了就按设的；不合理的值回到默认或被限制在 5 分钟到 7 天', async (t) => {
 const { sessionIdle } = await import('../modules/identity/service.mjs');
 // Edge: nothing, nonsense, zero and negative fall back to 30; too short and too long are held to the bounds.
 assert.deepEqual([undefined, '', 'abc', 0, -5, 1, 5, 45, '720', 10080, 999999].map(sessionIdle), [30, 30, 30, 30, 30, 5, 5, 45, 720, 10080, 10080]);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zz-idle-')),app=createApp({dataDir:dir,sessionIdleMinutes:'720'});let cookie='';
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;
 const api=async(p,method='GET',body,status=200)=>{const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];assert.equal(r.status,status,p);return r.json();};
 const idle=(minutes)=>app.db.prepare('UPDATE session_activity SET last_seen=?').run(Date.now()-minutes*60000);
 try{
  await api('/register','POST',{email:'owner@example.test',password:'fixture-password',name:'owner',company:'fixture'});
  // Normal: with 12 hours set, half an hour and eleven hours without a click are still logged in.
  idle(31);await api('/me');
  idle(11*60);await api('/me');
  // The account page names the set length, and lists another session that is still good after eleven hours.
  assert.equal((await api('/account/status')).idleMinutes,720);
  await api('/login','POST',{email:'owner@example.test',password:'fixture-password'});
  idle(11*60);assert.equal((await api('/account/sessions')).length,2);
  // Past the set length the session ends, and it is gone for good, not only refused once.
  idle(12*60+1);await api('/me','GET',undefined,401);
  // (One is left: the other device's, which has not been used since.)
  assert.equal(app.db.prepare('SELECT count(*) n FROM sessions').get().n,1);
  // No way in without logging in again.
  await api('/login','POST',{email:'owner@example.test',password:'wrong-password'},401);
  await api('/me','GET',undefined,401);
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
