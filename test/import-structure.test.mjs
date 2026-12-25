import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';
import { openDB } from '../modules/storage/sqlite.mjs';
import { parseIsolated } from '../modules/knowledge/parsers/parse-service.mjs';
import { retrieve } from '../modules/knowledge/keyword-retriever.mjs';
import { docxFixture } from './helpers/docx-fixture.mjs';

test('真实 DOCX 结构保留标题、长表字段、合并位置、列表提示及脚注，晚行可检索', async () => {
  const text = await parseIsolated('结构.docx', await docxFixture());
  assert.match(text, /^# 虚构库存规则/m);
  assert.match(text, /^## 日本向け在庫/m);
  assert.match(text, /第 33 行 \| 第1列【型号】=SKU-0032 \| 第2列【可用库存（件）】=0/);
  assert.match(text, /第1列=合并标题 \[跨2列、1行\] \| 第3列=第三列/);
  assert.match(text, /表格 3 第 2 行 \| 第2列=第二行第二列/);
  assert.doesNotMatch(text, /第二行第二列.*仅限首行/);
  assert.match(text, /有序列表·层级1，原编号请核对/);
  assert.match(text, /注释：仅限虚构测试，不含预留库存/);
  assert.match(text, /仅保留链接文字/);
  assert.match(text, /<script>不可执行<\/script>/);
  const hit = retrieve('SKU-0032 可用库存', [{id:'d',name:'结构.docx',text,version:1,access:'all'}]).find(h=>h.text.includes('SKU-0032'));
  assert(hit); assert.match(hit.text, /可用库存（件）】=0/); assert.match(hit.text, /不含预留/);
  assert.equal(hit.location.heading, '## 日本向け在庫');
});

test('隔离解析支持明确选择 GBK、Shift_JIS 和 UTF-16，保留 BOM、编号、零和否定', async () => {
  const zh = Buffer.concat([Buffer.from('id,value,note\nA-001,0,'),Buffer.from('d6d0cec4','hex')]);
  const ja = Buffer.concat([Buffer.from('id,value,note\nJ-001,0,'),Buffer.from('93fa967b8cea','hex')]);
  assert.equal(await parseIsolated('库存.csv',zh,{encoding:'gbk'}),'id,value,note\nA-001,0,中文');
  assert.equal(await parseIsolated('在庫.csv',ja,{encoding:'shift_jis'}),'id,value,note\nJ-001,0,日本語');
  const s='编号 A-001：0 件，不含预留。返品不可。';
  assert.equal(await parseIsolated('utf8.txt',Buffer.from('\ufeff'+s)),s);
  assert.equal(await parseIsolated('utf16.txt',Buffer.from('\ufeff'+s,'utf16le'),{encoding:'utf-16le'}),s);
  const be=Buffer.from('\ufeff'+s,'utf16le').swap16();
  assert.equal(await parseIsolated('be.md',be,{encoding:'utf-16be'}),s);
  for (const bytes of [zh,ja,Buffer.from([0xff]),Buffer.from('abc','utf16le')])
    await assert.rejects(parseIsolated('bad.txt',bytes),/文字编码不匹配/);
  await assert.rejects(parseIsolated('bad.txt',be,{encoding:'utf-16le'}),/文字编码不匹配/);
  await assert.rejects(parseIsolated('bad.txt',Buffer.from([0x81]),{encoding:'gbk'}),/文字编码不匹配/);
  await assert.rejects(parseIsolated('bad.json',zh,{encoding:'gbk'}),/仅用于/);
  await assert.rejects(parseIsolated('bad.json',Buffer.from('not JSON')),/JSON 文件内容无效/);
  await assert.rejects(parseIsolated('bad.txt',zh,{encoding:'guess'}),/文字编码选项无效/);
});

test('旧导入选项无损升级；编码在幂等、预览、保存、重启恢复和即时解析中一致', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'import-structure-'));
  const old=openDB(dir); old.exec("CREATE TABLE import_options(job TEXT PRIMARY KEY,force_ocr INTEGER NOT NULL);INSERT INTO import_options VALUES('legacy',1)"); old.close();
  let app=createApp({dataDir:dir}), origin, cookie='';
  const start=async()=>{await new Promise(r=>app.server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+app.server.address().port;};
  const api=async(p,method='GET',body,status=200)=>{
    const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
    const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;
  };
  const wait=async(p,state)=>{for(let i=0;i<300;i++){const j=await api(p);if(j.state===state)return j;await new Promise(r=>setTimeout(r,20));}throw Error('timeout '+state);};
  const bytes=Buffer.concat([Buffer.from('A-001,0,'),Buffer.from('93fa967b8cea','hex')]);
  try {
    await start();
    await api('/register','POST',{email:'structure@example.test',password:'fixture-password',name:'owner',company:'结构测试'});
    const base='/workspaces/'+(await api('/me')).workspaces[0].id;
    const aid=(await api(base+'/assistants','POST',{name:'测试',mission:'依据资料回答'})).id, ap=base+'/assistants/'+aid;
    const payload={name:'在庫.csv',base64:bytes.toString('base64'),requestKey:'encoding',encoding:'shift_jis'};
    const j=await api(ap+'/imports','POST',payload);
    assert.equal((await api(ap+'/imports','POST',payload)).id,j.id);
    await api(ap+'/imports','POST',{...payload,encoding:'gbk'},409);
    await api(ap+'/imports','POST',{...payload,requestKey:'x',encoding:'auto'},400);
    await api(ap+'/imports','POST',{...payload,name:'x.json'},400);
    const review=await wait(ap+'/imports/'+j.id,'review');assert.equal(review.encoding,'shift_jis');assert.equal(review.text,'A-001,0,日本語');
    const doc=await api(ap+'/imports/'+j.id+'/commit','POST',{name:'在庫.csv',access:'all',prepareSummary:false});
    assert((await api(ap+'/docs')).some(d=>d.id===doc.id&&d.text===review.text));
    const bad=await api(ap+'/imports','POST',{...payload,requestKey:'wrong',encoding:'utf-8'});
    assert.match((await wait(ap+'/imports/'+bad.id,'failed')).error,/文字编码不匹配/);
    await api(ap+'/imports/'+bad.id+'/cancel','POST',{});
    assert.equal((await api(ap+'/upload','POST',payload)).text,review.text);
    await app.close();
    const db=openDB(dir);
    assert.equal(db.prepare('SELECT encoding FROM import_options WHERE job=?').get('legacy').encoding,'utf-8');
    assert.equal(db.prepare('SELECT force_ocr FROM import_options WHERE job=?').get('legacy').force_ocr,1);
    db.prepare("UPDATE import_jobs SET state='processing',payload=?,text='',attempts=1 WHERE id=?").run(bytes,j.id);
    db.close(); app=createApp({dataDir:dir}); await start();
    const recovered=await wait(ap+'/imports/'+j.id,'review');assert.equal(recovered.encoding,'shift_jis');assert.equal(recovered.text,review.text);
  } finally {await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
