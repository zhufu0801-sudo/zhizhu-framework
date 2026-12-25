import {groundedFixture} from './helpers/grounded-model.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {createApp} from '../server.mjs';import {createBudget,checkModelBudget} from '../modules/governance/budget.mjs';import {createScheduledBackup} from '../modules/storage/scheduled-backup.mjs';import {assertNoCloudSecrets,assertSourceDestination} from '../modules/security/classification.mjs';
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'zhizhu-hardening-'));
test('质量评审、账号恢复与资料密级集成',async t=>{
 const messages=[],dir=temp();const app=createApp({dataDir:dir,sendMail:async m=>messages.push(m),accountOrigin:'https://fixture.example'});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port,cookies={};
 const model=http.createServer(async(q,r)=>{let raw='';for await(const x of q)raw+=x;r.setHeader('Content-Type','application/json');r.end(JSON.stringify({message:{content:groundedFixture(JSON.parse(raw),'住宿标准500元 [1]')},prompt_eval_count:10,eval_count:10}));});await new Promise(r=>model.listen(0,'127.0.0.1',r));
 async function api(w,p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookies[w]||'','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookies[w]=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 try{
 await api('owner','/register','POST',{email:'owner@fixture.example',password:'fixture-password',name:'owner',company:'虚构'});
 const tenant=(await api('owner','/me')).workspaces[0].id,base='/workspaces/'+tenant,aid=(await api('owner',base+'/assistants','POST',{name:'评审',mission:'依据资料回答'})).id,ap=base+'/assistants/'+aid;
 const did=(await api('owner',ap+'/docs','POST',{name:'住宿制度',text:'住宿标准500元',access:'all'})).id;
 await api('owner',ap+'/tests','POST',{question:'住宿标准',expected:'500'});
 await api('owner',base+'/model','PUT',{mode:'local',protocol:'ollama',model:'fixture',baseUrl:'http://127.0.0.1:'+model.address().port});
 await t.test('人工评审门禁、加密证据、来源变化失效',async()=>{
 await api('owner',ap+'/quality','PUT',{revision:0,enabled:true});await api('owner',ap+'/evaluate','POST',{mode:'model'});
 assert.equal((await api('owner',ap+'/acceptance')).ready,false);
 let q=await api('owner',ap+'/quality');assert.equal(q.items.length,1);assert(q.items[0].sources[0].text.includes('500'));
 assert(!app.db.prepare('SELECT cipher FROM quality_reviews').get().cipher.includes('住宿'));
 await api('owner',ap+'/quality','POST',{seq:q.seq,checks:[{facts:true,citations:false,scope:true}]},400);
 await api('owner',ap+'/quality','POST',{seq:q.seq,checks:[{facts:true,citations:true,scope:true}]});assert.equal((await api('owner',ap+'/acceptance')).ready,true);
 const released=await api('owner',ap+'/publish','POST',{note:'fixture release'});
 await api('owner',ap+'/evaluate','POST',{mode:'model',target:released.id});
 assert.equal((await api('owner',ap+'/acceptance?target='+released.id)).ready,false);
 const historical=await api('owner',ap+'/quality?target='+released.id);
 assert.equal(historical.items.length,1);
 await api('owner',ap+'/quality?target='+released.id,'POST',{seq:historical.seq,checks:[{facts:true,citations:true,scope:true}]});
 assert.equal((await api('owner',ap+'/acceptance?target='+released.id)).ready,true);
 await api('owner',ap+'/releases','POST',{id:released.id});
 await api('owner',ap+'/docs/'+did+'/classification','PUT',{version:1,level:'restricted'});
 assert.equal((await api('owner',ap+'/acceptance')).ready,false);assert.equal((await api('owner',ap+'/quality')).items.length,0);
 await api('owner',ap+'/quality','POST',{seq:q.seq,checks:[{facts:true,citations:true,scope:true}]},409);
 const content=await api('owner',base+'/backup');await api('owner',base+'/restore','POST',content);
 const restored=(await api('owner',base+'/assistants')).find(x=>x.id!==aid);assert.equal((await api('owner',base+'/assistants/'+restored.id+'/docs'))[0].classification,'restricted');
 assert.equal((await api('owner',base+'/assistants/'+restored.id+'/quality')).policy.enabled,1);
 });
 await t.test('角色与企业隔离',async()=>{
 const inv=await api('owner',base+'/invites','POST',{role:'member'});await api('member','/register','POST',{email:'member@fixture.example',password:'fixture-password',name:'member',invite:inv.token});
 for(const endpoint of [ap+'/quality',base+'/budget',base+'/backup-status'])await api('member',endpoint,'GET',undefined,403);
 await api('member',ap+'/docs/'+did+'/classification','PUT',{version:2,level:'internal'},403);
 await api('other','/register','POST',{email:'other@fixture.example',password:'fixture-password',name:'other',company:'other'});await api('other',ap+'/quality','GET',undefined,403);
 });
 await t.test('邮箱验证、哈希单次令牌、密码重置撤销会话',async()=>{
 await api('owner','/account/request-verification','POST',{});const verify=messages.at(-1).text.split('#verify=')[1];assert(verify);assert(!app.db.prepare('SELECT token FROM account_tokens').get().token.includes(verify));
 await api('none','/account/verify','POST',{token:verify});assert.equal((await api('owner','/account/status')).verified,true);await api('none','/account/verify','POST',{token:verify},400);
 const a=await api('none','/account/request-reset','POST',{email:'owner@fixture.example'}),b=await api('none','/account/request-reset','POST',{email:'missing@fixture.example'});assert.deepEqual(a,b);
 const token=messages.at(-1).text.split('#reset=')[1];await api('none','/account/reset','POST',{token,password:'replacement-password'});
 await api('owner','/me','GET',undefined,401);await api('none','/account/reset','POST',{token,password:'replacement-password'},400);
 await api('owner','/login','POST',{email:'owner@fixture.example',password:'replacement-password'});
 await api('none','/account/request-reset','POST',{email:'member@fixture.example'});const expired=messages.at(-1).text.split('#reset=')[1];app.db.prepare('UPDATE account_tokens SET expires=0').run();await api('none','/account/reset','POST',{token:expired,password:'replacement-password'},400);
 });
 }finally{await app.close();await new Promise(r=>model.close(r));}
});
test('预算并发预留、失败保守记账、超额拒绝与正文检查',async()=>{
 const app=createApp({dataDir:temp()}),db=app.db;const get=(s,...p)=>db.prepare(s).get(...p),all=(s,...p)=>db.prepare(s).all(...p),run=(s,...p)=>db.prepare(s).run(...p);
 const b=createBudget({db,get,all,run,owner:()=>{},audit:()=>{}});let release;
 try{await b.routes({t:'t',m:{},u:{id:'u'},method:'PUT',body:{revision:0,enabled:true,dailyTokens:6000,reserveTokens:6000,dailyMicros:6000,microsPerThousand:1000}});
 const pending=b.track('t','chat',()=>new Promise(r=>{release=r;}));await assert.rejects(b.track('t','chat',async()=>({tokens:1})),/预算不足/);release({tokens:100});await pending;
 assert.equal((await b.routes({t:'t',m:{},method:'GET'})).usage.tokens,100);
 await b.routes({t:'t',m:{},u:{id:'u'},method:'PUT',body:{revision:1,enabled:true,dailyTokens:12000,reserveTokens:6000,dailyMicros:12000,microsPerThousand:1000}});
 await assert.rejects(b.track('t','chat',async()=>{checkModelBudget([{content:'x'.repeat(10000)}]);}),/上下文/);
 assert.equal((await b.routes({t:'t',m:{},method:'GET'})).usage.tokens,6100);
 assert.throws(()=>assertNoCloudSecrets({mode:'cloud'},{text:'-----BEGIN PRIVATE KEY-----'}),/阻止/);
 assert.doesNotThrow(()=>assertNoCloudSecrets({mode:'local'},{text:'-----BEGIN PRIVATE KEY-----'}));
 assert.throws(()=>assertSourceDestination(()=>({level:'restricted'}),'t','a',[{id:'d'}],{mode:'cloud'}),/机密/);
 }finally{await b.close();await app.close();}
});
test('告警投递有限重试、持久状态和无正文载荷',async()=>{
 const app=createApp({dataDir:temp()}),db=app.db,seen=[];
 const get=(s,...p)=>db.prepare(s).get(...p),all=(s,...p)=>db.prepare(s).all(...p),run=(s,...p)=>db.prepare(s).run(...p);
 const b=createBudget({db,get,all,run,owner:()=>{},audit:()=>{},deliverAlert:async event=>{seen.push(event);if(seen.length===1)throw Error('fixture failure');}});
 try{
 b.alert('tenant','request_failed');b.alert('tenant','request_failed');assert.equal(all('SELECT * FROM system_alerts').length,1);
 for(let i=0;i<60&&seen.length<1;i++)await new Promise(r=>setTimeout(r,25));
 assert.equal(seen.length,1);assert.equal(get('SELECT state FROM alert_delivery').state,'pending');
 run('UPDATE alert_delivery SET next=0');
 for(let i=0;i<60&&seen.length<2;i++)await new Promise(r=>setTimeout(r,25));
 assert.equal(get('SELECT state FROM alert_delivery').state,'delivered');assert.deepEqual(Object.keys(seen[0]).sort(),['created','id','kind','tenant']);
 }finally{await b.close();await app.close();}
});
test('定时备份执行、恢复校验与只轮换自身归档',async()=>{
 const root=temp(),dataDir=path.join(root,'data'),directory=path.join(root,'backups'),app=createApp({dataDir});let backup;
 try{fs.mkdirSync(directory);fs.writeFileSync(path.join(directory,'keep.txt'),'untouched');backup=createScheduledBackup({dataDir,directory,password:'fixture-backup-password',intervalMs:60000,keep:1});
 await backup.run();await backup.run();assert(backup.status().lastSuccess);assert.equal(fs.readdirSync(directory).filter(n=>n.endsWith('.zzbackup')).length,1);assert.equal(fs.readFileSync(path.join(directory,'keep.txt'),'utf8'),'untouched');
 assert.throws(()=>createScheduledBackup({dataDir,directory:dataDir,password:'fixture-backup-password'}),/独立/);
 }finally{await backup?.close();await app.close();}
});
test('定时备份：启动后发现到期就做，不从启动重新数一整个间隔；刚做过或刚失败就不做',async()=>{
 const root=temp(),dataDir=path.join(root,'data'),directory=path.join(root,'backups'),app=createApp({dataDir});let backup;
 const options={dataDir,directory,password:'fixture-backup-password',intervalMs:86400000,keep:3,startDelayMs:20};
 const files=()=>fs.readdirSync(directory).filter(n=>n.endsWith('.zzbackup')).length;
 const wait=async(check)=>{for(let i=0;i<200;i++){if(check())return true;await new Promise(r=>setTimeout(r,25));}return false;};
 try{
  // Never backed up: the first one is made soon after start, though the interval is a day.
  backup=createScheduledBackup(options);assert.equal(backup.status().lastSuccess,null);
  assert(await wait(()=>backup.status().lastSuccess&&!backup.status().running));assert.equal(files(),1);
  // Restarted right after (an update): the day-old rule holds, nothing new is made.
  await backup.close();backup=createScheduledBackup(options);await new Promise(r=>setTimeout(r,300));assert.equal(files(),1);
  // The last good one is older than the interval: made again after the next start.
  await backup.close();const statusFile=path.join(dataDir,'backup-status.json'),saved=JSON.parse(fs.readFileSync(statusFile,'utf8'));
  fs.writeFileSync(statusFile,JSON.stringify({...saved,lastSuccess:new Date(Date.now()-2*86400000).toISOString()}));
  backup=createScheduledBackup(options);assert(await wait(()=>files()===2&&!backup.status().running));
  // Old and just failed: it waits before trying again.
  await backup.close();fs.writeFileSync(statusFile,JSON.stringify({...JSON.parse(fs.readFileSync(statusFile,'utf8')),lastSuccess:new Date(Date.now()-2*86400000).toISOString(),lastFailure:new Date().toISOString()}));
  backup=createScheduledBackup(options);await new Promise(r=>setTimeout(r,300));assert.equal(files(),2);
 }finally{await backup?.close();await app.close();}
});
