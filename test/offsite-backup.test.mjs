// 异地备份: the verified encrypted backup also goes to S3-compatible storage; old copies there are rotated.
// A fake S3 server on localhost (allowHttp only for tests); fictional data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { createApp } from '../server.mjs';
import { createScheduledBackup } from '../modules/storage/scheduled-backup.mjs';
import { checkOffsite, signedRequest } from '../modules/storage/offsite.mjs';

// The signature checked the way S3 does, from the request as received.
function verify(req, body, secret, region) {
  const auth = req.headers.authorization || '';
  const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(auth);
  if (!m || m[3] !== region) return false;
  const url = new URL(req.url, 'http://x');
  const qs = [...url.searchParams.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
  const names = m[4].split(';');
  const payload = req.headers['x-amz-content-sha256'];
  if (payload !== 'UNSIGNED-PAYLOAD' && payload !== crypto.createHash('sha256').update(body).digest('hex')) return false;
  const canonical = [req.method, url.pathname, qs, names.map((n) => n + ':' + req.headers[n] + '\n').join(''), m[4], payload].join('\n');
  const scope = m[2] + '/' + region + '/s3/aws4_request';
  const toSign = ['AWS4-HMAC-SHA256', req.headers['x-amz-date'], scope, crypto.createHash('sha256').update(canonical).digest('hex')].join('\n');
  const h = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const key = h(h(h(h('AWS4' + secret, m[2]), region), 's3'), 'aws4_request');
  return h(key, toSign).toString('hex') === m[5];
}
async function fakeS3(t, { fail = false } = {}) {
  const objects = new Map(), seen = [];
  const server = http.createServer(async (req, res) => {
    let body = Buffer.alloc(0);
    for await (const c of req) body = Buffer.concat([body, c]);
    const ok = verify(req, body, 'fixture-secret', 'auto');
    seen.push({ method: req.method, url: req.url, ok });
    if (!ok) { res.writeHead(403); res.end('<Error><Code>SignatureDoesNotMatch</Code></Error>'); return; }
    if (fail) { res.writeHead(500); res.end('<Error><Code>InternalError</Code></Error>'); return; }
    const url = new URL(req.url, 'http://x'), key = decodeURIComponent(url.pathname.replace(/^\/backups\/?/, ''));
    if (req.method === 'PUT') { objects.set(key, body); res.end(); return; }
    if (req.method === 'DELETE') { objects.delete(key); res.writeHead(204); res.end(); return; }
    if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix') || '';
      res.end('<ListBucketResult>' + [...objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => '<Contents><Key>' + k + '</Key></Contents>').join('') + '</ListBucketResult>');
      return;
    }
    res.writeHead(400); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return { objects, seen, endpoint: 'http://127.0.0.1:' + server.address().port };
}

test('异地备份的设置检查：必须 HTTPS、桶名、密钥、保留份数', () => {
  const base = { endpoint: 'https://acc.r2.cloudflarestorage.com', bucket: 'backups', accessKeyId: 'k', secretAccessKey: 's' };
  assert.equal(checkOffsite(null), null);
  assert.equal(checkOffsite(base).keep, 14);
  assert.throws(() => checkOffsite({ ...base, endpoint: 'http://acc.example.com' }), /HTTPS/);
  assert.throws(() => checkOffsite({ ...base, endpoint: 'https://acc.example.com/path' }), /只写到域名/);
  assert.throws(() => checkOffsite({ ...base, bucket: 'A_B' }), /存储桶/);
  assert.throws(() => checkOffsite({ ...base, secretAccessKey: '' }), /密钥/);
  assert.throws(() => checkOffsite({ ...base, keep: 0 }), /保留/);
  assert.throws(() => checkOffsite({ ...base, prefix: '../x' }), /前缀/);
});

test('异地备份：签名正确地上传加密备份，超过保留份数删掉最旧的；签名错被拒；异地失败不影响本地备份并记下原因', async (t) => {
  const s3 = await fakeS3(t);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'off-')), dataDir = path.join(root, 'data'), directory = path.join(root, 'backups');
  const app = createApp({ dataDir });
  t.after(async () => { await app.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const offsite = { endpoint: s3.endpoint, allowHttp: true, bucket: 'backups', region: 'auto', accessKeyId: 'fixture-key', secretAccessKey: 'fixture-secret', prefix: 'zhizhu/', keep: 2 };
  // A wrong secret is refused by the storage (the signature is really checked).
  await assert.rejects(signedRequest(checkOffsite({ ...offsite, secretAccessKey: 'wrong' }), 'PUT', 'zhizhu/x.zzbackup', { body: Buffer.from('x') }), /HTTP 403（SignatureDoesNotMatch）/);
  const backup = createScheduledBackup({ dataDir, directory, password: 'fixture-backup-password', keep: 5, intervalMs: 60000, startDelayMs: 3600000, offsite });
  t.after(() => backup.close());
  const names = [];
  for (let i = 0; i < 3; i++) { const r = await backup.run(); names.push(r.file); assert.equal(r.offsite.uploaded, 'zhizhu/' + r.file); }
  // Only the newest two are kept there; what is there is exactly the local encrypted file.
  assert.deepEqual([...s3.objects.keys()].sort(), names.slice(1).map((n) => 'zhizhu/' + n).sort());
  assert.deepEqual(s3.objects.get('zhizhu/' + names[2]), fs.readFileSync(path.join(directory, names[2])));
  assert.equal(s3.objects.get('zhizhu/' + names[2]).includes(Buffer.from('SQLite format')), false, 'ciphertext only');
  assert.deepEqual(s3.seen.filter((x) => x.method === 'PUT').map((x) => x.ok), [false, true, true, true], 'the wrong secret refused, the real ones accepted');
  assert(backup.status().offsite.lastSuccess);
  // The storage fails: the local backup still succeeds, the reason is kept for the status page.
  const broken = await fakeS3(t, { fail: true });
  const errors = [];
  const b2 = createScheduledBackup({ dataDir, directory, password: 'fixture-backup-password', keep: 5, intervalMs: 60000, startDelayMs: 3600000, offsite: { ...offsite, endpoint: broken.endpoint }, onOffsiteFailure: (e) => errors.push(e) });
  t.after(() => b2.close());
  const r = await b2.run();
  assert.equal(r.ok, true);
  assert.match(b2.status().offsite.error, /HTTP 500/);
  assert.equal(errors.length, 1);
});
