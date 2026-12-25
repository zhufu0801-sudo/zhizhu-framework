// 钉钉 channel: the robot's Stream mode, so the company needs no public address.
//   1. POST https://api.dingtalk.com/v1.0/gateway/connections/open { clientId, clientSecret, subscriptions } → { endpoint, ticket }
//   2. WebSocket to `${endpoint}?ticket=…`; frames are { specVersion, type: SYSTEM|EVENT|CALLBACK, headers, data }.
//      SYSTEM ping is echoed; every CALLBACK is acknowledged at once with { code: 200, headers: { messageId }, data }.
//   3. A robot message (topic /v1.0/im/bot/messages/get) carries a sessionWebhook: the answer is posted there.
// Pushing to one person uses /v1.0/robot/oToMessages/batchSend; to a group, the group robot's webhook.
import crypto from 'node:crypto';
import { keepOpen } from '../../modules/channels/socket.mjs';

const API = 'https://api.dingtalk.com',
  OAPI = 'https://oapi.dingtalk.com',
  ROBOT_TOPIC = '/v1.0/im/bot/messages/get',
  WEBHOOK_PREFIX = 'https://oapi.dingtalk.com/robot/send?access_token=';
const TITLE = { 'zh-CN': '钉钉', ja: 'DingTalk（釘釘）', en: 'DingTalk' };

export function install(ctx) {
  const core = ctx.core,
    endpoints = core.channelEndpoints || {},
    api = endpoints.dingtalkApi || API,
    oapi = endpoints.dingtalkOapi || OAPI,
    connections = new Map(),
    tokens = new Map();

  const configOf = (tenant) => {
    const s = ctx.settings(tenant),
      clientId = (s.config.clientId || '').trim();
    return { enabled: s.enabled, clientId, secret: s.secrets.clientSecret || '', robotCode: (s.config.robotCode || '').trim() || clientId, webhook: s.secrets.groupWebhook || '', groupSecret: s.secrets.groupSecret || '' };
  };
  const keyOf = (c) => crypto.createHash('sha256').update(JSON.stringify([c.clientId, c.secret])).digest('hex');

  async function json(url, options = {}) {
    const response = await fetch(url, { ...options, headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers }, signal: AbortSignal.timeout(15000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || (data.errcode !== undefined && data.errcode !== 0)) throw Error('钉钉返回错误：' + (data.message || data.errmsg || data.code || response.status));
    return data;
  }
  // The app's access token, kept until five minutes before it expires.
  async function token(tenant) {
    const c = configOf(tenant),
      key = keyOf(c),
      cached = tokens.get(tenant);
    if (cached && cached.key === key && cached.until > Date.now()) return cached.value;
    const data = await json(oapi + '/gettoken?appkey=' + encodeURIComponent(c.clientId) + '&appsecret=' + encodeURIComponent(c.secret));
    if (!data.access_token) throw Error('钉钉没有返回 access_token');
    tokens.set(tenant, { key, value: data.access_token, until: Date.now() + Math.max(60, (data.expires_in || 7200) - 300) * 1000 });
    return data.access_token;
  }
  const markdown = (text) => ({ msgtype: 'markdown', markdown: { title: '知筑', text: String(text).slice(0, 5000) } });

  function connect(tenant, c) {
    const state = { key: keyOf(c), link: null };
    const ack = (messageId, data = { response: null }) =>
      state.link.send(JSON.stringify({ code: 200, headers: { contentType: 'application/json', messageId }, message: 'OK', data: JSON.stringify(data) }));
    state.link = keepOpen({
      name: 'dingtalk',
      async open() {
        const data = await json(api + '/v1.0/gateway/connections/open', {
          method: 'POST',
          body: JSON.stringify({ clientId: c.clientId, clientSecret: c.secret, ua: 'zhizhu/' + ctx.coreVersion, subscriptions: [{ type: 'CALLBACK', topic: ROBOT_TOPIC }] }),
        }).catch((error) => { state.link?.fail('钉钉拒绝了应用凭据：' + error.message); throw error; });
        if (!data.endpoint || !data.ticket) throw Error('钉钉没有返回连接地址');
        return data.endpoint + (data.endpoint.includes('?') ? '&' : '?') + 'ticket=' + encodeURIComponent(data.ticket);
      },
      onOpen() { state.link.ready(); },
      async onMessage(text, socket) {
        let frame;
        try { frame = JSON.parse(text); } catch { return; }
        const headers = frame.headers || {};
        if (frame.type === 'SYSTEM') {
          if (headers.topic === 'ping') state.link.send(JSON.stringify({ code: 200, headers, message: 'OK', data: frame.data }));
          else if (headers.topic === 'disconnect') socket.close();
          return;
        }
        if (frame.type === 'EVENT') { ack(headers.messageId, { status: 'SUCCESS', message: 'success' }); return; }
        if (frame.type !== 'CALLBACK') return;
        // Acknowledged before answering: otherwise DingTalk sends the message again after a while.
        ack(headers.messageId);
        if (headers.topic !== ROBOT_TOPIC) return;
        let message;
        try { message = JSON.parse(frame.data); } catch { return; }
        const question = message.msgtype === 'text' ? message.text?.content : '';
        const reply = question
          ? await core.channels.handle(tenant, 'dingtalk', { external: message.senderStaffId || message.senderId, text: question, label: message.senderNick, where: message.conversationType === '2' ? 'group' : 'single' })
          : { markdown: '目前只能回答文字消息。' };
        if (!reply || !message.sessionWebhook) return;
        // The reply address comes with the message; it must belong to DingTalk.
        if (!/^https:\/\/[a-z0-9.-]+\.dingtalk\.com\//.test(message.sessionWebhook) && !(endpoints.allowLocal && /^http:\/\/127\.0\.0\.1:\d+\//.test(message.sessionWebhook))) return;
        await json(message.sessionWebhook, { method: 'POST', headers: { 'x-acs-dingtalk-access-token': await token(tenant) }, body: JSON.stringify(markdown(reply.markdown)) });
      },
    });
    connections.set(tenant, state);
  }
  function disconnect(tenant) {
    connections.get(tenant)?.link.stop();
    connections.delete(tenant);
  }
  function reconcile(tenant) {
    const c = configOf(tenant),
      current = connections.get(tenant);
    if (!c.enabled || !c.clientId || !c.secret) return disconnect(tenant);
    if (current && current.key === keyOf(c)) return;
    disconnect(tenant);
    connect(tenant, c);
  }

  async function postGroup(tenant, text) {
    const c = configOf(tenant);
    if (!c.webhook) return false;
    if (!c.webhook.startsWith(WEBHOOK_PREFIX) && !(endpoints.allowLocal && /^http:\/\/127\.0\.0\.1:\d+\//.test(c.webhook))) throw Error('群机器人地址应以 ' + WEBHOOK_PREFIX + ' 开头');
    let url = c.webhook;
    if (c.groupSecret) {
      // DingTalk's signing: HMAC-SHA256 over "timestamp\nsecret", Base64, URL-encoded.
      const timestamp = Date.now(),
        sign = crypto.createHmac('sha256', c.groupSecret).update(timestamp + '\n' + c.groupSecret).digest('base64');
      url += '&timestamp=' + timestamp + '&sign=' + encodeURIComponent(sign);
    }
    await json(url, { method: 'POST', body: JSON.stringify(markdown(text)) });
    return true;
  }

  core.channels.register('dingtalk', {
    title: TITLE,
    groupChat: true,
    status(tenant) {
      const c = configOf(tenant);
      if (!c.clientId || !c.secret) return { connected: false, message: '请在“插件”页面填写 Client ID 和 Client Secret' };
      return connections.get(tenant)?.link.state() || { connected: false, message: '未连接' };
    },
    hasGroup: (tenant) => !!configOf(tenant).webhook,
    async send(tenant, external, message) {
      const c = configOf(tenant);
      await json(api + '/v1.0/robot/oToMessages/batchSend', {
        method: 'POST',
        headers: { 'x-acs-dingtalk-access-token': await token(tenant) },
        body: JSON.stringify({ robotCode: c.robotCode, userIds: [external], msgKey: 'sampleMarkdown', msgParam: JSON.stringify({ title: '知筑', text: String(message.markdown).slice(0, 5000) }) }),
      });
    },
    group: (tenant, message) => postGroup(tenant, message.markdown),
  });

  return {
    start() {
      for (const row of core.all('SELECT id FROM tenants')) reconcile(row.id);
    },
    onSettingsChanged: ({ tenant }) => reconcile(tenant),
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (!c.clientId || !c.secret) ctx.fail(400, '请先填写 Client ID 和 Client Secret');
      try { await token(tenant); } catch (error) { ctx.fail(400, '凭据无效：' + error.message); }
      reconcile(tenant);
      for (let i = 0; i < 20; i++) {
        const state = connections.get(tenant)?.link.state();
        if (state?.connected) return { message: '已连接钉钉' + (c.webhook ? '；群机器人地址已填写' : '') };
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      ctx.fail(504, '10 秒内没有连上钉钉：' + (connections.get(tenant)?.link.state().message || ''));
    },
    close() { for (const tenant of [...connections.keys()]) disconnect(tenant); },
  };
}
