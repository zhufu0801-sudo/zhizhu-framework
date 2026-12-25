import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { createApp } from '../server.mjs';
import { chunks } from '../modules/knowledge/chunks.mjs';
import { retrieve } from '../modules/knowledge/keyword-retriever.mjs';
import { parseIsolated } from '../modules/knowledge/parsers/parse-service.mjs';
import { openDB } from '../modules/storage/sqlite.mjs';
import { installRagSchema } from '../modules/rag/schema.mjs';
const pause = () => new Promise(r => setTimeout(r, 20));

test('Excel解析后每行保留字段、坐标、前导零、单位与公式缺失提示，晚行仍可检索', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('东京库存');
  sheet.addRow(['型号', '可用库存（件）', '备注']);
  for (let i = 1; i <= 32; i++) sheet.addRow(['SKU-' + String(i).padStart(4, '0'), i, '只含可用库存，不含预留']);
  sheet.getCell('B33').value = 0;
  sheet.getCell('C33').value = { formula: 'SUM(1,2)' };
  const rates = book.addWorksheet('折扣');
  rates.addRow(['型号', '折扣率']); rates.addRow(['SKU-0032', 0.25]); rates.getCell('B2').numFmt = '0%';
  const text = await parseIsolated('库存.xlsx', Buffer.from(await book.xlsx.writeBuffer()));
  assert.match(text, /第 33 行 \| A【型号】=SKU-0032 \| B【可用库存（件）】=0/);
  assert.match(text, /公式无缓存结果/);
  assert.match(text, /0.25 \[数值显示格式：0%\]/);
  const doc = { id: 'xlsx', name: '库存.xlsx', text, version: 1, access: 'all' };
  const hits = retrieve('SKU-0032 可用库存', [doc]);
  assert(!chunks(doc).some(c => c.text === '工作表：东京库存'));
  const target = hits.find(x => x.text.includes('第 33 行'));
  assert(target); assert.equal(target.location.sheet, '东京库存');
  assert(target.text.includes('可用库存（件）】=0'));
  assert(!target.text.includes('工作表：折扣'));
});

test('段落切片共享页码和标题，不跨页拼接，定位可回查核对后原文', () => {
  const doc = { id: 'p', name: '规定.pdf', version: 2, access: 'all', text: '第 1 页\n# 适用范围\n仅限 A-01 型号。\n保修 24 个月，不含耗材。\n\n第 2 页\nB-02 保修 36 个月。' };
  const hit = retrieve('A-01 保修', [doc])[0];
  assert(hit.text.includes('仅限 A-01 型号。\n保修 24 个月，不含耗材。'));
  assert.equal(hit.location.page, 1); assert.equal(hit.location.lineStart, 3); assert.equal(hit.location.lineEnd, 4);
  assert(!hit.text.includes('36 个月'));
  assert(chunks(doc).some(x => x.location.page === 2 && x.text.includes('36 个月')));
  const long = chunks({ ...doc, text: '# ' + '长'.repeat(10000) });
  assert(long.every(x => x.text.length <= 750));
});

test('真实DOCX解析保留中日文、型号与否定条件并进入同一检索片段', async () => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>A-01 保修24个月，不包含耗材。日本向け保証も24か月。</w:t></w:r></w:p></w:body></w:document>');
  const text = await parseIsolated('产品.docx', await zip.generateAsync({type:'nodebuffer'}));
  const hit = retrieve('A-01 保修', [{ id:'word', text, name:'产品.docx', version:1 }])[0];
  assert.match(hit.text, /不包含耗材/); assert.match(hit.text, /24か月/);
  assert.equal(hit.location.page, undefined);
});

test('切片格式升级只重建派生索引一次，保留原文与版本', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chunk-migration-'));
  const db = openDB(dir);
  try {
    installRagSchema(db);
    db.prepare('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,?,?)').run('d','t','a','原文','c','all','保修24个月',3,0,'2026-11-13');
    db.prepare('INSERT INTO vector_state VALUES(?,?,?,?,?,?,?)').run('t','a',4,'ready','',3,1);
    db.prepare('INSERT INTO vector_chunks VALUES(?,?,?,?,?,?,?,?,?)').run('t','a','d',3,'hash','r',1,'old','[1,0,0]');
    db.exec("UPDATE rag_format SET format='old'");
    const original = db.prepare('SELECT * FROM docs').all();
    installRagSchema(db);
    assert.equal(db.prepare('SELECT generation FROM vector_state').get().generation,5);
    assert.equal(db.prepare('SELECT count(*) n FROM vector_chunks').get().n,0);
    assert.deepEqual(db.prepare('SELECT * FROM docs').all(),original);
    installRagSchema(db);
    assert.equal(db.prepare('SELECT generation FROM vector_state').get().generation,5);
  } finally { db.close(); fs.rmSync(dir,{recursive:true,force:true}); }
});

test('统一资料整理：真实导入、摘要幂等、审核边界、失败保留原文与权限失效', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preparation-'));
  let failGeneration = false, requests = 0;
  const generateWiki = async (_c,_k,_a,_q,sources) => {
    requests++;
    if(failGeneration==='truncated')return {answer:'不完整摘要 [1]',truncated:true,tokens:10};
    if(failGeneration==='citations')return {answer:'未提供引用的摘要',tokens:10};
    if(failGeneration) throw Error('private diagnostic');
    assert(sources[0].text.includes('保修24个月'));
    return {answer:'有来源的事实：A-01 保修24个月，不含耗材 [1]。',tokens:10};
  };
  let app = createApp({dataDir:dir,generateWiki});
  await new Promise(r => app.server.listen(0,'127.0.0.1',r));
  let origin = 'http://127.0.0.1:' + app.server.address().port;
  const cookies = {};
  async function call(user,p,method='GET',body,status=200) {
    const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookies[user]||''},body:body===undefined?undefined:JSON.stringify(body)});
    if(r.headers.get('set-cookie')) cookies[user]=r.headers.get('set-cookie').split(';')[0];
    const data=await r.json(); assert.equal(r.status,status,JSON.stringify(data)); return data;
  }
  let base, ap, doc, summary;
  async function wait(p,state,kind='import') {
    for(let i=0;i<250;i++) { const item=await call('owner',p); if((kind==='import'?item.state:item.jobs[0]?.state)===state)return item; await pause(); }
    throw Error('timeout '+state);
  }
  async function upload(name,text) {
    const j=await call('owner',ap+'/imports','POST',{name,base64:Buffer.from(text).toString('base64'),requestKey:crypto.randomUUID()});
    await wait(ap+'/imports/'+j.id,'review'); return j;
  }
  try {
    await call('owner','/register','POST',{email:'prep@example.test',password:'fixture-password',name:'Owner',company:'Fiction'});
    const tenant=(await call('owner','/me')).workspaces[0].id;
    base='/workspaces/'+tenant;
    const aid=(await call('owner',base+'/assistants','POST',{templateId:'employee',startingMode:'blank'})).id;
    ap=base+'/assistants/'+aid;
    await call('owner',base+'/model','PUT',{mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:65500',model:'fiction'});
    await t.test('浏览器模块通过真实HTTP提供；未配置向量时状态说明关键词可用',async()=>{
      const r=await fetch(origin+'/features/knowledge/preparation-view.js'); assert.equal(r.status,200); assert((await r.text()).includes('export function preparationPanel'));
      const state=await call('owner',ap+'/preparation'); assert.equal(state.index.enabled,false); assert.deepEqual(state.documents,[]);
    });
    await t.test('确认上传同时建立持久化Wiki任务，重复提交不重复生成，也不自动审核发布',async()=>{
      const original='# 产品规则\nA-01 保修24个月，不含耗材。\n适用于日本地区。';
      const j=await upload('产品.md',original);
      const result=await call('owner',ap+'/imports/'+j.id+'/commit','POST',{access:'all',prepareSummary:true});
      doc=result.id; summary=result.summary.id;
      const again=await call('owner',ap+'/imports/'+j.id+'/commit','POST',{access:'all',prepareSummary:true});
      assert.equal(again.summary.id,summary); assert.equal(again.summary.reused,true);
      const p=await wait(ap+'/wiki/'+summary,'ready','wiki'); assert.equal(p.status,'draft'); assert.equal(p.published,null);
      assert.equal(requests,1);
      assert.equal((await call('owner',ap+'/docs')).find(x=>x.id===doc).text,original);
      const state=(await call('owner',ap+'/preparation')).documents.find(x=>x.id===doc);
      assert.equal(state.summary.status,'draft'); assert.equal(state.published,false); assert(state.chunkCount>0);
      const preview=await call('owner',ap+'/preparation/'+doc); assert(preview.chunks.some(x=>x.text.includes('不含耗材')&&x.location.lineStart));
    });
    await t.test('保留人工摘要；更新来源立即显示过期，重复点击不会覆盖',async()=>{
      let p=await call('owner',ap+'/wiki/'+summary);
      await call('owner',ap+'/wiki/'+summary,'PUT',{revision:p.revision,title:p.title,body:'人工核对：A-01 保修24个月，不含耗材 [1]。'});
      await call('owner',ap+'/docs/'+doc,'PUT',{version:1,name:'产品.md',access:'all',text:'A-01 保修36个月，不含耗材。'});
      const reused=await call('owner',ap+'/preparation/'+doc+'/summary','POST',{});
      assert.equal(reused.reused,true); assert.equal(requests,1);
      const state=(await call('owner',ap+'/preparation')).documents.find(x=>x.id===doc);
      assert.equal(state.summary.status,'stale'); assert.equal(state.summary.manual,true);
      p=await call('owner',ap+'/wiki/'+summary); assert(p.body.includes('24个月'));
      await call('owner',ap+'/wiki/'+summary+'/publish','POST',{revision:p.revision,reviewed:true},409);
    });
    await t.test('长资料分段摘要可完成；模型失败仍保存原文且失败脱敏可检查',async()=>{
      const long=await upload('长资料.txt','保修24个月。'.repeat(6000));
      const saved=await call('owner',ap+'/imports/'+long.id+'/commit','POST',{access:'admin',prepareSummary:true});
      assert(saved.summary); assert((await call('owner',ap+'/docs')).some(x=>x.id===saved.id));
      const longPage=await wait(ap+'/wiki/'+saved.summary.id,'ready','wiki');
      assert.equal(longPage.jobs[0].progress.readCharacters,'保修24个月。'.repeat(6000).length);
      failGeneration=true;
      const failed=await upload('待整理.txt','另一份保修24个月资料。');
      const result=await call('owner',ap+'/imports/'+failed.id+'/commit','POST',{access:'admin',prepareSummary:true});
      await wait(ap+'/wiki/'+result.summary.id,'failed','wiki');
      const state=(await call('owner',ap+'/preparation')).documents.find(x=>x.id===result.id);
      assert.equal(state.summary.job.state,'failed'); assert(!JSON.stringify(state).includes('private diagnostic'));
      assert((await call('owner',ap+'/docs')).some(x=>x.id===result.id));
    });
    await t.test('员工、其他企业和其他助手都不能借准备入口读取或生成',async()=>{
      const invite=await call('owner',base+'/invites','POST',{role:'member'});
      await call('member','/register','POST',{email:'prep-member@example.test',password:'fixture-password',name:'Member',invite:invite.token});
      await call('other','/register','POST',{email:'prep-other@example.test',password:'fixture-password',name:'Other',company:'Other'});
      for(const user of ['member','other']) {
        await call(user,ap+'/preparation','GET',undefined,403);
        await call(user,ap+'/preparation/'+doc,'GET',undefined,403);
        await call(user,ap+'/preparation/'+doc+'/summary','POST',{},403);
      }
      assert.deepEqual(await call('member',ap+'/wiki'),[]);
      const another=(await call('owner',base+'/assistants','POST',{templateId:'employee',startingMode:'blank'})).id;
      await call('owner',base+'/assistants/'+another+'/preparation/'+doc,'GET',undefined,404);
    });
    await t.test('截断与无引用有明确失败原因，不能被当成完成的摘要',async()=>{
      for(const mode of ['truncated','citations']) {
        failGeneration=mode;
        const j=await upload(mode+'.txt',mode+'保修24个月资料。');
        const saved=await call('owner',ap+'/imports/'+j.id+'/commit','POST',{access:'admin',prepareSummary:true});
        const p=await wait(ap+'/wiki/'+saved.summary.id,'failed','wiki');
        assert(p.jobs[0].error.includes(mode==='truncated'?'截断':'来源编号'));
        assert.equal(p.body,''); assert.equal(p.published,null);
      }
    });
    await t.test('内容备份恢复摘要关联，恢复后仍须审核而不自动发布',async()=>{
      const backup=await call('owner',base+'/backup');
      assert(backup.assistants[0].wiki.some(w=>w.summarySource===doc));
      await call('owner',base+'/restore','POST',backup);
      const restored=(await call('owner',base+'/assistants')).find(x=>x.name.includes('恢复'));
      const state=await call('owner',base+'/assistants/'+restored.id+'/preparation');
      const d=state.documents.find(x=>x.name==='产品.md');
      assert(d.summary); assert.equal(d.summary.status,'stale'); assert.equal(d.summary.released,false);
      assert.notEqual(d.summary.id,summary); assert.equal(d.published,false);
    });
    await t.test('重启保留摘要映射；删除来源后入口撤销且原摘要保持失效',async()=>{
      await app.close(); app=createApp({dataDir:dir,generateWiki});
      await new Promise(r=>app.server.listen(0,'127.0.0.1',r)); origin='http://127.0.0.1:'+app.server.address().port;
      assert.equal((await call('owner',ap+'/preparation/'+doc+'/summary','POST',{})).id,summary);
      await call('owner',ap+'/docs/'+doc,'DELETE',{});
      await call('owner',ap+'/preparation/'+doc,'GET',undefined,404);
      await call('owner',ap+'/preparation/'+doc+'/summary','POST',{},404);
      assert.equal((await call('owner',ap+'/wiki/'+summary)).status,'stale');
    });
  } finally { await app.close(); fs.rmSync(dir,{recursive:true,force:true}); }
});
