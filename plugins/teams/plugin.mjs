// Microsoft Teams channel through the Bot Framework (a single-tenant Azure Bot). Teams calls
//   POST /hooks/teams/<tenant>   an Activity { type, id, text, from, conversation, serviceUrl }
// with "Authorization: Bearer <JWT>" signed by the Bot Framework: RS256, iss https://api.botframework.com,
// aud = the bot's app ID, keys from login.botframework.com, and a serviceUrl claim equal to the
// activity's. The call is answered at once; the answer is a new activity:
//   POST {serviceUrl}/v3/conversations/{conversation.id}/activities
// with a token from login.microsoftonline.com/<tenant>/oauth2/v2.0/token (client credentials,
// scope https://api.botframework.com/.default). A person can be messaged later only through the
// conversation they had with the bot, so its address is kept (plugin table teams_refs).
// A channel can also be reached through a Teams Workflows webhook (an Adaptive Card).
// Demo only (ZHIZHU_TEAMS_EMULATOR=1): the Bot Framework Emulator on this
// computer may talk to the bot without a token and without Azure credentials. Such a request must
// arrive on the local address, say it comes from the emulator, and name a local serviceUrl.
import { verifyRs256 } from '../../modules/channels/jwt.mjs';

const OPENID = 'https://login.botframework.com/v1/.well-known/openidconfiguration',
  ISSUER = 'https://api.botframework.com',
  LOGIN = 'https://login.microsoftonline.com',
  TITLE = { 'zh-CN': 'Microsoft Teams', ja: 'Microsoft Teams', en: 'Microsoft Teams' },
  PART_CHARS = 20000;
// Where Teams' Bot Framework service and Workflows webhooks live.
const SERVICE_HOST = /(^|\.)(botframework\.com|trafficmanager\.net|teams\.microsoft\.com)$/,
  WORKFLOW_HOST = /(^|\.)(logic\.azure\.com|api\.powerplatform\.com)$/;

export const unmention = (text) => String(text || '').replace(/<at>[^<]*<\/at>/g, '').replace(/&nbsp;/g, ' ').trim();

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
    store.define('refs', { tenant: 'TEXT', user: 'TEXT', service: 'TEXT', conversation: 'TEXT', updated: 'TEXT' }, { primaryKey: ['tenant', 'user'] });
    declared = true;
  };
  const local = (url) => endpoints.allowLocal && /^http:\/\/127\.0\.0\.1:\d+(\/|$)/.test(url);
  const emulatorPort = core.teamsEmulatorPort,
    emulatorService = (url) => !!emulatorPort && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+(\/|$)/.test(String(url || ''));
  const fromEmulator = (headers, activity) => emulatorService(activity.serviceUrl) && activity.channelId === 'emulator' && !headers.authorization &&
    /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(String(headers.host || ''));
  const allowedService = (url) => {
    try { const u = new URL(url); return (u.protocol === 'https:' && SERVICE_HOST.test(u.hostname)) || local(url) || emulatorService(url); } catch { return false; }
  };
  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    return { enabled: s.enabled, appId: (s.config.appId || '').trim(), tenantId: (s.config.tenantId || '').trim(), password: s.secrets.appPassword || '', webhook: s.secrets.groupWebhook || '' };
  };
  const complete = (c) => !!(c.appId && c.tenantId && c.password);
  const hookUrl = (tenant) => core.hookOrigin + '/hooks/teams/' + tenant;

  async function json(url, options = {}) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error('Teams 返回错误：' + (data.error_description || data.error?.message || data.error || data.message || response.status));
    return data;
  }
  // The Bot Framework's signing keys, refreshed once a day or when an unknown key appears.
  async function signingKeys(force) {
    if (!force && keys && keys.until > Date.now()) return keys.list;
    const config = await json(endpoints.teamsOpenId || OPENID);
    const data = await json(config.jwks_uri);
    keys = { list: data.keys || [], until: Date.now() + 86400000 };
    return keys.list;
  }
  async function verify(authorization, appId, serviceUrl) {
    const token = /^Bearer\s+(\S+)$/i.exec(String(authorization || ''))?.[1];
    if (!token) throw Error('缺少令牌');
    let claims;
    try { claims = verifyRs256(token, await signingKeys(false), { issuer: ISSUER, audience: appId }); }
    catch (error) {
      if (!/密钥未知/.test(error.message)) throw error;
      claims = verifyRs256(token, await signingKeys(true), { issuer: ISSUER, audience: appId });
    }
    if (claims.serviceUrl && claims.serviceUrl !== serviceUrl) throw Error('serviceUrl 不一致');
    return claims;
  }
  async function token(tenant) {
    const c = configOf(tenant),
      cached = tokens.get(tenant);
    if (cached && cached.key === c.appId + c.tenantId + c.password && cached.until > Date.now()) return cached.value;
    const data = await json((endpoints.teamsLogin || LOGIN) + '/' + encodeURIComponent(c.tenantId) + '/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.appId, client_secret: c.password, scope: 'https://api.botframework.com/.default' }),
    });
    tokens.set(tenant, { key: c.appId + c.tenantId + c.password, value: data.access_token, until: Date.now() + Math.max(60, Number(data.expires_in || 3600) - 300) * 1000 });
    return data.access_token;
  }
  async function reply(tenant, service, conversation, markdown, replyTo) {
    if (!allowedService(service)) throw Error('Teams 服务地址无效');
    for (const part of core.channels.split(markdown, PART_CHARS))
      await json(service.replace(/\/$/, '') + '/v3/conversations/' + encodeURIComponent(conversation) + '/activities' + (replyTo ? '/' + encodeURIComponent(replyTo) : ''), {
        method: 'POST',
        headers: { ...(emulatorService(service) ? {} : { Authorization: 'Bearer ' + (await token(tenant)) }), 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'message', text: part, textFormat: 'markdown' }),
      });
  }
  async function postWorkflow(tenant, text) {
    const { webhook } = configOf(tenant);
    if (!webhook) return false;
    let ok = false;
    try { const u = new URL(webhook); ok = (u.protocol === 'https:' && WORKFLOW_HOST.test(u.hostname)) || local(webhook); } catch {}
    if (!ok) throw Error('工作流 Webhook 地址无效');
    const response = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', text: text.slice(0, 20000), wrap: true }] } }] }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error('Teams 工作流返回错误：' + response.status);
    return true;
  }

  core.channels.register('teams', {
    title: TITLE,
    groupChat: true,
    status(tenant) {
      const c = configOf(tenant);
      if (emulatorPort && !complete(c)) return { connected: true, message: '演示用的模拟器模式：Bot Framework Emulator 的 Bot URL 填 http://127.0.0.1:' + emulatorPort + '/hooks/teams/' + tenant + '（App ID 和密码留空）' };
      if (!complete(c)) return { connected: false, message: '请在“插件”页面填写 App ID、客户端密码和租户 ID' };
      if (!core.hookOrigin) return { connected: false, message: '需要聊天软件回调地址：请先设置 ZHIZHU_HOOK_ORIGIN' };
      const at = lastMessage.get(tenant);
      return { connected: true, message: '消息终结点：' + hookUrl(tenant) + (at ? '；最近一条消息 ' + new Date(at).toLocaleString('ja-JP', { hour12: false }) : '') };
    },
    hasGroup: (tenant) => !!configOf(tenant).webhook,
    async send(tenant, external, message) {
      ensure();
      const ref = store.get('refs', { tenant, user: external });
      if (!ref) throw Error('对方还没有和机器人说过话');
      await reply(tenant, ref.service, ref.conversation, message.markdown);
    },
    group: (tenant, message) => postWorkflow(tenant, message.text),
  });

  return {
    webhooks: {
      async default({ tenant, method, headers, body }) {
        const c = configOf(tenant);
        if (method !== 'POST' || (!complete(c) && !emulatorPort)) return { status: 404, body: 'not found' };
        let activity;
        try { activity = JSON.parse(body.toString('utf8')); } catch { return { status: 400, body: 'invalid body' }; }
        if (!fromEmulator(headers, activity)) {
          if (!complete(c)) return { status: 401, body: 'unauthorized' };
          try { await verify(headers.authorization, c.appId, activity.serviceUrl); } catch { return { status: 401, body: 'unauthorized' }; }
        }
        if (activity.type !== 'message' || !activity.from?.id || !activity.conversation?.id || !allowedService(activity.serviceUrl)) return { body: '' };
        const key = tenant + ':' + activity.conversation.id + ':' + activity.id;
        if (seen.has(key)) return { body: '' };
        seen.set(key, Date.now());
        if (seen.size > 2000) for (const [k] of seen) { seen.delete(k); if (seen.size <= 1000) break; }
        lastMessage.set(tenant, Date.now());
        const personal = (activity.conversation.conversationType || 'personal') === 'personal',
          external = activity.from.id;
        if (personal) {
          ensure();
          store.upsert('refs', { tenant, user: external, service: activity.serviceUrl, conversation: activity.conversation.id, updated: ctx.now() });
        }
        const text = unmention(activity.text);
        Promise.resolve()
          .then(async () => {
            const answer = text ? await core.channels.handle(tenant, 'teams', { external, text, where: personal ? 'single' : 'group' }) : null;
            if (answer) await reply(tenant, activity.serviceUrl, activity.conversation.id, answer.markdown, personal ? null : activity.id);
          })
          .catch((error) => ctx.log('reply_failed', String(error?.message || error)));
        return { body: '' };
      },
    },
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (emulatorPort && !complete(c)) return { message: '演示用的模拟器模式：在 Bot Framework Emulator 里打开 http://127.0.0.1:' + emulatorPort + '/hooks/teams/' + tenant + '，App ID 和密码留空' };
      if (!complete(c)) ctx.fail(400, '请先填写 App ID、客户端密码和租户 ID');
      tokens.delete(tenant);
      try { await token(tenant); } catch (error) { ctx.fail(400, 'Azure 拒绝了应用凭据：' + error.message); }
      return { message: core.hookOrigin ? '凭据有效。Azure Bot 的消息终结点填 ' + hookUrl(tenant) : '凭据有效，但还没有聊天软件回调地址（ZHIZHU_HOOK_ORIGIN），Teams 无法把消息送到知筑' };
    },
  };
}
