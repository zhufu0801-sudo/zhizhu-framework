import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';import {openDB,SCHEMA_VERSION} from '../modules/storage/sqlite.mjs';import {chatHistory} from '../modules/conversations/history.mjs';import {preflight} from '../scripts/preflight.mjs';
test('历史分页按本人企业助手隔离，同秒记录不重不漏，搜索参数按字面处理',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'company-history-')),app=createApp({dataDir:dir}),db=app.db;
 const all=(s,...p)=>db.prepare(s).all(...p),get=(s,...p)=>db.prepare(s).get(...p),visibleChat=c=>c;
 try{
  const insert=db.prepare('INSERT INTO chats(id,tenant,user,assistant,question,answer,sources,mode,tokens,elapsed,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  for(let i=0;i<65;i++)insert.run(String(i).padStart(3,'0'),'t','u','a',i%2?'住宿问题':'100%_literal','500','[]','retrieval',0,0,'2026-11-17T00:00:00Z');
  insert.run('foreign','other','u','a','住宿问题','secret','[]','retrieval',0,0,'2026-11-17T00:00:00Z');
  insert.run('colleague','t','u2','a','住宿问题','secret','[]','retrieval',0,0,'2026-11-17T00:00:00Z');
  const read=q=>chatHistory({all,get,visibleChat},'t','a',{id:'u'},{role:'member'},new URL('http://localhost/chats?'+q));
  const first=read(''),second=read('before='+first.at(-1).id),third=read('before='+second.at(-1).id);
  assert.equal(new Set([...first,...second,...third].map(x=>x.id)).size,65);assert.equal(third.length,5);assert.equal(read('before=foreign').length,0);assert.equal(read('q=%25_').length,30);assert(read('q=住宿').every(x=>x.question==='住宿问题'));
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('新版本数据库拒绝旧程序打开；部署预检不回显秘密、不打开企业数据库',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'company-schema-')),app=createApp({dataDir:dir});
 app.db.prepare('INSERT INTO schema_migrations(version,applied) VALUES(?,?)').run(SCHEMA_VERSION+1,'future');await app.close();
 try{assert.throws(()=>openDB(dir),/更新版本/);const report=preflight({ZHIZHU_DATA_DIR:dir,ZHIZHU_PUBLIC_ORIGIN:'https://company.example',ZHIZHU_BACKUP_DIR:path.join(dir,'backups'),ZHIZHU_BACKUP_PASSWORD:'fixture-secret-password'});assert.equal(report.ok,false);assert(!JSON.stringify(report).includes('fixture-secret-password'));assert(report.checks.find(x=>x.name==='masterKey').ok);}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
});
