import { fail } from './values.mjs';
async function json(req,limit) {
  let size = 0,
    chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, '请求过大');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString() || '{}');
  } catch {
    fail(400, '请求 JSON 无效');
  }
}
// Reachable without signing in.
const OPEN = ['register', 'login', 'health', 'ready', 'sso', 'account', 'employee-activation'];
export function createRouter({ session, member, identity, guest, workspaces, operatorResource = () => false }) {
  return async function api(req, res, url) {
    const method = req.method,
      p = url.pathname.split('/').filter(Boolean);
    let u = session(req);
    // A visitor is nobody on the sign-in interfaces, so signing in works as if they had never entered.
    if (u?.guest && OPEN.includes(p[1])) u = null;
    if(!u&&!OPEN.includes(p[1])&&p[1]!=='guest')fail(401,'请先登录');
    const body = method === 'GET' || method==='HEAD' ? {} : await json(req,!u||u.guest?16*1024:p[5]==='recordings'&&p[3]==='assistants'?36*1024*1024:13*1024*1024); // D9: a recording up to 25MB as base64
    const request = { req, res, url, method, p, body, u };
    // Visitors: only what modules/identity/guest.mjs lists, checked before anything else sees the request.
    if (u?.guest && !(p.length === 2 && ((p[1] === 'me' && method === 'GET') || (p[1] === 'logout' && method === 'POST') || p[1] === 'guest'))) guest.check(u, method, p, body);
    const identityResult = await identity(request);
    if (identityResult !== undefined) return identityResult;
    if (!u) fail(401, '请先登录');
    if (p[1] !== 'workspaces' || !p[2]) fail(404, '接口不存在');
    if(u.ssoTenant&&u.ssoTenant!==p[2])fail(403,'SSO会话仅允许访问绑定企业');
    const t = p[2],
      m = member(t, u.id),
      resource = p[3],
      handler = workspaces.get(resource);
    // Maintenance staff reach only the interfaces listed for them. Everything else is the company's business content.
    if (m.role === 'implementer' && !operatorResource(resource)) fail(403, '实施维护账号只能使用插件、诊断和维护功能');
    if (handler) {
      const result = await handler({ ...request, t, m, resource });
      if (result !== undefined) return result;
    }
    fail(404, '接口不存在');
  };
}
