import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';
test('文件更新保留身份和访问元数据，摘要失效，跨助手及并发旧版本均不覆盖',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'import-update-')),app=createApp({dataDir:dir,generateWiki:async()=>({answer:'旧政策为24个月 [1]。',tokens:10})});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;let cookie='';
 const call=async(p,method='GET',body,status=200)=>{const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const b=await r.json();if(status!==null)assert.equal(r.status,status,JSON.stringify(b));return status===null?{status:r.status,body:b}:b;};
 const wait=async(p,check)=>{for(let i=0;i<200;i++){const x=await call(p);if(check(x))return x;await new Promise(r=>setTimeout(r,20));}throw Error('timeout');};
 try{
  await call('/register','POST',{email:'update@example.test',password:'fixture-password',name:'owner',company:'虚构更新测试'});
  const base='/workspaces/'+(await call('/me')).workspaces[0].id;
  const aid=(await call(base+'/assistants','POST',{name:'更新测试',mission:'依据原文'})).id,ap=base+'/assistants/'+aid;
  await call(base+'/model','PUT',{mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:65500',model:'fixture'});
  const doc=await call(ap+'/docs','POST',{name:'政策.txt',text:'旧政策为24个月。',category:'制度',access:'all',expires:'2035-12-31'});
  await call(ap+'/docs/'+doc.id+'/classification','PUT',{version:1,level:'restricted'});
  const dep=await call(base+'/departments','POST',{name:'限定部门'});
  await call(base+'/departments/documents','PUT',{assistant:aid,doc:doc.id,version:2,restricted:true,departments:[dep.id]});
  const wiki=await call(ap+'/wiki','POST',{title:'旧政策摘要',sourceIds:[doc.id]});const page=await wait(ap+'/wiki/'+wiki.id,x=>x.jobs[0]?.state==='ready');
  const upload=async(text)=>{const j=await call(ap+'/imports','POST',{name:'政策.txt',requestKey:crypto.randomUUID(),base64:Buffer.from(text).toString('base64')});await wait(ap+'/imports/'+j.id,x=>x.state==='review');return j;};
  const j=await upload('新政策为36个月。');
  await call(ap+'/imports/'+j.id+'/commit','POST',{targetDocId:doc.id,targetVersion:3},400);
  await call(ap+'/imports/'+j.id+'/commit','POST',{targetDocId:doc.id,targetVersion:2,confirmUpdate:true},409);
  const otherAid=(await call(base+'/assistants','POST',{name:'其他助手',mission:'其他'})).id;
  const otherDoc=await call(base+'/assistants/'+otherAid+'/docs','POST',{name:'其他',text:'其他资料',access:'all'});
  await call(ap+'/imports/'+j.id+'/commit','POST',{targetDocId:otherDoc.id,targetVersion:1,confirmUpdate:true},404);
  const saved=await call(ap+'/imports/'+j.id+'/commit','POST',{targetDocId:doc.id,targetVersion:3,confirmUpdate:true});assert.equal(saved.id,doc.id);
  const updated=(await call(ap+'/docs')).find(d=>d.id===doc.id);
  assert.equal(updated.version,4);assert.equal(updated.text,'新政策为36个月。');assert.equal(updated.category,'制度');assert.equal(updated.expires,'2035-12-31');assert.equal(updated.classification,'restricted');assert(updated.departmentRestricted);assert.deepEqual(updated.departments,[dep.id]);
  const stale=await call(ap+'/wiki/'+wiki.id);assert.equal(stale.status,'stale');assert.equal(stale.body,page.body);
  await call(ap+'/imports/'+j.id+'/commit','POST',{targetDocId:doc.id,targetVersion:3,confirmUpdate:true});assert.equal((await call(ap+'/docs')).find(d=>d.id===doc.id).version,4);
  const first=await upload('并发甲政策。'),second=await upload('并发乙政策。');
  const results=await Promise.all([first,second].map(x=>call(ap+'/imports/'+x.id+'/commit','POST',{targetDocId:doc.id,targetVersion:4,confirmUpdate:true},null)));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const final=(await call(ap+'/docs')).find(d=>d.id===doc.id);assert.equal(final.version,5);assert.equal((await call(ap+'/docs')).length,1);
  const failed=[first,second][results.findIndex(x=>x.status===409)];assert.equal((await call(ap+'/imports/'+failed.id)).state,'review');
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
