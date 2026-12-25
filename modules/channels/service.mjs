// Chat apps (企业微信, 钉钉, 微信公众号 …) as a way in and a way out.
//
// The connection to each app is a bundled channel plugin; this module is what they share:
//   - who is who: a person links their 知筑 account to their account in the app by sending
//     a one-time code that they created while signed in to 知筑. Nobody else can link for them.
//   - asking: a message from a linked person is answered by the assistant the company chose
//     for that app, as that person, with their role, document access and tools, through the
//     same runtime as the employee portal (quotas, budget, approvals, traces).
//   - telling: scheduled-task results, approval requests and decisions, and system alerts can
//     be sent to a person in the apps they linked, or to a group the company connected.
// Messages from people who are not linked get only instructions. Group chats are off by
// default: an answer in a group is visible to everyone in it.
import crypto from 'node:crypto';
import { id, now, fail, hash } from '../core/values.mjs';

export const CODE_MINUTES = 10,
  MAX_ANSWER_CHARS = 6000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  NAME = /^[a-z](?:-?[a-z0-9]){1,39}$/;

export function installChannelSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS channel_links(tenant TEXT NOT NULL,channel TEXT NOT NULL,external TEXT NOT NULL,user TEXT NOT NULL,label TEXT NOT NULL DEFAULT '',created TEXT NOT NULL,PRIMARY KEY(tenant,channel,external));
    CREATE UNIQUE INDEX IF NOT EXISTS channel_links_user ON channel_links(tenant,channel,user);
    CREATE TABLE IF NOT EXISTS channel_codes(code TEXT PRIMARY KEY,tenant TEXT NOT NULL,user TEXT NOT NULL,expires TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS channel_config(tenant TEXT NOT NULL,channel TEXT NOT NULL,assistant TEXT NOT NULL DEFAULT '',group_chat INTEGER NOT NULL DEFAULT 0,updated TEXT NOT NULL,updated_by TEXT NOT NULL,PRIMARY KEY(tenant,channel));
    CREATE TABLE IF NOT EXISTS channel_threads(tenant TEXT NOT NULL,channel TEXT NOT NULL,external TEXT NOT NULL,parent TEXT NOT NULL,updated TEXT NOT NULL,PRIMARY KEY(tenant,channel,external));
    CREATE TRIGGER IF NOT EXISTS channel_links_member_removed AFTER DELETE ON members BEGIN
      DELETE FROM channel_links WHERE tenant=OLD.tenant AND user=OLD.user;
      DELETE FROM channel_codes WHERE tenant=OLD.tenant AND user=OLD.user; END;`);
}

// The language of a message, for the few sentences this module writes itself.
export function languageOf(text) {
  const s = String(text || '');
  if (/[぀-ヿ]/.test(s)) return 'ja';
  if (/[一-鿿]/.test(s)) return 'zh-CN';
  return /[a-z]/i.test(s) ? 'en' : 'zh-CN';
}
const say = (lang, zh, ja, en) => (lang === 'ja' ? ja : lang === 'en' ? en : zh);

// What a person typed, as a command, if it is one.
export function command(text) {
  const s = String(text || '').trim().replace(/^[@＠]\S+\s+/, '');
  let match = /^(?:绑定|綁定|連携|bind)\s*[:：]?\s*([A-Za-z0-9-]{6,12})$/i.exec(s);
  if (match) return { kind: 'bind', code: match[1].replace(/-/g, '').toUpperCase() };
  if (/^(?:解绑|解除绑定|連携解除|unbind)$/i.test(s)) return { kind: 'unbind' };
  if (/^(?:新话题|新对话|重新开始|新しい話題|new|reset)$/i.test(s)) return { kind: 'reset' };
  if (/^(?:帮助|help|ヘルプ|\?|？)$/i.test(s)) return { kind: 'help' };
  return null;
}

// Chat apps do not draw Markdown tables (Slack, LINE WORKS, Chatwork, Google Chat, WeCom, DingTalk show the
// raw pipes), so each row becomes one line: the first cell in bold, then "column: value" for the rest.
export function untable(markdown) {
  const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  const lines = String(markdown ?? '').split('\n'), out = [];
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i], rule = lines[i + 1];
    if (/^\s*\|.*\|\s*$/.test(head) && rule && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(rule)) {
      const names = cells(head);
      i += 2;
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) {
        const row = cells(lines[i]);
        const rest = row.slice(1).map((v, k) => (v ? (names[k + 1] ? names[k + 1] + '：' : '') + v : '')).filter(Boolean);
        out.push('- **' + (row[0] || '—') + '**' + (rest.length ? '　' + rest.join('，') : ''));
      }
      i--;
      continue;
    }
    out.push(head);
  }
  return out.join('\n');
}
// Markdown, the way most chat apps can show it; `plain` for the ones that only show text.
export function plain(markdown) {
  return untable(markdown)
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 $2')
    .replace(/^\s*[-*]\s+/gm, '· ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
// Splits a long text at paragraph or line breaks so that every part fits.
export function split(text, max) {
  const parts = [];
  let rest = String(text);
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = max;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function createChannels(context) {
  const { db, get, all, run, audit, rate } = context;
  installChannelSchema(db);
  const registry = new Map();

  // A channel plugin announces itself once, at install. `impl`:
  //   title       { 'zh-CN', ja, en }
  //   status(t)   { connected, message } for the management page
  //   send(t, external, message)   to one linked person; message = { markdown, text }
  //   group(t, message)            to the company's group, if one is set up (optional)
  //   groupChat   true when the app can deliver questions asked in group chats
  function register(name, impl) {
    if (!NAME.test(name) || registry.has(name)) throw Error('渠道名称无效或重复：' + name);
    if (typeof impl?.status !== 'function' || typeof impl?.send !== 'function') throw Error('渠道须提供 status 和 send');
    registry.set(name, impl);
  }
  // Channels whose plugin is enabled for this company.
  const enabled = (t) => [...registry.keys()].filter((name) => context.plugins?.enabled(t, name));
  const config = (t, channel) => {
    const row = get('SELECT assistant,group_chat FROM channel_config WHERE tenant=? AND channel=?', t, channel);
    return { assistant: row?.assistant || '', groupChat: !!row?.group_chat };
  };
  const nameOf = (userId) => get('SELECT name FROM users WHERE id=?', userId)?.name || '';
  const origin = () => context.publicOrigin || '';
  const link = (path) => (origin() ? origin() + path : '');

  // ---- linking accounts -------------------------------------------------------------
  function newCode(t, u, m) {
    if (m.role === 'implementer') fail(403, '实施维护账号不能在聊天软件里使用助手');
    rate('channel-code:' + u.id, 5);
    run('DELETE FROM channel_codes WHERE expires<=?', now());
    run('DELETE FROM channel_codes WHERE tenant=? AND user=?', t, u.id);
    const code = Array.from(crypto.randomBytes(8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
    const expires = new Date(Date.now() + CODE_MINUTES * 60000).toISOString();
    run('INSERT INTO channel_codes(code,tenant,user,expires) VALUES(?,?,?,?)', hash(t + '\n' + code), t, u.id, expires);
    return { code: code.slice(0, 4) + '-' + code.slice(4), expires, minutes: CODE_MINUTES };
  }
  function bind(t, channel, external, code, label, lang) {
    // Guessing codes: a handful of tries per sender and per company, whatever the code.
    try {
      rate('channel-bind:' + t + ':' + channel + ':' + external, 5, 600000);
      rate('channel-bind:' + t, 60, 600000);
    } catch { return say(lang, '尝试次数过多，请 10 分钟后再试。', '試行回数が多すぎます。10 分後にもう一度お試しください。', 'Too many attempts. Try again in 10 minutes.'); }
    const row = get('SELECT * FROM channel_codes WHERE code=? AND tenant=? AND expires>?', hash(t + '\n' + code), t, now());
    if (!row) return say(lang, '绑定码不对或已过期。请在知筑网页的“聊天软件”里重新生成。', '連携コードが正しくないか期限切れです。知筑の「チャットアプリ」で作り直してください。', 'The code is wrong or has expired. Create a new one under "Chat apps" in 知筑.');
    const m = get('SELECT role FROM members WHERE tenant=? AND user=?', t, row.user);
    run('DELETE FROM channel_codes WHERE code=?', row.code);
    if (!m || m.role === 'implementer') return say(lang, '这个账号不能在聊天软件里使用助手。', 'このアカウントはチャットアプリでアシスタントを使えません。', 'This account cannot use the assistant in chat apps.');
    const taken = get('SELECT user FROM channel_links WHERE tenant=? AND channel=? AND external=?', t, channel, external);
    if (taken && taken.user !== row.user) return say(lang, '这个聊天账号已经绑定了别的知筑账号，请先发送“解绑”。', 'このチャットアカウントは別の知筑アカウントと連携済みです。先に「連携解除」を送ってください。', 'This chat account is linked to another 知筑 account. Send "unbind" first.');
    run('DELETE FROM channel_links WHERE tenant=? AND channel=? AND user=?', t, channel, row.user);
    run('INSERT OR REPLACE INTO channel_links(tenant,channel,external,user,label,created) VALUES(?,?,?,?,?,?)', t, channel, external, row.user, String(label || '').slice(0, 80), now());
    audit(t, row.user, '绑定聊天软件账号：' + channel);
    return say(lang, `已绑定到 ${nameOf(row.user)} 的知筑账号。现在可以直接提问了。`, `${nameOf(row.user)} さんの知筑アカウントと連携しました。そのまま質問できます。`, `Linked to ${nameOf(row.user)}'s 知筑 account. You can ask now.`);
  }
  function unlink(t, channel, userId, by) {
    if (run('DELETE FROM channel_links WHERE tenant=? AND channel=? AND user=?', t, channel, userId).changes) {
      run('DELETE FROM channel_threads WHERE tenant=? AND channel=? AND external NOT IN (SELECT external FROM channel_links WHERE tenant=? AND channel=?)', t, channel, t, channel);
      audit(t, by, '解除聊天软件绑定：' + channel + (by === userId ? '' : '（' + nameOf(userId) + '）'));
      return true;
    }
    return false;
  }

  // ---- asking ------------------------------------------------------------------------
  const help = (lang) => say(lang,
    '我是公司的知筑助手。\n- 第一次使用：在知筑网页的“聊天软件”里生成绑定码，然后发给我“绑定 绑定码”。\n- 发送“新话题”开始新的对话。\n- 发送“解绑”解除绑定。',
    '会社の知筑アシスタントです。\n- 初めての方：知筑の「チャットアプリ」で連携コードを作り、「連携 コード」と送ってください。\n- 「新しい話題」で会話をやり直せます。\n- 「連携解除」で連携を解除できます。',
    "I am your company's 知筑 assistant.\n- First time: create a code under \"Chat apps\" in 知筑 and send me \"bind CODE\".\n- Send \"new\" to start a new conversation.\n- Send \"unbind\" to remove the link.");

  // One message from an app. Returns { markdown, text } to send back, or null for nothing.
  // `where`: 'single' or 'group'.
  async function handle(t, channel, { external, text, label = '', where = 'single' }) {
    if (!registry.has(channel) || !context.plugins?.enabled(t, channel)) return null;
    external = String(external || '').slice(0, 200);
    const question = String(text || '').trim().replace(/^[@＠]\S+\s+/, '').trim(),
      lang = languageOf(question);
    if (!external || !question) return null;
    const reply = (markdown) => ({ markdown: untable(markdown), text: plain(markdown) });
    try { rate('channel-msg:' + t + ':' + channel + ':' + external, 20); }
    catch { return reply(say(lang, '消息太频繁了，请稍等一分钟。', 'メッセージが多すぎます。1 分ほどお待ちください。', 'Too many messages. Please wait a minute.')); }
    const cmd = command(question);
    if (cmd?.kind === 'help') return reply(help(lang));
    if (cmd?.kind === 'bind') {
      if (where === 'group') return reply(say(lang, '请在和我的单聊里发送绑定码，不要发在群里。', '連携コードはグループではなく、私との個別チャットで送ってください。', 'Send the code to me in a direct chat, not in a group.'));
      return reply(bind(t, channel, external, cmd.code, label, lang));
    }
    const linked = get('SELECT user FROM channel_links WHERE tenant=? AND channel=? AND external=?', t, channel, external);
    if (cmd?.kind === 'unbind') {
      if (!linked) return reply(say(lang, '这个聊天账号还没有绑定。', 'このチャットアカウントはまだ連携していません。', 'This chat account is not linked.'));
      unlink(t, channel, linked.user, linked.user);
      return reply(say(lang, '已解除绑定。', '連携を解除しました。', 'The link has been removed.'));
    }
    if (!linked) return reply(help(lang));
    if (cmd?.kind === 'reset') {
      run('DELETE FROM channel_threads WHERE tenant=? AND channel=? AND external=?', t, channel, external);
      return reply(say(lang, '好的，开始新的话题。', '新しい話題を始めます。', 'OK, starting a new conversation.'));
    }
    const settings = config(t, channel);
    if (where === 'group' && !settings.groupChat)
      return reply(say(lang, '群里的回答所有人都看得到，管理员没有开启群聊回答。请在单聊里问我。', 'グループでの回答は全員に見えるため、管理者が無効にしています。個別チャットで質問してください。', 'Answers in groups are visible to everyone and the administrator has not allowed them. Ask me in a direct chat.'));
    // G6: "领了 20 根钢管" becomes a pending stock entry; "确认" books it. Only in direct chats: a group's messages are
    // not one person's entries.
    if (where !== 'group') {
      try {
        const captured = await context.captures?.fromChat(t, linked.user, question, lang, context.publicOrigin || '');
        if (captured) return reply(captured);
      } catch (error) {
        if (!Number.isInteger(error?.status)) console.error(JSON.stringify({ event: 'channel_capture_failed', channel, error: String(error?.message || error).slice(0, 300) }));
        return reply(say(lang, '没能登记：', '登録できませんでした：', 'Could not record: ') + (Number.isInteger(error?.status) ? String(error.message).slice(0, 200) : ''));
      }
    }
    if (!settings.assistant) return reply(say(lang, '管理员还没有为这个聊天软件指定助手。', '管理者がこのチャットアプリ用のアシスタントをまだ指定していません。', 'The administrator has not chosen an assistant for this chat app yet.'));
    try {
      return reply(await converse(t, channel, external, linked.user, settings.assistant, question, lang));
    } catch (error) {
      if (!Number.isInteger(error?.status)) console.error(JSON.stringify({ event: 'channel_answer_failed', channel, error: String(error?.message || error).slice(0, 300) }));
      return reply(say(lang, '没能回答：', '回答できませんでした：', 'Could not answer: ') + (Number.isInteger(error?.status) ? String(error.message).slice(0, 200) : say(lang, '服务暂时异常，请稍后再试。', 'サービスで一時的な問題が発生しました。', 'a temporary problem; try again later.')));
    }
  }

  // The published assistant answers as the linked person, as in the employee portal.
  async function converse(t, channel, external, userId, aid, question, lang) {
    const m = context.member(t, userId);
    if (m.role === 'implementer') fail(403, '实施维护账号不能使用助手');
    const user = get('SELECT id,email,name FROM users WHERE id=?', userId),
      a = context.assistant(t, aid),
      release = a.release && get('SELECT snapshot FROM releases WHERE tenant=? AND assistant=? AND id=?', t, a.id, a.release);
    if (!release) fail(409, '助手尚未发布');
    const useTools = !!JSON.parse(release.snapshot).config.agent?.enabled;
    if (useTools) {
      const result = await context.agent.ask(t, user, m, a, { question });
      if (result.paused) {
        await context.agent.ask(t, user, m, a, { stop: result.pause.id });
        return say(lang, '这个问题预计用量超过单次上限，需要在知筑网页上确认后才能继续。', 'この質問は 1 回の利用上限を超える見込みのため、知筑の画面で確認が必要です。', 'This question would go over the usage limit for one task and needs confirmation in 知筑.') + (link('/portal') ? '\n' + link('/portal') : '');
      }
      let out = String(result.answer || '').slice(0, MAX_ANSWER_CHARS);
      if (result.dataTime) out += '\n\n' + result.dataTime;
      if (result.approvals?.length)
        out += '\n\n' + say(lang, `已提交 ${result.approvals.length} 个申请，审批通过后才会执行。`, `${result.approvals.length} 件の申請を提出しました。承認後に実行されます。`, `${result.approvals.length} request(s) filed; they run after approval.`);
      return out;
    }
    const thread = get('SELECT parent FROM channel_threads WHERE tenant=? AND channel=? AND external=? AND updated>?', t, channel, external, new Date(Date.now() - 3600000).toISOString());
    const result = await context.answer(t, userId, m, a, { question, mode: 'model', parentId: thread?.parent || undefined });
    if (result.historyStored && result.id)
      run('INSERT INTO channel_threads(tenant,channel,external,parent,updated) VALUES(?,?,?,?,?) ON CONFLICT(tenant,channel,external) DO UPDATE SET parent=excluded.parent,updated=excluded.updated', t, channel, external, result.id, now());
    let out = String(result.answer || '').slice(0, MAX_ANSWER_CHARS);
    const titles = [...new Set((result.sources || []).map((s) => s.title || s.name || s.docName).filter(Boolean))].slice(0, 5);
    if (titles.length) out += '\n\n' + say(lang, '来源：', '出典：', 'Sources: ') + titles.join('；');
    return out;
  }

  // ---- telling -----------------------------------------------------------------------
  // To one person, in every app they linked whose plugin is enabled. Returns how many got it.
  async function notifyUser(t, userId, markdown) {
    let sent = 0;
    for (const channel of enabled(t)) {
      const row = get('SELECT external FROM channel_links WHERE tenant=? AND channel=? AND user=?', t, channel, userId);
      if (!row) continue;
      try {
        await registry.get(channel).send(t, row.external, { markdown: untable(markdown), text: plain(markdown) });
        sent++;
      } catch (error) {
        console.error(JSON.stringify({ event: 'channel_send_failed', channel, error: String(error?.message || error).slice(0, 300) }));
      }
    }
    return sent;
  }
  // To the group a company connected in each of the named apps.
  async function notifyGroups(t, channels, markdown) {
    let sent = 0;
    for (const channel of channels) {
      const impl = registry.get(channel);
      if (!impl?.group || !enabled(t).includes(channel)) continue;
      try {
        if (await impl.group(t, { markdown: untable(markdown), text: plain(markdown) })) sent++;
      } catch (error) {
        console.error(JSON.stringify({ event: 'channel_group_failed', channel, error: String(error?.message || error).slice(0, 300) }));
      }
    }
    return sent;
  }
  // Sends in the background: callers never wait for a chat app, and a failure stays in the log.
  const later = (work) => { Promise.resolve().then(work).catch((error) => console.error(JSON.stringify({ event: 'channel_notify_failed', error: String(error?.message || error).slice(0, 300) }))); };
  const owners = (t) => all("SELECT user FROM members WHERE tenant=? AND role='owner'", t).map((row) => row.user);

  function taskFinished(task, { state, answer, error }) {
    const notify = JSON.parse(task.notify || '{}');
    if (!notify.me && !notify.groups?.length) return;
    const head = `**${task.name}**`;
    const body = state === 'done' ? String(answer || '').slice(0, 3000)
      : state === 'kept_back' ? '已完成。结果用到了实时的个人记录，这类内容不保存，也不发到聊天软件。'
      : '没有完成：' + (error || state);
    const tail = link('/tasks') ? '\n\n' + link('/tasks') : '';
    later(async () => {
      if (notify.me) await notifyUser(task.tenant, task.user, head + '\n\n' + body + tail);
      // A group sees the answer only when it was stored for the owner: live personal records never go to a group.
      if (notify.groups?.length && state === 'done') await notifyGroups(task.tenant, notify.groups, head + '\n\n' + body);
    });
  }
  // A flow's approval is filed in its owner's name; that owner did not ask and may be the one who decides.
  function approvalRequested(t, approval, deciders) {
    const text = `**待审批：${approval.toolTitle?.['zh-CN'] || approval.tool}**\n提交人：${approval.requester?.name || ''}${approval.question ? '\n问题：' + approval.question.slice(0, 200) : ''}` + (link('/approvals') ? '\n\n' + link('/approvals') : '');
    // 10: a 稟議 request goes to the people of the stage it waits at (administrators may still find it in the inbox).
    const stage = approval.route?.stages?.[approval.route.current];
    const say = stage ? text + '\n稟議：' + approval.route.stages.filter((x) => x.state !== 'skipped').map((x) => (x === stage ? '【' + x.name + '】' : x.name)).join(' → ') : text;
    later(async () => { for (const userId of new Set(stage ? deciders : [...owners(t), ...deciders])) if (approval.plugin === '@flow' || userId !== approval.requester?.id) await notifyUser(t, userId, say); });
  }
  function approvalDecided(t, approval) {
    const label = { executed: '已批准并执行', rejected: '已驳回', failed: '已批准，但执行失败', unknown: '已批准，结果需要核对' }[approval.state];
    if (!label || !approval.requester?.id) return;
    const text = `**申请${label}：${approval.toolTitle?.['zh-CN'] || approval.tool}**${approval.note ? '\n备注：' + approval.note : ''}` + (link('/approvals') ? '\n\n' + link('/approvals') : '');
    later(() => notifyUser(t, approval.requester.id, text));
  }
  const ALERTS = {
    budget_exhausted: '今日模型用量预算已用完', usage_exceeded_reservation: '一次请求的用量超出了预留额度', request_failed: '模型请求失败',
    backup_failed: '自动备份失败', index_failed: '资料索引失败', import_failed: '资料导入失败', import_backlog: '待处理的资料导入积压',
    source_sync_failed: '资料同步失败', scheduled_evaluation_failed: '定时验收失败',
  };
  // Repeated model failures would flood a chat: only the ones a person must act on are sent.
  const PUSHED = new Set(['budget_exhausted', 'backup_failed', 'index_failed', 'import_failed', 'source_sync_failed', 'scheduled_evaluation_failed']);
  function systemAlert(t, kind) {
    if (!PUSHED.has(kind)) return;
    const text = '**知筑提醒：' + (ALERTS[kind] || kind) + '**' + (link('/') ? '\n\n' + link('/') : '');
    later(async () => { for (const userId of owners(t)) await notifyUser(t, userId, text); });
  }

  // ---- management ---------------------------------------------------------------------
  function view(t, m, u) {
    const mine = all('SELECT channel,label,created FROM channel_links WHERE tenant=? AND user=?', t, u.id);
    const list = enabled(t).map((name) => {
      const impl = registry.get(name);
      let status = { connected: false, message: '' };
      try { status = impl.status(t) || status; } catch {}
      const own = mine.find((x) => x.channel === name);
      return {
        name, title: impl.title, connected: !!status.connected, message: String(status.message || '').slice(0, 200),
        hasGroup: !!impl.group && !!impl.hasGroup?.(t), canGroupChat: !!impl.groupChat,
        linked: own ? { label: own.label, created: own.created } : null,
        ...(m.role === 'owner' ? config(t, name) : {}),
      };
    });
    return {
      channels: list,
      codeMinutes: CODE_MINUTES,
      ...(m.role === 'owner'
        ? {
            assistants: all('SELECT id,name FROM assistants WHERE tenant=? AND deleted=0 AND release IS NOT NULL ORDER BY name', t),
            links: all('SELECT l.channel,l.user,l.label,l.created,u.name,u.email FROM channel_links l JOIN users u ON u.id=l.user WHERE l.tenant=? ORDER BY l.channel,u.name', t),
          }
        : {}),
    };
  }
  async function routes({ t, m, u, p, method, body }) {
    const target = p[4],
      channel = p[5];
    if (m.role === 'implementer') fail(403, '实施维护账号不能使用聊天软件接入');
    if (!target && method === 'GET') return view(t, m, u);
    if (target === 'code' && !channel && method === 'POST') return newCode(t, u, m);
    if (target === 'links' && channel && method === 'DELETE') {
      const userId = p[6] && m.role === 'owner' ? p[6] : u.id;
      if (p[6] && m.role !== 'owner') fail(403, '需要企业管理员权限');
      return { removed: unlink(t, channel, userId, u.id) };
    }
    if (!registry.has(channel || '')) fail(404, '没有这个聊天软件');
    if (target === 'test' && method === 'POST') {
      // Anyone may test a message to themselves; only the administrator posts to the company's group.
      if (body.target === 'group') context.owner(m);
      rate('channel-test:' + u.id, 5);
      if (!enabled(t).includes(channel)) fail(409, '插件未启用');
      const text = '**知筑测试消息**\n这条消息由 ' + nameOf(u.id) + ' 在知筑里发出，用来确认推送是否正常。';
      const sent = body.target === 'group' ? await notifyGroups(t, [channel], text) : await notifyUser(t, u.id, text);
      if (!sent) fail(409, body.target === 'group' ? '没有发出去：请检查群机器人地址' : '没有发出去：请先在这个聊天软件里绑定你自己的账号');
      return { sent };
    }
    context.owner(m);
    if (target === 'config' && method === 'PUT') {
      const assistant = typeof body.assistant === 'string' ? body.assistant : '';
      if (assistant) {
        const a = context.assistant(t, assistant);
        if (!a.release) fail(409, '只能选择已发布的助手');
      }
      if (typeof body.groupChat !== 'boolean') fail(400, '群聊设置无效');
      run('INSERT INTO channel_config(tenant,channel,assistant,group_chat,updated,updated_by) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,channel) DO UPDATE SET assistant=excluded.assistant,group_chat=excluded.group_chat,updated=excluded.updated,updated_by=excluded.updated_by',
        t, channel, assistant, body.groupChat ? 1 : 0, now(), u.id);
      audit(t, u.id, '设置聊天软件 ' + channel + '：助手 ' + (assistant ? context.assistant(t, assistant).name : '无') + '，群聊回答' + (body.groupChat ? '开启' : '关闭'));
      return view(t, m, u);
    }
    return undefined;
  }

  return {
    register, handle, routes, notifyUser, notifyGroups, taskFinished, approvalRequested, approvalDecided, systemAlert,
    names: () => [...registry.keys()],
    split,
    plain,
    untable,
    enabled,
    linked: (t, channel, external) => !!get('SELECT 1 FROM channel_links WHERE tenant=? AND channel=? AND external=?', t, channel, external),
  };
}
