import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {summarizeWiki,summaryPlan} from '../modules/wiki/summarize.mjs';
import {createApp} from '../server.mjs';

test('长摘要覆盖完整60万字符并有界合并；不截开代理对、不丢最后来源、不接受超长中间结果',async()=>{
  const sources=Array.from({length:12},(_,i)=>({id:'s'+i,name:'资料'+i,text:'甲'.repeat(49980)+'😀尾部'+i}));
  const observed=[],progress=[];
  await summarizeWiki(sources,async(input,q)=>{
    if(q.startsWith('这是同一原文的一段'))observed.push(input[0]);
    assert(input.reduce((n,s)=>n+s.text.length,0)<16000);
    return {answer:'完整片段待核对 [1]',tokens:1};
  },p=>progress.push(p));
  const plan=summaryPlan(sources),final=progress.at(-1);
  assert(plan.calls<=256);assert.equal(final.completed,plan.calls);assert.equal(final.readCharacters,plan.characters);
  for(const source of sources)assert.equal(observed.filter(x=>x.id===source.id).map(x=>x.text).join(''),source.text);
  assert.throws(()=>summaryPlan([{text:'x'.repeat(600001)}]),/600000/);
  await assert.rejects(summarizeWiki([{name:'a',text:'x'.repeat(6001)}],async()=>({answer:'x'.repeat(2001)})),e=>e.code==='WIKI_SUMMARY_LIMIT');
});

async function fixture(generateWiki) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wiki-long-')),app=createApp({dataDir:dir,generateWiki});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;let cookie='';
  const api=async(p,method='GET',body,status=200)=>{const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;};
  await api('/register','POST',{email:'long@example.test',password:'fixture-password',name:'owner',company:'虚构长文测试'});
  const tenant=(await api('/me')).workspaces[0].id,base='/workspaces/'+tenant;
  const aid=(await api(base+'/assistants','POST',{name:'长文',mission:'依据资料回答'})).id,ap=base+'/assistants/'+aid;
  await api(base+'/model','PUT',{mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:65500',model:'fixture'});
  const wait=async(id,state)=>{for(let i=0;i<250;i++){const p=await api(ap+'/wiki/'+id);if(p.jobs[0]?.state===state)return p;await new Promise(r=>setTimeout(r,20));}throw Error('timeout '+state);};
  return {app,dir,api,ap,base,tenant,wait,close:async()=>{await app.close();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('长摘要HTTP任务逐次计量、保留全部来源并显示读取进度，仍待人工审核',async()=>{
  let calls=0;const f=await fixture(async()=>{calls++;return {answer:'保修24个月，不含耗材 [1]。',tokens:12};});
  try{
    const a=await f.api(f.ap+'/docs','POST',{name:'长资料',text:'保修24个月。'.repeat(7000)+'尾部约束',access:'all'});
    const b=await f.api(f.ap+'/docs','POST',{name:'补充',text:'不含耗材。',access:'all'});
    const j=await f.api(f.ap+'/wiki','POST',{title:'长资料总结',sourceIds:[a.id,b.id]});
    const p=await f.wait(j.id,'ready'),progress=p.jobs[0].progress;
    assert.equal(progress.completed,progress.total);assert.equal(progress.readCharacters,progress.inputCharacters);assert(calls>2);assert.equal(calls,progress.total);assert.equal(p.status,'draft');assert.equal(p.deps.length,2);assert.equal(p.published,null);
    const db=new DatabaseSync(path.join(f.dir,'zhizhu.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT count(*) n FROM request_traces WHERE tenant=? AND kind=?').get(f.tenant,'wiki').n,calls);}finally{db.close();}
  }finally{await f.close();}
});
test('长摘要逐段复核来源，来源变化时停止后续调用并保留原草稿',async()=>{
  let release,reached;const hit=new Promise(r=>reached=r);let calls=0;
  const f=await fixture(async()=>{calls++;if(calls===2){reached();await new Promise(r=>release=r);}return {answer:'保修24个月 [1]。',tokens:12};});
  try{
    const d=await f.api(f.ap+'/docs','POST',{name:'来源',text:'保修24个月。'.repeat(7000),access:'all'});
    const j=await f.api(f.ap+'/wiki','POST',{title:'变更测试',sourceIds:[d.id]});await hit;
    await f.api(f.ap+'/docs/'+d.id,'PUT',{name:'来源',text:'保修12个月。',access:'all',version:1});release();
    const p=await f.wait(j.id,'failed');assert.match(p.jobs[0].error,/发生变化/);assert.equal(calls,2);assert.equal(p.body,'');assert(p.jobs[0].progress.readCharacters<p.jobs[0].progress.inputCharacters);
  }finally{release?.();await f.close();}
});
test('取消长摘要会中止当前调用且不启动下一段',async()=>{
  let reached,calls=0,aborted=false;const hit=new Promise(r=>reached=r);
  const f=await fixture(async(_c,_k,_a,_q,_s,_h,_d,{signal})=>{calls++;reached();await new Promise(r=>signal.addEventListener('abort',()=>{aborted=true;r();},{once:true}));return {answer:'晚到内容 [1]',tokens:12};});
  try{
    const d=await f.api(f.ap+'/docs','POST',{name:'来源',text:'取消测试。'.repeat(10000),access:'all'});
    const j=await f.api(f.ap+'/wiki','POST',{title:'取消测试',sourceIds:[d.id]});await hit;await f.api(f.ap+'/wiki/'+j.id+'/cancel','POST',{});
    const p=await f.wait(j.id,'cancelled');assert(aborted);assert.equal(calls,1);assert.equal(p.body,'');
  }finally{await f.close();}
});
import {compactSummaryInput} from '../modules/wiki/summarize.mjs';
test('重复背景仅折叠连续相同行并保留次数，数字记录不折叠，末尾规则保留',()=>{
 const line='这是虚构测试资料的重复背景段，仅用于长文处理验证，不是企业制度。';
 const compact=compactSummaryInput((line+'\n').repeat(100)+'设备保修36个月，不含人为损坏。');
 assert(compact.includes('100 次'));assert(compact.endsWith('设备保修36个月，不含人为损坏。'));assert(compact.length<300);
 const rows=('这是包含业务数字500元的原文记录，不应当合并重复业务记录。\n').repeat(4);assert.equal(compactSummaryInput(rows),rows);
 assert.equal(compactSummaryInput(line+'\n不同内容\n'+line),line+'\n不同内容\n'+line);
});
