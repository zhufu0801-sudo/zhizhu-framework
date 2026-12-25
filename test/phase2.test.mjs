import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createApp} from '../server.mjs';
import {normalizeBrand,answerLocale} from '../branding.mjs';
import {listTemplates,instantiateTemplate} from '../templates.mjs';
import {setLocale,html,translateMessage} from '../public/i18n.js';
import {ja} from '../public/ja.js';
import {generate} from '../model.mjs';

test('静态界面本地化不翻译插入的企业内容或协议值',()=>{
  setLocale('ja');const company='我的助手 正确 株式会社';
  const rendered=html`<h1>我的助手</h1><p>${company}</p><option value="正确">正确</option>`;
  assert(rendered.includes('<h1>アシスタント</h1>'));
  assert(rendered.includes('<p>'+company+'</p>'));
  assert(rendered.includes('value="正确">正しい'));
  setLocale('zh-CN');assert.equal(html`我的助手`,'我的助手');
  assert.equal(translateMessage('邮箱或密码错误','ja'),'アカウントまたはパスワードが正しくありません');
  assert(Object.keys(ja).length>300);assert(Object.values(ja).every(v=>typeof v==='string'&&v.trim()));
});

test('品牌输入验证与语言策略；拒绝外部图片、SVG 和伪造图片',()=>{
  assert.equal(normalizeBrand().company.ja,'');
  for(const logo of ['https://example.test/logo.png','data:image/svg+xml;base64,PHN2Zz4=','data:image/png;base64,aGVsbG8='])assert.throws(()=>normalizeBrand({logo}),{status:400});
  assert.throws(()=>normalizeBrand({color:'red; background:url(x)'}),{status:400});
  assert.throws(()=>normalizeBrand({questions:{ja:Array(6).fill('質問')}}),{status:400});
  assert.throws(()=>normalizeBrand({defaultLanguage:'fr'}),{status:400});
  assert.throws(()=>normalizeBrand({company:{ja:'a'.repeat(101)}}),{status:400});
  assert.equal(answerLocale({answerLanguage:'ja'},'中文问题'),'ja');
  assert.equal(answerLocale({answerLanguage:'zh-CN'},'日本語の質問'),'zh-CN');
  assert.equal(answerLocale({answerLanguage:'auto'},'保証は何か月ですか'),'ja');
});

test('模板定义按实例复制；空白模式没有演示内容',()=>{
  for(const entry of listTemplates()){
    const blank=instantiateTemplate(entry.id,'blank','ja');
    assert.equal(blank.docs.length,0);assert.equal(blank.tests.length,0);
    assert(!JSON.stringify(blank).includes('demo@example.test'));
    assert(!blank.config.brand.company);
    const a=instantiateTemplate(entry.id,'demo'),b=instantiateTemplate(entry.id,'demo');
    a.config.brand.company.ja='改変';assert.notEqual(b.config.brand.company.ja,'改変');
    assert(a.docs.every(d=>d.text.includes('虚构')&&d.text.includes('架空')));
    assert.equal(a.tests.length,2);
  }
});

test('回答语言写入模型请求，不依赖管理界面语言',async()=>{
  const prompts=[];
  const model=http.createServer(async(req,res)=>{let body='';for await(const c of req)body+=c;prompts.push(JSON.parse(body).messages[0].content);res.end(JSON.stringify({message:{content:'テスト [1]'},eval_count:1}))});
  await new Promise(r=>model.listen(0,'127.0.0.1',r));
  try{for(const answerLanguage of ['ja','zh-CN','auto'])await generate({mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture'},'',{answerLanguage,mission:'test',tone:'test',grounded:true},'产品保修期',[]);
    assert(prompts[0].includes('必ず日本語'));assert(prompts[1].includes('简体中文'));assert(prompts[2].includes('简体中文'));
  }finally{await new Promise(r=>model.close(r))}
});

test('第二阶段端到端：模板、品牌、隔离、版本和旧数据',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zhizhu-phase2-'));const app=createApp({dataDir:dir});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port,cookies={};
 async function call(user,p,method='GET',body,status=200,locale='zh-CN'){
   const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,'Content-Type':'application/json','Accept-Language':locale,...(cookies[user]?{Cookie:cookies[user]}:{})},body:body===undefined?undefined:JSON.stringify(body)});
   if(r.headers.get('set-cookie'))cookies[user]=r.headers.get('set-cookie').split(';')[0];const result=await r.json();assert.equal(r.status,status,JSON.stringify(result));return result;
 }
 try{
   await call('a','/register','POST',{email:'phase2-a@example.test',name:'甲',company:'旧企业甲',password:'phase2-password'});
   await call('b','/register','POST',{email:'phase2-b@example.test',name:'乙',company:'旧企业乙',password:'phase2-password'});
   const wa='/workspaces/'+(await call('a','/me')).workspaces[0].id,wb='/workspaces/'+(await call('b','/me')).workspaces[0].id;
   let demo,blank,brand;
   await t.test('三种模板有双语说明；创建双语演示后回归可通过',async()=>{
     const templates=await call('a',wa+'/templates');assert.equal(templates.length,3);
     for(const entry of templates){assert(entry.name.ja&&entry.description['zh-CN']&&entry.checklist.ja.length);
       const created=await call('a',wa+'/assistants','POST',{templateId:entry.id,startingMode:'demo',contentLanguage:'ja'});
       const base=wa+'/assistants/'+created.id,current=await call('a',base);
       assert.equal(current.config.template.version,entry.version);assert.equal(current.config.brand.defaultLanguage,'ja');
       assert.equal(current.docs.length,1);assert(current.docs[0].text.includes('虚构'));
       const results=await call('a',base+'/evaluate','POST',{mode:'retrieval'});assert.equal(results.length,2);assert(results.every(r=>r.pass));
       if(entry.id==='product')demo=base;
     }
   });
   await t.test('空白创建没有虚构公司、资料和测试；不能直接发布',async()=>{
     blank=wa+'/assistants/'+(await call('a',wa+'/assistants','POST',{templateId:'product',startingMode:'blank'})).id;
     const current=await call('a',blank);assert.equal(current.docs.length,0);assert.equal(current.config.brand.company.ja,'');
     assert.equal((await call('a',blank+'/tests')).length,0);assert(!JSON.stringify(current).includes('demo@example.test'));
     await call('a',blank+'/publish','POST',{},400);
   });
   await t.test('非法模板与模式不产生半成品；其他企业及普通成员不能创建',async()=>{
     const before=(await call('a',wa+'/assistants')).length;
     await call('a',wa+'/assistants','POST',{templateId:'unknown',startingMode:'demo'},400);
     await call('a',wa+'/assistants','POST',{templateId:'product',startingMode:'invalid'},400);
     assert.equal((await call('a',wa+'/assistants')).length,before);
     await call('b',wa+'/templates','GET',undefined,403);
     await call('b',demo,'GET',undefined,403);
     const token=(await call('a',wa+'/invites','POST',{role:'member'})).token;
     await call('member','/register','POST',{email:'phase2-member@example.test',name:'成员',password:'phase2-password',invite:token});
     await call('member',wa+'/templates','GET',undefined,403);
     await call('member',wa+'/assistants','POST',{templateId:'product',startingMode:'demo'},403);
   });
   await t.test('品牌保存保留双语原文、Logo与模板版本；更新必须重新验收',async()=>{
     await call('a',demo+'/publish','POST',{});
     const current=await call('a',demo);
     brand={...current.config.brand,color:'#112233',company:{'zh-CN':'我的助手 <公司> & 甲',ja:'テスト株式会社'},contact:{'zh-CN':'联系甲','ja':'甲社の窓口'},logo:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII='};
     await call('a',demo,'PUT',{...current.config,brand,answerLanguage:'ja',revision:current.revision,template:{id:'support',version:'forged',startingMode:'blank'}});
     const after=await call('a',demo);assert.deepEqual(after.config.brand,brand);assert.equal(after.config.template.id,'product');
     assert.equal(after.release.snapshot.config.brand.company.ja,'知築デモ株式会社（架空）');
     await call('a',demo+'/publish','POST',{},409);
     await call('a',demo,'PUT',{...after.config,revision:current.revision},409);
     await call('member',demo,'PUT',{...after.config,revision:after.revision},403);
     await call('a',demo+'/evaluate','POST',{mode:'retrieval'});await call('a',demo+'/publish','POST',{});
     assert.equal((await call('member',demo)).config.brand.company.ja,'テスト株式会社');
   });
   await t.test('切换请求语言不修改资料；无资料回答遵循回答语言',async()=>{
     const zh=await call('a',demo),jp=await call('a',demo,'GET',undefined,200,'ja');assert.deepEqual(zh,jp);
     const response=await call('a',demo+'/chat','POST',{question:'没有相关词xyz987',draft:true,mode:'retrieval'},200,'zh-CN');assert(response.answer.includes('閲覧できる資料'));
     const error=await call('none','/me','GET',undefined,401,'ja');assert.equal(error.error,'ログインしてください');
   });
   await t.test('另一企业的助手和模板定义不受品牌编辑影响',async()=>{
     const other=wb+'/assistants/'+(await call('b',wb+'/assistants','POST',{templateId:'product',startingMode:'demo'})).id;
     assert.equal((await call('b',other)).config.brand.company.ja,'知築デモ株式会社（架空）');
     const current=await call('a',demo);await call('a',demo,'PUT',{...current.config,brand:{...brand,color:'red'},revision:current.revision},400);
     assert.deepEqual((await call('a',demo)).config.brand,brand);
   });
   await t.test('内容备份恢复保留品牌与模板；恢复仍为新草稿',async()=>{
     const backup=await call('a',wa+'/backup');await call('b',wb+'/restore','POST',backup);
     const assistants=await call('b',wb+'/assistants');const restored=assistants.find(x=>x.config.brand?.company.ja==='テスト株式会社');assert(restored);assert.equal(restored.published,false);assert.deepEqual(restored.config.brand,brand);
   });
   await t.test('旧配置没有品牌字段也能读取和保存，不改变旧资料',async()=>{
     const row=(await call('a',wa+'/assistants','POST',{name:'旧助手',mission:'旧职责'})).id;
     const oldConfig={name:'旧助手',mission:'旧职责',scene:'员工助手',tone:'友好',welcome:'原欢迎语',grounded:true};
     app.db.prepare('UPDATE assistants SET config=? WHERE id=?').run(JSON.stringify(oldConfig),row);
     const p=wa+'/assistants/'+row;assert.deepEqual((await call('a',p)).config,oldConfig);
     await call('a',p,'PUT',{...oldConfig,revision:1});const result=await call('a',p);
     assert.equal(result.config.welcome,'原欢迎语');assert.equal(result.config.brand.company.ja,'');assert.equal(result.config.answerLanguage,'auto');assert.equal(result.docs.length,0);
   });
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true})}
});
