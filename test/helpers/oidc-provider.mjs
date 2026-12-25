import http from 'node:http';
import crypto from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
export async function oidcProvider() {
  const { publicKey, privateKey } = await generateKeyPair('RS256'),
    jwk = { ...(await exportJWK(publicKey)), kid: 'fixture', use: 'sig', alg: 'RS256' };
  const codes = new Map(),
    state = {
      subject: 'employee-001',
      badNonce: false,
      badAudience: false,
      expired: false,
      badSignature: false,
    };
  let issuer;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, issuer);
      if (url.pathname === '/keys') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ keys: [jwk] }));
        return;
      }
      if (url.pathname === '/authorize') {
        const form = Object.fromEntries(url.searchParams),
          code = crypto.randomUUID();
        codes.set(code, form);
        const next = new URL(form.redirect_uri);
        next.searchParams.set('code', code);
        next.searchParams.set('state', form.state);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(
          `<!doctype html><title>Local OIDC fixture</title><h1>本地虚构身份提供方</h1><p>仅用于软件验收 · employee-001</p><a href="${next.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">确认虚构身份登录</a>`,
        );
        return;
      }
      if (url.pathname === '/token') {
        let data = '';
        for await (const b of req) data += b;
        const f = new URLSearchParams(data),
          c = codes.get(f.get('code'));
        codes.delete(f.get('code'));
        if (
          !c ||
          c.client_id !== f.get('client_id') ||
          c.redirect_uri !== f.get('redirect_uri') ||
          c.code_challenge !==
            crypto
              .createHash('sha256')
              .update(f.get('code_verifier') || '')
              .digest('base64url')
        ) {
          res.writeHead(400);
          res.end('{}');
          return;
        }
        let token = await new SignJWT({ nonce: state.badNonce ? 'incorrect' : c.nonce })
          .setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
          .setIssuer(issuer)
          .setAudience(state.badAudience ? 'wrong' : c.client_id)
          .setSubject(state.subject)
          .setIssuedAt()
          .setExpirationTime(state.expired ? Math.floor(Date.now() / 1000) - 60 : '5m')
          .sign(privateKey);
        if (state.badSignature) {
          const pieces = token.split('.');
          pieces[2] = (pieces[2][0] === 'A' ? 'B' : 'A') + pieces[2].slice(1);
          token = pieces.join('.');
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({ id_token: token, token_type: 'Bearer', access_token: 'unused-fixture' }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    } catch {
      res.writeHead(500);
      res.end('{}');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  issuer = 'http://127.0.0.1:' + server.address().port;
  return {
    server,
    state,
    issuer,
    config: {
      mode: 'local',
      issuer,
      authorizationEndpoint: issuer + '/authorize',
      tokenEndpoint: issuer + '/token',
      jwksUri: issuer + '/keys',
      clientId: 'fixture-client',
    },
    close: () => new Promise((r) => server.close(r)),
  };
}
