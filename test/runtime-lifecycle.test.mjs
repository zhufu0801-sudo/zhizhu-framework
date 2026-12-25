import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
const until = async predicate => {
  const deadline=Date.now()+4000;
  while(!predicate()){if(Date.now()>deadline)throw Error('等待状态超时');await new Promise(r=>setTimeout(r,10));}
};

test('取消与停机关闭真实上游连接、释放配额，未完成导入可恢复', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lifecycle-test-'));
  let received=0,closed=0,parseStarted=false;
  const upstream=http.createServer(async(req,res)=>{
    for await(const chunk of req){};
    received++;res.once('close',()=>closed++);
    // Deliberately no answer: cancellation must end the connection, not wait for timeout.
  });
  await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
  let app=createApp({dataDir:dir,parseImport:(_name,_bytes,{signal})=>new Promise((resolve,reject)=>{
    parseStarted=true;signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});
  })});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  let origin='http://127.0.0.1:'+app.server.address().port,cookie='';
  const raw=(p,method='GET',body,signal)=>fetch(origin+'/api'+p,{method,signal,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  async function api(p,method='GET',body){const r=await raw(p,method,body);if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const v=await r.json();assert.equal(r.status,200,JSON.stringify(v));return v;}
  try {
    await api('/register','POST',{email:'life@example.test',password:'fixture-password',name:'test',company:'fictional'});
    const base='/workspaces/'+(await api('/me')).workspaces[0].id;
    const ap=base+'/assistants/'+(await api(base+'/assistants','POST',{name:'life',mission:'测试',grounded:false})).id;
    const doc=(await api(ap+'/docs','POST',{name:'制度',access:'all',text:'虚构住宿标准500元'})).id;
    await api(base+'/model','PUT',{mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:'+upstream.address().port,model:'test'});
    await t.test('客户端断开后停止生成，不写聊天历史并释放并发额度',async()=>{
      const controller=new AbortController();
      const pending=raw(ap+'/chat','POST',{question:'住宿标准',draft:true,mode:'model'},controller.signal).catch(()=>null);
      await until(()=>received===1);controller.abort();await pending;
      await until(()=>closed===1&&app.db.prepare('SELECT COUNT(*) n FROM request_traces').get().n===1);
      const traces=await api(base+'/traces');assert.equal(traces.active,0);assert.equal(traces.recent[0].metadata.reasonCode,'REQUEST_CANCELLED');
      assert.equal((await api(ap+'/chats')).length,0);
    });
    await t.test('取消持久Wiki任务会立即关闭上游连接且不落库',async()=>{
      const page=await api(ap+'/wiki','POST',{title:'取消测试',sourceIds:[doc]});
      await until(()=>received===2);
      await api(ap+'/wiki/'+page.id+'/cancel','POST',{});
      await until(()=>closed===2);
      const stored=app.db.prepare('SELECT body FROM wiki_pages WHERE id=?').get(page.id);
      assert.equal(stored.body,'');
      assert.equal(app.db.prepare('SELECT state FROM wiki_jobs WHERE id=?').get(page.jobId).state,'cancelled');
    });
    await t.test('停机幂等并取消HTTP及后台任务，数据库最后关闭，重启恢复解析',async()=>{
      const job=await api(ap+'/imports','POST',{name:'resume.txt',requestKey:'resume',base64:Buffer.from('恢复正文').toString('base64')});
      await until(()=>parseStarted);
      const wiki=await api(ap+'/wiki','POST',{title:'停机测试',sourceIds:[doc]});
      await until(()=>received===3);
      const pending=raw(ap+'/chat','POST',{question:'住宿标准',draft:true,mode:'model'}).then(async r=>({status:r.status,body:await r.json()})).catch(()=>null);
      await until(()=>received===4);
      const closing=app.close();assert.equal(app.close(),closing);
      await closing;await pending;await until(()=>closed===4);
      app=createApp({dataDir:dir});
      await new Promise(r=>app.server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+app.server.address().port;
      await until(()=>app.db.prepare('SELECT state FROM import_jobs WHERE id=?').get(job.id)?.state==='review');
      assert.equal((await api(ap+'/imports/'+job.id)).text,'恢复正文');
      assert.equal(app.db.prepare('SELECT state FROM wiki_jobs WHERE id=?').get(wiki.jobId).state,'failed');
      assert.equal(app.db.prepare('SELECT COUNT(*) n FROM chats').get().n,0);
    });
  } finally {await app.close();upstream.closeAllConnections();await new Promise(r=>upstream.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});
