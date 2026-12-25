import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';
test('来源游标同步：事务、幂等、更新/删除即时撤销、人工编辑冲突',async()=>{
 let reply={cursor:'1',changes:[{id:'rule',version:1,deleted:false,title:'采购规则',content:'采购申请必须由主管审批。'}]},received;
 const remote=http.createServer(async(req,res)=>{let body='';for await(const c of req)body+=c;received={url:req.url,body:JSON.parse(body)};res.setHeader('Content-Type','application/json');res.end(JSON.stringify(reply));});await new Promise(r=>remote.listen(0,'127.0.0.1',r));
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zz-sync-')),app=createApp({dataDir:dir});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;let cookie='';
 async function api(p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 try{
 await api('/register','POST',{email:'sync@example.test',name:'owner',password:'fixture-password',company:'fixture'});const base='/workspaces/'+(await api('/me')).workspaces[0].id;
 const aid=(await api(base+'/assistants','POST',{name:'采购助手',mission:'回答采购规则'})).id,ap=base+'/assistants/'+aid;
 await api(ap+'/exchange/connection','PUT',{revision:0,name:'fixture',mode:'local',baseUrl:'http://127.0.0.1:'+remote.address().port,knowledgeId:'fixture'});
 await api(ap+'/sync','PUT',{revision:0,enabled:false,hours:1,confirm:true});
 const sync=async(expected='completed')=>{await api(ap+'/sync/run','POST',{});for(let n=0;n<50;n++){const state=await api(ap+'/sync');if(!['queued','running'].includes(state.state)){assert.equal(state.state,expected,state.error);return state;}await new Promise(r=>setTimeout(r,100));}assert.fail('sync timed out');};
 await sync();assert.equal(received.url,'/changes');assert.equal(received.body.cursor,'');
 let doc=(await api(ap+'/docs'))[0];assert.equal(doc.access,'admin');assert.equal(doc.classification,'restricted');
 await api(ap+'/tests','POST',{question:'采购申请',expected:'主管'});await api(ap+'/evaluate','POST',{mode:'retrieval'});await api(ap+'/publish','POST',{});
 let answer=await api(ap+'/chat','POST',{question:'采购申请',mode:'retrieval'});assert.equal(answer.sources.length,1);
 reply={cursor:'2',changes:[{id:'rule',version:2,deleted:false,title:'采购规则',content:'采购申请必须由两位主管审批。'}]};await sync();assert.equal(received.body.cursor,'1');
 answer=await api(ap+'/chat','POST',{question:'采购申请',mode:'retrieval'});assert.equal(answer.sources.length,0);
 reply={cursor:'3',changes:[{id:'rule',version:2,deleted:false,title:'采购规则',content:'采购申请必须由两位主管审批。'}]};await sync();doc=(await api(ap+'/docs'))[0];assert.equal(doc.version,2);
 await api(ap+'/docs/'+doc.id,'PUT',{...doc,text:'采购申请已经人工修改。'});
 reply={cursor:'4',changes:[{id:'new',version:1,deleted:false,title:'不应部分提交',content:'这条不应部分提交。'},{id:'rule',version:3,deleted:true}]};await sync('failed');assert.equal((await api(ap+'/docs')).length,1);assert.equal(app.db.prepare('SELECT cursor FROM source_sync').get().cursor,'3');
 assert(app.db.prepare("SELECT id FROM system_alerts WHERE kind='source_sync_failed'").get());
 const conflict=(await api(ap+'/sync')).conflicts[0];
 await api(ap+'/sync/resolve','POST',{source:conflict.source,version:conflict.version,remoteVersion:conflict.remote_version,choice:'accept-upstream',confirm:true});
 await sync();assert.equal((await api(ap+'/docs')).length,1);assert.equal((await api(ap+'/docs'))[0].name,'不应部分提交');assert.equal(app.db.prepare('SELECT deleted FROM docs WHERE id=?').get(doc.id).deleted,1);
 }finally{await app.close();await new Promise(r=>remote.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});
