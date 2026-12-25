import { shieldPauseText } from './ui/shield.js';
import { cardsBox } from './ui/cards.js';
import { langBadge } from './ui/lang.js';
import {operationsExtra} from './operations-extra.js';
import { checkSummary, checkDetails } from './ui/number-check.js';
import {beginForm,endForm,formError} from './ui/forms.js';
import {answerHtml,followCitation} from './ui/answer.js';
import { routeText } from './ui/route.js';
document.addEventListener('click',followCitation);
// On a phone the links sit behind one Menu button, so the question box is on the first screen.
document.addEventListener('click',(e)=>{const b=e.target.closest('[data-action="menu"]');if(!b)return;const h=b.closest('header');h.classList.toggle('open');b.setAttribute('aria-expanded',h.classList.contains('open'));});
import { esc } from './ui/primitives.js';
import { pageName } from './ui/pages.js';
import {translateMessage} from './i18n.js';
let lang = localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',
  me,
  tenant,
  assistants = [],
  current,
  items = [],
  parentId = '',
  tools = [],
  chatMode = 'model',
  settings,
  connection,
  traces,
  budgetData, backupData, diagnostics,
  epoch = 0,
  activeRequest = null,
  questionDraft = '',
  chatError = '';
let historyQuery='',historyBefore='',historyMore=false;
// Results of scheduled tasks this person has not looked at yet.
async function loadHistory(older=false){
  if(activeRequest)return;rememberDraft();const ticket=epoch;
  const query=new URLSearchParams({q:historyQuery,...(older&&historyBefore?{before:historyBefore}:{})});
  const result=await api(endpoint()+'/chats?'+query);
  if(ticket!==epoch)return;
  historyMore=result.length===30;historyBefore=result.at(-1)?.id||'';
  items=older?[...result.reverse(),...items]:result.reverse();parentId='';render();
}
function abandonRequest() { activeRequest?.controller.abort(); activeRequest=null; }
function rememberDraft() { questionDraft=document.querySelector('#ask [name=question]')?.value ?? questionDraft; }
const admin = location.pathname === '/operations',
  root = document.querySelector('#portal');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?(e??translateMessage(z,'en')):z;
const base = () => '/workspaces/' + tenant;
const endpoint = () => base() + '/portal/' + current.id;
async function streamedQuestion(data, ticket, controller, requestParent) {
  const box = document.createElement('article');
  box.className = 'message';
  const title = document.createElement('h3');
  title.textContent = data.question;
  const output = document.createElement('div');
  output.className = 'answer';
  output.textContent = L('正在检索并生成回答…', '検索して回答を生成しています…');
  box.append(title, output);
  document.querySelector('#messages').append(box);
  let result,
    pending = '',
    text = '';
  try {
    const response = await fetch('/api' + endpoint() + '/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept-Language': lang },
      body: JSON.stringify({ ...data, parentId:requestParent }),
      signal:controller.signal,
    });
    if (!response.ok) throw Error((await response.json()).error);
    const reader = response.body.getReader(),
      decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        pending += decoder.decode(value, { stream: !done });
        let index;
        while ((index = pending.indexOf('\n\n')) >= 0) {
          const frame = pending.slice(0, index);
          pending = pending.slice(index + 2);
          const event = frame
              .split('\n')
              .find((x) => x.startsWith('event: '))
              ?.slice(7),
            payload = JSON.parse(
              frame
                .split('\n')
                .find((x) => x.startsWith('data: '))
                ?.slice(6) || '{}',
            );
          if (event === 'error') throw Error(payload.error + (payload.traceId?' ['+payload.traceId+']':''));
          if (event === 'delta') {
            text += payload.text;
            if (ticket === epoch) output.textContent = text;
          }
          if (event === 'complete') result = payload;
        }
        if (done) break;
      }
    } finally {
      await reader.cancel();
    }
    if (!result) throw Error(L('回答中断，请重试', '回答が中断しました。再試行してください'));
    return result;
  } finally {
    box.remove();
  }
}
// Tool use: the model looks things up with the tools this person may use. The answer arrives in one piece.
async function toolQuestion(data, controller) {
  const box = document.createElement('article');
  box.className = 'message';
  const title = document.createElement('h3');
  title.textContent = data.question;
  const output = document.createElement('div');
  output.className = 'answer';
  output.textContent = L('正在查询数据并生成回答，可能需要一些时间…', 'データを照会して回答を生成しています。少し時間がかかる場合があります…');
  box.append(title, output);
  document.querySelector('#messages').append(box);
  try {
    const response = await fetch('/api' + endpoint() + '/agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept-Language': lang },
      body: JSON.stringify(data.resume ? { resume: data.resume } : { question: data.question }),
      signal: controller.signal,
    });
    const payload = await response.json();
    if (!response.ok) throw Error(payload.error + (payload.traceId ? ' [' + payload.traceId + ']' : ''));
    return payload;
  } finally {
    box.remove();
  }
}
// A task stopped at its usage ceiling: the person decides whether it goes on.
function pauseHtml(c) {
  if (!c.paused) return '';
  if (c.pause.shield) return `<p class="form-error">${esc(shieldPauseText(c.pause.shield, lang))}</p><div class="row"><button data-resume="${esc(c.pause.id)}" ${activeRequest ? 'disabled' : ''}>${L('确认发送', '送信する')}</button><button data-stop="${esc(c.pause.id)}" ${activeRequest ? 'disabled' : ''}>${L('不发送', '送信しない')}</button></div>`;
  return `<p class="form-error">${L('这次任务已经用了 ', 'このタスクの使用量は ')}${esc(c.pause.used)} tokens${L('，继续最多还需要约 ', ' です。続行すると最大で約 ')}${esc(c.pause.next)}${L('，超过了单次上限 ', ' 必要で、上限の ')}${esc(c.pause.limit)}${L('。要继续吗？', ' を超えます。続行しますか？')}</p><div class="row"><button data-resume="${esc(c.pause.id)}" ${activeRequest ? 'disabled' : ''}>${L('继续', '続行')}</button><button data-stop="${esc(c.pause.id)}" ${activeRequest ? 'disabled' : ''}>${L('到此为止', 'ここで終了')}</button></div>`;
}
// Requests an answer filed for approval: shown outside the collapsed steps so they cannot be missed.
function requestsHtml(c) {
  const filed = (c.steps || []).filter((s) => s.pending);
  if (c.mode !== 'agent' || !filed.length) return '';
  return `<p class="form-error">${L('这次回答提交了 ', 'この回答で ')}${filed.length}${L(' 个需要审批的操作，管理员批准前不会执行。', ' 件の操作を承認申請しました。管理者が承認するまで実行されません。')} <a href="/approvals">${L('查看我的申请', '自分の申請を確認')}</a></p>`;
}
function stepsHtml(c) {
  if (c.mode !== 'agent' || !c.steps?.length) return '';
  const name = (s) => s.title?.[lang] || s.title?.['zh-CN'] || s.name;
  return `<details><summary>${L('查询过程', '照会の経過')} (${c.steps.length})</summary><ol>${c.steps.map((s) => `<li>${esc(name(s))} · ${s.suggested ? L('只给了建议，没有提交申请', '提案のみ・申請なし', 'Suggested only, nothing filed') : s.pending ? (s.auto ? L('设为自动执行：已按提问人的权限执行', '自動実行に設定：質問者の権限で実行', 'Set to run automatically: done under the asker\'s permissions') : L('已提交审批，尚未执行', '承認申請済み・未実行')) : s.ok ? L('成功', '成功') : L('未执行或失败', '未実行または失敗')}<pre>${esc(JSON.stringify(s.arguments ?? null))}</pre>${s.pending || s.suggested ? '' : `<pre>${esc(s.ok ? s.result : translateMessage(s.error, lang))}</pre>`}</li>`).join('')}</ol><p class="muted">${L('回答由模型根据以上查询结果生成，没有逐句核对，请对照结果确认数字。', '回答は上記の照会結果をもとにモデルが生成したもので、文ごとの照合は行っていません。数値は結果と照らして確認してください。')}</p></details>`;
}
async function askQuestion(data, requestParent=parentId) {
  if(activeRequest)return;
  const request={ticket:epoch,controller:new AbortController()};activeRequest=request;
  chatMode=data.mode;questionDraft=data.question;chatError='';render();
  try {
    const toolUse=data.mode==='agent';
    const result=toolUse?await toolQuestion(data,request.controller):await streamedQuestion(data,request.ticket,request.controller,requestParent);
    if(request.ticket!==epoch)return;
    items.push({...result,question:data.question,requestParent:toolUse?'':requestParent});
    // Tool-use answers are single questions: they do not continue a conversation.
    parentId=!toolUse&&result.historyStored?result.id:'';questionDraft='';
  } catch(e) {
    if(request.ticket===epoch)chatError=request.controller.signal.aborted
      ?L('已停止本次回答，可修改问题后重试。','回答を停止しました。質問を編集して再試行できます。'):translateMessage(e.message,lang);
  } finally {
    if(activeRequest===request)activeRequest=null;
    if(request.ticket===epoch){render();document.querySelector('#ask [name=question]')?.focus();}
  }
}
// Right, or which kind of wrong: a wrong or outdated mark reaches the people who fix it (feedback.mjs).
const FEEDBACK_LABELS=[['正确','有帮助','役に立った','Helpful'],['有误','有误','誤り','Wrong'],['不全','不全','不足','Incomplete'],['过期','过期','古い','Outdated'],['无关','答非所问','無関係','Off topic']];
function chatActions(c) {
  const saved=c.historyStored!==false && !!c.id && c.mode!=='agent',disabled=activeRequest?'disabled':'';
  return `<div class="row message-actions">${saved?FEEDBACK_LABELS.map(([value,zh,ja,en])=>`<button ${disabled} data-feedback="${value}" data-chat="${esc(c.id)}" aria-pressed="${c.feedback===value}">${L(zh,ja,en)}</button>`).join(''):''}
    ${c.feedback?`<button ${disabled} data-feedback="" data-chat="${esc(c.id)}">${L('撤回反馈','評価を取り消す')}</button>`:''}
    <button ${disabled} data-retry="${esc(c.id)}">${L('重新回答','再回答')}</button></div>`;
}
function notice(text) {
  document.querySelector('#notice').textContent = text;
  clearTimeout(window.noticeTimer);
  window.noticeTimer = setTimeout(() => (document.querySelector('#notice').textContent = ''), 8000);
}
async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'Accept-Language': lang },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) {
    if (r.status === 401) {
      me = null;
      render();
    }
    throw Error(data.error+(data.traceId?' ['+data.traceId+']':''));
  }
  return data;
}
const option = (value, label, selected) =>
  `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`;
const input = (name, label, value = '', type = 'text', extra = '') =>
  `<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
function render() {
  document.documentElement.lang = lang;
  document.title = L('知筑 · 企业助手', '知筑 · 社内アシスタント', '知筑 · Company assistant');
  const ws = me?.workspaces.find((x) => x.id === tenant);
  root.innerHTML = `<header><strong>${L('知筑 企业助手', '知筑 社内アシスタント')}</strong><button type="button" class="nav-toggle" data-action="menu" aria-expanded="false">${L('菜单', 'メニュー', 'Menu')}</button><nav>${me ? `<a href="/">${L('全部功能', 'すべての機能', 'Everything else')}</a><a href="/account">${L('我的账号', 'アカウント', 'My account')}</a>` : `<a href="/">${L('用邀请码注册', '招待コードで登録', 'Register with an invitation')}</a>`}<select id="language" aria-label="Language">${option('zh-CN', '简体中文', lang === 'zh-CN')}${option('ja', '日本語', lang === 'ja')}${option('en', 'English', lang === 'en')}</select>${me ? `<button data-action="logout">${L('退出', 'ログアウト')}</button>` : ''}</nav><span id="zz-bell-slot"></span></header>`;
  if (!me) {
    root.innerHTML += `<main class="auth"><p class="muted">${L('企业内部知识服务', '社内ナレッジサービス')}</p><h1>${L('把问题交给<br>企业的知识。', '社内の知識に<br>質問しましょう。')}</h1><p>${L('使用已加入企业的账号登录。新成员请先用邀请码注册。', '所属企業のアカウントでログインしてください。新規メンバーは招待コードで登録できます。')}</p><form id="login">${input('email', L('邮箱', 'メールアドレス'), '', 'email', 'required autocomplete="username"')}${input('password', L('密码', 'パスワード'), '', 'password', 'required autocomplete="current-password"')}<button class="primary">${L('登录', 'ログイン')}</button></form></main>`;
    return;
  }
  root.innerHTML += `<div class="layout ${admin ? 'plain' : ''}">${admin ? '' : `<aside class="${me.workspaces.length < 2 && assistants.length < 2 ? 'single' : ''}"><label ${me.workspaces.length < 2 ? 'hidden' : ''}>${L('企业空间', 'ワークスペース')}<select id="workspace">${me.workspaces.map((w) => option(w.id, w.name, w.id === tenant)).join('')}</select></label><p class="muted">${L('已发布的助手', '公開済みアシスタント')}</p>${assistants.map((a) => `<button data-assistant="${esc(a.id)}" class="${a.id === current?.id ? 'selected' : ''}">${esc(a.name)}</button>`).join('')}</aside>`}<main class="content">${admin ? operations(ws) : chat()}</main></div>`;
  if (!admin && current?.brand?.color)
    document.documentElement.style.setProperty('--accent', current.brand.color);
}
function chat() {
  if (!current) {
    const role = me?.workspaces?.find((w) => w.id === tenant)?.role;
    if (role === 'owner' || role === 'editor')
      return `<h1>${L('还没有发布助手', 'アシスタントはまだ公開されていません', 'No assistant published yet')}</h1><p>${L('这里是员工提问的页面。先按“三步开始”接好模型、放入资料并发布助手，员工就能在这里提问。', 'ここは従業員が質問するページです。「3ステップで開始」でモデル接続・資料追加・公開を済ませると、ここで質問できるようになります。', 'This is where employees ask questions. Connect a model, add documents and publish an assistant in Get started, and it will appear here.')}</p><p><a class="primary button" href="/start">${L('去“三步开始”', '「3ステップで開始」へ', 'Go to Get started')}</a></p>`;
    return `<h1>${L('等待助手发布', '公開をお待ちください')}</h1><p>${L('管理员完成资料导入与验收后，助手会出现在这里。', '管理者が資料の取込みと検証を完了すると、ここに表示されます。')}</p>`;
  }
  const b = current.brand || {},
    text = (k) => b[k]?.[lang] || b[k]?.['zh-CN'] || '';
  return `<section class="intro">${b.logo ? `<img class="logo" src="${esc(b.logo)}" alt="">` : ''}<p class="muted">${esc(text('company'))} ${L('已发布版本', '公開バージョン')} ${current.version}</p><h1>${esc(current.name)}</h1><p>${esc(text('welcome') || translateMessage(current.welcome || '', lang))}</p><p class="muted">${esc(text('introduction'))}</p><div class="row">${(b.questions?.[lang] || []).map((q) => `<button data-question="${esc(q)}">${esc(q)}</button>`).join('')}</div></section><div id="messages">${items.map((c) => `<article class="message"><h3>${esc(c.question)}</h3><div class="answer">${answerHtml(c.answer,c.sources,"portal-"+c.id)}</div>${c.route ? `<p class="muted small route-line">${esc(routeText(c.route, lang))}</p>` : ''}${c.sources?.length ? `<details><summary>${L('查看引用来源', '参照元を確認')} (${c.sources.length})</summary><div class="sources">${c.sources.map((s, i) => `<p id="portal-${esc(c.id)}-${i+1}"><strong>[${i + 1}] ${esc(s.name)} · v${s.version}${langBadge(s.text, lang)}${s.location?.label ? ' · ' + esc(s.location.label) : ''}</strong><br>${esc(s.text)}</p>`).join('')}</div></details>` : ''}${pauseHtml(c)}${requestsHtml(c)}${cardsBox(c.cards,lang,tenant)}${c.dataTime ? `<p class="muted small">${esc(c.dataTime)}</p>` : ''}${c.check?.checked ? `<details class="number-check-box"><summary>${c.check.missing?.length ? '⚠ ' : '✓ '}${esc(checkSummary(c.check, lang))}</summary>${checkDetails(c.check, lang, (n) => { const s = (c.steps || [])[n]; return s ? (typeof s.title === 'object' ? (s.title[lang] || s.title['zh-CN']) : s.title) || s.name || s.tool : ''; })}</details>` : ''}${stepsHtml(c)}${chatActions(c)}<small>${c.elapsed || 0} ms ${c.traceId ? ` · ${L('追踪', 'トレース')} ${esc(c.traceId.slice(0, 8))}` : ''}</small></article>`).join('')}</div><form id="ask" class="composer"><p class="chat-error" role="alert">${esc(chatError)}</p><label>${L('向助手提问', '質問を入力')}<textarea name="question" ${activeRequest?'disabled':''} required maxlength="2000" placeholder="${L('输入问题，或继续追问…', '質問や追加の質問を入力…')}">${esc(questionDraft)}</textarea></label><div class="row end"><select name="mode" aria-label="${L('回答方式', '回答モード')}">${current.agent ? `<option value="agent" ${chatMode === 'agent' ? 'selected' : ''}>${L('查数据（工具）', 'データ照会（ツール）')}</option>` : ''}<option value="model" ${chatMode === 'model' ? 'selected' : ''}>${L('模型回答', 'モデル回答')}</option><option value="retrieval" ${chatMode === 'retrieval' ? 'selected' : ''}>${L('查看原文', '原文を検索')}</option></select><button type="button" data-action="new">${L('新对话', '新しい会話')}</button><button class="primary" ${activeRequest?'disabled':''}>${L('发送', '送信')}</button>${activeRequest?`<button type="button" data-action="stop">${L('停止回答','回答を停止')}</button>`:''}</div></form><details><summary>${L('我的历史记录', '自分の履歴')}</summary><form id="history-search"><label>${L('搜索我的问题','自分の質問を検索')}<input name="q" maxlength="200" value="${esc(historyQuery)}"></label><button>${L('搜索历史','履歴を検索')}</button></form>${historyMore?`<button data-action="older">${L('加载更早记录','以前の履歴を表示')}</button>`:''}<button data-action="history">${L('加载历史', '履歴を表示')}</button>${current.agent ? ` <button data-action="tool-history">${L('加载工具查询记录', 'ツール照会の履歴を表示')}</button>` : ''} <button data-action="clear">${L('删除我的历史', '自分の履歴を削除')}</button></details>${tools.length ? `<details><summary>${L('业务查询（只读）', '業務照会（読取り専用）')}</summary><p>${L('这里的查询结果来自业务系统，直接显示给你，不经过回答模型。', 'ここでの照会結果は業務システムから取得して直接表示し、回答モデルを経由しません。')}</p><form id="tool"><label>${L('工具', 'ツール')}<select name="name" id="tool-name">${tools.map((t) => option(t.name, t.label || t.name, false)).join('')}</select></label><div id="tool-fields">${toolFields(tools[0])}</div><button>${L('查询', '照会')}</button></form><pre id="tool-result"></pre></details>` : ''}`;
}
function toolFields(tool) {
  return Object.entries(tool.inputSchema.properties)
    .map(([name, p]) =>
      input(
        name,
        p.description || name,
        '',
        p.type === 'boolean'
          ? 'checkbox'
          : ['integer', 'number'].includes(p.type)
            ? 'number'
            : 'text',
        (tool.inputSchema.required || []).includes(name) && p.type !== 'boolean' ? 'required' : '',
      ),
    )
    .join('');
}
function operations(ws) {
  if (ws?.role !== 'owner')
    return `<h1>${L('需要企业管理员权限', '企業管理者権限が必要です')}</h1>`;
  if (!settings || !connection || !traces) return L('正在加载…', '読み込み中…');
  return `<h1>${pageName('operations', lang)}</h1><p class="muted">${L('管理请求额度、历史保留和经过核对的业务工具。', 'リクエスト上限、履歴の保存、確認済み業務ツールを管理します。')}</p>` + operationsExtra(budgetData,backupData,L,diagnostics) + `<section class="panel"><h2>${L('用量与保密', '使用量と機密管理')}</h2><p class="metric">${traces.used} / ${settings.dailyRequests}</p><p>${L('今日请求（包含失败与验收）；非金额或 token 预算。', '本日のリクエスト（失敗・検証を含む）。金額やトークンの予算ではありません。')}</p><form id="governance"><div class="grid">${input('dailyRequests', L('每日请求上限', '1日のリクエスト上限'), settings.dailyRequests, 'number', 'min="1" max="100000" required')}${input('concurrentRequests', L('最大并发', '同時実行数'), settings.concurrentRequests, 'number', 'min="1" max="32" required')}${input('modelRequestsPerMinute',L('每分钟回答模型调用上限','1分間の回答モデル呼出し上限'),settings.modelRequestsPerMinute,'number','min="1" max="10000" required')}${input('embeddingRequestsPerMinute',L('每分钟嵌入查询上限','1分間の埋め込み検索上限'),settings.embeddingRequestsPerMinute,'number','min="1" max="10000" required')}${input('retentionDays', L('历史与追踪保留天数（0 为不自动删除）', '履歴・トレース保存日数（0は自動削除なし）'), settings.retentionDays, 'number', 'min="0" max="3650" required')}</div><label class="check"><input name="storeHistory" type="checkbox" ${settings.storeHistory ? 'checked' : ''}>${L('保存新的问答历史', '新しい会話履歴を保存')}</label><p class="muted">${L('缩短保留期会删除过期问答与追踪。不会删除资料、发布版本或备份；不代表磁盘安全擦除。', '保存期間を短縮すると古い会話とトレースを削除します。資料・公開バージョン・バックアップの削除やディスクの安全消去ではありません。')}</p><button class="primary">${L('保存策略', 'ポリシーを保存')}</button></form></section><section class="panel"><h2>${L('只读 MCP 连接', '読取り専用 MCP 接続')}</h2><p class="muted">${L('一家企业可以配置多个 MCP 连接，在专门的页面管理地址、密钥和工具授权。', '企業ごとに複数の MCP 接続を設定できます。URL、キー、ツールの許可は専用の画面で管理します。')}</p>${connection.length ? `<ul>${connection.map((c) => `<li>${esc(c.name)} · ${esc(c.key)} · ${c.enabled ? L('已启用', '有効') : L('未启用', '無効')} · ${L('已授权工具', '許可済みツール')} ${c.grants.length}</li>`).join('')}</ul>` : `<p>${L('还没有连接。', '接続はまだありません。')}</p>`}<p><a href="/plugins/mcp/index.html">${L('管理 MCP 连接', 'MCP 接続を管理')}</a></p></section><section class="panel"><h2>${L('请求追踪', 'リクエストトレース')}</h2><p>${L('今日失败', '本日の失敗')}: ${traces.failures} · ${L('不记录问题、答案、参数或密钥正文。', '質問・回答・引数・キーの本文は記録しません。')}</p><button data-action="refresh">${L('刷新', '更新')}</button><div class="scroll"><table><thead><tr><th>ID</th><th>${L('类型', '種類')}</th><th>${L('状态', '状態')}</th><th>ms</th><th>${L('时间', '日時')}</th></tr></thead><tbody>${traces.recent.map((r) => `<tr><td title="${esc(r.id)}">${esc(r.id.slice(0, 8))}</td><td>${esc(r.kind)}</td><td>${r.status}</td><td>${r.elapsed}</td><td style="white-space:nowrap">${esc(new Date(r.created).toLocaleString(lang, { hour12: false }))}</td></tr>`).join('')}</tbody></table></div></section>`;
}
async function load() {
  abandonRequest();questionDraft='';chatError='';
  historyQuery='';historyBefore='';historyMore=false;
  const ticket = ++epoch;
  items = [];
  parentId = '';
  current = null;
  settings = null;
  connection = null;
  traces = null;
  tools = [];
  if (admin) {
    if (me.workspaces.find((w) => w.id === tenant)?.role === 'owner') {
      const result = await Promise.all([
        api(base() + '/governance'),
        api(base() + '/mcp/connections'),
        api(base() + '/traces'),
        api(base() + '/budget'),
        api(base() + '/backup-status'),
        api(base() + '/diagnostics'),
      ]);
      if (ticket !== epoch) return;
      [settings, connection, traces,budgetData,backupData,diagnostics] = result;
    }
  } else {
    // Pages of the plugins this company uses that are meant for this person's role.
    const result = await Promise.all([api(base() + '/portal'), api(base() + '/mcp/tools')]);
    if (ticket !== epoch) return;
    [assistants, tools] = result;
    current = assistants[0];
    chatMode = current?.agent ? 'agent' : 'model';
  }
  render();
}
async function boot() {
  try {
    const who = await api('/me');
    // Maintenance staff have no employee portal: send them to the pages they can use.
    me = { ...who, workspaces: who.workspaces.filter((w) => w.role !== 'implementer') };
    if (!me.workspaces.length && who.workspaces.length) {
      location.replace('/maintenance');
      return;
    }
    tenant = (me.workspaces.find((w) => w.id === localStorage.getItem('zz_workspace')) || me.workspaces[0])?.id;
    if (tenant) await load();
    else render();
  } catch (e) {
    render();
  }
}
root.addEventListener('change', async (e) => {
  try {
    if (e.target.id === 'language') {
      rememberDraft();abandonRequest();
      epoch++;
      lang = e.target.value;
      (localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));
      render();
    }
    if (e.target.id === 'workspace') {
      tenant = e.target.value; localStorage.setItem('zz_workspace', tenant);
      await load();
    }
    if (e.target.id === 'tool-name')
      document.querySelector('#tool-fields').innerHTML = toolFields(
        tools.find((t) => t.name === e.target.value),
      );
  } catch (e) {
    notice(e.message);
  }
});
root.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  const ticket = epoch;
  if (!b) return;
  try {
    if (b.dataset.assistant) {
      abandonRequest();questionDraft='';chatError='';
      epoch++;
      current = assistants.find((a) => a.id === b.dataset.assistant);
      chatMode = current?.agent ? 'agent' : 'model';
      items = [];
      parentId = '';
      render();
    }
    if (b.dataset.question && !activeRequest) document.querySelector('[name=question]').value = b.dataset.question;
    if ('feedback' in b.dataset) {
      b.disabled=true;
      try{const r=await api(endpoint()+'/feedback','POST',{id:b.dataset.chat,value:b.dataset.feedback});
        if(ticket===epoch){rememberDraft();const c=items.find(c=>c.id===b.dataset.chat);if(c)c.feedback=r.value;render();}}finally{b.disabled=false;}
      return;
    }
    if (b.dataset.resume) {
      const index = items.findIndex((c) => c.pause?.id === b.dataset.resume);
      if (index < 0 || activeRequest) return;
      const [c] = items.splice(index, 1);
      await askQuestion({ question: c.question, mode: 'agent', resume: c.pause.id }, '');
      return;
    }
    if (b.dataset.stop) {
      await api(endpoint() + '/agent', 'POST', { stop: b.dataset.stop });
      const c = items.find((x) => x.pause?.id === b.dataset.stop);
      if (c && ticket === epoch) { c.paused = false; c.pause = null; c.answer = L('已停止，没有继续。', '停止しました。続行していません。'); rememberDraft(); render(); }
      return;
    }
    if (b.dataset.retry) {
      const c=items.find(c=>c.id===b.dataset.retry);if(c)await askQuestion({question:c.question,mode:c.mode||chatMode},c.requestParent||'');return;
    }
    if(b.dataset.alert){await api(base()+'/budget','POST',{id:b.dataset.alert});await load();return;}
    switch (b.dataset.action) {
      case 'stop':
        activeRequest?.controller.abort();break;
      case 'logout':
        abandonRequest();questionDraft='';chatError='';
        epoch++;
        await api('/logout', 'POST', {});
        me = null;
        items = [];
        render();
        break;
      case 'new':
        abandonRequest();questionDraft='';chatError='';
        epoch++;
        items = [];
        parentId = '';
        render();
        break;
      case 'history': {
        historyQuery='';await loadHistory();
        break;
      }
      case 'older':await loadHistory(true);break;
      case 'tool-history': {
        if(activeRequest)return;rememberDraft();
        const runs = await api(endpoint() + '/agent/runs');
        if (ticket !== epoch) return;
        historyMore=false;historyBefore='';parentId='';
        items = runs.reverse().map((r) => ({ ...r, mode: 'agent', sources: [], ...(r.hidden ? { answer: L('此回答使用的资料或工具已不可用或权限已变更，内容已隐藏。', 'この回答で使用した資料またはツールが利用できなくなったか、権限が変更されたため、内容を表示できません。') } : {}) }));
        render();
        break;
      }
      case 'clear':
        if(activeRequest)return;rememberDraft();
        await api(endpoint() + '/chats', 'DELETE', {});
        if (ticket !== epoch) return;
        items = [];
        parentId = '';
        render();
        break;
      case 'refresh':
        await load();
        break;
    }
  } catch (e) {
    notice(e.message);
  }
});
root.addEventListener('submit', async (e) => {
  e.preventDefault();
  if(!beginForm(e.target))return;
  const form = e.target,
    data = Object.fromEntries(new FormData(form)),
    buttons = [...form.querySelectorAll('button')],
    ticket = epoch;
  buttons.forEach((b) => (b.disabled = true));
  try {
    switch (form.id) {
      case 'login':
        await api('/login', 'POST', data);
        await boot();
        break;
      case 'ask':
        await askQuestion(data);break;
      case 'history-search':historyQuery=data.q;await loadHistory();break;
      case 'budget':
        await api(base()+'/budget','PUT',{revision:budgetData.settings.revision,enabled:!!data.enabled,...Object.fromEntries(['dailyTokens','reserveTokens','dailyMicros','microsPerThousand'].map(k=>[k,Number(data[k])]))});
        await load();break;
      case 'governance':
        settings = await api(base() + '/governance', 'PUT', {
          revision: settings.revision,
          dailyRequests: Number(data.dailyRequests),
          concurrentRequests: Number(data.concurrentRequests),
          modelRequestsPerMinute:Number(data.modelRequestsPerMinute),
          embeddingRequestsPerMinute:Number(data.embeddingRequestsPerMinute),
          retentionDays: Number(data.retentionDays),
          storeHistory: !!data.storeHistory,
        });
        await load();
        notice(L('策略已保存', 'ポリシーを保存しました'));
        break;
      case 'tool': {
        const tool = tools.find((t) => t.name === data.name),
          args = {};
        for (const [key, p] of Object.entries(tool.inputSchema.properties)) {
          const value = data[key];
          if (p.type === 'boolean') args[key] = !!value;
          else if (value !== undefined && value !== '')
            args[key] = p.type === 'string' ? value : Number(value);
        }
        const result = await api(base() + '/mcp/call', 'POST', {
          name: tool.name,
          arguments: args,
        });
        if (ticket === epoch) document.querySelector('#tool-result').textContent = result.text;
        break;
      }
    }
  } catch (e) {
    formError(form,e);
    notice(e.message);
  } finally {
    endForm(form);
    buttons.forEach((b) => (b.disabled = false));
  }
});
boot();
