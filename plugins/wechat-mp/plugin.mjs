// 微信公众号 channel (a verified service account). WeChat calls the company's public address:
//   GET  /hooks/wechat-mp/<tenant>?signature&timestamp&nonce&echostr   address check
//   POST /hooks/wechat-mp/<tenant>?signature&timestamp&nonce           a message, as XML (plain-text mode)
// signature = sha1 of [token, timestamp, nonce] sorted and joined. WeChat waits 5 seconds at most,
// so the call is answered with "success" at once and the answer follows as a customer-service
// message (/cgi-bin/message/custom/send), which reaches people who wrote within the last 48 hours.
import crypto from 'node:crypto';

const API = 'https://api.weixin.qq.com',
  TITLE = { 'zh-CN': '微信公众号', ja: 'WeChat 公式アカウント', en: 'WeChat Official Account' },
  PART_CHARS = 600;

// The few fields of WeChat's flat XML that are needed. Values may be in CDATA.
export function readXml(xml) {
  const out = {};
  for (const match of String(xml).matchAll(/<([A-Za-z]+)>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/\1>/g)) out[match[1]] = match[2] ?? match[3] ?? '';
  return out;
}
export const signatureOf = (token, timestamp, nonce) => crypto.createHash('sha1').update([token, timestamp, nonce].map(String).sort().join('')).digest('hex');

export function install(ctx) {
  const core = ctx.core,
    api = core.channelEndpoints?.wechatApi || API,
    tokens = new Map(),
    seen = new Map(),
    lastMessage = new Map();
  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    return { enabled: s.enabled, appId: (s.config.appId || '').trim(), secret: s.secrets.appSecret || '', token: s.secrets.token || '' };
  };
  async function json(url, options = {}) {
    const response = await fetch(url, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}) }, signal: AbortSignal.timeout(15000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.errcode) throw Error('微信返回错误：' + (data.errmsg || data.errcode || response.status));
    return data;
  }
  async function accessToken(tenant) {
    const c = configOf(tenant),
      cached = tokens.get(tenant);
    if (cached && cached.appId === c.appId && cached.until > Date.now()) return cached.value;
    const data = await json(api + '/cgi-bin/token?grant_type=client_credential&appid=' + encodeURIComponent(c.appId) + '&secret=' + encodeURIComponent(c.secret));
    tokens.set(tenant, { appId: c.appId, value: data.access_token, until: Date.now() + Math.max(60, (data.expires_in || 7200) - 300) * 1000 });
    return data.access_token;
  }
  async function send(tenant, openid, text) {
    for (const part of core.channels.split ? core.channels.split(text, PART_CHARS) : [text])
      await json(api + '/cgi-bin/message/custom/send?access_token=' + encodeURIComponent(await accessToken(tenant)), { method: 'POST', body: JSON.stringify({ touser: openid, msgtype: 'text', text: { content: part } }) });
  }
  const valid = (c, q) => !!c.token && typeof q.signature === 'string' && q.signature.length === 40 &&
    crypto.timingSafeEqual(Buffer.from(signatureOf(c.token, q.timestamp || '', q.nonce || '')), Buffer.from(q.signature)) &&
    Math.abs(Date.now() / 1000 - Number(q.timestamp)) < 600;

  core.channels.register('wechat-mp', {
    title: TITLE,
    groupChat: false,
    status(tenant) {
      const c = configOf(tenant);
      if (!c.appId || !c.secret || !c.token) return { connected: false, message: '请在“插件”页面填写 AppID、AppSecret 和令牌' };
      if (!core.hookOrigin) return { connected: false, message: '需要公网 HTTPS 地址：请先设置 ZHIZHU_PUBLIC_ORIGIN' };
      const at = lastMessage.get(tenant);
      return { connected: true, message: '服务器地址：' + core.hookOrigin + '/hooks/wechat-mp/' + tenant + (at ? '；最近一条消息 ' + new Date(at).toLocaleString('zh-CN', { hour12: false }) : '') };
    },
    async send(tenant, external, message) { await send(tenant, external, message.text); },
  });

  return {
    webhooks: {
      async default({ tenant, method, query, body }) {
        const c = configOf(tenant);
        if (!valid(c, query)) return { status: 403, body: 'invalid signature' };
        if (method === 'GET') return { body: String(query.echostr || '').slice(0, 200) };
        const xml = readXml(body.toString('utf8'));
        const openid = xml.FromUserName;
        if (!openid) return { body: 'success' };
        // WeChat repeats a message it thinks was not received; each one is answered once.
        const key = tenant + ':' + (xml.MsgId || openid + ':' + xml.CreateTime + ':' + xml.Event);
        if (seen.has(key)) return { body: 'success' };
        seen.set(key, Date.now());
        if (seen.size > 2000) for (const [k] of seen) { seen.delete(k); if (seen.size <= 1000) break; }
        lastMessage.set(tenant, Date.now());
        const text = xml.MsgType === 'text' ? xml.Content : xml.MsgType === 'voice' ? xml.Recognition : xml.MsgType === 'event' && xml.Event === 'subscribe' ? '帮助' : '';
        Promise.resolve()
          .then(async () => {
            const reply = text ? await core.channels.handle(tenant, 'wechat-mp', { external: openid, text, where: 'single' }) : { text: '目前只能回答文字消息。' };
            if (reply) await send(tenant, openid, reply.text);
          })
          .catch((error) => ctx.log('reply_failed', String(error?.message || error)));
        return { body: 'success' };
      },
    },
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (!c.appId || !c.secret || !c.token) ctx.fail(400, '请先填写 AppID、AppSecret 和令牌');
      try { await accessToken(tenant); } catch (error) { ctx.fail(400, '凭据无效或本机 IP 不在公众号的白名单里：' + error.message); }
      return { message: core.hookOrigin ? '凭据有效。服务器地址填 ' + core.hookOrigin + '/hooks/wechat-mp/' + tenant : '凭据有效，但还没有公网 HTTPS 地址，微信无法把消息送到知筑' };
    },
  };
}
