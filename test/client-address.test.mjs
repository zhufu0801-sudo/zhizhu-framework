import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClientAddress } from '../modules/security/client-address.mjs';
import { createApp } from '../server.mjs';

test('可信代理按连接对端和从右到左的边界解析，伪造前缀与坏地址不能扩权', () => {
  const req = (peer, header) => ({socket:{remoteAddress:peer},headers:{'x-forwarded-for':header}});
  const address = createClientAddress(['127.0.0.1','::1']);
  assert.equal(createClientAddress()(req('127.0.0.1','203.0.113.1')), '127.0.0.1');
  assert.equal(address(req('203.0.113.8','203.0.113.1')), '203.0.113.8');
  assert.equal(address(req('::ffff:127.0.0.1','forged, 203.0.113.1')), '127.0.0.1');
  assert.equal(address(req('::ffff:7f00:1','198.51.100.9, 203.0.113.1, ::1')), '203.0.113.1');
  assert.equal(address(req('127.0.0.1','2001:0db8::1')), '2001:db8::1');
  assert.throws(()=>createClientAddress(['*']));
});

test('代理后不同客户端限流隔离，换IP不能绕过账号限流', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'proxy-rate-'));
  const app=createApp({dataDir:dir,trustedProxies:['127.0.0.1']});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+app.server.address().port;
  const request=async(ip,email)=>{
    const r=await fetch(origin+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Forwarded-For':ip},body:JSON.stringify({email,password:'wrong-password'})});
    await r.text();return r.status;
  };
  try {
    for(let i=0;i<12;i++)assert.equal(await request('203.0.113.1','missing'+i+'@example.test'),401);
    assert.equal(await request('203.0.113.1','another@example.test'),429);
    assert.equal(await request('203.0.113.2','another@example.test'),401);
    for(let i=1;i<=12;i++)assert.equal(await request('198.51.100.'+i,'target@example.test'),401);
    assert.equal(await request('198.51.100.20','TARGET@example.test'),429);
  } finally {await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
