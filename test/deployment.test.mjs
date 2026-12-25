import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
import {
  createEncryptedBackup,
  restoreEncryptedBackup,
} from '../modules/storage/encrypted-backup.mjs';
test('在线加密备份恢复：口令、篡改、禁止覆盖、主密钥和资料完整性', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-test-')),
    data = path.join(dir, 'data'),
    file = path.join(dir, 'backup.zzb'),
    restored = path.join(dir, 'restored');
  const app = createApp({ dataDir: data });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  try {
    app.db.prepare('INSERT INTO tenants(id,name) VALUES(?,?)').run('t', '虚构机密企业');
    app.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run('token', 'user', Date.now() + 100000);
    await createEncryptedBackup(data, file, 'fixture-password-long');
    assert(!fs.readFileSync(file).includes(Buffer.from('虚构机密企业')));
    await assert.rejects(restoreEncryptedBackup(file, restored, 'wrong-password-long'), /口令/);
    assert(!fs.existsSync(restored));
    const bytes = fs.readFileSync(file),
      bad = path.join(dir, 'bad.zzb');
    bytes[bytes.length - 1] ^= 1;
    fs.writeFileSync(bad, bytes);
    await assert.rejects(restoreEncryptedBackup(bad, restored, 'fixture-password-long'), /损坏/);
    await restoreEncryptedBackup(file, restored, 'fixture-password-long');
    assert(
      fs
        .readFileSync(path.join(data, 'master.key'))
        .equals(fs.readFileSync(path.join(restored, 'master.key'))),
    );
    const check = createApp({ dataDir: restored });
    await new Promise((r) => check.server.listen(0, '127.0.0.1', r));
    assert.equal(check.db.prepare('SELECT name FROM tenants').get().name, '虚构机密企业');
    assert.equal(check.db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
    await check.close();
    await assert.rejects(restoreEncryptedBackup(file, data, 'fixture-password-long'), /禁止覆盖/);
    await assert.rejects(createEncryptedBackup(data, file, 'fixture-password-long'), /不覆盖/);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('HTTPS 代理部署：严格 Host/Origin、Secure cookie、仅邀请注册', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-test-'));
  let app = createApp({ dataDir: dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const local = 'http://127.0.0.1:' + app.server.address().port;
  await fetch(local + '/api/register', {
    method: 'POST',
    headers: { Origin: local, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'owner',
      email: 'owner@deploy.test',
      password: 'fixture-password',
      company: 'fixture',
    }),
  });
  await app.close();
  app = createApp({ dataDir: dir, publicOrigin: 'https://assistant.example.test' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  function request(
    route,
    origin = 'https://assistant.example.test',
    host = 'assistant.example.test',
    body = {},
  ) {
    return new Promise((resolve, reject) => {
      const q = http.request(
        {
          hostname: '127.0.0.1',
          port: app.server.address().port,
          path: '/api/' + route,
          method: 'POST',
          headers: { Host: host, Origin: origin, 'Content-Type': 'application/json' },
        },
        (r) => {
          let text = '';
          r.on('data', (c) => (text += c));
          r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: text }));
        },
      );
      q.on('error', reject);
      q.end(JSON.stringify(body));
    });
  }
  try {
    assert.equal((await request('login', 'https://evil.example')).status, 403);
    assert.equal(
      (await request('login', 'https://assistant.example.test', 'evil.example')).status,
      403,
    );
    assert.equal((await request('register')).status, 403);
    const result = await request('login', undefined, undefined, {
      email: 'owner@deploy.test',
      password: 'fixture-password',
    });
    assert.equal(result.status, 200);
    assert(result.headers['set-cookie'][0].includes('Secure'));
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
