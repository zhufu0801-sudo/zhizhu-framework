// 异地备份: after each verified encrypted backup, the same file is also put into S3-compatible storage elsewhere
// (Cloudflare R2, AWS S3, Wasabi, MinIO in another office…). The file is already encrypted with the backup
// password, so the storage provider sees only ciphertext. Older copies there beyond `keep` are deleted.
// Requests are signed with AWS Signature Version 4 (no SDK). Configured by the operator through environment
// variables (server.mjs): ZHIZHU_OFFSITE_ENDPOINT, _BUCKET, _REGION, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY, _PREFIX, _KEEP.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function checkOffsite(o) {
  if (!o) return null;
  let url;
  try { url = new URL(o.endpoint); } catch { throw Error('异地备份地址格式不正确'); }
  // allowHttp exists for tests against a local fake; server.mjs never sets it.
  if (url.protocol !== 'https:' && !(o.allowHttp === true && url.protocol === 'http:')) throw Error('异地备份必须使用 HTTPS');
  if (url.pathname !== '/' || url.search || url.username) throw Error('异地备份地址只写到域名（例如 https://<账号>.r2.cloudflarestorage.com）');
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(String(o.bucket || ''))) throw Error('存储桶名称无效');
  if (!o.accessKeyId || !o.secretAccessKey) throw Error('缺少异地备份的访问密钥');
  const keep = Number(o.keep ?? 14);
  if (!Number.isInteger(keep) || keep < 1 || keep > 365) throw Error('异地保留份数为 1 到 365');
  const prefix = String(o.prefix || 'zhizhu/').replace(/^\/+/, '');
  if (!/^[\w./-]{0,100}$/.test(prefix) || prefix.includes('..')) throw Error('异地备份前缀无效');
  return { url, bucket: o.bucket, region: o.region || 'auto', accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey, prefix, keep };
}

// One signed request. `body`: a Buffer, or { file, size } to stream a file. Path-style addressing (/bucket/key).
export function signedRequest(cfg, method, key, { query = {}, body = null, now = new Date() } = {}) {
  const amz = now.toISOString().replace(/[:-]|\.\d{3}/g, ''), day = amz.slice(0, 8);
  const pathname = '/' + cfg.bucket + (key ? '/' + key.split('/').map(enc).join('/') : '');
  const qs = Object.keys(query).sort().map((k) => enc(k) + '=' + enc(query[k])).join('&');
  const payload = body?.file ? 'UNSIGNED-PAYLOAD' : sha256(body || '');
  const headers = { host: cfg.url.host, 'x-amz-content-sha256': payload, 'x-amz-date': amz };
  if (body) headers['content-length'] = String(body.file ? body.size : body.length);
  const names = Object.keys(headers).sort();
  const canonical = [method, pathname, qs, names.map((n) => n + ':' + headers[n] + '\n').join(''), names.join(';'), payload].join('\n');
  const scope = day + '/' + cfg.region + '/s3/aws4_request';
  const toSign = ['AWS4-HMAC-SHA256', amz, scope, sha256(canonical)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac('AWS4' + cfg.secretAccessKey, day), cfg.region), 's3'), 'aws4_request');
  headers.authorization = 'AWS4-HMAC-SHA256 Credential=' + cfg.accessKeyId + '/' + scope + ', SignedHeaders=' + names.join(';') + ', Signature=' + hmac(signingKey, toSign).toString('hex');
  return new Promise((resolve, reject) => {
    const req = (cfg.url.protocol === 'https:' ? https : http).request({ method, host: cfg.url.hostname, port: cfg.url.port || undefined, path: pathname + (qs ? '?' + qs : ''), headers, timeout: 600000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => { if (chunks.length < 2000) chunks.push(c); });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(text);
        else reject(Object.assign(Error('异地存储返回 HTTP ' + res.statusCode + (/<Code>([^<]+)<\/Code>/.exec(text)?.[1] ? '（' + /<Code>([^<]+)<\/Code>/.exec(text)[1] + '）' : '')), { status: res.statusCode }));
      });
    });
    req.on('timeout', () => req.destroy(Error('异地存储连接超时')));
    req.on('error', reject);
    if (body?.file) fs.createReadStream(body.file).pipe(req);
    else req.end(body || undefined);
  });
}

// Uploads one backup file and removes the oldest copies beyond `keep`. Returns what it did.
export async function sendOffsite(cfg, file, name) {
  const size = fs.statSync(file).size;
  await signedRequest(cfg, 'PUT', cfg.prefix + name, { body: { file, size } });
  const list = await signedRequest(cfg, 'GET', '', { query: { 'list-type': '2', prefix: cfg.prefix } });
  const keys = [...list.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]).filter((k) => /\.zzbackup$/.test(k)).sort();
  const old = keys.slice(0, Math.max(0, keys.length - cfg.keep));
  for (const k of old) await signedRequest(cfg, 'DELETE', k);
  return { uploaded: cfg.prefix + name, size, removed: old.length };
}
