import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';import {passwordHash,passwordCheck} from '../modules/security/credentials.mjs';
test('密码格式显式记录参数并兼容旧格式，损坏摘要不触发500',async()=>{
 const encoded=await passwordHash('fixture-password');assert(encoded.startsWith('scrypt-v1:16384:8:1:'));
 assert(await passwordCheck('fixture-password',encoded));assert(await passwordCheck('fixture-password',encoded.split(':').slice(-2).join(':')));
 assert.equal(await passwordCheck('wrong-password',encoded),false);assert.equal(await passwordCheck('fixture-password','broken'),false);
 assert.equal(await passwordCheck('fixture-password',encoded.replace('16384','1073741824')),false);
});
test('未认证请求先拒绝保护接口，公开正文限额，静态缓存协商',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zz-ready-http-')),app=createApp({dataDir:dir});
 try{await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;
  const request=p=>fetch(origin+p,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({padding:'a'.repeat(20000)})});
  assert.equal((await request('/api/workspaces/missing/assistants')).status,401);assert.equal((await request('/api/login')).status,413);
  const asset=await fetch(origin+'/setup.js'),etag=asset.headers.get('etag');assert.equal(asset.status,200);assert(etag);await asset.text();
  assert.equal((await fetch(origin+'/setup.js',{headers:{'If-None-Match':etag}})).status,304);
  // As a compressing proxy sends it back.
  assert.equal((await fetch(origin+'/setup.js',{headers:{'If-None-Match':'W/'+etag}})).status,304);
  assert.equal((await fetch(origin+'/setup.js',{method:'HEAD'})).headers.get('etag'),etag);
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
