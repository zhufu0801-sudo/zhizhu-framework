import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';
test('质量运营：检索对比、候选题人工确认、定时失败告警与复核',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zz-quality-')),app=createApp({dataDir:dir});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;let cookie='';
 async function api(p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 try{
 await api('/register','POST',{email:'quality@example.test',name:'owner',password:'fixture-password',company:'fixture'});const me=await api('/me'),base='/workspaces/'+me.workspaces[0].id;
 const aid=(await api(base+'/assistants','POST',{name:'采购助手',mission:'回答采购规则'})).id,ap=base+'/assistants/'+aid,qp=ap+'/quality-tools';
 const doc=(await api(ap+'/docs','POST',{name:'采购规则',category:'规则',access:'all',text:'采购申请必须由部门主管审批后提交。'})).id;
 for(const p of ['/quality-tools','/quality-tools.js'])assert.equal((await fetch(origin+p)).status,200);
 const diagnose=await api(qp+'/diagnose','POST',{question:'采购申请',compare:true});assert.equal(diagnose.results.length,7);assert.equal(diagnose.results[1].mode,'auto');assert.equal(diagnose.results[0].sources[0].id,doc);
 const draft=await api(qp+'/draft-tests','POST',{});assert.equal((await api(ap+'/tests')).length,0);
 await api(qp+'/commit-tests','POST',{previewId:draft.id,rows:draft.rows},400);
 await api(qp+'/commit-tests','POST',{previewId:draft.id,confirm:true,rows:draft.rows});assert.equal((await api(ap+'/tests')).length,1);
 await api(qp+'/commit-tests','POST',{previewId:draft.id,confirm:true,rows:draft.rows},409);
 await api(qp+'/schedule','PUT',{revision:0,enabled:true,intervalHours:1,mode:'model'},400);
 await api(qp+'/schedule','PUT',{revision:0,enabled:true,intervalHours:1,mode:'retrieval'});
 app.db.prepare('UPDATE quality_schedules SET next=0').run();
 const wait=async predicate=>{for(let n=0;n<70;n++){if(predicate())return;await new Promise(r=>setTimeout(r,100));}assert.fail('scheduled task timed out');};
 await wait(()=>app.db.prepare("SELECT seq FROM acceptance_runs WHERE state='passed'").get());
 const testId=(await api(ap+'/tests'))[0].id;await api(ap+'/tests/'+testId,'PUT',{question:'完全无关的问题',expected:'应当不存在的答案'});
 app.db.prepare('UPDATE quality_schedules SET next=0').run();
 await wait(()=>app.db.prepare("SELECT id FROM system_alerts WHERE kind='scheduled_evaluation_failed'").get());
 await api(qp+'/review','PUT',{doc,version:1,owner:me.user.id,due:'2027-01-01',reviewed:true});
 const dashboard=await api(qp);assert.equal(dashboard.reviews[0].reviewed_version,1);assert(!JSON.stringify(dashboard.metrics).includes('完全无关'));
 await api(qp+'/review','PUT',{doc,version:1,owner:me.user.id,due:'2027-99-01'},400);
 const outdated=await api(qp+'/draft-tests','POST',{});await api(ap+'/docs/'+doc,'PUT',{version:1,name:'采购规则',category:'规则',access:'all',text:'采购申请的新版本要求两位主管审批。'});
 await api(qp+'/commit-tests','POST',{previewId:outdated.id,confirm:true,rows:outdated.rows},409);
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
