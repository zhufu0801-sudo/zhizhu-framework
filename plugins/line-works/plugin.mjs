// LINE WORKS channel (API 2.0). LINE WORKS calls 知筑 at
//   POST /hooks/line-works/<tenant>   body: { type, source: { userId, channelId? }, content: { type, text } }
// signed with X-WORKS-Signature = base64(HMAC-SHA256(Bot Secret, raw body)). The call is answered
// at once and the answer is sent through the Bot API:
//   POST {api}/bots/{botId}/users/{userId}/messages        a person (1:1)
//   POST {api}/bots/{botId}/channels/{channelId}/messages  a room the bot is in
// The access token comes from a service-account assertion (RS256 JWT, iss = Client ID,
// sub = Service Account) exchanged at {auth}/oauth2/v2.0/token with scope bot.message.
import crypto from 'node:crypto';
import { signRs256 } from '../../modules/channels/jwt.mjs';

const AUTH = 'https://auth.worksmobile.com',
  API = 'https://www.worksapis.com/v1.0',
  TITLE = { 'zh-CN': 'LINE WORKS', ja: 'LINE WORKS', en: 'LINE WORKS' },
  PART_CHARS = 1900;

export const signatureOf = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('base64');

export function install(ctx) {
  const core = ctx.core,
    endpoints = core.channelEndpoints || {},
    auth = endpoints.lineworksAuth || AUTH,
    api = endpoints.lineworksApi || API,
    tokens = new Map(),
    seen = new Map(),
    lastMessage = new Map();
  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    return {
      enabled: s.enabled,
      clientId: (s.config.clientId || '').trim(),
      serviceAccount: (s.config.serviceAccount || '').trim(),
      botId: (s.config.botId || '').trim(),
      group: (s.config.groupChannelId || '').trim(),
      clientSecret: s.secrets.clientSecret || '',
      privateKey: s.secrets.privateKey || '',
      botSecret: s.secrets.botSecret || '',
    };
  };
  const complete = (c) => !!(c.clientId && c.serviceAccount && c.botId && c.clientSecret && c.privateKey && c.botSecret);
  const hookUrl = (tenant) => core.hookOrigin + '/hooks/line-works/' + tenant;

  async function token(tenant) {
    const c = configOf(tenant),
      key = crypto.createHash('sha256').update(JSON.stringify([c.clientId, c.serviceAccount, c.clientSecret, c.privateKey])).digest('hex'),
      cached = tokens.get(tenant);
    if (cached && cached.key === key && cached.until > Date.now()) return cached.value;
    const iat = Math.floor(Date.now() / 1000);
    let assertion;
    try { assertion = signRs256({ iss: c.clientId, sub: c.serviceAccount, iat, exp: iat + 3600 }, c.privateKey); }
    catch { throw Error('Private Key 无法使用：请粘贴下载的 .key 文件的全部内容'); }
    const response = await fetch(auth + '/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ assertion, grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', client_id: c.clientId, client_secret: c.clientSecret, scope: 'bot.message' }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) throw Error('LINE WORKS 拒绝了应用凭据：' + (data.error_description || data.error || data.description || response.status));
    tokens.set(tenant, { key, value: data.access_token, until: Date.now() + Math.max(60, Number(data.expires_in || 3600) - 300) * 1000 });
    return data.access_token;
  }
  async function post(tenant, path, text) {
    for (const part of core.channels.split(text, PART_CHARS)) {
      const response = await fetch(api + path, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + (await token(tenant)), 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: { type: 'text', text: part } }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (response.status === 401) tokens.delete(tenant);
        throw Error('LINE WORKS 返回错误：' + (data.description || data.code || response.status));
      }
    }
  }
  const toUser = (tenant, userId, text) => post(tenant, '/bots/' + encodeURIComponent(configOf(tenant).botId) + '/users/' + encodeURIComponent(userId) + '/messages', text);
  const toChannel = (tenant, channelId, text) => post(tenant, '/bots/' + encodeURIComponent(configOf(tenant).botId) + '/channels/' + encodeURIComponent(channelId) + '/messages', text);

  core.channels.register('line-works', {
    title: TITLE,
    groupChat: true,
    status(tenant) {
      const c = configOf(tenant);
      if (!complete(c)) return { connected: false, message: '请在“插件”页面填写 LINE WORKS 的应用和机器人信息' };
      if (!core.hookOrigin) return { connected: false, message: '需要聊天软件回调地址：请先设置 ZHIZHU_HOOK_ORIGIN' };
      const at = lastMessage.get(tenant);
      return { connected: true, message: 'Callback URL：' + hookUrl(tenant) + (at ? '；最近一条消息 ' + new Date(at).toLocaleString('ja-JP', { hour12: false }) : '') };
    },
    hasGroup: (tenant) => !!configOf(tenant).group,
    send: (tenant, external, message) => toUser(tenant, external, message.text),
    async group(tenant, message) {
      const { group } = configOf(tenant);
      if (!group) return false;
      await toChannel(tenant, group, message.text);
      return true;
    },
  });

  return {
    webhooks: {
      async default({ tenant, method, headers, body }) {
        const c = configOf(tenant);
        if (method !== 'POST' || !complete(c)) return { status: 404, body: 'not found' };
        const signature = String(headers['x-works-signature'] || ''),
          expected = signatureOf(c.botSecret, body);
        if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return { status: 403, body: 'invalid signature' };
        if (headers['x-works-botid'] && String(headers['x-works-botid']) !== c.botId) return { status: 403, body: 'unknown bot' };
        let event;
        try { event = JSON.parse(body.toString('utf8')); } catch { return { status: 400, body: 'invalid body' }; }
        if (event.type !== 'message' || !event.source?.userId) return { body: 'ok' };
        // A callback that is delivered twice is answered once.
        const key = tenant + ':' + crypto.createHash('sha256').update(body).digest('hex');
        if (seen.has(key)) return { body: 'ok' };
        seen.set(key, Date.now());
        if (seen.size > 2000) for (const [k] of seen) { seen.delete(k); if (seen.size <= 1000) break; }
        lastMessage.set(tenant, Date.now());
        const userId = event.source.userId,
          channelId = event.source.channelId || '',
          text = event.content?.type === 'text' ? String(event.content.text || '') : '';
        Promise.resolve()
          .then(async () => {
            const reply = text
              ? await core.channels.handle(tenant, 'line-works', { external: userId, text, where: channelId ? 'group' : 'single' })
              : { text: '現在はテキストメッセージにのみ回答できます。' };
            if (!reply) return;
            if (channelId) await toChannel(tenant, channelId, reply.text);
            else await toUser(tenant, userId, reply.text);
          })
          .catch((error) => ctx.log('reply_failed', String(error?.message || error)));
        return { body: 'ok' };
      },
    },
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (!complete(c)) ctx.fail(400, '请先填写 LINE WORKS 的应用和机器人信息');
      tokens.delete(tenant);
      try { await token(tenant); } catch (error) { ctx.fail(400, error.message); }
      return { message: core.hookOrigin ? '凭据有效。Bot 的 Callback URL 填 ' + hookUrl(tenant) : '凭据有效，但还没有聊天软件回调地址（ZHIZHU_HOOK_ORIGIN），LINE WORKS 无法把消息送到知筑' };
    },
  };
}
