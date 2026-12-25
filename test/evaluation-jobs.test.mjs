import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {createApp} from '../server.mjs';
const until=async f=>{const end=Date.now()+5000;while(!(await f())){if(Date.now()>end)throw Error('任务超时');await new Promise(r=>setTimeout(r,20));}};
test('持久验收：超过20题、幂等、取消、中断续跑与租户隔离',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'evaluation-jobs-'));let app,origin,cookie='',calls=0,hold=false,held;
 const model=http.createServer(async(q,r)=>{for await(const chunk of q){};calls++;if(hold){held=r;return;}r.end(JSON.stringify({message:{content:'500元'}}));});
 await new Promise(r=>model.listen(0,'127.0.0.1',r));
 const start=async()=>{app=createApp({dataDir:dir});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+app.server.address().port;};await start();
 async function api(p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 try{
 await api('/register','POST',{email:'jobs@example.test',password:'fixture-password',name:'test',company:'fictional'});
 const ownerCookie=cookie,base='/workspaces/'+(await api('/me')).workspaces[0].id;
 const ap=base+'/assistants/'+(await api(base+'/assistants','POST',{name:'jobs',mission:'测试',grounded:false})).id;
 await api(ap+'/docs','POST',{name:'标准',text:'住宿标准500元',access:'all'});
 for(let i=0;i<21;i++)await api(ap+'/tests','POST',{question:'住宿标准 '+i,expected:'500'});
 await t.test('后台完成21题且重复请求不再计费，历史与任务不含正文',async()=>{
 const job=await api(ap+'/evaluate','POST',{mode:'retrieval',background:true,requestKey:'21'});
 assert.equal(job.total,21);assert.equal((await api(ap+'/evaluate','POST',{mode:'retrieval',background:true,requestKey:'21'})).seq,job.seq);
 await until(async()=>(await api(ap+'/evaluation-jobs/'+job.seq)).state==='passed');
 const done=await api(ap+'/evaluation-jobs/'+job.seq);assert.equal(done.completed,21);assert(!JSON.stringify(done).includes('500'));
 assert.equal(app.db.prepare('SELECT payload FROM evaluation_jobs WHERE seq=?').get(job.seq).payload,'');
 });
 await api(base+'/model','PUT',{mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture'});
 await t.test('中断保留已完成题目，显式继续后不重复已完成调用',async()=>{
 const job=await api(ap+'/evaluate','POST',{mode:'model',background:true});
 await until(()=>calls>0);hold=true;
 await until(()=>app.db.prepare('SELECT completed FROM evaluation_jobs WHERE seq=?').get(job.seq).completed>0);
 await new Promise(r=>setTimeout(r,40));await app.close();await start();
 const interrupted=await api(ap+'/evaluation-jobs/'+job.seq);assert.equal(interrupted.state,'interrupted');assert(interrupted.completed>0&&interrupted.completed<21);
 const countBefore=calls;await new Promise(r=>setTimeout(r,200));assert.equal(calls,countBefore);
 hold=false;await api(ap+'/evaluation-jobs/'+job.seq+'/resume','POST',{});
 await until(async()=>(await api(ap+'/evaluation-jobs/'+job.seq)).state==='passed');
 assert.equal(calls-countBefore,21-interrupted.completed);
 });
 await t.test('取消关闭连接，撤权/跨租户不能读取或继续任务',async()=>{
 hold=true;const before=calls,job=await api(ap+'/evaluate','POST',{mode:'model',background:true});await until(()=>calls>before);
 await api(ap+'/evaluation-jobs/'+job.seq+'/cancel','POST',{});await until(()=>app.db.prepare('SELECT payload FROM evaluation_jobs WHERE seq=?').get(job.seq).payload==='');
 assert.equal((await api(ap+'/evaluation-jobs/'+job.seq)).state,'cancelled');
 cookie='';await api('/register','POST',{email:'other-jobs@example.test',password:'fixture-password',name:'other',company:'other'});
 await api(ap+'/evaluation-jobs/'+job.seq,'GET',undefined,403);cookie=ownerCookie;
 });
 await t.test('运行中修改题集使旧结果失效，不能用于发布',async()=>{
 hold=true;const before=calls,job=await api(ap+'/evaluate','POST',{mode:'model',background:true});await until(()=>calls>before);
 await api(ap+'/tests','POST',{question:'新增题目',expected:'500'});
 held.end(JSON.stringify({message:{content:'500元'}}));
 await until(async()=>(await api(ap+'/evaluation-jobs/'+job.seq)).state==='stale');
 assert.equal((await api(ap+'/evaluation-jobs/'+job.seq)).completed,0);
 assert.equal((await api(ap+'/acceptance')).ready,false);
 });
 await t.test('创建者撤权后晚到答案不记入任务结果',async()=>{
 const before=calls,job=await api(ap+'/evaluate','POST',{mode:'model',background:true});await until(()=>calls>before);
 const actor=(await api('/me')).user.id,tenant=base.split('/')[2];
 app.db.prepare("UPDATE members SET role='member' WHERE tenant=? AND user=?").run(tenant,actor);
 held.end(JSON.stringify({message:{content:'500元'}}));
 await until(()=>app.db.prepare('SELECT state FROM acceptance_runs WHERE seq=?').get(job.seq).state==='failed');
 assert.equal(app.db.prepare('SELECT completed FROM evaluation_jobs WHERE seq=?').get(job.seq).completed,0);
 await api(ap+'/evaluation-jobs/'+job.seq,'GET',undefined,403);
 app.db.prepare("UPDATE members SET role='owner' WHERE tenant=? AND user=?").run(tenant,actor);
 });
 }finally{await app.close();model.closeAllConnections();await new Promise(r=>model.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});
