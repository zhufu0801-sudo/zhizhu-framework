// 企业微信 channel: the smart robot's long connection (wss://openws.work.weixin.qq.com), so the
// company needs no public address. Frames follow WeCom's AI-bot protocol:
//   { cmd, headers: { req_id }, body }   — aibot_subscribe, ping, aibot_msg_callback,
//   aibot_event_callback, aibot_respond_msg, aibot_respond_welcome_msg, aibot_send_msg
// and acknowledgements { headers: { req_id }, errcode, errmsg }.
// Questions go to the core channels service (linking, the chosen assistant, permissions).
import crypto from 'node:crypto';
import { keepOpen } from '../../modules/channels/socket.mjs';

const DEFAULT_URL = 'wss://openws.work.weixin.qq.com',
  WEBHOOK_PREFIX = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=',
  HEARTBEAT_MS = 30000,
  MAX_CONTENT = 20000;
const TITLE = { 'zh-CN': '企业微信', ja: 'WeCom（企業微信）', en: 'WeCom' };
const reqId = (prefix) => prefix + '_' + Date.now() + '_' + crypto.randomBytes(6).toString('hex');
// Content limits are in bytes; cut on a character boundary.
const clip = (text, bytes) => { let s = String(text); while (Buffer.byteLength(s) > bytes) s = s.slice(0, Math.floor(s.length * 0.9)); return s; };

export function install(ctx) {
  const core = ctx.core,
    endpoints = core.channelEndpoints || {},
    connections = new Map();

  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    return { enabled: s.enabled, botId: (s.config.botId || '').trim(), secret: s.secrets.botSecret || '', webhook: s.secrets.groupWebhook || '', url: endpoints.wecom || (/^wss:\/\/[^\s/]+/.test((s.config.wsUrl || '').trim()) ? s.config.wsUrl.trim() : DEFAULT_URL) };
  };
  const keyOf = (c) => crypto.createHash('sha256').update(JSON.stringify([c.botId, c.secret, c.url])).digest('hex');

  function connect(tenant, c) {
    const state = { key: keyOf(c), link: null, heartbeat: null, missed: 0 };
    const frame = (cmd, body, id = reqId(cmd)) => state.link.send(JSON.stringify({ cmd, headers: { req_id: id }, ...(body ? { body } : {}) }));
    state.link = keepOpen({
      name: 'wecom',
      open: async () => c.url,
      onOpen() {
        frame('aibot_subscribe', { bot_id: c.botId, secret: c.secret });
      },
      onClose() { clearInterval(state.heartbeat); },
      async onMessage(text, socket) {
        let data;
        try { data = JSON.parse(text); } catch { return; }
        const id = data.headers?.req_id || '';
        if (!data.cmd) {
          if (id.startsWith('aibot_subscribe')) {
            if (data.errcode === 0) {
              state.link.ready();
              clearInterval(state.heartbeat);
              state.missed = 0;
              state.heartbeat = setInterval(() => {
                // Two pings without an answer: the connection is gone even if the socket says otherwise.
                if (++state.missed > 2) { socket.close(); return; }
                frame('ping');
              }, HEARTBEAT_MS);
              state.heartbeat.unref?.();
            } else {
              state.link.fail('企业微信拒绝了机器人凭据：' + (data.errmsg || data.errcode));
              socket.close();
            }
          } else if (id.startsWith('ping')) state.missed = 0;
          else if (data.errcode) ctx.log('send_rejected', String(data.errmsg || data.errcode));
          return;
        }
        if (data.cmd === 'aibot_event_callback' && data.body?.event?.eventtype === 'enter_chat') {
          const reply = await core.channels.handle(tenant, 'wecom', { external: data.body.from?.userid, text: '帮助', where: 'single' });
          if (reply) frame('aibot_respond_welcome_msg', { msgtype: 'text', text: { content: clip(reply.text, 2000) } }, id);
          return;
        }
        if (data.cmd !== 'aibot_msg_callback') return;
        const body = data.body || {};
        const question = body.msgtype === 'text' ? body.text?.content
          : body.msgtype === 'voice' ? body.voice?.content
          : body.msgtype === 'mixed' ? (body.mixed?.msg_item || []).filter((item) => item.msgtype === 'text').map((item) => item.text?.content || '').join('\n')
          : '';
        const stream = reqId('stream');
        if (!question) {
          frame('aibot_respond_msg', { msgtype: 'stream', stream: { id: stream, finish: true, content: '目前只能回答文字消息。' } }, id);
          return;
        }
        // The answer can take a while: show that the question arrived, then replace it with the answer.
        frame('aibot_respond_msg', { msgtype: 'stream', stream: { id: stream, finish: false, content: '正在查找…' } }, id);
        const reply = await core.channels.handle(tenant, 'wecom', { external: body.from?.userid, text: question, where: body.chattype === 'group' ? 'group' : 'single' });
        frame('aibot_respond_msg', { msgtype: 'stream', stream: { id: stream, finish: true, content: clip(reply?.markdown || '（没有内容）', MAX_CONTENT) } }, id);
      },
    });
    connections.set(tenant, state);
  }
  function disconnect(tenant) {
    const state = connections.get(tenant);
    if (!state) return;
    clearInterval(state.heartbeat);
    state.link.stop();
    connections.delete(tenant);
  }
  function reconcile(tenant) {
    const c = configOf(tenant),
      current = connections.get(tenant);
    if (!c.enabled || !c.botId || !c.secret) return disconnect(tenant);
    if (current && current.key === keyOf(c)) return;
    disconnect(tenant);
    connect(tenant, c);
  }

  async function postGroup(tenant, markdown) {
    const { webhook } = configOf(tenant);
    if (!webhook) return false;
    if (!webhook.startsWith(WEBHOOK_PREFIX) && !(endpoints.allowLocal && /^http:\/\/127\.0\.0\.1:\d+\//.test(webhook))) throw Error('群机器人地址应以 ' + WEBHOOK_PREFIX + ' 开头');
    const response = await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ msgtype: 'markdown', markdown: { content: clip(markdown, 4000) } }), signal: AbortSignal.timeout(15000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.errcode) throw Error('企业微信群机器人返回错误：' + (data.errmsg || response.status));
    return true;
  }

  core.channels.register('wecom', {
    title: TITLE,
    groupChat: true,
    status(tenant) {
      const c = configOf(tenant);
      if (!c.botId || !c.secret) return { connected: false, message: '请在“插件”页面填写 Bot ID 和 Secret' };
      return connections.get(tenant)?.link.state() || { connected: false, message: '未连接' };
    },
    hasGroup: (tenant) => !!configOf(tenant).webhook,
    async send(tenant, external, message) {
      const state = connections.get(tenant);
      if (!state?.link.state().connected) throw Error('企业微信未连接');
      if (!state.link.send(JSON.stringify({ cmd: 'aibot_send_msg', headers: { req_id: reqId('aibot_send_msg') }, body: { chatid: external, msgtype: 'markdown', markdown: { content: clip(message.markdown, MAX_CONTENT) } } }))) throw Error('企业微信未连接');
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
      if (!c.botId || !c.secret) ctx.fail(400, '请先填写 Bot ID 和 Secret');
      reconcile(tenant);
      // The connection itself is the test: wait a moment for WeCom to accept or refuse the credentials.
      for (let i = 0; i < 20; i++) {
        const state = connections.get(tenant)?.link.state();
        if (state?.connected) return { message: '已连接企业微信' + (c.webhook ? '；群机器人地址已填写' : '') };
        if (state && /拒绝/.test(state.message)) ctx.fail(400, state.message);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      ctx.fail(504, '10 秒内没有连上企业微信：' + (connections.get(tenant)?.link.state().message || ''));
    },
    close() { for (const tenant of [...connections.keys()]) disconnect(tenant); },
  };
}
