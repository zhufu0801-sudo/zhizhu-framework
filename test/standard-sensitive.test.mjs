import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';import {scanSensitive} from '../modules/security/sensitive.mjs';
test('敏感提示只返回脱敏位置和数量',()=>{const findings=scanSensitive('员工邮箱 alice@example.test\n电话13812345678');assert.equal(findings.length,2);assert(!JSON.stringify(findings).includes('alice@example.test'));assert.equal(findings.find(f=>f.kind==='phone').line,2);});
test('标准答案人工审核、精确匹配、无模型调用和来源变更失效；敏感导入确认',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zz-standard-')),app=createApp({dataDir:dir});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;let cookie='';
 async function api(p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 try{
 await api('/register','POST',{email:'standard@example.test',name:'owner',password:'fixture-password',company:'fixture'});const base='/workspaces/'+(await api('/me')).workspaces[0].id;
 const aid=(await api(base+'/assistants','POST',{name:'休假助手',mission:'回答休假问题'})).id,ap=base+'/assistants/'+aid;
 const doc=(await api(ap+'/docs','POST',{name:'年假制度',text:'入职满一年享有五天年假。',access:'all',category:'制度'})).id;
 const standard=await api(ap+'/standard-answers','POST',{question:'年假有几天',aliases:['年假天数'],answer:'入职满一年享有五天年假。',evidence:[{document:doc,quote:'入职满一年享有五天年假。'}]});
 assert(!(await api(ap)).docs.some(d=>d.kind==='standard'));
 await api(ap+'/standard-answers/'+standard.id+'/review','POST',{revision:1,confirm:true});
 await api(ap+'/tests','POST',{question:'年假天数',expected:'五天'});await api(ap+'/evaluate','POST',{mode:'retrieval'});await api(ap+'/publish','POST',{});
 const result=await api(ap+'/chat','POST',{question:'年假天数？',mode:'model'});assert.equal(result.generationUsed,false);assert.equal(result.sources[0].kind,'standard');assert.equal(result.answer,'入职满一年享有五天年假。\n\n[1]');
 const backup=await api(base+'/backup');await api(base+'/restore','POST',backup);
 const restored=(await api(base+'/assistants')).find(a=>a.id!==aid),restoredPath=base+'/assistants/'+restored.id;
 const drafts=await api(restoredPath+'/standard-answers');assert.equal(drafts.length,1);assert.equal(drafts[0].reviewed,0);assert.equal(drafts[0].valid,true);
 assert.notEqual(drafts[0].quotes[0].document,doc);assert.equal(drafts[0].quotes[0].document,drafts[0].quotes[0].source.id);
 await api(restoredPath+'/standard-answers/'+drafts[0].id+'/review','POST',{revision:1,confirm:true});
 await api(ap+'/docs/'+doc,'PUT',{name:'年假制度',version:1,access:'all',category:'制度',text:'入职满一年享有六天年假。'});
 assert(!(await api(ap)).docs.some(d=>d.kind==='standard'));
 const jobs=await api(ap+'/imports','POST',{name:'sensitive.txt',requestKey:'sensitive',base64:Buffer.from('联系邮箱 alice@example.test').toString('base64')});let detail;
 for(let n=0;n<50;n++){detail=await api(ap+'/imports/'+jobs.id);if(detail.state==='review')break;await new Promise(r=>setTimeout(r,50));}
 assert.equal(detail.sensitiveFindings[0].kind,'email');
 await api(ap+'/imports/'+jobs.id+'/commit','POST',{access:'all'},400);
 const saved=await api(ap+'/imports/'+jobs.id+'/commit','POST',{access:'all',confirmSensitive:true});assert.equal((await api(ap+'/docs')).find(d=>d.id===saved.id).classification,'restricted');
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
