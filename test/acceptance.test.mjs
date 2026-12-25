import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createApp} from '../server.mjs';
import {groundedFixture} from './helpers/grounded-model.mjs';
import {acceptanceAreas,matchExpected} from '../acceptance.mjs';

test('八类覆盖表不把待开发项当作通过；空关键词不能通过',()=>{
  assert.equal(acceptanceAreas.length,8);
  assert.equal(new Set(acceptanceAreas.map(a=>a.id)).size,8);
  assert(acceptanceAreas.every(a=>a.criteria&&a.remaining));
  assert.equal(acceptanceAreas.find(a=>a.id==='tools').status,'部分实现');
  assert(acceptanceAreas.find(a=>a.id==='tools').remaining.includes('实际业务系统'));
  assert.equal(matchExpected('任何答案',' | '),false);
});

test('发布验收：失败关闭、版本绑定、回滚、权限、并发与迁移',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zhizhu-gate-'));
  let app=createApp({dataDir:dir});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+app.server.address().port,cookies={};
  let reply='住宿标准 500 元 [1]',onRequest,heldResponse,modelBody;
  const model=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;modelBody=JSON.parse(raw);
    if(onRequest){heldResponse=res;const signal=onRequest;onRequest=null;signal();return}
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({message:{content:groundedFixture(modelBody,reply)},eval_count:10}));
  });
  await new Promise(r=>model.listen(0,'127.0.0.1',r));
  const modelConfig={mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture'};
  const cfg={name:'测试助手',mission:'根据住宿标准回答',grounded:true};
  async function call(w,route,method='GET',body,status=200){
    const res=await fetch(origin+'/api'+route,{method,headers:{Origin:origin,'Content-Type':'application/json',...(cookies[w]?{Cookie:cookies[w]}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    if(res.headers.get('set-cookie'))cookies[w]=res.headers.get('set-cookie').split(';')[0];
    const data=await res.json();assert.equal(res.status,status,JSON.stringify(data));return data;
  }
  try{
    await call('owner','/register','POST',{email:'gate@example.test',name:'管理员',company:'虚构验收企业',password:'password-12345'});
    const tenant=(await call('owner','/me')).workspaces[0].id,w='/workspaces/'+tenant;
    const aid=(await call('owner',w+'/assistants','POST',cfg)).id,b=w+'/assistants/'+aid;
    const evaluate=(target,mode='retrieval')=>call('owner',b+'/evaluate','POST',{mode,...(target?{target}:{})});
    let doc,release;
    await t.test('空测试集、无资料及仅分隔符关键词均不能发布',async()=>{
      await call('owner',b+'/evaluate','POST',{},400);
      await call('owner',b+'/publish','POST',{},400);
      await call('owner',b+'/tests','POST',{question:'住宿标准',expected:'||'},400);
      doc=(await call('owner',b+'/docs','POST',{name:'住宿标准',text:'住宿标准 500 元',access:'all'})).id;
      await call('owner',b+'/publish','POST',{},409);
    });
    await t.test('验收成功可发布并绑定持久记录，评测不写入用户聊天记录',async()=>{
      await call('owner',b+'/tests','POST',{question:'住宿标准',expected:'500'});
      assert.equal((await evaluate())[0].pass,true);
      assert.equal((await call('owner',b+'/acceptance')).ready,true);
      assert.equal((await call('owner',b+'/chats')).length,0);
      release=await call('owner',b+'/publish','POST',{});
      assert.equal(app.db.prepare('SELECT run FROM release_acceptance WHERE release=?').get(release.id).run,release.acceptanceRun);
    });
    await t.test('配置和测试集变化使旧验收失效',async()=>{
      await call('owner',b,'PUT',{...cfg,mission:'新的职责',revision:1});
      await call('owner',b+'/publish','POST',{},409);
      await evaluate();
      await call('owner',b+'/tests','POST',{question:'住宿标准',expected:'999'});
      await call('owner',b+'/publish','POST',{},409);
      assert.equal((await evaluate()).some(r=>!r.pass),true);
      await call('owner',b+'/publish','POST',{},409);
      const tests=await call('owner',b+'/tests');
      await call('owner',b+'/tests/'+tests.find(x=>x.expected==='999').id,'DELETE',{});
      await evaluate();
    });
    await t.test('配置模型后检索测试不能替代模型测试，密钥变更也失效',async()=>{
      await call('owner',w+'/model','PUT',modelConfig);
      await call('owner',b+'/publish','POST',{},409);
      await evaluate();
      assert.equal((await call('owner',b+'/acceptance')).ready,false);
      await call('owner',b+'/publish','POST',{},409);
      await evaluate(null,'model');
      assert.equal((await call('owner',b+'/acceptance')).ready,true);
      await call('owner',w+'/model','PUT',{...modelConfig,apiKey:'secret-test-only'});
      await call('owner',b+'/publish','POST',{},409);
      await evaluate(null,'model');
      assert(!JSON.stringify(await call('owner',b+'/acceptance')).includes('secret-test-only'));
    });
    await t.test('同版本最新失败不能被旧通过结果掩盖',async()=>{
      reply='不知道';await evaluate(null,'model');
      await call('owner',b+'/publish','POST',{},409);
      reply='住宿标准 500 元 [1]';await evaluate(null,'model');
    });
    await t.test('回滚必须对目标版本重新验收，草稿通过不能代替',async()=>{
      await call('owner',b+'/releases','POST',{id:release.id},409);
      await evaluate(release.id,'model');
      const result=await call('owner',b+'/releases','POST',{id:release.id});
      assert.equal(result.version,2);
      assert.equal((await call('owner',b)).config.mission,'新的职责');
    });
    await t.test('未登录、其他企业及普通成员不能查看或执行验收',async()=>{
      await call('none',b+'/acceptance','GET',undefined,401);
      await call('other','/register','POST',{email:'other-gate@example.test',name:'其他',company:'其他虚构企业',password:'password-67890'});
      await call('other',b+'/acceptance','GET',undefined,403);
      const inv=await call('owner',w+'/invites','POST',{role:'member'});
      await call('member','/register','POST',{email:'member-gate@example.test',name:'成员',invite:inv.token,password:'password-12345'});
      await call('member',b+'/acceptance','GET',undefined,403);
      await call('member',b+'/evaluate','POST',{},403);
      await call('member',b+'/publish','POST',{},403);
    });
    await t.test('验收期间修改资料使结果失效，不能发布',async()=>{
      const started=new Promise(resolve=>{onRequest=resolve});
      const pending=call('owner',b+'/evaluate','POST',{mode:'model'},409);
      await started;
      await call('owner',b+'/docs/'+doc,'PUT',{name:'住宿标准',text:'住宿标准 600 元',access:'all',version:1});
      heldResponse.end(JSON.stringify({message:{content:groundedFixture(modelBody,'住宿标准 500 元 [1]')}}));heldResponse=null;
      await pending;
      await call('owner',b+'/publish','POST',{},409);
    });
    await t.test('当前撤权状态使历史版本验收失效',async()=>{
      await call('owner',b+'/releases','POST',{id:release.id},409);
      await evaluate(release.id,'model');
      await call('owner',b+'/docs/'+doc,'PUT',{name:'住宿标准',text:'住宿标准 600 元',access:'admin',version:2});
      await call('owner',b+'/releases','POST',{id:release.id},409);
    });
    await t.test('结果过期及程序指纹不匹配阻断发布',async()=>{
      await evaluate(release.id,'model');
      app.db.prepare("UPDATE acceptance_runs SET finished='2000-01-01T00:00:00Z'").run();
      await call('owner',b+'/releases','POST',{id:release.id},409);
      await evaluate(release.id,'model');
      app.db.prepare("UPDATE acceptance_runs SET fingerprint='older-engine'").run();
      await call('owner',b+'/releases','POST',{id:release.id},409);
    });
    await t.test('迁移重复运行保留已有账号、助手、资料和验收记录',async()=>{
      const before=app.db.prepare('SELECT COUNT(*) AS n FROM acceptance_runs').get().n;
      await app.close();app=createApp({dataDir:dir});
      assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM acceptance_runs').get().n,before);
      assert.equal(app.db.prepare('SELECT name FROM assistants WHERE id=?').get(aid).name,cfg.name);
      assert.equal(app.db.prepare('SELECT text FROM docs WHERE id=?').get(doc).text,'住宿标准 600 元');
      assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n,3);
    });
  }finally{
    if(heldResponse)heldResponse.end('{}');
    await new Promise(r=>model.close(r));
    await app.close();fs.rmSync(dir,{recursive:true,force:true});
  }
});
