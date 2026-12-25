import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';import {generate} from '../modules/models/provider.mjs';import {generationSettings} from '../modules/models/config.mjs';
test('本地与兼容API生成参数进入真实HTTP；超窗输入发出前拒绝',async()=>{
 const received=[],model=http.createServer(async(q,r)=>{let raw='';for await(const c of q)raw+=c;received.push(JSON.parse(raw));r.end(JSON.stringify({message:{content:'已连接'},choices:[{message:{content:'已连接'},finish_reason:'stop'}]}));});await new Promise(r=>model.listen(0,'127.0.0.1',r));
 const config={mode:'local',baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture',outputTokens:1024,contextTokens:16384,timeoutSeconds:10};
 try{
  await generate({...config,protocol:'ollama'},'',{mission:'连接测试'},'请回复已连接',[]);assert.equal(received[0].options.num_predict,1024);assert.equal(received[0].options.num_ctx,16384);
  await generate({...config,protocol:'compatible',tokenParameter:'max_completion_tokens',temperatureMode:'omit'},'',{mission:'连接测试'},'请回复已连接',[]);
  assert.equal(received[1].max_completion_tokens,1024);assert.equal(received[1].max_tokens,undefined);assert.equal(received[1].temperature,undefined);
  await assert.rejects(generate({...config,protocol:'compatible'},'',{mission:'测试'},'全文',[{text:'字'.repeat(20000)}]),e=>e.status===413);assert.equal(received.length,2);
  for(const bad of [{outputTokens:-1},{contextTokens:8192,outputTokens:4096},{timeoutSeconds:0},{temperatureMode:'unsafe'},{tokenParameter:'other'}])assert.throws(()=>generationSettings(bad));
 }finally{await new Promise(r=>model.close(r));}
});
test('模型配置有独立版本和并发检查，密钥不回显，清理审计不会改变既有验收指纹',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'model-config-')),app=createApp({dataDir:dir});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;let cookie='';
 const api=async(p,method='GET',body,status=200)=>{const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;};
 try{
  await api('/register','POST',{email:'models@example.test',password:'fixture-password',name:'owner',company:'虚构模型测试'});
  const tenant=(await api('/me')).workspaces[0].id,base='/workspaces/'+tenant;
  const config={mode:'local',protocol:'compatible',baseUrl:'http://127.0.0.1:65500/v1',model:'fixture',apiKey:'fiction-key-for-test',outputTokens:2048,contextTokens:16384,timeoutSeconds:20};
  await api(base+'/model','PUT',config);let saved=await api(base+'/model');assert.equal(saved.revision,1);assert(saved.hasKey);assert(!JSON.stringify(saved).includes(config.apiKey));assert.equal(saved.outputTokens,2048);
  await api(base+'/model','PUT',{...config,revision:0},409);
  const aid=(await api(base+'/assistants','POST',{name:'验收',mission:'依据原文'})).id,ap=base+'/assistants/'+aid;
  await api(ap+'/docs','POST',{name:'制度',text:'住宿标准500元。',access:'all'});await api(ap+'/tests','POST',{question:'住宿标准',expected:'500'});
  await api(ap+'/evaluate','POST',{mode:'retrieval'});assert((await api(ap+'/evaluation-runs'))[0].currentDraft);
  app.db.prepare('DELETE FROM audits WHERE tenant=?').run(tenant);assert((await api(ap+'/evaluation-runs'))[0].currentDraft);
  await api(base+'/model','PUT',{...config,apiKey:'',revision:1});saved=await api(base+'/model');assert.equal(saved.revision,2);assert(saved.hasKey);assert(!(await api(ap+'/evaluation-runs'))[0].currentDraft);
  await api(base+'/model','PUT',{...config,apiKey:'',baseUrl:'http://127.0.0.1:65501/v1',revision:2});assert.equal((await api(base+'/model')).hasKey,false);
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
