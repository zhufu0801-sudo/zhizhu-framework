// The two JSON Web Token operations the chat apps need, with node:crypto only:
//   - signing a short-lived RS256 assertion with the company's private key (LINE WORKS service account);
//   - checking an RS256 token that a chat service sent us against its published keys (Microsoft Teams).
import crypto from 'node:crypto';

const b64url = (value) => Buffer.from(value).toString('base64url');
const json64 = (value) => JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));

// A private key pasted into a one-line field loses its line breaks; put them back.
export function normalizePem(text) {
  const s = String(text || '').replace(/\\n/g, '\n').trim();
  const match = /-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/.exec(s);
  if (!match) return s;
  const body = match[2].replace(/\s+/g, '');
  return '-----BEGIN ' + match[1] + '-----\n' + body.replace(/(.{64})/g, '$1\n').replace(/\n$/, '') + '\n-----END ' + match[1] + '-----\n';
}

export function signRs256(claims, privateKey) {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })),
    body = b64url(JSON.stringify(claims)),
    signature = crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), normalizePem(privateKey));
  return head + '.' + body + '.' + signature.toString('base64url');
}

// Returns the claims of a valid token, or throws. `keys` is a JWKS key list; `expect` holds the
// issuer and audience that must match. Times allow five minutes of clock difference.
export function verifyRs256(token, keys, { issuer, audience, at = Date.now() / 1000, skew = 300 } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw Error('令牌格式无效');
  let head, claims;
  try { head = json64(parts[0]); claims = json64(parts[1]); } catch { throw Error('令牌格式无效'); }
  if (head.alg !== 'RS256') throw Error('令牌算法无效');
  const jwk = (keys || []).find((k) => k.kid === head.kid && (!k.kty || k.kty === 'RSA'));
  if (!jwk) throw Error('令牌签名密钥未知');
  const key = crypto.createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
  if (!crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, Buffer.from(parts[2], 'base64url'))) throw Error('令牌签名无效');
  if (issuer && claims.iss !== issuer) throw Error('令牌签发方无效');
  if (audience && !(Array.isArray(claims.aud) ? claims.aud.includes(audience) : claims.aud === audience)) throw Error('令牌接收方无效');
  if (typeof claims.exp !== 'number' || claims.exp + skew < at) throw Error('令牌已过期');
  if (typeof claims.nbf === 'number' && claims.nbf - skew > at) throw Error('令牌尚未生效');
  return claims;
}
