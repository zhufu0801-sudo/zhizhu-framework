// Google Chat channel through a Chat app with an HTTP endpoint. Google Chat calls
//   POST /hooks/google-chat/<tenant>   an event { type, message: { argumentText, text, thread }, user, space }
// with "Authorization: Bearer <JWT>" signed by Google: RS256, iss chat@system.gserviceaccount.com, aud = the
// project number, keys from www.googleapis.com/service_accounts/v1/jwk/chat@system.gserviceaccount.com.
// The call is answered at once with an empty body; the answer is posted afterwards:
//   POST https://chat.googleapis.com/v1/{space}/messages   (in the asker's thread in a space)
// with a token for the company's service account (JWT bearer grant, scope chat.bot). A person can be
// messaged later only in the direct chat they had with the app, so its space is kept (plugin table refs).
// A space can also be reached through its incoming webhook.
import { signRs256, verifyRs256 } from '../../modules/channels/jwt.mjs';

const KEYS = 'https://www.googleapis.com/service_accounts/v1/jwk/chat@system.gserviceaccount.com',
  ISSUER = 'chat@system.gserviceaccount.com',
  TOKEN = 'https://oauth2.googleapis.com/token',
  API = 'https://chat.googleapis.com',
  SCOPE = 'https://www.googleapis.com/auth/chat.bot',
  TITLE = { 'zh-CN': 'Google Chat', ja: 'Google Chat', en: 'Google Chat' },
  PART_CHARS = 4000;
const SPACE = /^spaces\/[A-Za-z0-9_-]{1,80}$/,
  THREAD = /^spaces\/[A-Za-z0-9_-]{1,80}\/threads\/[A-Za-z0-9_.-]{1,120}$/;

// Google Chat's own formatting: *bold*, _italic_, `code`, <url|text>; no headings or tables.
export function chatText(markdown) {
  return String(markdown || '')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/__(.+?)__/g, '_$1_')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<$2|$1>')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
// The service account key as pasted: the whole JSON file (private key with real or escaped line breaks).
export function serviceAccountOf(text) {
  try {
    const key = JSON.parse(String(text || ''));
    if (key.type === 'service_account' && /@/.test(key.client_email || '') && /PRIVATE KEY/.test(key.private_key || '')) return { email: key.client_email, privateKey: key.private_key };
  } catch {}
  return null;
}

export function install(ctx) {
  const core = ctx.core,
    endpoints = core.channelEndpoints || {},
    store = ctx.store,
    tokens = new Map(),
    seen = new Map(),
    lastMessage = new Map();
  let keys = null,
    declared = false;
  const ensure = () => {
    if (declared) return;
    store.define('refs', { tenant: 'TEXT', user: 'TEXT', space: 'TEXT', updated: 'TEXT' }, { primaryKey: ['tenant', 'user'] });
    declared = true;
  };
  const local = (url) => endpoints.allowLocal && /^http:\/\/127\.0\.0\.1:\d+(\/|$)/.test(url);
  const apiBase = () => endpoints.googleChatApi || API;
  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    return { enabled: s.enabled, project: String(s.config.projectNumber || '').trim(), account: serviceAccountOf(s.secrets.serviceAccount), webhook: s.secrets.groupWebhook || '' };
  };
  const complete = (c) => !!(c.project && c.account);
  const hookUrl = (tenant) => core.hookOrigin + '/hooks/google-chat/' + tenant;

  async function json(url, options = {}) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error('Google Chat 返回错误：' + (data.error_description || data.error?.message || data.error || response.status));
    return data;
  }
  // Google's signing keys for Chat, refreshed every few hours or when an unknown key appears.
  async function signingKeys(force) {
    if (!force && keys && keys.until > Date.now()) return keys.list;
    const data = await json(endpoints.googleChatKeys || KEYS);
    keys = { list: data.keys || [], until: Date.now() + 6 * 3600000 };
    return keys.list;
  }
  async function verify(authorization, project) {
    const token = /^Bearer\s+(\S+)$/i.exec(String(authorization || ''))?.[1];
    if (!token) throw Error('缺少令牌');
    try { return verifyRs256(token, await signingKeys(false), { issuer: ISSUER, audience: project }); }
    catch (error) {
      if (!/密钥未知/.test(error.message)) throw error;
      return verifyRs256(token, await signingKeys(true), { issuer: ISSUER, audience: project });
    }
  }
  // An access token for the service account: a signed assertion exchanged at Google's token endpoint.
  async function token(tenant) {
    const c = configOf(tenant),
      cached = tokens.get(tenant),
      key = c.account?.email + c.account?.privateKey.length;
    if (cached && cached.key === key && cached.until > Date.now()) return cached.value;
    const at = Math.floor(Date.now() / 1000), aud = endpoints.googleChatToken || TOKEN;
    const assertion = signRs256({ iss: c.account.email, scope: SCOPE, aud, iat: at, exp: at + 3600 }, c.account.privateKey);
    const data = await json(aud, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
    tokens.set(tenant, { key, value: data.access_token, until: Date.now() + Math.max(60, Number(data.expires_in || 3600) - 300) * 1000 });
    return data.access_token;
  }
  async function post(tenant, space, markdown, thread) {
    if (!SPACE.test(space) || (thread && !THREAD.test(thread))) throw Error('Google Chat 的聊天室无效');
    for (const part of core.channels.split(chatText(markdown), PART_CHARS))
      await json(apiBase() + '/v1/' + space + '/messages' + (thread ? '?messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD' : ''), {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + (await token(tenant)), 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: part, ...(thread ? { thread: { name: thread } } : {}) }),
      });
  }
  async function postWebhook(tenant, text) {
    const { webhook } = configOf(tenant);
    if (!webhook) return false;
    let ok = false;
    try { const u = new URL(webhook); ok = (u.protocol === 'https:' && u.hostname === 'chat.googleapis.com' && u.pathname.startsWith('/v1/spaces/')) || local(webhook); } catch {}
    if (!ok) throw Error('Google Chat 的 Webhook 地址无效');
    for (const part of core.channels.split(chatText(text), PART_CHARS)) {
      const response = await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ text: part }), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw Error('Google Chat 的 Webhook 返回错误：' + response.status);
    }
    return true;
  }

  core.channels.register('google-chat', {
    title: TITLE,
    groupChat: true,
    status(tenant) {
      const c = configOf(tenant);
      if (!c.project || !ctx.settings(tenant).secrets.serviceAccount) return { connected: false, message: '请在“插件”页面填写项目编号和服务账号密钥' };
      if (!c.account) return { connected: false, message: '服务账号密钥不是有效的 JSON：请把下载的密钥文件内容整个粘贴进来' };
      if (!core.hookOrigin) return { connected: false, message: '需要聊天软件回调地址：请先设置 ZHIZHU_HOOK_ORIGIN' };
      const at = lastMessage.get(tenant);
      return { connected: true, message: 'HTTP 端点网址：' + hookUrl(tenant) + (at ? '；最近一条消息 ' + new Date(at).toLocaleString('ja-JP', { hour12: false }) : '') };
    },
    hasGroup: (tenant) => !!configOf(tenant).webhook,
    async send(tenant, external, message) {
      ensure();
      const ref = store.get('refs', { tenant, user: external });
      if (!ref) throw Error('对方还没有和机器人说过话');
      await post(tenant, ref.space, message.markdown);
    },
    group: (tenant, message) => postWebhook(tenant, message.markdown || message.text),
  });

  return {
    webhooks: {
      async default({ tenant, method, headers, body }) {
        const c = configOf(tenant);
        if (method !== 'POST' || !complete(c)) return { status: 404, body: 'not found' };
        try { await verify(headers.authorization, c.project); } catch { return { status: 401, body: 'unauthorized' }; }
        let event;
        try { event = JSON.parse(body.toString('utf8')); } catch { return { status: 400, body: 'invalid body' }; }
        const space = event.space?.name, external = event.user?.name;
        if (!SPACE.test(space || '') || !/^users\/[A-Za-z0-9_-]{1,80}$/.test(external || '') || event.user?.type === 'BOT') return { body: '{}' };
        const direct = event.space.spaceType === 'DIRECT_MESSAGE' || event.space.type === 'DM' || !!event.space.singleUserBotDm;
        // Added to a direct chat: the place where this person can be reached later.
        if (direct) { ensure(); store.upsert('refs', { tenant, user: external, space, updated: ctx.now() }); }
        if (event.type !== 'MESSAGE') return { body: '{}' };
        const key = tenant + ':' + (event.message?.name || space + ':' + event.eventTime);
        if (seen.has(key)) return { body: '{}' };
        seen.set(key, Date.now());
        if (seen.size > 2000) for (const [k] of seen) { seen.delete(k); if (seen.size <= 1000) break; }
        lastMessage.set(tenant, Date.now());
        const text = String(event.message?.argumentText ?? event.message?.text ?? '').trim(), thread = direct ? null : event.message?.thread?.name || null;
        Promise.resolve()
          .then(async () => {
            const answer = text ? await core.channels.handle(tenant, 'google-chat', { external, text, where: direct ? 'single' : 'group' }) : null;
            if (answer) await post(tenant, space, answer.markdown, thread && THREAD.test(thread) ? thread : null);
          })
          .catch((error) => ctx.log('reply_failed', String(error?.message || error)));
        return { body: '{}' };
      },
    },
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (!c.project) ctx.fail(400, '请先填写项目编号');
      if (!c.account) ctx.fail(400, '服务账号密钥不是有效的 JSON：请把下载的密钥文件内容整个粘贴进来');
      tokens.delete(tenant);
      try { await token(tenant); } catch (error) { ctx.fail(400, 'Google 拒绝了服务账号：' + error.message); }
      return { message: core.hookOrigin ? '服务账号有效。Chat 应用的 HTTP 端点网址填 ' + hookUrl(tenant) + '，身份验证受众选“项目编号”' : '服务账号有效，但还没有聊天软件回调地址（ZHIZHU_HOOK_ORIGIN），Google Chat 无法把消息送到知筑' };
    },
  };
}
