// Chatwork channel. The assistant has its own Chatwork account; its API token sends messages and
// an account webhook (mention_to_me) delivers the messages that address it:
//   POST /hooks/chatwork/<tenant>   { webhook_event_type, webhook_event: { from_account_id, room_id, message_id, body } }
// signed with x-chatworkwebhooksignature = base64(HMAC-SHA256(base64-decoded webhook token, raw body)).
// Chatwork does not retry and waits 10 seconds at most, so the call is answered at once.
// A room webhook (message_created) for a group is accepted too. Messages go out as
//   POST {api}/rooms/{room_id}/messages   body=...   (form), header x-chatworktoken
// and a person is reached in their direct chat with the bot account (GET /contacts gives its room_id).
import crypto from 'node:crypto';

const API = 'https://api.chatwork.com/v2',
  TITLE = { 'zh-CN': 'Chatwork', ja: 'Chatwork', en: 'Chatwork' },
  PART_CHARS = 3000;

export const signatureOf = (token, body) => crypto.createHmac('sha256', Buffer.from(String(token), 'base64')).update(body).digest('base64');
// The text of a message without Chatwork's addressing tags ([To:1]Name さん, [rp aid=1 to=…]Name さん, [toall]).
export function clean(body) {
  return String(body || '')
    .replace(/\[(?:To:\d+|rp aid=\d+[^\]]*)\](?:[^\n\[]{0,40}?(?:さん|様)(?=\s|$))?/g, '')
    .replace(/\[toall\]/g, '')
    .replace(/\[\/?(?:info|title|code|qt|qtmeta[^\]]*)\]/g, '')
    .trim();
}

export function install(ctx) {
  const core = ctx.core,
    api = core.channelEndpoints?.chatworkApi || API,
    me = new Map(),
    rooms = new Map(),
    seen = new Map(),
    lastMessage = new Map();
  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    return { enabled: s.enabled, token: s.secrets.apiToken || '', hook: s.secrets.webhookToken || '', group: (s.config.groupRoomId || '').trim() };
  };
  const hookUrl = (tenant) => core.hookOrigin + '/hooks/chatwork/' + tenant;

  async function call(tenant, method, path, form) {
    const response = await fetch(api + path, {
      method,
      headers: { 'x-chatworktoken': configOf(tenant).token, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: form ? new URLSearchParams(form) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error('Chatwork 返回错误：' + ((data.errors || []).join(' ') || response.status));
    return data;
  }
  async function account(tenant) {
    const c = configOf(tenant),
      cached = me.get(tenant);
    if (cached && cached.token === c.token) return cached;
    const data = await call(tenant, 'GET', '/me');
    const value = { token: c.token, id: Number(data.account_id), name: data.name || '' };
    me.set(tenant, value);
    return value;
  }
  async function roomType(tenant, roomId) {
    const key = tenant + ':' + roomId;
    if (!rooms.has(key)) rooms.set(key, (await call(tenant, 'GET', '/rooms/' + encodeURIComponent(roomId))).type || 'group');
    return rooms.get(key);
  }
  async function say(tenant, roomId, text, to) {
    const parts = core.channels.split(text, PART_CHARS);
    for (let i = 0; i < parts.length; i++)
      await call(tenant, 'POST', '/rooms/' + encodeURIComponent(roomId) + '/messages', { body: (to && i === 0 ? '[To:' + to + ']\n' : '') + parts[i] });
  }
  // The direct chat between a person and the bot account.
  async function directRoom(tenant, accountId) {
    const contact = (await call(tenant, 'GET', '/contacts')).find?.((c) => String(c.account_id) === String(accountId));
    if (!contact?.room_id) throw Error('对方还不是机器人账号的联系人');
    return contact.room_id;
  }

  core.channels.register('chatwork', {
    title: TITLE,
    groupChat: true,
    status(tenant) {
      const c = configOf(tenant);
      if (!c.token || !c.hook) return { connected: false, message: '请在“插件”页面填写 API Token 和 Webhook 令牌' };
      if (!core.hookOrigin) return { connected: false, message: '需要聊天软件回调地址：请先设置 ZHIZHU_HOOK_ORIGIN' };
      const at = lastMessage.get(tenant);
      return { connected: true, message: 'Webhook URL：' + hookUrl(tenant) + (at ? '；最近一条消息 ' + new Date(at).toLocaleString('ja-JP', { hour12: false }) : '') };
    },
    hasGroup: (tenant) => !!configOf(tenant).group,
    async send(tenant, external, message) { await say(tenant, await directRoom(tenant, external), message.text); },
    async group(tenant, message) {
      const { group } = configOf(tenant);
      if (!group) return false;
      await say(tenant, group, message.text);
      return true;
    },
  });

  return {
    webhooks: {
      async default({ tenant, method, headers, query, body }) {
        const c = configOf(tenant);
        if (method !== 'POST' || !c.token || !c.hook) return { status: 404, body: 'not found' };
        const signature = String(headers['x-chatworkwebhooksignature'] || query.chatwork_webhook_signature || ''),
          expected = signatureOf(c.hook, body);
        if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return { status: 403, body: 'invalid signature' };
        let data;
        try { data = JSON.parse(body.toString('utf8')); } catch { return { status: 400, body: 'invalid body' }; }
        const event = data.webhook_event || {},
          from = event.from_account_id ?? event.account_id,
          roomId = event.room_id;
        if (!['mention_to_me', 'message_created'].includes(data.webhook_event_type) || !from || !roomId) return { body: 'ok' };
        // The same message can arrive as a mention and as a room event: answered once.
        const key = tenant + ':' + (event.message_id || crypto.createHash('sha256').update(body).digest('hex'));
        if (seen.has(key)) return { body: 'ok' };
        seen.set(key, Date.now());
        if (seen.size > 2000) for (const [k] of seen) { seen.delete(k); if (seen.size <= 1000) break; }
        lastMessage.set(tenant, Date.now());
        Promise.resolve()
          .then(async () => {
            const bot = await account(tenant);
            if (String(from) === String(bot.id)) return;
            const type = await roomType(tenant, roomId);
            // In a group, a room event that does not address the bot is someone else's conversation.
            if (type !== 'direct' && data.webhook_event_type === 'message_created' && !String(event.body).includes('[To:' + bot.id + ']') && !String(event.body).includes('aid=' + bot.id)) return;
            const text = clean(event.body),
              where = type === 'direct' ? 'single' : 'group';
            const reply = text ? await core.channels.handle(tenant, 'chatwork', { external: String(from), text, where }) : null;
            if (reply) await say(tenant, roomId, reply.text, where === 'group' ? from : null);
          })
          .catch((error) => ctx.log('reply_failed', String(error?.message || error)));
        return { body: 'ok' };
      },
    },
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (!c.token || !c.hook) ctx.fail(400, '请先填写 API Token 和 Webhook 令牌');
      me.delete(tenant);
      let bot;
      try { bot = await account(tenant); } catch (error) { ctx.fail(400, 'API Token 无效：' + error.message); }
      return { message: '机器人账号：' + bot.name + '（' + bot.id + '）。' + (core.hookOrigin ? 'Webhook URL 填 ' + hookUrl(tenant) : '还没有聊天软件回调地址（ZHIZHU_HOOK_ORIGIN），Chatwork 无法把消息送到知筑') };
    },
  };
}
