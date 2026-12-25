import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createApp} from '../server.mjs';
import {knowledgePackage} from './helpers/knowledge-fixture.mjs';
import {assertSourceDestination} from '../modules/security/classification.mjs';
import {normalizeBundle} from '../modules/knowledge/exchange.mjs';
import {graphEvidence} from '../modules/knowledge/strategies.mjs';
test('知识方式与通用接口：真实HTTP、发布、权限和生命周期',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-'));
  let app=createApp({dataDir:dir}),remoteResponse={records:[{title:'虚构外部资料',content:'港口仓库的A-09库存为12件。',score:0.9,metadata:{document_id:'warehouse-1'}}]},received,hold,reached;
  const remote=http.createServer(async(req,res)=>{
    let raw='';for await(const c of req)raw+=c;
    received={path:req.url,body:JSON.parse(raw),authorization:req.headers.authorization};
    if(hold){reached();await hold;}
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(remoteResponse));
  });
  await new Promise(r=>remote.listen(0,'127.0.0.1',r));
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  let origin='http://127.0.0.1:'+app.server.address().port;
  const cookies={};
  async function call(user,p,method='GET',body,status=200){
    const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookies[user]||''},body:body===undefined?undefined:JSON.stringify(body)});
    if(r.headers.get('set-cookie'))cookies[user]=r.headers.get('set-cookie').split(';')[0];
    const value=await r.json();assert.equal(r.status,status,JSON.stringify(value));return value;
  }
  let tenant,aid,base,ap,imported,structure,rev,remotePreview,wiki;
  const chat=(user,q,mode='retrieval')=>call(user,ap+'/chat','POST',{question:q,mode,draft:user==='owner'});
  const setMode=async knowledgeMode=>{const a=await call('owner',ap);await call('owner',ap,'PUT',{revision:a.revision,knowledgeMode});};
  const get=(sql,...args)=>app.db.prepare(sql).get(...args);
  const run=(sql,...args)=>app.db.prepare(sql).run(...args);
  const publish=async()=>{await call('owner',ap+'/evaluate','POST',{mode:'retrieval'});await call('owner',ap+'/publish','POST',{});};
  try{
    await call('owner','/register','POST',{email:'owner@knowledge.test',name:'owner',password:'fixture-password',company:'fictional'});
    tenant=(await call('owner','/me')).workspaces[0].id;base='/workspaces/'+tenant;
    aid=(await call('owner',base+'/assistants','POST',{name:'知识方式测试',mission:'按资料回答'})).id;ap=base+'/assistants/'+aid;
    for(const role of ['member','editor']){
      const invite=await call('owner',base+'/invites','POST',{role});
      await call(role,'/register','POST',{email:role+'@knowledge.test',name:role,password:'fixture-password',invite:invite.token});
    }
    await call('other','/register','POST',{email:'other@knowledge.test',name:'other',password:'fixture-password',company:'other'});
    await t.test('入口和脚本通过真实HTTP加载；新助手默认自动选择',async()=>{
      for(const url of ['/knowledge','/knowledge.js','/knowledge.css']){const r=await fetch(origin+url);assert.equal(r.status,200);assert((await r.text()).length>50);}
      assert.equal((await call('owner',ap)).config.knowledgeMode,'auto');
      for(const who of ['member','other'])await call(who,ap+'/structure','GET',undefined,403);
    });
    await t.test('预览不写资料；无审核、跨用户、跨助手、过期与坏引用被拒绝',async()=>{
      const bundle=knowledgePackage(),bad=structuredClone(bundle);bad.structure.graph.relations[0].evidence[0].quote='无来源的结论';
      await call('owner',ap+'/exchange/preview','POST',{bundle:bad},400);
      bad.structure.graph.relations[0].evidence[0].quote=bundle.documents[0].text;bad.structure.graph.entities[0].type='part';
      await call('owner',ap+'/exchange/preview','POST',{bundle:bad},400);
      const p=await call('owner',ap+'/exchange/preview','POST',{bundle});
      assert.equal((await call('owner',ap+'/docs')).length,0);
      await call('owner',ap+'/exchange/commit','POST',{previewId:p.id},400);
      await call('editor',ap+'/exchange/commit','POST',{previewId:p.id,reviewed:true},409);
      const a2=(await call('owner',base+'/assistants','POST',{name:'隔离',mission:'隔离'})).id;
      await call('owner',base+'/assistants/'+a2+'/exchange/commit','POST',{previewId:p.id,reviewed:true},409);
      run('UPDATE knowledge_previews SET expires=0 WHERE id=?',p.id);
      await call('owner',ap+'/exchange/commit','POST',{previewId:p.id,reviewed:true},409);
    });
    await t.test('事务导入、ID重映射、重复提交幂等，外来私有权限保留',async()=>{
      const p=await call('owner',ap+'/exchange/preview','POST',{bundle:knowledgePackage()});
      const result=await call('owner',ap+'/exchange/commit','POST',{previewId:p.id,reviewed:true,access:'all'});
      assert.deepEqual(await call('owner',ap+'/exchange/commit','POST',{previewId:p.id,reviewed:true,access:'all'}),result);
      imported=await call('owner',ap+'/docs');assert.equal(imported.length,4);
      assert.equal(imported.find(d=>d.name==='虚构内部关系').access,'admin');
      assert(imported.every(d=>d.origin.kind==='package'));
      const s=await call('owner',ap+'/structure');structure=s.structure;rev=s.revision;assert(!s.reviewed);
      assert(structure.graph.entities.every(e=>e.id.startsWith('i')));
      assert.equal((await chat('owner','星海公司')).sources.filter(s=>s.kind==='graph').length,0);
      const again=await call('owner',ap+'/exchange/preview','POST',{bundle:knowledgePackage()});
      await call('owner',ap+'/exchange/commit','POST',{previewId:again.id,reviewed:true},409);
      assert.equal((await call('owner',ap+'/docs')).length,4);
    });
    await t.test('审核前不可检索关系；审核后GraphRAG扩展两步，本体别名召回定义',async()=>{
      await setMode('graphrag');
      assert(!(await chat('owner','星海公司')).sources.some(s=>s.kind==='graph'));
      await call('owner',ap+'/structure/review','POST',{revision:rev,reviewed:true});
      const hits=(await chat('owner','星海公司')).sources.filter(s=>s.kind==='graph');
      assert.equal(hits.length,2);assert(hits.some(s=>s.graphHop===2&&s.text.includes('东桥工厂')));
      assert.equal(new Set(hits.flatMap(s=>s.deps.map(d=>d.id))).size,2);
      await setMode('ontology');
      assert((await chat('owner','可发数')).sources.some(s=>s.kind==='ontology'&&s.text.includes('不包含在途')));
      await setMode('rag');assert(!(await chat('owner','可发数')).sources.some(s=>s.id.startsWith('structure:')));
    });
    await t.test('Wiki专用方式仅检索已审核词条；组合方式保留各类证据',async()=>{
      wiki=(await call('owner',ap+'/wiki'))[0];await setMode('wiki');
      assert.equal((await chat('owner','可用库存')).sources.length,0);
      const w=await call('owner',ap+'/wiki/'+wiki.id);
      await call('owner',ap+'/wiki/'+wiki.id+'/publish','POST',{revision:w.revision,reviewed:true});
      const hits=(await chat('owner','可用库存')).sources;assert(hits.length&&hits.every(s=>s.id.startsWith('wiki:')));
      await setMode('combined');
      const q=await chat('owner','星海公司 可发数');assert(q.sources.some(s=>s.kind==='graph'));assert(q.sources.some(s=>s.kind==='ontology'));assert(q.sources.some(s=>s.id.startsWith('wiki:')));
    });
    await t.test('助手发布门禁、员工权限和历史撤权：隐藏边不参与关系扩展',async()=>{
      await call('owner',ap+'/publish','POST',{},409);
      await call('owner',ap+'/tests','POST',{question:'可发数',expected:'在途'});
      await publish();
      const answer=await chat('member','东桥工厂 可发数');
      assert(!JSON.stringify(answer).includes('内部集团'));
      assert(answer.sources.some(s=>s.kind==='graph'));
      assert(answer.sources.some(s=>s.kind==='ontology'));
      const d=imported.find(d=>d.name==='虚构供应关系');
      await call('owner',ap+'/docs/'+d.id,'PUT',{...d,access:'admin'});
      assert(!(await chat('member','星海公司')).sources.some(s=>s.kind==='graph'));
      assert.equal((await call('owner',ap+'/structure')).validItems,3);
      const history=await call('member',ap+'/chats');
      assert(!history.some(h=>h.question==='东桥工厂 可发数'&&h.answer.includes('星海公司')));
      await call('owner',ap+'/structure/review','POST',{revision:rev,reviewed:true},409);
    });
    await t.test('密级沿结构来源递归校验；部门限制在候选召回前生效',async()=>{
      const doc=imported.find(d=>d.name==='虚构库存口径');
      const evidence=(await call('owner',ap)).docs.find(d=>d.kind==='ontology');
      run('INSERT OR REPLACE INTO doc_classifications VALUES(?,?,?)',tenant,doc.id,'restricted');
      assert.throws(()=>assertSourceDestination(get,tenant,aid,[evidence],{mode:'cloud'}),e=>e.status===403);
      run('INSERT OR REPLACE INTO doc_scope VALUES(?,?,1)',tenant,doc.id);
      assert(!(await chat('member','可发数')).sources.some(s=>s.kind==='ontology'||s.id.startsWith('wiki:')));
      run('DELETE FROM doc_scope WHERE tenant=? AND doc=?',tenant,doc.id);
    });
    await t.test('外部连接凭据加密；标准HTTP请求真实发送，结果先预览不自动入库',async()=>{
      const body={revision:0,name:'本地接口',mode:'local',baseUrl:'http://127.0.0.1:'+remote.address().port,knowledgeId:'orders',apiKey:'fixture-secret'};
      await call('editor',ap+'/exchange/connection','PUT',body,403);
      await call('owner',ap+'/exchange/connection','PUT',{...body,baseUrl:'http://169.254.169.254'},400);
      await call('owner',ap+'/exchange/connection','PUT',body);
      const safe=await call('owner',ap+'/exchange/connection');assert(safe.hasKey);assert(!JSON.stringify(safe).includes('fixture-secret'));
      assert(!get('SELECT config FROM knowledge_connections WHERE tenant=?',tenant).config.includes('fixture-secret'));
      remotePreview=await call('owner',ap+'/exchange/retrieve','POST',{query:'A-09库存'});
      assert.equal(received.path,'/retrieval');assert.equal(received.authorization,'Bearer fixture-secret');
      assert.equal(received.body.knowledge_id,'orders');assert.equal(received.body.retrieval_setting.top_k,10);
      assert.equal((await call('owner',ap+'/docs')).length,4);
      await call('owner',ap+'/exchange/commit','POST',{previewId:remotePreview.id,reviewed:true});
      const remoteDoc=(await call('owner',ap+'/docs')).find(d=>d.name==='虚构外部资料');
      assert.equal(remoteDoc.access,'admin');assert.equal(remoteDoc.origin.sourceId,'warehouse-1');
    });
    await t.test('外部空响应、坏数据与连接变更的晚到结果不得写预览',async()=>{
      remoteResponse={records:[]};await call('owner',ap+'/exchange/retrieve','POST',{query:'未知'},422);
      remoteResponse={records:[{title:'bad',content:'bad',score:'invalid'}]};await call('owner',ap+'/exchange/retrieve','POST',{query:'bad'},502);
      remoteResponse={records:[{title:'late',content:'late',score:0.8}]};
      let release;hold=new Promise(r=>release=r);const started=new Promise(r=>reached=r);
      const waiting=call('owner',ap+'/exchange/retrieve','POST',{query:'late'},409);await started;
      await call('owner',ap+'/exchange/connection','DELETE',{});release();await waiting;hold=null;
      assert(!app.db.prepare("SELECT payload FROM knowledge_previews WHERE payload LIKE '%late%'").all().length);
    });
    await t.test('内容备份恢复保留结构与来源；陈旧结构不因恢复自动获准',async()=>{
      const backup=await call('owner',base+'/backup');
      assert(backup.assistants.find(a=>a.config.name==='知识方式测试').structure);
      await call('owner',base+'/restore','POST',backup);
      const target=(await call('owner',base+'/assistants')).find(a=>a.name==='知识方式测试（恢复）');
      const p=base+'/assistants/'+target.id,s=await call('owner',p+'/structure');
      assert(!s.reviewed);assert.equal(s.totalItems,4);assert.equal(s.validItems,3);
      await call('owner',p+'/structure/review','POST',{revision:s.revision,reviewed:true},409);
      const restored=await call('owner',p+'/docs');assert(restored.some(d=>d.origin?.sourceId==='warehouse-1'));
    });
    await t.test('结构改动立即撤销已发布旧证据；重启保持草稿',async()=>{
      const missing=await chat('owner','ZZZ-UNSEEN-999');
      assert.equal(missing.sources.length,0);assert.match(missing.answer,/没有找到足够依据/);
      const s=await call('owner',ap+'/structure');
      // Source quote still exists: saving explicitly rebinds to its current version.
      await call('owner',ap+'/structure','PUT',{revision:s.revision,structure:s.structure});
      assert.equal(get('SELECT COUNT(*) n FROM structure_items WHERE tenant=? AND assistant=?',tenant,aid).n,0);
      assert(!(await chat('member','可发数')).sources.some(s=>s.kind==='ontology'));
      await app.close();app=createApp({dataDir:dir});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+app.server.address().port;
      assert.equal((await call('owner',ap+'/structure')).reviewed,false);
    });
    await t.test('原文过期与删除撤销概念、Wiki及历史；合并失败回滚所有导入',async()=>{
      let s=await call('owner',ap+'/structure');
      await call('owner',ap+'/structure/review','POST',{revision:s.revision,reviewed:true});
      const d=(await call('owner',ap+'/docs')).find(d=>d.name==='虚构库存口径');
      await call('owner',ap+'/docs/'+d.id,'PUT',{...d,expires:'2000-01-01'});
      assert(!(await chat('owner','可发数')).sources.some(s=>s.kind==='ontology'||s.id.startsWith('wiki:')));
      await call('owner',ap+'/docs/'+d.id,'DELETE',{});
      assert(!(await chat('owner','可发数')).sources.some(s=>s.kind==='ontology'||s.id.startsWith('wiki:')));
      const before=(await call('owner',ap+'/docs')).length,b=knowledgePackage();
      b.documents=b.documents.map((d,i)=>({...d,text:d.text+'（第二批'+i+'）'}));
      const p=await call('owner',ap+'/exchange/preview','POST',{bundle:b});
      // Existing stale evidence references a deleted document. The merge fails after inserts.
      await call('owner',ap+'/exchange/commit','POST',{previewId:p.id,reviewed:true},400);
      assert.equal((await call('owner',ap+'/docs')).length,before);
      assert.equal(get('SELECT result FROM knowledge_previews WHERE id=?',p.id).result,null);
    });
  }finally{await app.close();await new Promise(r=>remote.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});
test('知识包格式边界和ASCII实体边界',()=>{
  assert.throws(()=>normalizeBundle({format:'other'}),e=>e.status===400);
  const b=knowledgePackage();b.documents[1].id=b.documents[0].id;assert.throws(()=>normalizeBundle(b),e=>e.status===400);
  const malformed=knowledgePackage();malformed.documents=[null];assert.throws(()=>normalizeBundle(malformed),e=>e.status===400);
  const doc={id:'structure:graph:1',kind:'graph',meta:{from:{id:'a',label:'A-01'},to:{id:'b',label:'工厂'}}};
  assert.equal(graphEvidence('A-010',[doc]).length,0);assert.equal(graphEvidence('A-01',[doc]).length,1);
});
