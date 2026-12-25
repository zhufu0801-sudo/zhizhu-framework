import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';
import { startPhoneProxy } from '../scripts/phone-proxy.mjs';

// The relay for temporary phone access: 知筑 sees its own local address, same-site writes go through,
// cross-site writes are still refused, and only tunnel addresses are relayed.
test('手机临时地址的中转：同站写入可用，跨站写入仍被拒绝，只转发隧道地址', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zz-phone-')), app = createApp({ dataDir: dir });
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const relay = startPhoneProxy({ target: app.server.address().port, port: 0 });
  await new Promise((r) => relay.once('listening', r));
  t.after(() => relay.close());
  const site = 'https://abc-def-ghi.trycloudflare.com';
  const send = (method, url, { host = 'abc-def-ghi.trycloudflare.com', headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: relay.address().port, method, path: url, headers: { host, ...headers } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
      req.end(body);
    });
  const login = (origin) => send('POST', '/api/login', { headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nobody@example.test', password: 'not-the-password' }) });

  assert.equal((await send('GET', '/api/health')).status, 200);
  const page = await send('GET', '/ask');
  assert.equal(page.status, 200);
  assert.match(page.text, /rel="manifest"/);
  // Same site: reaches the sign-in check (wrong password), not the origin check.
  assert.equal((await login(site)).status, 401);
  // Another site, or no Origin at all: still refused by 知筑.
  assert.equal((await login('https://evil.example')).status, 403);
  assert.equal((await login('https://other-name.trycloudflare.com')).status, 403);
  // Only tunnel names are relayed.
  assert.equal((await send('GET', '/api/health', { host: 'evil.example' })).status, 421);
  assert.equal((await send('GET', '/api/health', { host: 'x.trycloudflare.com.evil.example' })).status, 421);
});
