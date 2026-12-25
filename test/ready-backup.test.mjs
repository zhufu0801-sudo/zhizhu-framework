import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';import {createEncryptedBackup,restoreEncryptedBackup} from '../modules/storage/encrypted-backup.mjs';import {cryptoStore} from '../modules/security/credentials.mjs';
test('新版完整恢复保留停用和加密个人记录，撤销预览、会话并关闭自动任务',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'zz-ready-backup-')),dir=path.join(root,'data');let app=createApp({dataDir:dir});
 try{
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;let cookie='';
  async function api(p,method='GET',body){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const v=await r.json();assert.equal(r.status,200,JSON.stringify(v));return v;}
  await api('/register','POST',{email:'backup@example.test',name:'owner',password:'fixture-password',company:'fixture'});
  const me=await api('/me'),t=me.workspaces[0].id,u=me.user.id,base='/workspaces/'+t;
  const aid=(await api(base+'/assistants','POST',{name:'恢复测试',mission:'虚构数据'})).id;
  const preview=await api(base+'/data/files/preview','POST',{name:'records.csv',base64:Buffer.from('id,email,amount\n1,backup@example.test,42').toString('base64')});
  const source=await api(base+'/data/files/commit','POST',{previewId:preview.id,confirm:true});
  await api(base+'/data/files/preview','POST',{name:'draft.csv',base64:Buffer.from('id,email\n1,backup@example.test').toString('base64')});
  app.db.prepare('INSERT INTO suspended_members VALUES(?,?,?,?,?,?)').run(t,'fixture-suspended','member','[]',1,new Date().toISOString());
  app.db.prepare('INSERT INTO quality_schedules VALUES(?,?,?,1,24,?,?,NULL,1)').run(t,aid,u,'retrieval',Date.now()+86400000);
  const key=fs.readFileSync(path.join(dir,'master.key')),sealed=app.db.prepare('SELECT payload FROM data_file_rows WHERE connection=?').get(source.id).payload;
  const archive=path.join(root,'snapshot.zzbackup');await createEncryptedBackup(dir,archive,'fixture-backup-password');await app.close();
  const restored=path.join(root,'restored');await restoreEncryptedBackup(archive,restored,'fixture-backup-password');app=createApp({dataDir:restored});
  assert.deepEqual(fs.readFileSync(path.join(restored,'master.key')),key);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM sessions').get().n,0);assert.equal(app.db.prepare('SELECT COUNT(*) n FROM session_activity').get().n,0);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM data_file_previews').get().n,0);assert.equal(app.db.prepare('SELECT enabled FROM quality_schedules').get().enabled,0);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM suspended_members').get().n,1);
  assert.equal(app.db.prepare('SELECT payload FROM data_file_rows WHERE connection=?').get(source.id).payload,sealed);
  assert(cryptoStore(restored).open(sealed).includes('backup@example.test'));assert.equal(app.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 }finally{await app.close();fs.rmSync(root,{recursive:true,force:true});}
});
