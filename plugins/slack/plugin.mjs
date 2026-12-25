// Slack channel through Socket Mode, so the company needs no public address:
//   POST {api}/apps.connections.open (app-level token)  → { ok, url }  a WebSocket to connect to
//   frames: { type: 'hello' } | { type: 'disconnect' } | { envelope_id, type: 'events_api', payload: { event_id, event } }
//   every envelope is acknowledged at once with { envelope_id }.
// Questions: direct messages (event.type 'message', channel_type 'im') and mentions ('app_mention').
// Answers and pushes use the Web API with the bot token: chat.postMessage, conversations.open.
import crypto from 'node:crypto';
import { keepOpen } from '../../modules/channels/socket.mjs';

const API = 'https://slack.com/api',
  TITLE = { 'zh-CN': 'Slack', ja: 'Slack', en: 'Slack' },
  PART_CHARS = 3500;

// Slack's own markup (mrkdwn) for the few Markdown forms the answers use.
export function mrkdwn(markdown) {
  return String(markdown)
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<$2|$1>')
    .replace(/^\s*[-*]\s+/gm, '• ');
}
// A mention's text without the <@U…> addressing.
export const unmention = (text) => String(text || '').replace(/<@[A-Z0-9]+>/g, '').trim();

export function install(ctx) {
  const core = ctx.core,
    api = core.channelEndpoints?.slackApi || API,
    connections = new Map(),
    seen = new Map();
  const configOf = (tenant) => {
    const s = ctx.settings(tenant);
    return { enabled: s.enabled, appToken: s.secrets.appToken || '', botToken: s.secrets.botToken || '', group: (s.config.groupChannel || '').trim() };
  };
  const keyOf = (c) => crypto.createHash('sha256').update(JSON.stringify([c.appToken, c.botToken])).digest('hex');

  async function web(token, method, body) {
    const response = await fetch(api + '/' + method, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw Error('Slack 返回错误：' + (data.error || response.status));
    return data;
  }
  async function post(tenant, channel, markdown, thread) {
    for (const part of core.channels.split(mrkdwn(markdown), PART_CHARS))
      await web(configOf(tenant).botToken, 'chat.postMessage', { channel, text: part, ...(thread ? { thread_ts: thread } : {}) });
  }

  function connect(tenant, c) {
    const state = { key: keyOf(c), link: null };
    state.link = keepOpen({
      name: 'slack',
      async open() {
        const data = await web(c.appToken, 'apps.connections.open');
        return data.url;
      },
      async onMessage(text, socket) {
        let frame;
        try { frame = JSON.parse(text); } catch { return; }
        if (frame.envelope_id) socket.send(JSON.stringify({ envelope_id: frame.envelope_id }));
        if (frame.type === 'hello') return state.link.ready();
        if (frame.type === 'disconnect') return socket.close();
        if (frame.type !== 'events_api') return;
        const event = frame.payload?.event || {},
          id = tenant + ':' + (frame.payload?.event_id || event.client_msg_id || event.ts);
        // Slack repeats an event it thinks was not received; each one is answered once.
        if (seen.has(id)) return;
        seen.set(id, Date.now());
        if (seen.size > 2000) for (const [k] of seen) { seen.delete(k); if (seen.size <= 1000) break; }
        if (event.bot_id || event.subtype || !event.user) return;
        let where;
        if (event.type === 'message' && event.channel_type === 'im') where = 'single';
        else if (event.type === 'app_mention') where = 'group';
        else return;
        const reply = await core.channels.handle(tenant, 'slack', { external: event.user, text: unmention(event.text), where });
        if (reply) await post(tenant, event.channel, reply.markdown, where === 'group' ? event.thread_ts || event.ts : null);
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
    if (!c.enabled || !c.appToken || !c.botToken) return disconnect(tenant);
    if (current && current.key === keyOf(c)) return;
    disconnect(tenant);
    connect(tenant, c);
  }

  core.channels.register('slack', {
    title: TITLE,
    groupChat: true,
    status(tenant) {
      const c = configOf(tenant);
      if (!c.appToken || !c.botToken) return { connected: false, message: '请在“插件”页面填写 App-Level Token 和 Bot Token' };
      return connections.get(tenant)?.link.state() || { connected: false, message: '未连接' };
    },
    hasGroup: (tenant) => !!configOf(tenant).group,
    async send(tenant, external, message) {
      const channel = (await web(configOf(tenant).botToken, 'conversations.open', { users: external })).channel?.id;
      if (!channel) throw Error('Slack 没有返回私信频道');
      await post(tenant, channel, message.markdown);
    },
    async group(tenant, message) {
      const { group } = configOf(tenant);
      if (!group) return false;
      await post(tenant, group, message.markdown);
      return true;
    },
  });

  return {
    start() { for (const row of core.all('SELECT id FROM tenants')) reconcile(row.id); },
    onSettingsChanged: ({ tenant }) => reconcile(tenant),
    async testConnection({ tenant }) {
      const c = configOf(tenant);
      if (!c.appToken || !c.botToken) ctx.fail(400, '请先填写 App-Level Token 和 Bot Token');
      let bot;
      try { bot = await web(c.botToken, 'auth.test'); } catch (error) { ctx.fail(400, 'Bot Token 无效：' + error.message); }
      reconcile(tenant);
      for (let i = 0; i < 20; i++) {
        const state = connections.get(tenant)?.link.state();
        if (state?.connected) return { message: '已连接 Slack：' + (bot.team || '') + ' / ' + (bot.user || '') };
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      ctx.fail(504, '10 秒内没有连上 Slack：' + (connections.get(tenant)?.link.state().message || ''));
    },
    close() { for (const tenant of [...connections.keys()]) disconnect(tenant); },
  };
}
