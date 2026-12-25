import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { fail } from '../core/values.mjs';
const scrypt = promisify(crypto.scrypt);
export async function passwordHash(p) {
  if (typeof p !== 'string' || p.length < 10 || p.length > 128) fail(400, '密码须为 10–128 个字符');
  const salt = crypto.randomBytes(16).toString('hex');
  return 'scrypt-v1:16384:8:1:' + salt + ':' + (await scrypt(p, salt, 64,{N:16384,r:8,p:1})).toString('hex');
}
export async function passwordCheck(p, h) {
  if (typeof p !== 'string' || p.length > 128) return false;
  if(typeof h!=='string')return false;
  const parts=h.split(':');
  if(parts.length!==2&&(parts.length!==6||parts.slice(0,4).join(':')!=='scrypt-v1:16384:8:1'))return false;
  const [salt, digest] = parts.slice(-2);
  if(!/^[a-f0-9]{32}$/.test(salt)||!/^[a-f0-9]{128}$/.test(digest))return false;
  const b = await scrypt(p, salt, 64,{N:16384,r:8,p:1});
  return crypto.timingSafeEqual(b, Buffer.from(digest, 'hex'));
}
export function cryptoStore(dir) {
  const p = path.join(dir, 'master.key');
  if (!fs.existsSync(p)) fs.writeFileSync(p, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' });
  const key = fs.readFileSync(p);
  return {
    seal(s) {
      if (!s) return '';
      const iv = crypto.randomBytes(12),
        c = crypto.createCipheriv('aes-256-gcm', key, iv);
      return Buffer.concat([iv, c.update(s, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
    },
    open(s) {
      if (!s) return '';
      const b = Buffer.from(s, 'base64'),
        d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
      d.setAuthTag(b.subarray(-16));
      return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
    },
  };
}
