import crypto from 'node:crypto';
import { jwtVerify, createLocalJWKSet } from 'jose';
import { fail, str, hash, now } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { modelRequest, validateEndpoint } from '../models/provider.mjs';
const random = () => crypto.randomBytes(32).toString('base64url');
const cookie = (req) =>
  (req.headers.cookie || '')
    .split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith('zz_oidc='))
    ?.slice(8);
export function createSso({ db, get, all, run, vault, owner, audit, rate, issue, publicOrigin, clientAddress }) {
  db.exec(`CREATE TABLE IF NOT EXISTS sso_config(tenant TEXT PRIMARY KEY,revision INTEGER,enabled INTEGER,config TEXT);
 CREATE TABLE IF NOT EXISTS sso_bindings(tenant TEXT,subject TEXT,user TEXT,PRIMARY KEY(tenant,subject),UNIQUE(tenant,user));
 CREATE TABLE IF NOT EXISTS sso_states(state TEXT PRIMARY KEY,tenant TEXT,revision INTEGER,browser TEXT,cipher TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS sso_sessions(token TEXT PRIMARY KEY,tenant TEXT,subject TEXT,revision INTEGER);
 CREATE TRIGGER IF NOT EXISTS revoked_sso_binding AFTER DELETE ON sso_bindings BEGIN DELETE FROM sessions WHERE token IN (SELECT token FROM sso_sessions WHERE tenant=OLD.tenant AND subject=OLD.subject); DELETE FROM sso_sessions WHERE tenant=OLD.tenant AND subject=OLD.subject; END;
 CREATE TRIGGER IF NOT EXISTS removed_member_sso AFTER DELETE ON members BEGIN DELETE FROM sso_bindings WHERE tenant=OLD.tenant AND user=OLD.user; END;`);
  const config = (t) => {
    const r = get('SELECT * FROM sso_config WHERE tenant=?', t);
    return r ? { ...r, value: JSON.parse(r.config) } : null;
  };
  async function settings({ t, m, u, method, body, p }) {
    owner(m);
    const old = config(t);
    if (method === 'GET')
      return {
        revision: old?.revision || 0,
        enabled: !!old?.enabled,
        config: old ? { ...old.value, secret: undefined, hasSecret: !!old.value.secret } : null,
        bindings: all('SELECT subject,user FROM sso_bindings WHERE tenant=?', t),
        callbackPath: '/api/sso/callback',
        protocol: 'OIDC Authorization Code + PKCE (RS256)',
      };
    if (p[4] === 'bindings') {
      const subject = str(body.subject, 255);
      if (method === 'DELETE') {
        run('DELETE FROM sso_bindings WHERE tenant=? AND subject=?', t, subject);
        audit(t, u.id, '撤销SSO身份绑定');
        return { ok: true };
      }
      if (method !== 'POST') fail(405, '不支持的操作');
      const user = str(body.user, 100);
      if (!get('SELECT user FROM members WHERE tenant=? AND user=?', t, user))
        fail(400, '必须绑定已有企业成员');
      if (
        get(
          'SELECT user FROM sso_bindings WHERE tenant=? AND (subject=? OR user=?)',
          t,
          subject,
          user,
        )
      )
        fail(409, '身份或成员已绑定，请先撤销旧绑定');
      run('INSERT INTO sso_bindings VALUES(?,?,?)', t, subject, user);
      audit(t, u.id, '绑定SSO身份到已有成员');
      return { ok: true };
    }
    if (method !== 'PUT') fail(405, '不支持的操作');
    if (body.revision !== (old?.revision || 0) || typeof body.enabled !== 'boolean')
      fail(409, 'SSO配置已变化，请刷新');
    let c = old?.value || {};
    if (body.enabled) {
      c = {};
      c.mode = body.mode === 'local' ? 'local' : 'cloud';
      for (const key of ['issuer', 'authorizationEndpoint', 'tokenEndpoint', 'jwksUri']) {
        c[key] = str(body[key], 1000);
        await validateEndpoint({ mode: c.mode, baseUrl: c[key] });
        const parsed = new URL(c[key]);
        if (
          parsed.protocol !== 'https:' &&
          (publicOrigin || !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))
        )
          fail(400, 'SSO要求HTTPS；仅本机测试允许回环HTTP');
      }
      c.clientId = str(body.clientId, 200);
      const changed =
        !old || ['issuer', 'clientId', 'tokenEndpoint'].some((k) => old.value[k] !== c[k]);
      c.secret = body.clientSecret
        ? vault.seal(str(body.clientSecret, 2000))
        : body.clearSecret || changed
          ? ''
          : old.value.secret;
    }
    transaction(db, () => {
      if ((config(t)?.revision || 0) !== (old?.revision || 0)) fail(409, 'SSO配置已变化，请刷新');
      // Changing issuer/client trust must never reuse identities from the previous provider.
      if (old && ['issuer', 'clientId'].some((k) => old.value[k] !== c[k]))
        run('DELETE FROM sso_bindings WHERE tenant=?', t);
      run(
        'INSERT INTO sso_config VALUES(?,?,?,?) ON CONFLICT(tenant) DO UPDATE SET revision=excluded.revision,enabled=excluded.enabled,config=excluded.config',
        t,
        (old?.revision || 0) + 1,
        body.enabled ? 1 : 0,
        JSON.stringify(c),
      );
      run('DELETE FROM sessions WHERE token IN (SELECT token FROM sso_sessions WHERE tenant=?)', t);
      run('DELETE FROM sso_sessions WHERE tenant=?', t);
      run('DELETE FROM sso_states WHERE tenant=?', t);
      audit(t, u.id, '更新SSO配置并撤销旧SSO会话');
    });
    return { ok: true };
  }
  async function routes({ req, res, url, p, method, body }) {
    if (p[1] !== 'sso') return;
    rate('sso:' + clientAddress(req), 20);
    if (p[2] === 'start' && method === 'POST') {
      const tenant = str(body.tenant, 100),
        r = config(tenant);
      if (!r?.enabled) fail(404, '企业SSO未启用');
      const origin = publicOrigin || 'http://' + req.headers.host,
        redirect = origin + '/api/sso/callback';
      const state = random(),
        nonce = random(),
        verifier = random(),
        browser = random();
      run('DELETE FROM sso_states WHERE expires<?', Date.now());
      if (get('SELECT COUNT(*) n FROM sso_states WHERE tenant=?', tenant).n >= 100)
        fail(429, '待完成SSO请求过多');
      run(
        'INSERT INTO sso_states VALUES(?,?,?,?,?,?)',
        hash(state),
        tenant,
        r.revision,
        hash(browser),
        vault.seal(JSON.stringify({ nonce, verifier, redirect })),
        Date.now() + 300000,
      );
      res.setHeader(
        'Set-Cookie',
        `zz_oidc=${browser}; HttpOnly; SameSite=Lax; Path=/api/sso; Max-Age=300${publicOrigin ? '; Secure' : ''}`,
      );
      const dest = new URL(r.value.authorizationEndpoint);
      for (const [k, v] of Object.entries({
        response_type: 'code',
        client_id: r.value.clientId,
        redirect_uri: redirect,
        scope: 'openid',
        state,
        nonce,
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      }))
        dest.searchParams.set(k, v);
      return { url: dest.href };
    }
    if (p[2] === 'callback' && method === 'GET') {
      res.setHeader('Referrer-Policy', 'no-referrer');
      const state = url.searchParams.get('state'),
        code = url.searchParams.get('code');
      const pending =
        typeof state === 'string' && state.length < 200
          ? get('SELECT * FROM sso_states WHERE state=? AND expires>?', hash(state), Date.now())
          : null;
      if (!pending || !cookie(req) || pending.browser !== hash(cookie(req)))
        fail(400, 'SSO请求无效或已过期，请重新登录');
      if (run('DELETE FROM sso_states WHERE state=?', pending.state).changes !== 1)
        fail(400, 'SSO请求已使用');
      if (!code || code.length > 4000 || url.searchParams.has('error'))
        fail(400, '身份提供方未完成授权');
      const c = config(pending.tenant);
      if (!c?.enabled || c.revision !== pending.revision) fail(409, 'SSO配置已变化');
      const flow = JSON.parse(vault.open(pending.cipher));
      try {
        const form = {
          grant_type: 'authorization_code',
          code,
          redirect_uri: flow.redirect,
          client_id: c.value.clientId,
          code_verifier: flow.verifier,
        };
        if (c.value.secret) form.client_secret = vault.open(c.value.secret);
        const token = await modelRequest(
          { mode: c.value.mode, baseUrl: c.value.tokenEndpoint },
          '',
          '',
          form,
          { form: true, timeout: 10000 },
        );
        const jwks = await modelRequest(
          { mode: c.value.mode, baseUrl: c.value.jwksUri },
          '',
          '',
          undefined,
          { timeout: 10000 },
        );
        if (
          !Array.isArray(jwks.keys) ||
          jwks.keys.length > 30 ||
          typeof token.id_token !== 'string' ||
          token.id_token.length > 30000
        )
          throw Error('format');
        const { payload } = await jwtVerify(token.id_token, createLocalJWKSet(jwks), {
          issuer: c.value.issuer,
          audience: c.value.clientId,
          algorithms: ['RS256'],
          requiredClaims: ['exp', 'iat', 'sub', 'nonce'],
          maxTokenAge: '10m',
          clockTolerance: 5,
        });
        if (
          payload.nonce !== flow.nonce ||
          !payload.sub ||
          payload.sub.length > 255 ||
          (Array.isArray(payload.aud) &&
            payload.aud.length > 1 &&
            payload.azp !== c.value.clientId) ||
          (payload.azp !== undefined && payload.azp !== c.value.clientId)
        )
          throw Error('claims');
        const fresh = config(pending.tenant);
        if (!fresh?.enabled || fresh.revision !== c.revision) throw Error('changed');
        const binding = get(
          'SELECT b.user FROM sso_bindings b JOIN members m ON m.tenant=b.tenant AND m.user=b.user WHERE b.tenant=? AND b.subject=?',
          pending.tenant,
          payload.sub,
        );
        if (!binding) fail(403, '此SSO身份未绑定本企业成员，请联系管理员');
        const tokenHash = issue(res, binding.user, 3600);
        run(
          'INSERT INTO sso_sessions VALUES(?,?,?,?)',
          tokenHash,
          pending.tenant,
          payload.sub,
          c.revision,
        );
        audit(pending.tenant, binding.user, 'SSO登录');
        const sessionCookie = res.getHeader('Set-Cookie');
        res.setHeader('Set-Cookie', [
          sessionCookie,
          `zz_oidc=; HttpOnly; SameSite=Lax; Path=/api/sso; Max-Age=0${publicOrigin ? '; Secure' : ''}`,
        ]);
        res.writeHead(303, { Location: '/portal' });
        res.end();
        return { ok: true };
      } catch (e) {
        if (e.status === 403) throw e;
        fail(400, 'SSO验证失败，请检查提供方配置后重新登录');
      }
    }
    fail(404, 'SSO接口不存在');
  }
  return { settings, routes };
}
