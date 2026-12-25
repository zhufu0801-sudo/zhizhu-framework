import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {createApp} from '../server.mjs';
test('验收历史：失败分类、权限、失效与持久化',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'evaluation-history-'));let app=createApp({dataDir:dir}),origin;const cookies={};
 const start=async()=>{await new Promise(r=>app.server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+app.server.address().port;};await start();
 const model=http.createServer((q,r)=>{r.writeHead(503);r.end('secret-provider-body');});await new Promise(r=>model.listen(0,'127.0.0.1',r));
 async function api(w,p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookies[w]||'','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookies[w]=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 try{
 await api('owner','/register','POST',{email:'history@test.example',password:'fixture-password',name:'owner',company:'fictional'});
 const tenant=(await api('owner','/me')).workspaces[0].id,base='/workspaces/'+tenant;
 const aid=(await api('owner',base+'/assistants','POST',{name:'history',mission:'依据资料回答'})).id,ap=base+'/assistants/'+aid;
 await api('owner',ap+'/docs','POST',{name:'制度',text:'住宿标准为500元。',access:'all'});
 await api('owner',ap+'/tests','POST',{question:'住宿标准',expected:'500'});
 await t.test('成功与关键词失败分开，历史不包含正文或指纹',async()=>{
 await api('owner',ap+'/evaluate','POST',{mode:'retrieval'});
 let rows=await api('owner',ap+'/evaluation-runs');assert.equal(rows[0].releaseEligible,true);assert.equal(rows[0].results[0].outcome,'passed');assert(!JSON.stringify(rows).includes('500'));assert(!('fingerprint'in rows[0]));
 await api('owner',ap+'/tests','POST',{question:'住宿标准',expected:'999'});
 rows=await api('owner',ap+'/evaluation-runs');assert.equal(rows[0].currentDraft,false);assert.equal(rows[0].releaseEligible,false);
 await api('owner',ap+'/evaluate','POST',{mode:'retrieval'});rows=await api('owner',ap+'/evaluation-runs');assert(rows[0].results.some(x=>x.outcome==='keyword_mismatch'));assert.equal(rows[0].releaseEligible,false);
 });
 await t.test('请求失败不保存供应方正文，旧格式兼容，超期不认可',async()=>{
 await api('owner',base+'/model','PUT',{mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture'});
 await api('owner',ap+'/evaluate','POST',{mode:'model'});
 let rows=await api('owner',ap+'/evaluation-runs');assert(rows[0].results.every(x=>x.outcome==='request_failed'));
 const raw=app.db.prepare('SELECT results FROM acceptance_runs WHERE seq=?').get(rows[0].seq).results;assert(!raw.includes('secret-provider-body'));
 app.db.prepare('UPDATE acceptance_runs SET results=?,finished=? WHERE seq=?').run('[{"test":"old","pass":false}]','2000-01-01T00:00:00Z',rows[0].seq);
 rows=await api('owner',ap+'/evaluation-runs');assert.equal(rows[0].results[0].outcome,'unknown');assert.equal(rows[0].within24Hours,false);
 await app.close();app=createApp({dataDir:dir});await start();assert.equal((await api('owner',ap+'/evaluation-runs')).length,3);
 });
 await t.test('企业、助手、角色隔离与只读',async()=>{
 await api('other','/register','POST',{email:'other-history@test.example',password:'fixture-password',name:'other',company:'other'});
 await api('other',ap+'/evaluation-runs','GET',undefined,403);
 const invite=await api('owner',base+'/invites','POST',{role:'member'});
 await api('member','/register','POST',{email:'member-history@test.example',password:'fixture-password',name:'member',invite:invite.token});
 await api('member',ap+'/evaluation-runs','GET',undefined,403);
 const another=(await api('owner',base+'/assistants','POST',{name:'another',mission:'测试'})).id;assert.deepEqual(await api('owner',base+'/assistants/'+another+'/evaluation-runs'),[]);
 const before=app.db.prepare('SELECT * FROM acceptance_runs ORDER BY seq').all();await api('owner',ap+'/evaluation-runs');assert.deepEqual(app.db.prepare('SELECT * FROM acceptance_runs ORDER BY seq').all(),before);
 });
 }finally{await app.close();await new Promise(r=>model.close(r));}
});
