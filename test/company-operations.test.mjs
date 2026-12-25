import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';import crypto from 'node:crypto';
import {createApp} from '../server.mjs';import {acquireInstance} from '../modules/storage/instance.mjs';import {createScheduledBackup} from '../modules/storage/scheduled-backup.mjs';
import {groundedFixture} from './helpers/grounded-model.mjs';
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'company-ops-'));
test('实例锁拒绝同一数据目录，并在关闭后允许再次启动',async()=>{
 const dir=temp();let release;
 try{release=await acquireInstance(dir);await assert.rejects(acquireInstance(path.join(dir,'.')),/已有服务/);await release();release=await acquireInstance(dir);}
 finally{await release?.();fs.rmSync(dir,{recursive:true,force:true});}
});
test('备份在子进程验证，HTTP保持响应，成功与失败状态跨重启保留',async()=>{
 const root=temp(),dataDir=path.join(root,'data'),directory=path.join(root,'backups'),app=createApp({dataDir});let backup,failures=0;
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;
 const options={dataDir,directory,password:'fixture-backup-password',keep:1,intervalMs:60000,onFailure:()=>failures++};
 try{
  app.db.exec('CREATE TABLE fixture_blob(value BLOB)');app.db.prepare('INSERT INTO fixture_blob VALUES(?)').run(crypto.randomBytes(12*1024*1024));
  backup=createScheduledBackup(options);let running=true,count=0,maxMs=0;
  const pending=backup.run().finally(()=>{running=false;});
  while(running){const start=performance.now();const r=await fetch(origin+'/api/ready');assert.equal(r.status,200);maxMs=Math.max(maxMs,performance.now()-start);count++;await new Promise(r=>setTimeout(r,10));}
  await pending;assert(count>=2);assert(maxMs<1500,'HTTP被备份长时间阻塞');const success=backup.status().lastSuccess;assert(success);
  await backup.close();backup=createScheduledBackup(options);assert.equal(backup.status().lastSuccess,success);
  fs.renameSync(path.join(dataDir,'master.key'),path.join(dataDir,'master-fixture.key'));
  await assert.rejects(backup.run(),/备份或恢复校验失败/);assert.equal(failures,1);const failed=backup.status().lastFailure;assert(failed);
  await backup.close();backup=createScheduledBackup(options);assert.equal(backup.status().lastFailure,failed);assert.equal(backup.status().lastSuccess,success);
  assert.equal(fs.readdirSync(directory).filter(f=>f.endsWith('.zzbackup')).length,1);assert(!fs.readdirSync(directory).some(f=>f.endsWith('.pending')||f.startsWith('.verify-')));
 }finally{await backup?.close();await app.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('本地及兼容API生成诊断计入预算，持久结果按版本失效，运行诊断限管理员',async()=>{
 const dir=temp(),received=[],app=createApp({dataDir:dir});let invalid=false;
 const model=http.createServer(async(q,r)=>{let raw='';for await(const b of q)raw+=b;const request=JSON.parse(raw);received.push(request);const answer=invalid?'':groundedFixture(request,'连接状态为正常。 [1]');r.end(JSON.stringify({message:{content:answer},choices:[{message:{content:answer},finish_reason:'stop'}],eval_count:20,prompt_eval_count:10,usage:{total_tokens:30}}));});
 await Promise.all([new Promise(r=>app.server.listen(0,'127.0.0.1',r)),new Promise(r=>model.listen(0,'127.0.0.1',r))]);
 const origin='http://127.0.0.1:'+app.server.address().port;let cookie='';
 async function api(p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 try{
  await api('/register','POST',{email:'owner@example.test',password:'fixture-password',name:'owner',company:'虚构诊断'});const t=(await api('/me')).workspaces[0].id,base='/workspaces/'+t;
  const conf={mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture'};
  for(const protocol of ['ollama','compatible']){
   await api(base+'/model','PUT',{...conf,protocol});assert.equal((await api(base+'/model')).check,null);
   await api(base+'/model/probe','POST',{},400);await api(base+'/model/probe','POST',{confirm:true});assert.equal((await api(base+'/model')).check.state,'passed');
  }
  assert.equal(received.length,2);assert(received.every(r=>JSON.stringify(r.messages).includes('虚构连接测试')));assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM request_traces WHERE kind='model_test'").get().n,2);
  let d=await api(base+'/diagnostics');assert.equal(d.database,'ready');assert.equal(d.model.check.state,'passed');assert.equal(d.mailConfigured,false);assert(!JSON.stringify(d).includes(conf.baseUrl));
  const aid=(await api(base+'/assistants','POST',{name:'限流测试',mission:'依据资料'})).id,ap=base+'/assistants/'+aid;
  await api(ap+'/docs','POST',{name:'连接',text:'连接状态为正常。',access:'all'});
  const quota={revision:0,dailyRequests:1000,concurrentRequests:4,modelRequestsPerMinute:1,embeddingRequestsPerMinute:2,retentionDays:0,storeHistory:true};
  await api(base+'/governance','PUT',quota);await api(ap+'/chat','POST',{question:'连接状态是什么？',mode:'model',draft:true});await api(ap+'/chat','POST',{question:'连接状态是什么？',mode:'model',draft:true},429);
  await api(base+'/governance','PUT',{...quota,revision:1,modelRequestsPerMinute:3});await api(ap+'/chat','POST',{question:'连接状态是什么？',mode:'model',draft:true});assert.equal((await api(base+'/governance')).embeddingRequestsPerMinute,2);
  await api(base+'/governance','PUT',{...quota,revision:2,modelRequestsPerMinute:0},400);
  invalid=true;await api(base+'/model/probe','POST',{confirm:true},502);assert.equal((await api(base+'/model')).check.state,'failed');
  const inv=await api(base+'/invites','POST',{role:'member'});cookie='';await api('/register','POST',{email:'member@example.test',password:'fixture-password',name:'member',invite:inv.token});await api(base+'/diagnostics','GET',undefined,403);await api(base+'/model/probe','POST',{confirm:true},403);
 }finally{await app.close();await new Promise(r=>model.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});
