import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
import { chunks } from '../modules/knowledge/chunks.mjs';
import { retrieve } from '../modules/knowledge/keyword-retriever.mjs';
import { noEvidenceAnswer } from '../modules/knowledge/answer-evidence.mjs';
import {groundedFixture} from './helpers/grounded-model.mjs';

test('精确型号不能用相近型号替代，短编号仍可召回', () => {
  const docs = [{id:'d',version:1,name:'虚构库存',access:'all',text:'A-010 库存为99件。\n\nA-01 库存为0件。'}];
  assert.deepEqual(retrieve('A-01库存是多少？',docs).map(s=>s.index),[2]);
  assert.equal(retrieve('A-019库存是多少？',docs).length,0);
  assert.equal(retrieve('A-01',docs)[0]?.index,2);
});

test('答案、引用、历史与草稿权限的HTTP回归', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'answer-integrity-'));
  let gate,entered,select,content='A-01库存为0件 [1]；A-010库存为99件 [2]。',finish='stop';
  let requests=0;
  const app=createApp({dataDir:dir,retriever:{async search({documents}) {
    if(gate){entered();await gate;}
    const pieces=documents.flatMap(chunks);
    return select ? select(pieces) : pieces;
  }}});
  const model=http.createServer(async(req,res)=>{
    let raw='';for await(const c of req)raw+=c;
    const b=JSON.parse(raw);requests++;
    const output=groundedFixture(b,content);
    const ollama=req.url==='/api/chat';
    res.setHeader('Content-Type',b.stream?(ollama?'application/x-ndjson':'text/event-stream'):'application/json');
    if(b.stream){
      const values=ollama?[{message:{content:output}},{done:true,done_reason:finish}]:[{choices:[{delta:{content:output}}]},{choices:[{finish_reason:finish}]}];
      for(const v of values)res.write(ollama?JSON.stringify(v)+'\n':'data: '+JSON.stringify(v)+'\n\n');
      res.end();
    }else res.end(JSON.stringify(ollama?{message:{content:output},done_reason:finish}:{choices:[{message:{content:output},finish_reason:finish}]}));
  });
  await new Promise(r=>model.listen(0,'127.0.0.1',r));
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+app.server.address().port,cookies={};
  async function call(who,p,method='GET',body,status=200){
    const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookies[who]||''},body:body===undefined?undefined:JSON.stringify(body)});
    if(r.headers.get('set-cookie'))cookies[who]=r.headers.get('set-cookie').split(';')[0];
    const v=await r.json();assert.equal(r.status,status,JSON.stringify(v));return v;
  }
  let base,ap,portal,editor;
  const ask=(who='owner',extra={},status=200)=>call(who,ap+'/chat','POST',{question:'查询虚构库存',mode:'model',draft:true,...extra},status);
  const count=()=>app.db.prepare('SELECT COUNT(*) n FROM chats').get().n;
  const config=protocol=>call('owner',base+'/model','PUT',{mode:'local',protocol,baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture'});
  try{
    await call('owner','/register','POST',{email:'owner@integrity.test',name:'owner',password:'fixture-password',company:'fictional'});
    base='/workspaces/'+(await call('owner','/me')).workspaces[0].id;
    const aid=(await call('owner',base+'/assistants','POST',{name:'虚构库存验收',mission:'仅按资料回答',grounded:true})).id;
    ap=base+'/assistants/'+aid;portal=base+'/portal/'+aid;
    const invite=await call('owner',base+'/invites','POST',{role:'editor'});
    await call('editor','/register','POST',{email:'editor@integrity.test',name:'editor',password:'fixture-password',invite:invite.token});
    editor=(await call('editor','/me')).user.id;
    await call('owner',ap+'/docs','POST',{name:'虚构库存表',access:'all',text:'A-01库存为0件。\n\nA-010库存为99件。'});
    await call('owner',ap+'/tests','POST',{question:'库存',expected:'0件'});
    await call('owner',ap+'/evaluate','POST',{mode:'retrieval'});
    await call('owner',ap+'/publish','POST',{});
    await config('ollama');
    await t.test('同文档多个片段在历史中保留原编号，追问不将上文依赖混成当前引用',async()=>{
      const first=await ask();assert.equal(first.sources.length,2);
      let saved=(await call('owner',ap+'/chats')).find(c=>c.id===first.id);
      assert.deepEqual(saved.sources,first.sources);
      select=xs=>xs.filter(s=>s.index===2);content='A-010库存为99件 [1]。';
      const next=await ask('owner',{parentId:first.id});
      saved=(await call('owner',ap+'/chats')).find(c=>c.id===next.id);
      assert.deepEqual(saved.sources,next.sources);
      select=null;content='A-01库存为0件 [1]；A-010库存为99件 [2]。';
    });
    await t.test('缺引用、越界引用和被截断的正文不保存为有效答案',async()=>{
      for(const protocol of ['ollama','compatible']){
        await config(protocol);
        for(const [answer,reason] of [['库存为0件。','stop'],['库存为0件 [9]。','stop'],['库存为0件 [1]，但是','length']]){
          content=answer;finish=reason;const before=count();
          await ask('owner',{},502);assert.equal(count(),before);
        }
      }
      content='库存为0件 [1]。';finish='stop';
    });
    await t.test('旧版已丢失片段的越界历史不冒充正确引用，也不能继续追问',async()=>{
      content='A-01库存0件 [1]；A-010库存99件 [2]。';
      const prior=await ask();
      app.db.prepare('UPDATE chats SET sources=? WHERE id=?').run(JSON.stringify([prior.sources[1]]),prior.id);
      const saved=(await call('owner',ap+'/chats')).find(c=>c.id===prior.id);
      assert.equal(saved.sources.length,0);assert.match(saved.answer,/引用记录不完整/);
      await ask('owner',{parentId:prior.id},409);content='库存为0件 [1]。';
    });
    await t.test('两种协议的无效流式答案不输出正文、不发送complete也不保存',async()=>{
      for(const protocol of ['ollama','compatible']){
        await config(protocol);
        for(const [answer,reason] of [['无依据的正文','stop'],['截断的正文 [1]','length']]){
          content=answer;finish=reason;const before=count();
          const r=await fetch(origin+'/api'+portal+'/stream',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookies.owner},body:JSON.stringify({question:'库存'})});
          const wire=await r.text();assert.match(wire,/event: error/);assert(!wire.includes('event: complete'));assert(!wire.includes('event: delta'));assert.equal(count(),before);
        }
      }
      content='库存为0件 [1]。';finish='stop';
    });
    await t.test('仅允许固定无依据拒答免引用，附加企业事实不能借此绕过检查',async()=>{
      content=noEvidenceAnswer('zh-CN');assert.equal((await ask()).answer,content);
      content+='库存有999件。';await ask('owner',{},502);
      content='库存为0件 [1]。'+noEvidenceAnswer('zh-CN');await ask('owner',{},502);
      content='库存为0件 [1]。';
    });
    await t.test('检索等待期间编辑者降为成员，不能继续读取未发布草稿或其历史',async()=>{
      const prior=await ask('editor');
      let release;gate=new Promise(r=>release=r);const started=new Promise(r=>entered=r);
      const before=requests,pending=ask('editor',{},403);await started;
      await call('owner',base+'/members/'+editor,'PUT',{role:'member'});
      release();gate=null;await pending;
      assert.equal(requests,before);
      const saved=(await call('editor',ap+'/chats')).find(c=>c.id===prior.id);
      assert.equal(saved.sources.length,0);assert(!saved.answer.includes('0件'));
    });
    await t.test('未显示为引用的模型上下文仍参与历史撤权，不因引用精简而漏掉依赖',async()=>{
      const d=await call('owner',ap+'/docs','POST',{name:'虚构内部备忘',access:'admin',text:'内部标记：仅供管理员查看。'});
      select=xs=>xs.sort((a,b)=>Number(a.id===d.id)-Number(b.id===d.id));
      content='库存为0件 [1]。';
      const r=await ask();assert.equal(r.sources.length,1);
      await call('owner',ap+'/docs/'+d.id,'DELETE');
      const saved=(await call('owner',ap+'/chats')).find(c=>c.id===r.id);
      assert.equal(saved.sources.length,0);assert.match(saved.answer,/已隐藏/);
      select=null;
    });
  }finally{await app.close();await new Promise(r=>model.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});
