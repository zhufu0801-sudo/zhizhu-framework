import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';import {recoverOwner} from '../scripts/recover-owner.mjs';
test('无SMTP修改密码与管理员交接、最后管理员保护、本机恢复',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'account-owner-'));let app=createApp({dataDir:dir}),origin;const cookies={};
 const start=async()=>{await new Promise(r=>app.server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+app.server.address().port;};await start();
 async function api(w,p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookies[w]||'','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookies[w]=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 try{
 const password='fixture-password';await api('o','/register','POST',{email:'owner@example.test',password,name:'owner',company:'fictional'});
 const me=await api('o','/me'),tenant=me.workspaces[0].id,base='/workspaces/'+tenant,owner=me.user.id;
 const inv=await api('o',base+'/invites','POST',{role:'member'});
 await api('m','/register','POST',{email:'member@example.test',password,name:'member',invite:inv.token});
 const member=(await api('m','/me')).user.id;
 await t.test('旧密码和长度校验；成功撤销所有会话及恢复令牌',async()=>{
 await api('o2','/login','POST',{email:'owner@example.test',password});
 assert.equal((await api('o','/account/status')).configured,false);
 await api('o','/account/change-password','POST',{currentPassword:'wrong',password:'new-fixture-password'},401);
 await api('o','/account/change-password','POST',{currentPassword:password,password:'short'},400);
 app.db.prepare('INSERT INTO account_tokens VALUES(?,?,?,?,0)').run('fixture-token',owner,'reset',Date.now()+60000);
 await api('o','/account/change-password','POST',{currentPassword:password,password:'new-fixture-password'});
 await api('o2','/me','GET',undefined,401);await api('o','/me','GET',undefined,401);
 assert.equal(app.db.prepare('SELECT COUNT(*) n FROM account_tokens WHERE user=?').get(owner).n,0);
 await api('o','/login','POST',{email:'owner@example.test',password},401);
 await api('o','/login','POST',{email:'owner@example.test',password:'new-fixture-password'});
 });
 await t.test('增设管理员需当前密码；交接后不能撤销最后管理员',async()=>{
 await api('m',base+'/members/'+member,'PUT',{role:'owner',currentPassword:password},403);
 await api('o',base+'/members/'+member,'PUT',{role:'owner',currentPassword:'wrong'},401);
 await api('o',base+'/members/'+owner,'PUT',{role:'editor',currentPassword:'new-fixture-password'},409);
 await api('o',base+'/members/'+member,'PUT',{role:'owner',currentPassword:'new-fixture-password'});
 await api('m',base+'/members/'+owner,'PUT',{role:'editor',currentPassword:password});
 await api('o',base+'/members','GET',undefined,403);
 await api('m',base+'/members/'+member,'PUT',{role:'editor',currentPassword:password},409);
 await api('m',base+'/members/'+member,'DELETE',{},400);
 assert(app.db.prepare("SELECT action FROM audits WHERE tenant=?").all(tenant).some(a=>a.action.includes('owner → editor')));
 });
 await t.test('同一账号失败修改密码受限流',async()=>{
 for(let i=0;i<5;i++)await api('o','/account/change-password','POST',{currentPassword:'wrong',password:'new-fixture-password'},i<2?401:429);
 });
 await t.test('本机恢复只允许既有成员，并撤销旧会话及令牌',async()=>{
 await app.close();
 await assert.rejects(recoverOwner(dir,tenant,'missing@example.test','recovery-fixture-password'),/没有此成员/);
 await recoverOwner(dir,tenant,'owner@example.test','recovery-fixture-password');
 app=createApp({dataDir:dir});await start();
 await api('o','/me','GET',undefined,401);
 await api('o','/login','POST',{email:'owner@example.test',password:'recovery-fixture-password'});
 assert.equal((await api('o','/me')).workspaces[0].role,'owner');
 assert(app.db.prepare('SELECT action FROM audits WHERE tenant=?').all(tenant).some(a=>a.action.includes('服务器本机应急恢复')));
 });
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
