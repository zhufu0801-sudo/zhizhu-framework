// Single sign-on for Teable: 知筑 as an OpenID Connect provider (authorization code). Fictional accounts.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { harness } from './helpers/agent.mjs';
import { checkClients } from '../modules/identity/oidc.mjs';

const CLIENT = { id: 'teable', secret: 'teable-client-secret-0123456789', redirectUris: ['https://table.example.test/api/auth/oidc/callback'], name: 'Teable' };

test('OIDC 客户端配置检查', () => {
  assert.deepEqual(checkClients(undefined), []);
  assert.throws(() => checkClients([{ ...CLIENT, secret: 'short' }]), /24/);
  assert.throws(() => checkClients([{ ...CLIENT, redirectUris: ['http://table.example.test/cb'] }]), /HTTPS/);
  assert.throws(() => checkClients([{ ...CLIENT, id: 'x' }]), /id/);
});

test('OIDC：发现文档；没登录先去登录；登录后发一次性授权码；换 id_token（签名可用公钥验证）和 userinfo；码不能用第二次；密钥、回调、企业不对都被拒', async (t) => {
  const h = await harness(t, { grounded: false, app: { oidcClients: [CLIENT, { ...CLIENT, id: 'other-tool', tenants: ['no-such-company'] }] } });
  const base = h.url('');
  const conf = await (await fetch(base + '/.well-known/openid-configuration')).json();
  assert.equal(conf.authorization_endpoint, base + '/oidc/authorize');
  const q = new URLSearchParams({ response_type: 'code', client_id: 'teable', redirect_uri: CLIENT.redirectUris[0], scope: 'openid email profile', state: 's1', nonce: 'n1' });
  // Not signed in: to the sign-in page, which comes back here.
  let r = await fetch(base + '/oidc/authorize?' + q, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/?next=' + encodeURIComponent('/oidc/authorize?' + q));
  // Signed in as the owner.
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'owner@agent.test', password: 'test-password-123' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  // Edge: a wrong redirect address, an unknown client, a client limited to another company.
  assert.equal((await fetch(base + '/oidc/authorize?' + new URLSearchParams({ ...Object.fromEntries(q), redirect_uri: 'https://evil.example/cb' }), { headers: { Cookie: cookie }, redirect: 'manual' })).status, 400);
  assert.equal((await fetch(base + '/oidc/authorize?' + new URLSearchParams({ ...Object.fromEntries(q), client_id: 'nope' }), { headers: { Cookie: cookie }, redirect: 'manual' })).status, 400);
  assert.equal((await fetch(base + '/oidc/authorize?' + new URLSearchParams({ ...Object.fromEntries(q), client_id: 'other-tool' }), { headers: { Cookie: cookie }, redirect: 'manual' })).status, 403);
  r = await fetch(base + '/oidc/authorize?' + q, { headers: { Cookie: cookie }, redirect: 'manual' });
  const back = new URL(r.headers.get('location'));
  assert.equal(back.origin + back.pathname, CLIENT.redirectUris[0]);
  assert.equal(back.searchParams.get('state'), 's1');
  const code = back.searchParams.get('code');
  const exchange = (body, auth) => fetch(base + '/oidc/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(auth ? { Authorization: auth } : {}) }, body: new URLSearchParams(body) });
  // Unauthorized: a wrong client secret.
  assert.equal((await exchange({ grant_type: 'authorization_code', code, redirect_uri: CLIENT.redirectUris[0], client_id: 'teable', client_secret: 'wrong-secret-wrong-secret-0000' })).status, 401);
  const tok = await (await exchange({ grant_type: 'authorization_code', code, redirect_uri: CLIENT.redirectUris[0] }, 'Basic ' + Buffer.from('teable:' + CLIENT.secret).toString('base64'))).json();
  assert.equal(tok.token_type, 'Bearer');
  // The id_token verifies with the published key.
  const jwks = await (await fetch(base + '/oidc/jwks')).json();
  const [head, body, sig] = tok.id_token.split('.');
  assert.equal(crypto.verify('sha256', Buffer.from(head + '.' + body), crypto.createPublicKey({ key: jwks.keys[0], format: 'jwk' }), Buffer.from(sig, 'base64url')), true);
  const claims = JSON.parse(Buffer.from(body, 'base64url'));
  assert.deepEqual([claims.iss, claims.aud, claims.email, claims.nonce], [base, 'teable', 'owner@agent.test', 'n1']);
  const info = await (await fetch(base + '/oidc/userinfo', { headers: { Authorization: 'Bearer ' + tok.access_token } })).json();
  assert.deepEqual([info.email, info.sub], ['owner@agent.test', claims.sub]);
  // The code is used once; a bad access token is refused.
  assert.equal((await exchange({ grant_type: 'authorization_code', code, redirect_uri: CLIENT.redirectUris[0], client_id: 'teable', client_secret: CLIENT.secret })).status, 400);
  assert.equal((await fetch(base + '/oidc/userinfo', { headers: { Authorization: 'Bearer nope' } })).status, 401);
});

test('OIDC：没配置客户端时这些地址都不存在', async (t) => {
  const h = await harness(t, { grounded: false });
  assert.equal((await fetch(h.url('/.well-known/openid-configuration'))).status, 404);
});
