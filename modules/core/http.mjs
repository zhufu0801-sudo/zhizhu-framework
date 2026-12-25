import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fail, id, hash } from './values.mjs';
import { diagnostic } from './diagnostics.mjs';
import { cancellationContext } from './cancellation.mjs';
import { translateSentence } from '../../public/i18n.js';
import { staticFiles } from './static-files.mjs';
// Calls from chat apps (/hooks/<plugin>/<tenant>/<name>): no session, a small body, a bounded rate.
// The plugin verifies the sender's signature; nothing here trusts the caller.
const HOOK_PATH = /^\/hooks\/([a-z](?:-?[a-z0-9]){1,39})\/([0-9a-f-]{36})(?:\/([a-z][a-z0-9_]{0,39}))?$/,
  HOOK_BODY = 64 * 1024;
async function rawBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > HOOK_BODY) fail(413, '请求过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Pages, scripts and styles, plus the few other files the pages use (the home-screen icons and manifest).
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const contentType = (pathname) => TYPES[pathname.slice(pathname.lastIndexOf('.'))] || 'text/html; charset=utf-8';
// Every page, the plugins' pages included, can be added to a phone's home screen and then opens like an app:
// the manifest (Android, desktop) and Apple's own tags (iPhone, iPad) go into its <head> as it is served.
const HOME_SCREEN = '<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#f5f5f7"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="知筑"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png"><link rel="icon" type="image/png" href="/icons/icon-192.png">';
const pages = new WeakMap();
function homeScreenPage(asset) {
  let bytes = pages.get(asset);
  if (!bytes) {
    const text = Buffer.from(asset.bytes).toString('utf8'), at = text.indexOf('</head>');
    bytes = at < 0 ? asset.bytes : Buffer.from(text.slice(0, at) + HOME_SCREEN + text.slice(at));
    pages.set(asset, bytes);
  }
  return bytes;
}

// Sites the pages may show in a frame: only HTTPS origins the operator listed, a handful at most.
export function frameSources(frameOrigins = []) {
  if (!Array.isArray(frameOrigins) || frameOrigins.length > 5) throw Error('可嵌入的站点最多 5 个');
  return frameOrigins.map((origin) => {
    let parsed;
    try { parsed = new URL(origin); } catch { throw Error('可嵌入的站点必须是无路径、账号或参数的 HTTPS origin'); }
    if (parsed.protocol !== 'https:' || parsed.origin !== origin || parsed.username || parsed.password) throw Error('可嵌入的站点必须是无路径、账号或参数的 HTTPS origin');
    return origin;
  });
}

export function createHttpServer({ root, api, publicOrigin, hookOrigin, frameOrigins = [], pluginAsset, webhook, mcp, oidc }) {
  const frames = frameSources(frameOrigins);
  const policy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; " + (frames.length ? "frame-src 'self' " + frames.join(' ') + '; ' : '') + "frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
  const hookCalls = new Map();
  for (const origin of [publicOrigin, hookOrigin]) {
    if (!origin) continue;
    const parsed = new URL(origin);
    if (
      parsed.protocol !== 'https:' ||
      parsed.origin !== origin ||
      parsed.username ||
      parsed.password
    )
      throw Error('公开入口必须是无路径、账号或参数的 HTTPS origin');
  }
  // A hook-only address (a tunnel for chat apps) reaches /hooks/… and nothing else.
  const hookHost = hookOrigin && hookOrigin !== publicOrigin ? new URL(hookOrigin).host : null;
  let stopping = false;
  const assets=new Map(Object.entries(staticFiles).map(([route,file])=>{const bytes=fs.readFileSync(path.join(root,'public',file));return [route,{bytes,etag:'"'+hash(bytes)+'"'}];}));
  const active = new Set();
  const tasks = new Set();
  const server = http.createServer((req, res) => {
    const controller = new AbortController();
    active.add(controller);
    req.once('aborted', () => controller.abort());
    res.once('close', () => { if (!res.writableFinished) controller.abort(); });
    const work = cancellationContext.run(controller.signal, async () => {
    const requestId = id();
    const started = Date.now();
    res.setHeader('X-Request-ID', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    // A company's own system: search engines may not list it, not even the sign-in page.
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', policy);
    try {
      if (stopping) fail(503, '服务正在停止，请稍后重试');
      const actualPort = server.address()?.port;
      const host = req.headers.host;
      if (hookHost && host === hookHost) {
        if (!webhook || !HOOK_PATH.test(new URL(req.url, 'http://' + host).pathname)) fail(404, '页面不存在');
      } else if (
        !(
          publicOrigin
            ? [new URL(publicOrigin).host]
            : [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`]
        ).includes(host)
      )
        fail(403, '本机试用版仅接受 localhost 访问');
      const url = new URL(req.url, 'http://' + host);
      const hook = webhook && HOOK_PATH.exec(url.pathname);
      if (hook) {
        if (!['GET', 'POST'].includes(req.method)) fail(405, '不支持的请求方法');
        const key = hook[1] + ':' + hook[2], at = Date.now(), seen = hookCalls.get(key);
        if (!seen || seen.end < at) hookCalls.set(key, { n: 1, end: at + 60000 });
        else if (++seen.n > 300) fail(429, '请求过于频繁');
        if (hookCalls.size > 1000) for (const [k, v] of hookCalls) if (v.end < at) hookCalls.delete(k);
        const out = await webhook(hook[1], hook[2], hook[3] || 'default', {
          method: req.method, query: Object.fromEntries(url.searchParams), headers: { ...req.headers }, body: req.method === 'POST' ? await rawBody(req) : Buffer.alloc(0),
        });
        res.statusCode = out.status;
        res.setHeader('Content-Type', out.type);
        res.end(out.body);
        return;
      }
      // Single sign-on (OpenID Connect) for tools next to 知筑. The token request comes from the other tool's server
      // (form-encoded, no origin); the rest are page visits.
      if (oidc && (url.pathname === '/.well-known/openid-configuration' || url.pathname.startsWith('/oidc/'))) {
        if (!['GET', 'POST'].includes(req.method)) fail(405, '不支持的请求方法');
        const out = await oidc(req, { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: { authorization: req.headers.authorization || '' }, body: req.method === 'POST' ? await rawBody(req) : Buffer.alloc(0), host });
        res.statusCode = out.status;
        for (const [k, v] of Object.entries(out.headers || {})) res.setHeader(k, v);
        res.setHeader('Content-Type', out.type);
        res.end(out.body);
        return;
      }
      // A4: the MCP endpoint for an employee's own AI tool. A bearer token, not a cookie, so no origin check:
      // a browser page elsewhere cannot use it without the token.
      if (mcp && url.pathname === '/mcp') {
        if (req.headers.origin && req.headers.origin !== (publicOrigin || 'http://' + host)) fail(403, '来源校验失败');
        if (req.method === 'POST' && !(req.headers['content-type'] || '').startsWith('application/json')) fail(415, '仅接受 JSON 请求');
        const out = await mcp({ method: req.method, headers: { authorization: req.headers.authorization || '' }, body: req.method === 'POST' ? await rawBody(req) : Buffer.alloc(0) });
        res.statusCode = out.status;
        for (const [k, v] of Object.entries(out.headers || {})) res.setHeader(k, v);
        res.setHeader('Content-Type', out.type);
        res.end(out.body);
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        if (req.headers.origin !== (publicOrigin || 'http://' + host))
          fail(403, '来源校验失败，请从本机页面操作');
        if (!(req.headers['content-type'] || '').startsWith('application/json'))
          fail(415, '仅接受 JSON 请求');
      }
      if (url.pathname.startsWith('/api/')) {
        const result = await api(req, res, url);
        if (res.writableEnded || res.destroyed) return;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(result));
        return;
      }
      const found=assets.get(url.pathname)||pluginAsset?.(url.pathname);
      // A person who opens an address that does not exist gets a page; a program or a script tag gets the short answer.
      const lost=!found&&/\btext\/html\b/.test(req.headers.accept||'')&&assets.get('/not-found'),asset=found||lost;
      if (!asset) fail(404, '页面不存在');
      if (lost) res.statusCode=404;
      const type = lost ? contentType('/not-found') : contentType(url.pathname), page = type.startsWith('text/html');
      // A page is served with the home-screen tags added, so its tag differs from the file's own:
      // a browser that kept the page from before those tags existed fetches it again.
      const etag = page ? asset.etag.slice(0, -1) + '-h"' : asset.etag;
      res.setHeader('Content-Type', type);
      res.setHeader('ETag',etag);
      res.setHeader('Cache-Control','private, no-cache');
      // A proxy that compresses the file marks its tag as weak (W/): it is still the same file.
      if(!lost&&String(req.headers['if-none-match']||'').replace(/^W\//,'')===etag){res.statusCode=304;res.end();}
      else res.end(req.method==='HEAD'?undefined:page?homeScreenPage(asset):asset.bytes);
    } catch (e) {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) { res.destroy(); return; }
      res.statusCode = e.status || 500;
      const details={traceId:requestId,...diagnostic(e)};
      res.setHeader('X-Request-ID',details.traceId);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          ...details,
          error: translateSentence(
            e.status ? e.message : '服务暂时异常，请重试',
            (req.headers['accept-language'] || '').startsWith('ja') ? 'ja' : (req.headers['accept-language'] || '').startsWith('en') ? 'en' : 'zh-CN',
          ),
        }),
      );
      console.error(JSON.stringify({event:'http_request_failed',...details,status:res.statusCode,elapsedMs:Date.now()-started}));
    } finally { active.delete(controller); }
    });
    tasks.add(work);
    work.then(() => tasks.delete(work), () => tasks.delete(work));
    return work;
  });
  server.beginShutdown = async () => {
    stopping = true;
    for (const controller of active) controller.abort();
    await new Promise((resolve, reject) => server.close(e => e && e.code !== 'ERR_SERVER_NOT_RUNNING' ? reject(e) : resolve()));
    // A disconnected socket can still have application work unwinding against the database.
    while (tasks.size) await Promise.allSettled([...tasks]);
  };
  return server;
}
