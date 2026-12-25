import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { modelRequest,generate } from '../modules/models/provider.mjs';
import { createApp } from '../server.mjs';

test('流式上限、空正文与中断有不同原因码',async()=>{
 let payload;
 const upstream=http.createServer(async(req,res)=>{for await(const c of req){};res.end(JSON.stringify(payload)+'\n');});
 await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
 try{
  for(const [message,code] of [[{done:true,done_reason:'length',message:{content:''}},'MODEL_OUTPUT_LIMIT'],[{done:true,message:{content:''}},'MODEL_EMPTY'],[{message:{content:'未完成'}},'MODEL_STREAM']]){
   payload=message;
   await assert.rejects(generate({mode:'local',protocol:'ollama',model:'fixture',baseUrl:'http://127.0.0.1:'+upstream.address().port},'',{mission:'测试'},'问题',[],[],()=>{}),e=>e.reasonCode===code);
  }
 }finally{await new Promise(r=>upstream.close(r));}
});

test('模型传输区分HTTP、JSON与超时，错误不包含供应方正文', async () => {
  const upstream=http.createServer((req,res)=>{
    if(req.url==='/timeout')return;
    if(req.url==='/http')res.statusCode=503;
    res.end('provider-private-body');
  });
  await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
  const config={mode:'local',baseUrl:'http://127.0.0.1:'+upstream.address().port};
  try {
    for(const [route,code] of [['/http','MODEL_HTTP'],['/json','MODEL_JSON'],['/timeout','MODEL_TIMEOUT']])
      await assert.rejects(modelRequest(config,'',route,undefined,{timeout:100}),e=>e.reasonCode===code&&!e.message.includes('provider-private-body'));
  } finally {upstream.closeAllConnections();await new Promise(r=>upstream.close(r));}
});

test('HTTP失败和验收历史的追踪编号可关联脱敏请求记录', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'diagnostic-test-'));
  const app=createApp({dataDir:dir});
  const upstream=http.createServer((req,res)=>{res.writeHead(503);res.end('provider-private-body');});
  await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+app.server.address().port;let cookie='';
  async function api(p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const v=await r.json();assert.equal(r.status,status,JSON.stringify(v));return v;}
  try {
    await api('/register','POST',{email:'trace@example.test',password:'fixture-password',name:'test',company:'fictional'});
    const base='/workspaces/'+(await api('/me')).workspaces[0].id;
    const ap=base+'/assistants/'+(await api(base+'/assistants','POST',{name:'trace',mission:'测试',grounded:false})).id;
    await api(ap+'/docs','POST',{name:'制度',access:'all',text:'虚构住宿标准500元'});
    await api(base+'/model','PUT',{mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:'+upstream.address().port,model:'test'});
    const failed=await api(ap+'/chat','POST',{question:'住宿标准',draft:true,mode:'model'},502);
    assert.equal(failed.reasonCode,'MODEL_HTTP');assert(failed.traceId);
    const trace=(await api(base+'/traces')).recent.find(t=>t.id===failed.traceId);
    assert.equal(trace.metadata.reasonCode,'MODEL_HTTP');
    assert(trace.metadata.timings.retrievalMs >= 0);assert(trace.metadata.timings.generationMs >= 0);
    assert(!JSON.stringify(trace).includes('住宿标准'));assert(!JSON.stringify(failed).includes('provider-private-body'));
    await api(ap+'/tests','POST',{question:'住宿标准',expected:'500'});
    const results=await api(ap+'/evaluate','POST',{mode:'model'});
    const history=(await api(ap+'/evaluation-runs'))[0];
    assert.equal(history.results[0].reasonCode,'MODEL_HTTP');assert.equal(history.results[0].traceId,results[0].traceId);
    assert(!JSON.stringify(history).includes('住宿标准'));
  }finally{await app.close();upstream.closeAllConnections();await new Promise(r=>upstream.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});
