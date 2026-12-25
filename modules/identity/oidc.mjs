// 知筑 as a small OpenID Connect provider, so that tools next to it — first of all the company's Teable — sign
// people in with their 知筑 account instead of a second password. Authorization code flow only.
//   GET  /.well-known/openid-configuration      discovery
//   GET  /oidc/authorize                         needs a 知筑 session (else: the sign-in page, then back here)
//   POST /oidc/token                             code → id_token (RS256) + access_token; client_secret_basic or _post
//   GET  /oidc/userinfo                          Bearer access_token → sub, email, name
//   GET  /oidc/jwks                              the public key
// Clients are set by the operator (ZHIZHU_OIDC_CLIENTS, JSON): [{ id, secret, redirectUris: [...], name,
// tenants?: [company ids] }]. A client limited to companies signs in only members of those companies (not
// maintenance accounts). Codes live 60 seconds and are used once; access tokens live 10 minutes.
import crypto from 'node:crypto';

const CODE_MS = 60000, TOKEN_MS = 600000;
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => { const x = sha(a), y = sha(b); return crypto.timingSafeEqual(x, y); };

export function checkClients(list) {
  if (!list) return [];
  if (!Array.isArray(list) || list.length > 10) throw Error('OIDC 客户端配置应为最多 10 个的数组');
  return list.map((c) => {
    if (!/^[\w.-]{3,64}$/.test(String(c?.id || ''))) throw Error('OIDC 客户端 id 无效');
    if (typeof c.secret !== 'string' || c.secret.length < 24) throw Error('OIDC 客户端密钥至少 24 个字符');
    if (!Array.isArray(c.redirectUris) || !c.redirectUris.length) throw Error('OIDC 客户端要写回调地址');
    for (const u of c.redirectUris) { const p = new URL(u); if (p.protocol !== 'https:' && !(c.allowHttp === true && p.hostname === '127.0.0.1') || p.hash) throw Error('回调地址必须是 HTTPS'); }
    return { id: c.id, secret: c.secret, redirectUris: c.redirectUris, name: String(c.name || c.id).slice(0, 40), tenants: Array.isArray(c.tenants) ? c.tenants.map(String) : null };
  });
}

export function createOidc(context, { clients = [], publicOrigin } = {}) {
  const { db, get, run, all, vault } = context;
  const list = checkClients(clients);
  db.exec(`CREATE TABLE IF NOT EXISTS oidc_keys(kid TEXT PRIMARY KEY,private TEXT NOT NULL,public TEXT NOT NULL,created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS oidc_codes(code TEXT PRIMARY KEY,client TEXT NOT NULL,user TEXT NOT NULL,redirect TEXT NOT NULL,nonce TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS oidc_tokens(token TEXT PRIMARY KEY,client TEXT NOT NULL,user TEXT NOT NULL,expires INTEGER NOT NULL);`);
  let key = get('SELECT * FROM oidc_keys ORDER BY created DESC LIMIT 1');
  if (!key && list.length) {
    const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const kid = crypto.randomBytes(8).toString('hex');
    run('INSERT INTO oidc_keys VALUES(?,?,?,?)', kid, vault.seal(pair.privateKey.export({ type: 'pkcs8', format: 'pem' })), JSON.stringify(pair.publicKey.export({ format: 'jwk' })), new Date().toISOString());
    key = get('SELECT * FROM oidc_keys WHERE kid=?', kid);
  }
  const jwk = () => ({ ...JSON.parse(key.public), kid: key.kid, use: 'sig', alg: 'RS256' });
  const sign = (claims) => {
    const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: key.kid })), body = b64u(JSON.stringify(claims));
    return head + '.' + body + '.' + b64u(crypto.sign('sha256', Buffer.from(head + '.' + body), crypto.createPrivateKey(vault.open(key.private))));
  };
  const issuerOf = (host) => publicOrigin || 'http://' + host;
  const allowed = (client, userId) => {
    const rows = all("SELECT tenant FROM members WHERE user=? AND role<>'implementer'", userId).map((x) => x.tenant);
    return client.tenants ? rows.some((t) => client.tenants.includes(t)) : rows.length > 0;
  };
  const json = (status, value, headers = {}) => ({ status, type: 'application/json; charset=utf-8', body: JSON.stringify(value), headers: { 'Cache-Control': 'no-store', ...headers } });
  const page = (status, title, text) => ({ status, type: 'text/html; charset=utf-8', body: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/portal.css"></head><body><main class="content"><h1>${title}</h1><p>${text}</p><p><a href="/">知筑</a></p></main></body></html>` });
  const redirect = (url) => ({ status: 302, type: 'text/plain; charset=utf-8', body: '', headers: { Location: url } });

  // `req`: { method, path, query, headers, body (Buffer), host, user (from the session or null) }
  async function handle(req) {
    if (!list.length) return json(404, { error: 'not_configured' });
    const issuer = issuerOf(req.host);
    if (req.path === '/.well-known/openid-configuration')
      return json(200, { issuer, authorization_endpoint: issuer + '/oidc/authorize', token_endpoint: issuer + '/oidc/token', userinfo_endpoint: issuer + '/oidc/userinfo', jwks_uri: issuer + '/oidc/jwks', response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], scopes_supported: ['openid', 'email', 'profile'], token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'], claims_supported: ['sub', 'email', 'email_verified', 'name'] });
    if (req.path === '/oidc/jwks') return json(200, { keys: [jwk()] });
    if (req.path === '/oidc/authorize' && req.method === 'GET') {
      const q = req.query, client = list.find((c) => c.id === q.client_id);
      if (!client || !client.redirectUris.includes(q.redirect_uri)) return page(400, '登录请求无效', '这个应用没有登记，或回调地址不对。请联系管理员。');
      const back = (params) => redirect(q.redirect_uri + (q.redirect_uri.includes('?') ? '&' : '?') + new URLSearchParams({ ...params, ...(q.state ? { state: q.state } : {}) }));
      if (q.response_type !== 'code') return back({ error: 'unsupported_response_type' });
      if (!String(q.scope || '').split(' ').includes('openid')) return back({ error: 'invalid_scope' });
      if (!req.user) return redirect('/?next=' + encodeURIComponent('/oidc/authorize?' + new URLSearchParams(q)));
      if (!allowed(client, req.user.id)) return page(403, '没有权限', '你的知筑账号不属于可以使用「' + client.name + '」的企业。');
      const code = crypto.randomBytes(24).toString('base64url');
      run('DELETE FROM oidc_codes WHERE expires<?', Date.now());
      run('INSERT INTO oidc_codes VALUES(?,?,?,?,?,?)', sha(code).toString('hex'), client.id, req.user.id, q.redirect_uri, String(q.nonce || '').slice(0, 200), Date.now() + CODE_MS);
      try { context.audit?.(all("SELECT tenant FROM members WHERE user=? AND role<>'implementer'", req.user.id)[0]?.tenant, req.user.id, '用知筑账号登录「' + client.name + '」'); } catch { /* best effort */ }
      return back({ code });
    }
    if (req.path === '/oidc/token' && req.method === 'POST') {
      const form = Object.fromEntries(new URLSearchParams(req.body.toString('utf8')));
      let id = form.client_id, secret = form.client_secret;
      const basic = /^Basic\s+(.+)$/i.exec(req.headers.authorization || '');
      if (basic) [id, secret] = Buffer.from(basic[1], 'base64').toString('utf8').split(':').map(decodeURIComponent);
      const client = list.find((c) => c.id === id);
      if (!client || typeof secret !== 'string' || !same(secret, client.secret)) return json(401, { error: 'invalid_client' }, { 'WWW-Authenticate': 'Basic' });
      if (form.grant_type !== 'authorization_code') return json(400, { error: 'unsupported_grant_type' });
      const hashed = sha(String(form.code || '')).toString('hex');
      const row = get('SELECT * FROM oidc_codes WHERE code=?', hashed);
      // Used once: removed before anything else, so a second exchange finds nothing.
      run('DELETE FROM oidc_codes WHERE code=?', hashed);
      if (!row || row.expires < Date.now() || row.client !== client.id || row.redirect !== form.redirect_uri) return json(400, { error: 'invalid_grant' });
      const user = get('SELECT id,email,name FROM users WHERE id=?', row.user);
      if (!user || !allowed(client, user.id)) return json(400, { error: 'invalid_grant' });
      const access = crypto.randomBytes(32).toString('base64url'), at = Math.floor(Date.now() / 1000);
      run('DELETE FROM oidc_tokens WHERE expires<?', Date.now());
      run('INSERT INTO oidc_tokens VALUES(?,?,?,?)', sha(access).toString('hex'), client.id, user.id, Date.now() + TOKEN_MS);
      const idToken = sign({ iss: issuer, sub: user.id, aud: client.id, iat: at, exp: at + 600, email: user.email, email_verified: true, name: user.name || user.email, ...(row.nonce ? { nonce: row.nonce } : {}) });
      return json(200, { access_token: access, token_type: 'Bearer', expires_in: TOKEN_MS / 1000, id_token: idToken, scope: 'openid email profile' });
    }
    if (req.path === '/oidc/userinfo') {
      const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1] || '';
      const row = token && get('SELECT * FROM oidc_tokens WHERE token=?', sha(token).toString('hex'));
      if (!row || row.expires < Date.now()) return json(401, { error: 'invalid_token' }, { 'WWW-Authenticate': 'Bearer error="invalid_token"' });
      const user = get('SELECT id,email,name FROM users WHERE id=?', row.user);
      if (!user) return json(401, { error: 'invalid_token' });
      return json(200, { sub: user.id, email: user.email, email_verified: true, name: user.name || user.email });
    }
    return json(404, { error: 'not_found' });
  }
  return { handle, enabled: list.length > 0 };
}
