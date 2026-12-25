// 知筑 · 提问页：一个单独的对话界面，管理员和员工都从这里提问。
import { shieldPauseText } from './ui/shield.js';
import { cardsBox } from './ui/cards.js';
import { langBadge } from './ui/lang.js';
// 管理员和编辑者问的是助手的最新草稿（不用先发布），员工问的是已发布版本。
// 助手开了工具调用就自动查数据，没开就按资料回答；用户不用选“模式”。
import { esc } from './ui/primitives.js';
import './ui/bell.js';
import './ui/company-language.js';
import { startMenu } from './ui/menu.js';
import { icon } from './ui/icons.js';
import { answerHtml, followCitation } from './ui/answer.js';
import { routeText } from './ui/route.js';
import { checkSummary, checkDetails } from './ui/number-check.js';
import { getLocale, setLocale, translateMessage } from './i18n.js';
import {confirmBox} from './ui/dialog.js';
import { signInFirst } from './ui/sign-in-first.js';

const root = document.querySelector('#ask-app');
const L = (zh, ja, en) => (getLocale() === 'ja' ? ja : getLocale() === 'en' ? (en ?? translateMessage(zh, 'en')) : zh);
const FOLLOW = '【接上文】', NOW = '【现在问】';
const POLICY = /保密设置禁止向云端模型|prohibit sending questions and documents to cloud|クラウドモデルへの質問/;

let me = null, tenant = '', assistants = [], aid = '', history = [], thread = [], draft = '',
  busy = null, sideOpen = false, openPanels = new Set(), loadError = '';

async function api(route, method = 'GET', body, signal) {
  const r = await fetch('/api' + route, {
    method, signal,
    headers: { 'Accept-Language': getLocale(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const b = await r.json().catch(() => ({}));
  if (r.status === 401) { signInFirst(); throw Error(L('请先登录', 'ログインしてください', 'Please sign in')); }
  if (!r.ok) { const e = Error(b.error || L('请求失败', 'リクエストに失敗しました', 'Request failed')); e.status = r.status; e.reason = b.reasonCode || ''; throw e; }
  return b;
}
const workspace = () => me?.workspaces.find((w) => w.id === tenant);
// 访客入口: someone looking at the demo company without an account (the server decides what they may do).
const guest = () => !!me?.user?.guest;
const editor = () => ['owner', 'editor'].includes(workspace()?.role);
const current = () => assistants.find((a) => a.id === aid);
const ws = () => '/workspaces/' + tenant;
// Editors ask the latest draft through the admin routes; everyone else asks the published version.
const route = () => (editor() ? ws() + '/assistants/' + aid : ws() + '/portal/' + aid);
const text = (v) => (v && typeof v === 'object' ? v[getLocale()] || v['zh-CN'] || Object.values(v)[0] || '' : v || '');
const shown = (q) => (String(q).startsWith(FOLLOW) && String(q).includes(NOW) ? String(q).split(NOW).pop().trim() : String(q || ''));

// ---------- loading ----------
async function boot() {
  try {
    const who = await api('/me');
    me = { ...who, workspaces: who.workspaces.filter((w) => w.role !== 'implementer') };
    if (!me.workspaces.length) { loadError = L('你还没有加入企业。', '企業にまだ参加していません。', 'You have not joined a company yet.'); return render(); }
    const saved = localStorage.getItem('zz_workspace');
    tenant = me.workspaces.some((w) => w.id === saved) ? saved : me.workspaces[0].id;
    if (!guest()) startMenu();
    await loadAssistants(new URLSearchParams(location.search).get('a'));
    // A question typed on the start page is asked at once.
    const now = sessionStorage.getItem('zz_ask_now');
    sessionStorage.removeItem('zz_ask_now');
    if (now && aid && !guest()) await ask(now);
  } catch (e) { loadError = e.message; render(); }
}
async function loadAssistants(wanted) {
  assistants = []; thread = []; history = []; aid = '';
  if (editor()) {
    assistants = (await api(ws() + '/assistants')).map((a) => ({
      id: a.id, name: a.name, draft: !a.published, welcome: a.config?.welcome || '', brand: a.config?.brand || {},
      tools: a.config?.agent?.enabled ? a.config.agent.tools || [] : [],
    }));
  } else {
    assistants = (await api(ws() + '/portal')).map((a) => ({
      id: a.id, name: a.name, draft: false, welcome: a.welcome || '', brand: a.brand || {}, tools: a.agent ? ['agent'] : [],
    }));
  }
  aid = assistants.some((a) => a.id === wanted) ? wanted : assistants.some((a) => a.id === localStorage.getItem('zz_ask_assistant')) ? localStorage.getItem('zz_ask_assistant') : assistants[0]?.id || '';
  render();
  await loadHistory();
}
async function loadHistory() {
  if (!aid) return;
  const asked = aid;
  const [chats, runs] = await Promise.all([
    api(route() + '/chats').catch(() => []),
    api(route() + (editor() ? '/agent/runs' : '/agent/runs')).catch(() => []),
  ]);
  if (asked !== aid) return;
  history = [
    ...chats.map((c) => ({ id: c.id, kind: 'chat', question: c.question, answer: c.answer, sources: c.sources || [], created: c.created })),
    ...runs.map((r) => ({ id: r.id, kind: 'agent', question: r.question, answer: r.answer, steps: r.steps || [], check: r.check || null, created: r.created })),
  ].sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, 40);
  render();
}

// ---------- asking ----------
function suggestions(a) {
  const own = a.brand?.questions?.[getLocale()] || a.brand?.questions?.['zh-CN'];
  if (own?.length) return own.slice(0, 4);
  const has = (p) => a.tools.some((t) => t.startsWith(p));
  return [
    ...(has('plugin:inventory:') ? [L('哪些物料快缺货了？', '在庫が少なくなっている品目は？', 'Which items are running low?')] : []),
    ...(has('plugin:erp:') ? [L('今天的扫码记录都同步到 ERP 了吗？', '今日のスキャンは ERP に同期済み？', 'Have today\'s scans reached the ERP?')] : []),
    ...(has('plugin:tables:') ? [L('数据表里都有哪些表？各是什么内容？', 'どんなデータ表がありますか？', 'Which data tables are there?')] : []),
    L('你能帮我做什么？', '何を手伝ってくれますか？', 'What can you help me with?'),
  ].slice(0, 4);
}
// The model service is down or out of credit. Whoever looks after 知筑 is told what is wrong and where; everyone else,
// and a visitor above all, gets what matters to them: not now, and what still works.
const outage = (e) => (/^MODEL_/.test(e.reason || '') && !editor() ? L('AI 暂时连不上模型服务，现在回答不了，请稍后再试。数据、订单和部件这些页面照常可以看。', 'AI がモデルサービスに接続できないため、いまは回答できません。しばらくしてからもう一度お試しください。データ・注文・部品の画面は通常どおり使えます。', 'The AI cannot reach its model service, so it cannot answer right now. Please try again later. The pages with data, orders and parts work as usual.') : '');
async function ask(question, { resume } = {}) {
  const a = current();
  question = String(question || '').trim();
  if (!a || busy || (!question && !resume)) return;
  const prior = [...thread].reverse().find((t) => t.answer && !t.error);
  const turn = { question, pending: true, started: Date.now() };
  if (!resume) { thread.push(turn); draft = ''; }
  const controller = new AbortController();
  busy = { controller, turn: resume ? resume.turn : turn };
  if (resume) Object.assign(resume.turn, { pending: true, pause: null, error: '' });
  render(); scrollDown();
  const target = busy.turn;
  try {
    let result;
    if (a.tools.length) {
      // Tool use answers one question at a time; a follow-up carries the previous turn along.
      let q = question;
      if (!resume && prior) {
        const head = FOLLOW + '问：' + shown(prior.question) + '\n答：', tail = '\n' + NOW + question;
        q = head + String(prior.answer).slice(0, Math.max(0, 1900 - head.length - tail.length)) + tail;
        if (q.length > 2000) q = question;
      }
      const body = resume ? { resume: resume.id } : { question: q };
      if (editor()) body.draft = true;
      const r = await api(route() + (editor() ? '/agent/run' : '/agent'), 'POST', body, controller.signal);
      if (r.paused) result = { pause: r.pause, steps: r.steps || [] };
      else result = { id: r.id, kind: 'agent', answer: r.answer, steps: r.steps || [], check: r.check || null, approvals: r.approvals || [], unavailable: r.unavailableTools || [], cards: r.cards || [], dataTime: r.dataTime || '', route: r.route || null };
    } else {
      const body = { question, mode: 'model', ...(prior?.kind === 'chat' && prior.id ? { parentId: prior.id } : {}), ...(editor() ? { draft: true } : {}) };
      let r;
      try { r = await api(route() + '/chat', 'POST', body, controller.signal); }
      catch (e) {
        // The previous turn has expired or the assistant changed: ask again without it.
        if (e.status !== 409 || !body.parentId) throw e;
        delete body.parentId;
        r = await api(route() + '/chat', 'POST', body, controller.signal);
      }
      result = { id: r.id, kind: 'chat', answer: r.answer, sources: r.sources || [], route: r.route || null };
    }
    Object.assign(target, result, { pending: false });
    if (result.answer) history.unshift({ id: result.id, kind: result.kind, question: target.question, answer: result.answer, steps: result.steps, check: result.check, cards: result.cards, dataTime: result.dataTime, sources: result.sources, created: new Date().toISOString() });
  } catch (e) {
    Object.assign(target, { pending: false, error: e.name === 'AbortError' ? L('已停止。', '停止しました。', 'Stopped.') : outage(e) || e.message, policy: POLICY.test(e.message) });
  } finally {
    busy = null;
    if (guest()) me.guest = (await api('/me').catch(() => null))?.guest || me.guest;
    render(); scrollDown();
  }
}
// Data tools left out because their plugin's data may not go to the cloud model: which data, and for the owner
// a button that allows it and asks again (the same switch as on the plugins page).
const PLUGIN_NAMES = { tables: ['数据表', 'データ表', 'Data tables'], erp: ['ERP', 'ERP', 'ERP'], inventory: ['进销存', '在庫・仕入・販売', 'Stock and orders'], finance: ['记账', '記帳', 'Bookkeeping'], dashboard: ['经营看板', 'ダッシュボード', 'Dashboard'], machinery: ['生产采购', '生産・購買', 'Production'] };
const pluginsOf = (blocked) => [...new Set(blocked.map((u) => String(u.id).split(':')[1]).filter(Boolean))];
function blockedCard(blocked, i) {
  const names = pluginsOf(blocked), owner = workspace()?.role === 'owner';
  const shown = names.map((n) => (PLUGIN_NAMES[n] ? L(...PLUGIN_NAMES[n]) : n)).join(L('、', '・', ', '));
  return `<div class="card warn"><p>${L(`这次没查“${shown}”：它的数据还不允许发给云端模型，所以回答可能不完整。`, `今回は「${shown}」を参照していません。データをクラウドのモデルに送ることが許可されていないため、回答が不完全な場合があります。`, `“${shown}” was not checked this time: its data may not go to the cloud model yet, so the answer may be incomplete.`)}</p>
    <div class="act">${owner ? `<button class="btn primary" data-allowtools="${i}">${L('允许并重新回答', '許可してもう一度回答', 'Allow and answer again')}</button><a class="btn" href="/plugins">${L('逐个设置', '個別に設定', 'Set each one')}</a>` : `<span class="muted">${L('请企业管理员在“插件”页允许。', '企業の管理者に「プラグイン」ページで許可してもらってください。', 'Ask the company administrator to allow it on the Plugins page.')}</span>`}</div></div>`;
}
async function allowTools(turn) {
  await api(ws() + '/start/cloud', 'POST', { plugins: pluginsOf((turn.unavailable || []).filter((u) => u.reason === 'cloud')), allow: true });
  thread = thread.filter((t) => t !== turn);
  await ask(turn.question);
}
async function allowCloud(turn) {
  const a = await api(ws() + '/assistants/' + aid);
  await api(ws() + '/assistants/' + aid, 'PUT', { revision: a.revision, modelPolicy: 'configured' });
  thread = thread.filter((t) => t !== turn);
  await ask(turn.question);
}

// ---------- rendering ----------
function render() {
  document.documentElement.lang = getLocale();
  document.title = (current()?.name ? current().name + ' · ' : '') + L('知筑 · 提问', '知筑 · 質問', '知筑 · Ask');
  if (!me) { root.innerHTML = `<p class="ask-boot">${esc(loadError || L('正在连接本地服务…', 'ローカルサービスに接続中…', 'Connecting…'))}</p>`; return; }
  const focused = document.activeElement?.name === 'question';
  const a = current();
  root.innerHTML = `<div class="ask ${sideOpen ? 'open' : ''}">${side()}<main class="main">
    <div class="bar"><button class="menu-btn" data-act="side" aria-label="${L('打开列表', '一覧を開く', 'Open list')}">${icon('sidebar')}<span>${L('以前的对话', '過去の会話', 'Past chats')}</span></button>
      ${a && thread.length ? `<h1>${esc(a.name)}</h1>${a.draft ? `<span class="tag">${L('草稿', '下書き', 'Draft')}</span>` : ''}` : ''}
      ${a && editor() ? `<span class="hint">${a.draft ? L('用的是最新草稿，还没发布，员工看不到', '最新の下書きで回答（未公開）', 'Using the latest draft (not published)') : L('用的是最新草稿', '最新の下書きで回答', 'Using the latest draft')}</span>` : ''}${guestNote()}</div>
    ${!a ? noAssistant() : thread.length ? conversation() : hero(a)}
  </main></div>`;
  const box = root.querySelector('textarea[name=question]');
  if (box) { grow(box); if (focused || !thread.length || !busy) box.focus({ preventScroll: true }); box.setSelectionRange(box.value.length, box.value.length); }
}
function guestNote() {
  if (!guest()) return '';
  const n = me.guest?.left ?? 0;
  return `<span class="hint guest">${L(`体验 · 虚构数据 · 今天还能问 ${n} 次`, `体験版・架空データ・本日あと ${n} 回質問できます`, `Demo · fictional data · ${n} questions left today`)}</span>`;
}
function side() {
  const a = current();
  return `<aside class="side" aria-label="${L('对话列表', '会話一覧', 'Conversations')}">
    <div class="side-top"><span class="mark" aria-hidden="true">筑</span><div class="who"><strong>${L('知筑', '知筑', 'Zhizhu')}</strong><small>${esc(workspace()?.name || '')}</small></div>
      <button class="side-close" data-act="side" aria-label="${L('关闭列表', '一覧を閉じる', 'Close list')}">×</button></div>
    <button class="new-chat" data-act="new">${icon('compose')}${L('新对话', '新しい会話', 'New chat')}</button>
    <div class="side-scroll">
      ${assistants.length > 1 || (assistants.length && editor()) ? `<div class="side-label">${L('助手', 'アシスタント', 'Assistants')}</div><div class="side-list">${assistants
        .map((x) => `<button class="side-item" data-assistant="${esc(x.id)}" aria-current="${x.id === aid}"><span class="avatar" aria-hidden="true">${esc([...(x.name || '助')][0])}</span><span class="name">${esc(x.name)}</span>${x.draft ? `<span class="tag">${L('草稿', '下書き', 'Draft')}</span>` : ''}</button>`)
        .join('')}</div>` : ''}
      ${a ? `<div class="side-label">${L('最近问过', '最近の質問', 'Recent')}</div><div class="side-list">${history.length
        ? history.map((h, i) => `<button class="side-item history-item" data-history="${i}" title="${esc(shown(h.question))}"><span class="name">${esc(shown(h.question))}</span></button>`).join('')
        : `<p class="side-empty">${L('问过的问题会出现在这里', '質問するとここに表示されます', 'Your questions will appear here')}</p>`}</div>` : ''}
    </div>
    <div class="side-foot">
      ${me.workspaces.length > 1 ? `<select data-act="workspace" aria-label="${L('企业', '企業', 'Company')}">${me.workspaces.map((w) => `<option value="${esc(w.id)}" ${w.id === tenant ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select>` : ''}
      ${guest() ? `<a class="side-item" href="/plugins/machinery/index.html">${icon('home')}<span class="name">${L('看生产采购数据', '生産・購買のデータを見る', 'See the production data')}</span></a>
      <a class="side-item" href="/?login"><span class="name">${L('用账号登录', 'アカウントでログイン', 'Sign in with an account')}</span></a>` : `<a class="side-item" href="/">${icon('home')}<span class="name">${editor() ? L('首页（管理助手）', 'ホーム（管理）', 'Home (manage)') : L('首页', 'ホーム', 'Home')}</span></a>`}
      <select data-act="language" aria-label="Language">${[['zh-CN', '简体中文'], ['ja', '日本語'], ['en', 'English']].map(([v, n]) => `<option value="${v}" ${v === getLocale() ? 'selected' : ''}>${n}</option>`).join('')}</select>
    </div>
  </aside>`;
}
function composer(placeholder) {
  const working = !!busy;
  return `<form class="composer" data-act="ask"><textarea name="question" rows="1" maxlength="2000" aria-label="${L('输入问题', '質問を入力', 'Your question')}" placeholder="${esc(placeholder)}">${esc(draft)}</textarea>${
    working
      ? `<button type="button" class="send stop" data-act="stop" aria-label="${L('停止', '停止', 'Stop')}">${icon('stop')}</button>`
      : `<button class="send" ${draft.trim() ? '' : 'disabled'} aria-label="${L('发送', '送信', 'Send')}">${icon('send')}</button>`
  }</form>`;
}
function hero(a) {
  return `<section class="hero"><div class="hero-in">
    <h2>${esc(text(a.brand?.welcome) || (a.welcome && translateMessage(a.welcome, getLocale())) || L('今天想问点什么？', '何を調べましょうか？', 'What would you like to know?'))}</h2>
    <p class="welcome">${a.tools.length ? L(`${a.name}可以直接查公司的数据和资料，用平常的话问就行。`, `${a.name}は社内のデータと資料を直接調べます。普段の言葉で質問してください。`, `${a.name} looks things up in company data and documents. Just ask in plain words.`) : L(`${a.name}会按公司资料回答，用平常的话问就行。`, `${a.name}は社内資料をもとに回答します。`, `${a.name} answers from company documents. Just ask in plain words.`)}</p>
    ${composer(L('输入你的问题，按 Enter 发送', '質問を入力して Enter で送信', 'Type a question, press Enter to send'))}
    <div class="chips">${suggestions(a).map((q) => `<button class="chip" data-suggest="${esc(q)}">${esc(q)}</button>`).join('')}</div>
  </div></section>`;
}
function noAssistant() {
  return `<section class="hero"><div class="hero-in"><h2>${L('还没有可以提问的助手', '質問できるアシスタントがありません', 'No assistant to ask yet')}</h2><p class="welcome">${
    loadError ? esc(loadError) : editor() ? L('先创建一个助手，再回来提问。', '先にアシスタントを作成してください。', 'Create an assistant first.') : L('管理员发布助手后，就可以在这里提问。', '管理者が公開すると、ここで質問できます。', 'Once an admin publishes one, you can ask here.')
  }</p>${editor() ? `<p style="text-align:center"><a class="btn primary" href="/?page=assistants">${L('去创建助手', 'アシスタントを作成', 'Create an assistant')}</a></p>` : ''}</div></section>`;
}
function conversation() {
  const a = current();
  return `<div class="thread" id="thread"><div class="column">${thread.map((t, i) => turnHtml(t, i, a)).join('')}</div></div>
    <div class="dock">${composer(L('继续问，或者换个问题', '続けて質問する', 'Ask a follow-up'))}<p class="note">${L('回答可能有错，重要数字请点“查了哪些数据”核对。', '回答に誤りがある可能性があります。重要な数値は根拠を確認してください。', 'Answers can be wrong. Check the data behind important numbers.')}</p></div>`;
}
// The asker's mark on an answer: right, or which kind of wrong (each reaches different people: feedback.mjs).
const FEEDBACK = [['正确', '对', '正しい', 'Right'], ['有误', '有误', '誤り', 'Wrong'], ['不全', '不全', '不足', 'Incomplete'], ['过期', '过期', '古い', 'Outdated'], ['无关', '无关', '無関係', 'Off topic']];
function feedbackRow(t, i) {
  return `<span class="feedback" role="group" aria-label="${L('这个回答', 'この回答', 'This answer')}"><span class="muted small">${L('这个回答：', 'この回答：', 'This answer:')}</span>${FEEDBACK.map(([value, zh, ja, en]) => `<button class="pill${t.feedback === value ? ' on' : ''}" data-fb="${i}" data-value="${value}" aria-pressed="${t.feedback === value}">${L(zh, ja, en)}</button>`).join('')}${t.feedbackError ? `<span class="small" role="alert">${esc(t.feedbackError)}</span>` : ''}</span>`;
}
function turnHtml(t, i, a) {
  const mark = `<span class="avatar" aria-hidden="true">${esc([...(a.name || '助')][0])}</span>`;
  let body;
  if (t.pending) {
    // The seconds so far: a local model can take a minute, and a still line looked stuck.
    body = `<div class="thinking"><span class="dots"><i></i><i></i><i></i></span>${a.tools.length ? L('正在查数据…', 'データを確認しています…', 'Looking it up…') : L('正在想…', '考えています…', 'Thinking…')}<span class="elapsed muted small" data-since="${Number(t.started) || Date.now()}"></span></div>`;
  } else if (t.policy) {
    body = `<div class="card warn"><p>${L('这个助手被设成“只用本机模型”，但现在接的是云端模型，所以没法回答。', 'このアシスタントは「ローカルモデルのみ」ですが、接続中のモデルはクラウドのため回答できません。', 'This assistant is limited to local models, but the connected model is a cloud one.')}</p>${
      editor()
        ? `<p class="muted">${L('资料可以发给云端模型的话，点“允许”就能马上回答；不行的话，请到“管理 › 模型连接”换成本机模型。', 'クラウドに送ってよければ「許可」を押してください。だめなら「管理 › モデル接続」でローカルモデルに切り替えてください。', 'If the data may go to the cloud, allow it; otherwise switch to a local model in the workbench.')}</p><div class="act"><button class="btn primary" data-allow="${i}">${L('允许这个助手用云端模型', 'クラウドモデルを許可', 'Allow cloud model')}</button></div>`
        : `<p class="muted">${L('请联系管理员处理。', '管理者に連絡してください。', 'Please contact your admin.')}</p>`
    }</div>`;
  } else if (t.error) {
    body = `<div class="card error"><p>${esc(t.error)}</p><div class="act"><button class="btn" data-retry="${i}">${L('再问一次', 'もう一度', 'Try again')}</button></div></div>`;
  } else if (t.pause?.shield) {
    body = `<div class="card info"><p>${esc(shieldPauseText(t.pause.shield, getLocale()))}</p><div class="act"><button class="btn primary" data-resume="${i}">${L('确认发送', '送信する', 'Send')}</button><button class="btn" data-decline="${i}">${L('不发送', '送信しない', 'Do not send')}</button></div></div>`;
  } else if (t.pause) {
    body = `<div class="card info"><p>${L('这个问题要查的数据比较多，超过了单次的用量上限。', 'この質問は確認するデータが多く、1回の上限を超えました。', 'This question needs more than one request\'s allowance.')}</p><div class="act"><button class="btn primary" data-resume="${i}">${L('继续查', '続ける', 'Continue')}</button></div></div>`;
  } else {
    const steps = (t.steps || []).filter((s) => s.tool || s.name), sources = t.sources || [], key = 'k' + i;
    const blocked = editor() ? (t.unavailable || []).filter((u) => u.reason === 'cloud') : [];
    body = `<div class="answer">${answerHtml(t.answer || '', sources, 'src-' + i)}</div>
      ${t.route ? `<p class="muted small route-line">${esc(routeText(t.route, getLocale()))}</p>` : ''}
      ${cardsBox(t.cards, getLocale(), tenant)}
      ${(t.approvals || []).length ? `<div class="card info"><p>${L('有操作需要审批，批准后才会执行：', '承認が必要な操作があります：', 'Some actions need approval first:')} ${t.approvals.map((x) => esc(text(x.title) || x.tool)).join('、')}</p><div class="act"><a class="btn" href="/approvals">${L('去审批', '承認へ', 'Open approvals')}</a></div></div>` : ''}
      ${blocked.length ? blockedCard(blocked, i) : ''}
      <div class="tools">
        ${steps.length ? `<button class="pill" data-panel="${key}s" aria-expanded="${openPanels.has(key + 's')}">${L(`查了 ${steps.length} 项数据`, `${steps.length} 件のデータを確認`, `Checked ${steps.length} data sources`)}${icon('chevron')}</button>` : ''}
        ${t.dataTime ? `<p class="muted small data-time">${esc(t.dataTime)}</p>` : ''}
        ${t.check?.checked ? `<button class="pill ${t.check.missing?.length ? 'warn' : 'ok'}" data-panel="${key}n" aria-expanded="${openPanels.has(key + 'n')}">${t.check.missing?.length ? '⚠ ' : '✓ '}${esc(checkSummary(t.check, getLocale()))}${icon('chevron')}</button>` : ''}
        ${sources.length ? `<button class="pill" data-panel="${key}r" aria-expanded="${openPanels.has(key + 'r')}">${L(`依据 ${sources.length} 份资料`, `根拠 ${sources.length} 件`, `${sources.length} sources`)}${icon('chevron')}</button>` : ''}
        <button class="pill" data-copy="${i}">${icon('copy')}${L('复制', 'コピー', 'Copy')}</button>
        ${t.id && t.kind && !guest() ? feedbackRow(t, i) : ''}
      </div>
      ${steps.length && openPanels.has(key + 's') ? `<div class="receipt"><ol>${steps.map((s) => `<li><span class="${s.ok ? 'ok' : 'no'}">${s.ok ? '✓' : '✕'}</span><span class="what">${esc(text(s.title) || s.name || s.tool)}${s.arguments && Object.keys(s.arguments).length ? `<br><span class="args">${esc(Object.entries(s.arguments).map(([k, v]) => k + '：' + (typeof v === 'object' ? JSON.stringify(v) : v)).join('，')).slice(0, 240)}</span>` : ''}${!s.ok && s.error ? `<br><span class="args">${esc(s.error)}</span>` : ''}${s.suggested ? `<br><span class="args">${L('只给了建议，没有提交申请', '提案のみ・申請なし', 'Suggested only, nothing filed')}</span>` : s.pending && s.auto ? `<br><span class="args">${L('设为自动执行：已按你的权限执行', '自動実行：あなたの権限で実行', 'Set to run automatically: done under your permissions')}</span>` : ''}</span><span class="ms">${s.ms ? (s.ms / 1000).toFixed(1) + 's' : ''}</span></li>`).join('')}</ol></div>` : ''}
      ${t.check?.checked && openPanels.has(key + 'n') ? `<div class="receipt">${checkDetails(t.check, getLocale(), (n) => { const s = (t.steps || [])[n]; return s ? text(s.title) || s.name || s.tool : ''; })}</div>` : ''}
      ${editor() && t.kind === 'chat' && t.question && sources.some((s) => s.id && s.kind !== 'standard' && !String(s.id).startsWith('wiki:')) ? `<button class="pill" data-wiki="${i}">${L('存成 Wiki 草稿', 'Wiki の下書きにする', 'Save as a Wiki draft')}</button>` : ''}
      ${sources.length ? `<div class="receipt" ${openPanels.has(key + 'r') ? '' : 'hidden'}>${sources.map((s, n) => `<p id="src-${i}-${n + 1}"><span class="src-name">[${n + 1}] ${esc(s.name || '')}${langBadge(s.text, getLocale())}${s.location?.label ? ' · ' + esc(s.location.label) : ''}</span><span class="src-text">${esc(s.text || '')}</span></p>`).join('')}</div>` : ''}`;
  }
  return `<section class="turn">${t.question ? `<div class="q"><div>${esc(shown(t.question))}</div></div>` : ''}<div class="a">${mark}<div class="a-body">${body}</div></div></section>`;
}
function grow(box) { box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 200) + 'px'; }
function scrollDown() { const el = document.querySelector('#thread'); if (el) el.scrollTop = el.scrollHeight; }

// ---------- events ----------
root.addEventListener('input', (e) => {
  if (e.target.name !== 'question') return;
  draft = e.target.value; grow(e.target);
  const send = root.querySelector('.send:not(.stop)');
  if (send) send.disabled = !draft.trim();
});
root.addEventListener('keydown', (e) => {
  if (e.target.name === 'question' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    ask(e.target.value);
  }
});
root.addEventListener('submit', (e) => { e.preventDefault(); ask(new FormData(e.target).get('question')); });
root.addEventListener('change', async (e) => {
  const act = e.target.dataset.act;
  if (act === 'language') { setLocale(e.target.value); render(); }
  if (act === 'workspace') { tenant = e.target.value; localStorage.setItem('zz_workspace', tenant); busy?.controller.abort(); await loadAssistants(); }
});
root.addEventListener('click', async (e) => {
  followCitation(e);
  const el = e.target.closest('button,a');
  if (!el) { if (sideOpen && e.target.classList.contains('ask')) { sideOpen = false; render(); } return; }
  const d = el.dataset;
  if (d.act === 'side') { sideOpen = !sideOpen; return render(); }
  // D5: a good answer kept as a Wiki draft: the Wiki writes the page from the same documents (with citations),
  // and it is published only after someone checks it.
  if (d.wiki !== undefined) {
    const t = thread[Number(d.wiki)], ids = [...new Set((t?.sources || []).filter((s) => s.id && s.kind !== 'standard' && !String(s.id).startsWith('wiki:')).map((s) => s.id))].slice(0, 12);
    if (!t || !ids.length || !await confirmBox(L('用这次回答引用的资料生成一篇 Wiki 草稿？要检查后才会发布。', 'この回答が引用した資料から Wiki の下書きを作りますか？確認後に公開されます。', 'Make a Wiki draft from the documents this answer cites? It is published only after a check.'))) return;
    el.disabled = true;
    try { await api(route() + '/wiki', 'POST', { title: String(t.question).slice(0, 100), sourceIds: ids }); el.textContent = L('已开始生成，到 Wiki 页面检查后发布', '作成中です。Wiki 画面で確認して公開してください', 'Being made: check and publish it on the Wiki page'); }
    catch (err) { el.textContent = translateMessage(err.message, getLocale()); el.disabled = false; }
    return;
  }
  if (d.act === 'stop') return busy?.controller.abort();
  if (d.act === 'new') { if (busy) busy.controller.abort(); thread = []; draft = ''; sideOpen = false; return render(); }
  if (d.assistant) {
    if (busy) busy.controller.abort();
    aid = d.assistant; localStorage.setItem('zz_ask_assistant', aid);
    thread = []; history = []; sideOpen = false; render();
    return loadHistory();
  }
  if (d.history !== undefined) {
    const h = history[Number(d.history)];
    if (!h || busy) return;
    thread = [{ ...h, pending: false }]; sideOpen = false; render(); return;
  }
  if (d.suggest) return ask(d.suggest);
  if (d.panel) {
    openPanels.has(d.panel) ? openPanels.delete(d.panel) : openPanels.add(d.panel);
    const y = document.querySelector('#thread')?.scrollTop;
    render();
    const t = document.querySelector('#thread'); if (t && y !== undefined) t.scrollTop = y;
    return;
  }
  if (d.copy !== undefined) {
    const t = thread[Number(d.copy)];
    try { await navigator.clipboard.writeText(t?.answer || ''); el.lastChild.textContent = L('已复制', 'コピーしました', 'Copied'); } catch { /* clipboard blocked */ }
    return;
  }
  if (d.fb !== undefined) {
    const t = thread[Number(d.fb)], value = t.feedback === d.value ? '' : d.value;
    try {
      await api(route() + (t.kind === 'agent' ? '/agent/feedback' : '/feedback'), 'POST', { id: t.id, value });
      t.feedback = value; t.feedbackError = '';
      const h = history.find((x) => x.id === t.id); if (h) h.feedback = value;
    } catch (e) { t.feedbackError = e.message; }
    render();
    return;
  }
  if (d.retry !== undefined) { const t = thread[Number(d.retry)]; thread.splice(Number(d.retry), 1); return ask(t.question); }
  if (d.resume !== undefined) { const t = thread[Number(d.resume)]; return ask(t.question, { resume: { id: t.pause.id, turn: t } }); }
  if (d.decline !== undefined) {
    // Nothing goes to the cloud model: the saved question is thrown away on the server.
    const t = thread[Number(d.decline)], id = t?.pause?.id;
    if (!id || busy) return;
    el.disabled = true;
    try {
      await api(route() + (editor() ? '/agent/run' : '/agent'), 'POST', { stop: id, ...(editor() ? { draft: true } : {}) });
      if (t.pause?.id === id) Object.assign(t, { pause: null, error: L('没有发送，这次提问已停止。', '送信せず、この質問を停止しました。', 'Not sent. This question was stopped.') });
      render();
    } catch (err) { el.disabled = false; alertCard(t, err.message); }
    return;
  }
  if (d.allowtools !== undefined) {
    el.disabled = true;
    try { await allowTools(thread[Number(d.allowtools)]); } catch (err) { el.disabled = false; alertCard(thread[Number(d.allowtools)], err.message); }
    return;
  }
  if (d.allow !== undefined) {
    el.disabled = true;
    try { await allowCloud(thread[Number(d.allow)]); } catch (err) { el.disabled = false; alertCard(thread[Number(d.allow)], err.message); }
  }
});
function alertCard(turn, message) { if (turn) { Object.assign(turn, { policy: false, error: message }); render(); } }

boot();
// Counts up the seconds on a question being answered; slow on purpose (once a second), nothing else is redrawn.
setInterval(() => {
  for (const el of document.querySelectorAll('.thinking .elapsed')) {
    const s = Math.floor((Date.now() - Number(el.dataset.since)) / 1000);
    el.textContent = s >= 5 ? ' ' + s + L(' 秒', ' 秒', 's') + (s >= 30 ? L('，模型还在处理，请稍候', '。モデルが処理中です。お待ちください', '; the model is still working') : '') : '';
  }
}, 1000);
