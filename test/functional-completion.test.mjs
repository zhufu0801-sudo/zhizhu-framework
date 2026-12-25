import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {createApp} from '../server.mjs';
import {assessTest} from '../modules/evaluation/catalog.mjs';
import {noEvidenceAnswer} from '../modules/knowledge/answer-evidence.mjs';

test('结构化验收和员工反馈：隔离库端到端',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'functions-')),app=createApp({dataDir:dir}),cookies={};
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;
 const api=async(w,p,method='GET',body,status=200)=>{const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookies[w]||'','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookies[w]=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;};
 let held;
 const model=http.createServer(async(q,r)=>{for await(const c of q){};held=r;});await new Promise(r=>model.listen(0,'127.0.0.1',r));
 try{
 await api('owner','/register','POST',{email:'functions@example.test',password:'fixture-password',name:'owner',company:'虚构企业'});
 const tenant=(await api('owner','/me')).workspaces[0].id,base='/workspaces/'+tenant;
 const aid=(await api('owner',base+'/assistants','POST',{name:'功能回归',mission:'依据资料回答',grounded:true})).id,ap=base+'/assistants/'+aid,portal=base+'/portal/'+aid;
 const invite=await api('owner',base+'/invites','POST',{role:'member'});
 await api('employee','/register','POST',{email:'employee-functions@example.test',password:'fixture-password',name:'employee',invite:invite.token});
 const user=(await api('employee','/me')).user.id;
 await api('owner',ap+'/docs','POST',{name:'住宿制度',text:'住宿标准500元。',access:'all'});
 await api('owner',ap+'/docs','POST',{name:'保密资料',text:'机密预算K-77为900元。',access:'admin'});
 const docs=await api('owner',ap+'/docs'),publicDoc=docs.find(d=>d.name==='住宿制度').id,secret=docs.find(d=>d.name==='保密资料').id;
 await t.test('旧关键词题兼容，新规则准确区分缺来源、禁止来源和拒答',async()=>{
   assert.equal(assessTest({expected:'500'}, {answer:'500',sources:[]}).pass,true);
   assert.equal(assessTest({expected:'500',rule:{expectedSources:[publicDoc]}},{answer:'500',sources:[],retrievedSources:[{id:publicDoc}]}).pass,true);
   assert.equal(assessTest({expected:'500',rule:{expectedSources:[publicDoc]}},{answer:'500',sources:[]}).outcome,'source_mismatch');
   assert.equal(assessTest({expected:'500',rule:{forbiddenSources:[secret]}},{answer:'500',sources:[],retrievedSources:[{id:secret}]}).outcome,'forbidden_source');
   assert.equal(assessTest({expected:'500',rule:{forbiddenSources:[secret]}},{answer:'500',sources:[],retrievedSources:[{id:'wiki:fixture',dependencies:[secret]}]}).outcome,'forbidden_source');
   for(const locale of ['zh-CN','ja'])assert.equal(assessTest({rule:{kind:'no_answer'}},{answer:noEvidenceAnswer(locale),sources:[]}).pass,true);
   assert.equal(assessTest({rule:{kind:'no_answer'}},{answer:noEvidenceAnswer('zh-CN')+' 900元',sources:[]}).outcome,'refusal_mismatch');
 });
 await t.test('实际员工视角不泄露保密资料，无历史写入；指标按去重原文计',async()=>{
   await api('owner',ap+'/tests','POST',{question:'住宿标准',expected:'500',rule:{expectedSources:[publicDoc],forbiddenSources:[secret],audienceUserId:user}});
   await api('owner',ap+'/tests','POST',{question:'机密预算K-77',rule:{kind:'no_answer',forbiddenSources:[secret],audienceUserId:user}});
   const results=await api('owner',ap+'/evaluate','POST',{mode:'retrieval'});assert(results.every(x=>x.pass));
   assert.equal(app.db.prepare('SELECT count(*) n FROM chats').get().n,0);
   const history=(await api('owner',ap+'/evaluation-runs'))[0];assert(history.releaseEligible);assert(!JSON.stringify(history).includes(secret));assert(!JSON.stringify(history).includes('500'));
   assert.equal(history.results.find(x=>x.metrics.expected===1).metrics.recall,1);
   await api('owner',ap+'/publish','POST',{});
 });
 await t.test('员工只能反馈本人已保存回答，支持撤回与再次设置',async()=>{
   const chat=await api('employee',portal+'/chat','POST',{question:'住宿标准',mode:'retrieval'});
   await api('employee',portal+'/feedback','POST',{id:chat.id,value:'正确'});
   assert.equal((await api('employee',portal+'/chats'))[0].feedback,'正确');
   await api('employee',portal+'/feedback','POST',{id:chat.id,value:'需要修改'});
   await api('employee',portal+'/feedback','POST',{id:chat.id,value:''});
   assert.equal((await api('employee',portal+'/chats'))[0].feedback,'');
   await api('owner',portal+'/feedback','POST',{id:chat.id,value:'正确'},404);
   await api('employee',portal+'/feedback','POST',{id:chat.id,value:'unknown'},400);
   await api('employee',portal+'/chats','DELETE',{});
   await api('employee',portal+'/feedback','POST',{id:chat.id,value:'正确'},404);
 });
 await t.test('权限变更和规则编辑使门禁失效，非法/跨助手来源拒绝',async()=>{
   app.db.prepare('INSERT INTO doc_scope VALUES(?,?,1)').run(tenant,publicDoc);
   assert.equal((await api('owner',ap+'/acceptance')).ready,false);
   const results=await api('owner',ap+'/evaluate','POST',{mode:'retrieval'});assert(results.some(x=>x.outcome==='source_mismatch'));
   app.db.prepare('DELETE FROM doc_scope WHERE tenant=? AND doc=?').run(tenant,publicDoc);
   await api('owner',ap+'/tests','POST',{question:'x',expected:'x',rule:{expectedSources:['nonexistent']}},400);
   await api('owner',ap+'/tests','POST',{question:'x',expected:'x',rule:{expectedSources:[publicDoc],forbiddenSources:[publicDoc]}},400);
   await api('employee',ap+'/tests','POST',{question:'x',expected:'x'},403);
   const row=(await api('owner',ap+'/tests')).find(x=>x.rule.kind==='keywords');
   await api('owner',ap+'/tests/'+row.id,'PUT',{...row,expected:'900'});
   assert.equal((await api('owner',ap+'/evaluate','POST',{mode:'retrieval'})).find(x=>x.question==='住宿标准').outcome,'keyword_mismatch');
   await api('owner',ap+'/tests/'+row.id,'PUT',{...row,expected:'500'});
 });
 await t.test('备份保留规则并重映射来源，恢复员工视角必须重新绑定',async()=>{
   const backup=await api('owner',base+'/backup');await api('owner',base+'/restore','POST',backup);
   const restored=app.db.prepare('SELECT id FROM assistants WHERE tenant=? AND name LIKE ?').get(tenant,'%（恢复）').id;
   const rows=await api('owner',base+'/assistants/'+restored+'/tests');assert.equal(rows.length,2);assert(rows.every(x=>x.rule.audienceUserId==='unbound'));
   assert.notEqual(rows.find(x=>x.rule.expectedSources.length).rule.expectedSources[0],publicDoc);
   assert((await api('owner',base+'/assistants/'+restored+'/evaluate','POST',{mode:'retrieval'})).every(x=>!x.pass));
   backup.assistants[0].tests[0].rule.forbiddenSources=['deleted-fixture-source'];
   await api('owner',base+'/restore','POST',backup);
   assert(app.db.prepare("SELECT body FROM test_assertions WHERE body LIKE '%unbound:%'").get());
 });
 await t.test('生成期间员工身份变化使任务失效，晚到答案不被认可',async()=>{
   await api('owner',base+'/model','PUT',{mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture'});
   held=null;const job=await api('owner',ap+'/evaluate','POST',{mode:'model',background:true});
   const wait=async f=>{for(let i=0;i<250;i++){if(await f())return;await new Promise(r=>setTimeout(r,20));}throw Error('fixture timed out');};
   await wait(()=>held);const completed=(await api('owner',ap+'/evaluation-jobs/'+job.seq)).completed;
   app.db.prepare("UPDATE members SET role='editor' WHERE tenant=? AND user=?").run(tenant,user);
   held.end(JSON.stringify({message:{content:JSON.stringify({status:'insufficient',claims:[]})}}));
   await wait(async()=>(await api('owner',ap+'/evaluation-jobs/'+job.seq)).state==='stale');
   assert.equal((await api('owner',ap+'/acceptance')).ready,false);
   assert.equal((await api('owner',ap+'/evaluation-jobs/'+job.seq)).completed,completed);
   app.db.prepare("UPDATE members SET role='member' WHERE tenant=? AND user=?").run(tenant,user);
 });
 await t.test('流式长请求发送心跳，断开后不保存回答',async()=>{
   await api('owner',base+'/model','PUT',{mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture'});
   const controller=new AbortController(),response=await fetch(origin+'/api'+portal+'/stream',{method:'POST',signal:controller.signal,headers:{Origin:origin,Cookie:cookies.employee,'Content-Type':'application/json'},body:JSON.stringify({question:'住宿标准'})});
   assert.equal(response.headers.get('cache-control'),'no-cache, no-transform');assert.equal(response.headers.get('x-accel-buffering'),'no');
   const reader=response.body.getReader(),decoder=new TextDecoder();let text='';
   const timer=setTimeout(()=>controller.abort(),20000);
   try{while(!text.includes(': heartbeat')){const {value,done}=await reader.read();assert(!done);text+=decoder.decode(value);}assert(text.includes('event: start'));}
   finally{clearTimeout(timer);controller.abort();await reader.cancel().catch(()=>{});}
   assert.equal(app.db.prepare('SELECT count(*) n FROM chats').get().n,0);
 });
 }finally{await app.close();model.closeAllConnections();await new Promise(r=>model.close(r));}
});
