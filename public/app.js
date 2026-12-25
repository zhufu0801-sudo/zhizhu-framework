import { $, esc, button, field, sceneLabel, time } from './ui/primitives.js';
import './ui/bell.js';
import './ui/company-language.js';
import { startMenu, stopMenu, menuAt } from './ui/menu.js';
import { pageById, pageName, workPages, may } from './ui/pages.js';
import { homeHtml } from './features/home/views.js';
import {beginForm,endForm,formError} from './ui/forms.js';
import {followCitation} from './ui/answer.js';
document.addEventListener('click',followCitation);
import { createIdentityViews } from './features/identity/views.js';
import { importForm, importPreview, readinessPanel } from './features/onboarding/views.js';
let pendingRequirements = null;
import { wizardForm, wizardPackage } from './features/onboarding/wizard.js';
let wizardDraft = null;
// Pages of the plugins this company has switched on that this person may open (进销存, 记账…).
let pluginPages = [];
import {
  importList,
  importPreview as importJobPreview,
  updateImportTarget,
} from './features/knowledge/import-views.js';
let importPreviewDocs = [];
import { embeddingPanel, indexPanel } from './features/models/embedding-view.js';
import { preparationPanel, chunkPreview } from './features/knowledge/preparation-view.js';
import { createAssistantViews } from './features/assistants/views.js';
import { createKnowledgeViews } from './features/knowledge/views.js';
import { createConversationViews } from './features/conversations/views.js';
import { createModelViews, MODEL_PRESETS, EMBEDDING_PRESETS } from './features/models/views.js';
import { createEvaluationViews } from './features/evaluation/views.js';
import {
  templateForm,
  templateDescription,
  brandPanel,
  readBrand,
  updatePreview,
  uploadLogo,
  removeLogo,
  setPreviewLanguage,
  setPreviewDevice,
  preservePreview,
  restorePreview,
} from './brand-ui.js';
import {t as tr, html, getLocale, setLocale, languageSwitch, translateMessage} from './i18n.js';
import {confirmBox} from './ui/dialog.js';
import {auditWords} from './audit-words.js';
import {waitingPage, forgetPage} from './ui/sign-in-first.js';
// Marks people put on answers (modules/conversations/feedback.mjs); 需要修改 is the old single value.
// A marked answer turned into an acceptance test: the knowledge test set for a knowledge answer, the tool-use
// set for an answer that looked data up. The question is taken as asked; only the expected words are typed.
const feedbackTestForm = (f) =>
  `<details class="feedback-test"><summary>${tr('加入验收题')}</summary><form data-form="feedbackTest" class="inline-form">
    <input type="hidden" name="assistant" value="${esc(f.assistant)}"><input type="hidden" name="kind" value="${esc(f.kind)}"><input type="hidden" name="question" value="${esc(f.question)}">
    <label>${tr('正确答案里必须有的词')}<input name="expected" required maxlength="1000" placeholder="${tr('例如 6500；几个都可以时用 | 分开')}"></label>
    <button class="primary" type="submit">${tr('加入验收题')}</button>
    <p class="muted small">${f.kind === 'agent' ? tr('加入“工具调用验收”。') : tr('加入“回归测试”。')}${tr('加入后要重新验收，通过后才能发布。')}</p>
  </form></details>`;
const FEEDBACK_NAME = { 正确: { 'zh-CN': '正确', ja: '正しい', en: 'Right' }, 有误: { 'zh-CN': '有误', ja: '誤り', en: 'Wrong' }, 不全: { 'zh-CN': '不全', ja: '不足', en: 'Incomplete' }, 过期: { 'zh-CN': '过期', ja: '古い', en: 'Outdated' }, 无关: { 'zh-CN': '无关', ja: '無関係', en: 'Off topic' } };

let templateCatalog = [];
let me,
  tenant,
  assistants = [],
  current = null,
  page = 'home',
  home = { day: null, trouble: 0 },
  tab = 'config',
  authTab = 'login',
  chatMode = 'retrieval',
  chatDraft = true,
  chatItems = [],
  selectedDoc = null,
  modelConfig = {},
  setup = null,
  docQuery = '',
  docScope = 'all',
  evalResults = [];
const roles = { owner: '企业管理员', editor: '资料编辑者', member: '普通成员', implementer: '实施维护' };
const workspace = () => me?.workspaces.find((x) => x.id === tenant),
  canEdit = () => workspace()?.role !== 'member',
  isOwner = () => workspace()?.role === 'owner';
const translateToast = tr;
function toast(t) {
  $('#toast').textContent = translateToast(t);
  $('#toast').style.display = 'block';
  clearTimeout(window.tt);
  window.tt = setTimeout(() => ($('#toast').style.display = 'none'), 4500);
}
async function api(route, method = 'GET', body) {
  const r = await fetch('/api' + route, {
    method,
    headers: {
      'Accept-Language': getLocale(),
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const b = await r.json();
  if (!r.ok) {
    if (r.status === 401 && me) {
      me = null;
      renderAuth();
    }
    throw Error((b.error || tr('请求失败'))+(b.traceId?' ['+b.traceId+']':''));
  }
  return b;
}
const base = () => '/workspaces/' + tenant,
  ap = () => base() + '/assistants/' + current.id;

// D2: documents replaced by newer ones are no longer in the working list (they are not used); they are kept on file
// and listed here, each with the document that replaced it and a way to use it again.
async function renderReplaced() {
  const box = $('#replaced-docs');
  if (!box) return;
  const all = await api(ap() + '/docs').catch(() => []);
  const replaced = all.filter((d) => d.replacedBy);
  if ($('#replaced-docs') !== box) return;
  box.innerHTML = replaced.length ? `<h3 class="subheading">${L('已被取代的资料（留档，不再用于回答）', '置き換え済みの資料（保管・回答には使わない）', 'Replaced documents (kept on file, not used in answers)')}</h3>${replaced.map((d) => `<div class="doc-row"><span class="doc-icon">▤</span><div><div class="doc-title">${esc(d.name)}</div><span class="muted">${esc(L('被「' + d.replacedBy.name + '」取代 · ', '「' + d.replacedBy.name + '」に置き換え · ', 'Replaced by “' + d.replacedBy.name + '” · '))}${esc(new Date(d.replacedBy.at).toLocaleDateString('sv-SE'))}</span></div><div class="inline">${button(L('恢复使用', '使用を再開', 'Use again'), 'restoreDoc', 'text-btn', `data-id="${esc(d.id)}"`)}</div></div>`).join('')}` : '';
}
function modal(title, html) {
  $('#modal-content').innerHTML =
    `<div class="modal-title"><h2>${title}</h2>${button('×', 'close', 'close-modal', tr('aria-label="关闭"'))}</div>${html}`;
  $('#modal').showModal();
}
// Companies where this person is maintenance staff have their own pages; the workbench lists the others.
async function loadMe() {
  const who = await api('/me');
  // A visitor of the demo company belongs on the ask page; /?login shows the sign-in form.
  if (who.user.guest) {
    if (!new URLSearchParams(location.search).has('login')) { location.replace('/ask'); await new Promise(() => {}); }
    throw Error('');
  }
  sessionStorage.removeItem('zz_guest');
  // Sent here to sign in: on to the page that was wanted.
  const next = waitingPage();
  forgetPage();
  if (next && next !== location.pathname + location.search + location.hash) { location.replace(next); await new Promise(() => {}); }
  me = { ...who, maintenance: who.workspaces.some((w) => w.role === 'implementer'), workspaces: who.workspaces.filter((w) => w.role !== 'implementer') };
}
async function boot() {
  try {
    await loadMe();
    if (!me.workspaces.length && me.maintenance) {
      location.replace('/maintenance');
      return;
    }
    tenant = me.workspaces.some((w) => w.id === localStorage.getItem('zz_workspace'))
      ? localStorage.getItem('zz_workspace')
      : me.workspaces[0]?.id;
    if (!tenant) {
      modal(
        tr('加入企业'),
        html`<form data-form="join">
          ${field(tr('邀请码'), 'invite', '', 'text', 'required')}<button class="primary">
            加入企业
          </button>
        </form>`,
      );
      return;
    }
    await loadAssistants();
    await route(wantedPage(), true);
  } catch (e) {
    // The visit ended while a page was open: start it again instead of asking for a password.
    if (sessionStorage.getItem('zz_guest') && !new URLSearchParams(location.search).has('login')) { location.replace('/guest'); return; }
    renderAuth();
  }
}
// The page the address asks for: / is the start page, /?page=model a page of the workbench (the menu, 管理 and the
// notices link to them). One this person may not see, or an unknown one, is the start page.
function wantedPage() {
  const wanted = new URLSearchParams(location.search).get('page') || 'home', known = pageById(wanted);
  // An older notice says ?page=docs: documents are inside an assistant.
  if (wanted === 'docs') return 'assistants';
  return known && known.href.startsWith('/?') && (may(workspace()?.role, known.role) || wanted === 'assistants') ? wanted : 'home';
}
window.addEventListener('popstate', () => { if (me?.workspaces?.length) route(wantedPage(), true).catch(() => {}); });
async function loadAssistants() {
  [assistants, pluginPages] = await Promise.all([api(base() + '/assistants'), api(base() + '/plugins/pages').catch(() => [])]);
  // Settings-style pages (MCP connections, demo data) stay under 插件; daily-use pages go first.
  const order = ['dashboard', 'inventory', 'finance', 'tables'];
  pluginPages = (Array.isArray(pluginPages) ? pluginPages : [])
    .filter((p) => !['mcp', 'demo-factory'].includes(p.plugin))
    .sort((a, b) => (order.indexOf(a.plugin) + 1 || 99) - (order.indexOf(b.plugin) + 1 || 99));
  // What the getting-started guide needs; only an administrator can read these.
  setup = null;
  if (isOwner()) {
    const [model, members] = await Promise.all([
      api(base() + '/model').catch(() => null),
      api(base() + '/members').catch(() => null),
    ]);
    setup = { model, members: Array.isArray(members) ? members.length : null };
  }
}
async function loadCurrent() {
  current = await api(base() + '/assistants/' + current.id);
}

const L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?(en??translateMessage(zh,'en')):zh;
// Pages of this app visited before the current one, for the back button.
let shownPage = null,
  pageTrail = [],
  goingBack = false;
sessionStorage.setItem('zz_home', '/');
// What the start page shows: the reader's day, and for administrators how many settings need a look.
async function loadHome() {
  const [day, start] = await Promise.all([
    api(base() + '/my-day').catch(() => null),
    isOwner() ? api(base() + '/start').catch(() => null) : null,
  ]);
  home = { day, trouble: (start?.issues || []).filter((x) => ['bad', 'warn'].includes(x.level)).length };
}
const homePage = () => homeHtml({ lang: getLocale(), ...home, work: workPages(pluginPages, workspace()?.role), assistants, editor: canEdit(), guide: assistants.length ? '' : setupGuide() });
function render(content) {
  document.documentElement.lang = getLocale();
  if (shownPage !== null && page !== shownPage && !goingBack) {
    pageTrail.push({ page: shownPage, current });
    if (pageTrail.length > 30) pageTrail.shift();
  }
  goingBack = false;
  shownPage = page;
  document.title = page === 'home' ? tr('知筑 · 企业 AI 工作台') : ((page === 'detail' && current?.config?.name) || pageName(page, getLocale()) || tr('助手')) + ' · 知筑';
  // The menu and the line on top are shared by all pages (ui/menu.js); this only says where we are.
  menuAt(page, page === 'detail' ? current?.config?.name || '' : '');
  startMenu();
  $('#app').innerHTML = html`<div class="shell">
    <main class="main">
      <div class="content">
        ${content ??
        (page === 'home'
          ? homePage()
          : page === 'assistants'
          ? assistantList()
          : page === 'detail'
            ? detailPage()
            : tr('<div class="empty">正在加载…</div>'))}
        ${page === 'home' ? `<p class="home-foot">${button(tr('加入其他企业'), 'joinModal', 'text-btn')}</p>` : html`<div class="footer-note">
          无遥测、无外部字体。管理员配置的模型、工具、SSO、邮件与告警请求会发往对应的服务。<br />内网部署模型是否调用外部服务，仍需由公司模型服务管理员确认。
        </div>`}
      </div>
    </main>
  </div>`;
}

function docModal(d) {
  selectedDoc = d || null;
  modal(
    d?.id ? tr('编辑资料') : tr('新增资料'),
    html`<form data-form="doc">
      ${field(tr('有效期至（留空不过期）'), 'expires', d?.expires || '', 'date')}
      ${field(tr('资料名称'), 'name', d?.name || '', 'text', 'required maxlength="100"')}
      <div class="field-grid">
        ${field(
          tr('分类'),
          'category',
          d?.category || '未分类',
          'text',
          'required maxlength="80"',
        )}<label
          >可见范围<select name="access">
            <option value="all">全体成员</option>
            <option value="admin" ${d?.access === 'admin' ? 'selected' : ''}>
              管理员 / 编辑者
            </option>
          </select></label
        >
      </div>
      <label
        >资料正文<textarea name="text" rows="12" required maxlength="600000">
${esc(d?.text || '')}</textarea
        >
      </label>
      <div class="dialog-actions">
        ${button(tr('取消'), 'close')}<button class="primary">保存资料</button>
      </div>
    </form>`,
  );
}

async function refreshImports() {
  const aid = current?.id;
  if (page !== 'detail' || tab !== 'docs') return;
  const endpoint = ap();
  const [jobs, index, preparation] = await Promise.all([api(endpoint + '/imports'), api(endpoint + '/index'), api(endpoint + '/preparation')]);
  if (current?.id === aid && page === 'detail' && tab === 'docs' && $('#import-jobs'))
    $('#import-jobs').innerHTML = indexPanel(index) + preparationPanel(preparation, tenant, aid) + importList(jobs);
}
async function extra() {
  if (page === 'detail' && tab === 'docs') await refreshImports();
  if (page === 'detail' && tab === 'docs') await renderReplaced();
  if (page === 'detail' && tab === 'readiness') {
    const data = await api(ap() + '/readiness');
    if (page === 'detail' && tab === 'readiness')
      $('#readiness-body').innerHTML = readinessPanel(data);
  }
  if (page === 'detail' && tab === 'brand') updatePreview(current.config);
  if (page === 'detail' && tab === 'tests') await renderTests();
  if (page === 'detail' && tab === 'release') {
    await renderReleases();
    await renderGate();
  }
  if (page === 'detail' && tab === 'acceptance') await renderAcceptance();
}
// asked: the address already says so (opened by link, or by the browser's back button).
async function route(p, asked = false) {
  page = p;
  const at = p === 'home' ? '/' : '/?page=' + p;
  if (!asked && location.pathname + location.search !== at) history.pushState(null, '', at);
  if (p === 'home') {
    render();
    await loadHome();
    if (page === 'home') render();
    return;
  }
  if (p === 'assistants') {
    await loadAssistants();
    render();
    return;
  }
  render();
  if (p === 'model') {
    modelConfig = await api(base() + '/model');
    render(modelPanel() + embeddingPanel(await api(base() + '/embedding')));
  } else if (p === 'members') {
    const rows = await api(base() + '/members');
    render(
      html`<div class="heading">
          <div>
            <h1>企业成员</h1>
            <p>身份和访问范围由知筑服务器校验。</p>
          </div>
          ${button(tr('创建邀请码'), 'inviteModal', 'primary')}
        </div>
        <section class="panel table-wrap">
          <table>
            <thead>
              <tr>
                <th>成员</th>
                <th>邮箱</th>
                <th>角色</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .map(
                  (u) =>
                    `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${tr(roles[u.role])}</td><td>${u.role === 'owner' ? '' : ['member', 'editor', 'implementer'].filter((r) => r !== u.role).map((r) => button(tr('切换为') + tr(r === 'editor' ? '编辑者' : roles[r]), 'memberRole', 'text-btn', `data-id="${u.id}" data-role="${r}"`)).join('') + button(tr('移除'), 'removeMember', 'text-btn', `data-id="${u.id}"`)}${button(u.role==='owner'?L('撤销管理员','管理権限を解除','Remove administrator'):L('设为管理员','管理者にする','Make administrator'),'ownerRole','text-btn',`data-id="${u.id}" data-role="${u.role==='owner'?'editor':'owner'}"`)}</td></tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </section>`,
    );
  } else if (p === 'audit') {
    const rows = await api(base() + '/audit');
    render(
      html`<div class="heading">
          <div>
            <h1>操作记录</h1>
            <p>最近 200 条管理操作。<a href="/ledger">校验账本</a></p>
          </div>
        </div>
        <section class="panel">
          ${rows
            .map(
              (r) =>
                `<div class="change-row">${esc(auditWords(r.action, getLocale()))}<div class="muted">${esc(r.name)} · ${time(r.created)}${r.seq ? ' · #' + r.seq : ''}</div></div>`,
            )
            .join('')}
        </section>`,
    );
  } else if (p === 'stats') {
    const s = await api(base() + '/stats');
    render(
      html`<div class="heading">
          <div>
            <h1>使用与反馈</h1>
            <p>真实记录，不填充示例统计。金额需结合供应商计费核算。</p>
          </div>
        </div>
        <div class="stat-strip">
          <div class="stat"><b>${s.chats.n}</b><span>累计问答（含测试）</span></div>
          <div class="stat"><b>${s.chats.tokens}</b><span>服务返回的 token 总数</span></div>
          <div class="stat"><b>${Math.round(s.chats.latency)} ms</b><span>平均响应时间</span></div>
        </div>
        <section class="panel">
          <h2>用户反馈</h2>
          <p class="muted">被标成“有误”“不全”“过期”的问题，可以写上正确答案里必须有的词，加入这个助手的验收题：以后每次发布前都会考它，同样的错不会悄悄再出现。</p>
          ${s.feedback
            .map(
              (f) =>
                `<div class="change-row">${esc(f.question)}<div class="muted">${esc(f.name)} · ${esc(FEEDBACK_NAME[f.feedback]?.[getLocale()] || tr(f.feedback))} · ${time(f.created)}${f.tested ? ' · ' + tr('已是验收题') : ''}</div>${!f.tested && ['有误', '不全', '过期', '需要修改'].includes(f.feedback) ? feedbackTestForm(f) : ''}</div>`,
            )
            .join('') || tr('<div class="empty">尚无反馈</div>')}
        </section>`,
    );
  } else if (p === 'backup')
    render(
      html`<div class="heading">
          <div>
            <h1>备份与恢复</h1>
            <p>将企业内容带走，或从备份创建新的助手草稿。</p>
          </div>
        </div>
        <section class="panel">
          <h2>企业内容备份</h2>
          <p>包含助手配置、当前资料和测试集。不会导出密码、模型密钥、成员、会话、历史版本。</p>
          ${button(tr('下载内容备份'), 'backup', 'primary')}
          <h3 class="subheading">恢复内容</h3>
          <p class="muted">恢复时新建助手，不覆盖现有内容；需要重新检查资料并发布。</p>
          <label class="file-label"
            >选择备份 JSON<input id="restore-file" type="file" accept=".json"
          /></label>
          <div class="note">${tr('完整灾难恢复：停止本地服务后备份整个 data 目录，包括数据库和 master.key；密钥与数据库须一起保管。')}</div>
        </section>`,
    );
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-action]');
  if (!b) return;
  e.preventDefault();
  if (b.disabled) return;
  const action = b.dataset.action;
  try {
    if (action === 'close') return $('#modal').close();
    if (action === 'loginTab' || action === 'registerTab') {
      authTab = action === 'loginTab' ? 'login' : 'register';
      renderAuth();
      return;
    }
    if (action === 'nav') return await route(b.dataset.page);
    if (action === 'goHome') {
      pageTrail = [];
      return await route('home');
    }
    if (action === 'goBack') {
      const previous = pageTrail.pop();
      goingBack = true;
      if (!previous) return await route('home');
      if (previous.page === 'detail' && previous.current) {
        current = previous.current;
        page = 'detail';
        render();
        return;
      }
      return await route(previous.page === 'detail' ? 'assistants' : previous.page);
    }
    if (action === 'logout') {
      await api('/logout', 'POST', {});
      me = null;
      stopMenu();
      renderAuth();
      return;
    }
    if (action === 'testEmbedding') {
      const r = await api(base() + '/embedding/test', 'POST', {});
      $('#embedding-result').textContent = tr('嵌入连接成功，维度：') + r.dimensions;
      return;
    }
    if (action === 'rebuildIndex') {
      await api(ap() + '/index', 'POST', {});
      await refreshImports();
      return;
    }
    if (action === 'refreshImports') {
      await refreshImports();
      return;
    }
    if (action === 'previewChunks') {
      const data = await api(ap() + '/preparation/' + b.dataset.id);
      modal(getLocale()==='ja'?'検索チャンク':tr('检索片段'), chunkPreview(data));
      return;
    }
    if (action === 'prepareSummary') {
      await api(ap() + '/preparation/' + b.dataset.id + '/summary', 'POST', {});
      await refreshImports();
      toast(getLocale()==='ja'?'要約 Wiki で生成状態と出典を確認してください':tr('请打开摘要 Wiki 查看生成进度并核对来源'));
      return;
    }
    if (action === 'previewImport') {
      const endpoint=ap();
      const [j, documents] = await Promise.all([api(endpoint + '/imports/' + b.dataset.id),api(endpoint+'/docs')]);
      if(endpoint!==ap())return;
      if (j.state !== 'review') {
        await refreshImports();
        return;
      }
      importPreviewDocs=documents;
      modal(tr('预览并保存'), importJobPreview(j, documents));
      return;
    }
    if (action === 'retryImport' || action === 'cancelImport') {
      await api(
        ap() + '/imports/' + b.dataset.id + '/' + (action === 'retryImport' ? 'retry' : 'cancel'),
        'POST',
        {},
      );
      await refreshImports();
      return;
    }
    if (action === 'importRequirements') {
      pendingRequirements = null;
      modal(tr('导入企业需求'), importForm());
      return;
    }
    if(action==='classifyDoc'){
      const d=current.docs.find(x=>x.id===b.dataset.id);
      const restricted=d.classification!=='restricted';
      const message=getLocale()==='ja'?(restricted?'この資料を機密にし、クラウド送信を禁止しますか？':'機密指定を解除し、アシスタントの送信ポリシーに戻しますか？'):(restricted?'将此资料设为机密并禁止云端发送？':'解除机密标记，恢复按助手发送策略处理？');
      if(!await confirmBox(message))return;
      await api(ap()+'/docs/'+d.id+'/classification','PUT',{version:d.version,level:restricted?'restricted':'internal'});
      await loadCurrent();render();await extra();return;
    }
    if (action === 'requirementsWizard' || action === 'editRequirementsWizard') {
      if (action === 'requirementsWizard') { wizardDraft = null; pendingRequirements = null; }
      modal(L('企业接入向导','企業導入ガイド','Company setup guide'), wizardForm(wizardDraft || {}));
      return;
    }
    if (action === 'confirmRequirements') {
      if (!pendingRequirements) return;
      b.disabled = true;
      const r = await api(base() + '/assistants', 'POST', {
        requirementPackage: pendingRequirements,
      });
      pendingRequirements = null;
      wizardDraft = null;
      $('#modal').close();
      current = { id: r.id };
      await loadCurrent();
      page = 'detail';
      tab = 'readiness';
      evalResults = [];
      render();
      await extra();
      return;
    }
    if (action === 'newAssistant') {
      templateCatalog = await api(base() + '/templates');
      modal(tr('请选择模板'), templateForm(templateCatalog));
      $('#template-description').innerHTML = templateDescription(templateCatalog[0]);
      return;
    }
    if (action === 'removeLogo') {
      removeLogo();
      updatePreview(current.config);
      return;
    }
    if (action === 'openAsk') {
      location.href = '/ask' + (b.dataset.id ? '?a=' + encodeURIComponent(b.dataset.id) : '');
      return;
    }
    if (action === 'openAssistant') {
      evalResults = [];
      current = { id: b.dataset.id };
      await loadCurrent();
      page = 'detail';
      tab = canEdit() ? 'config' : 'chat';
      chatItems = [];
      render();
      return;
    }
    if (action === 'tab') {
      tab = b.dataset.tab;
      await loadCurrent();
      render();
      await extra();
      return;
    }
    if (action === 'newDoc') return docModal();
    if (action === 'editDoc') return docModal(current.docs.find((x) => x.id === b.dataset.id));
    // D2: a newer document replaces this one (old kept on file), or the old one is used again.
    if (action === 'supersedeDoc') return modal(L('被新资料取代', '新しい資料に置き換え', 'Replaced by a newer document'), supersedeForm(b.dataset.id));
    // D8: translations.
    if (action === 'translateDoc') return modal(L('生成译本', '翻訳を作成', 'Translate'), translateForm(b.dataset.id));
    if (action === 'translationOfDoc') return modal(L('标为译本', '翻訳として関連付け', 'Mark as a translation'), translationOfForm(b.dataset.id));
    if (action === 'translationFresh' || action === 'translationUnlink') {
      if (action === 'translationUnlink' && !await confirmBox(L('取消和原文的关联？之后原文改了不会再提醒。', '原文との関連付けを解除しますか？以後、原文が変わっても通知されません。', 'Unlink from the original? You will not be told when it changes.'))) return;
      await api(ap() + '/docs/' + b.dataset.id + '/translation', action === 'translationFresh' ? 'PUT' : 'DELETE', {});
      await loadCurrent(); render(); toast(L('已保存', '保存しました', 'Saved'));
      return;
    }
    if (action === 'restoreDoc') {
      if (!await confirmBox(L('恢复使用这份旧资料？它会重新用于回答。', 'この古い資料を再び使いますか？回答に使われるようになります。', 'Use this old document again? It will be used in answers again.'))) return;
      await api(ap() + '/docs/' + b.dataset.id + '/supersede', 'DELETE', {});
      await loadCurrent(); render(); await extra(); toast(L('已恢复使用', '使用を再開しました', 'In use again'));
      return;
    }
    if (action === 'deleteDoc') {
      if (!await confirmBox(tr('删除后，所有已发布版本也将立即停止检索此资料。确认删除？'))) return;
      await api(ap() + '/docs/' + b.dataset.id, 'DELETE', {});
      await loadCurrent();
      render();
      return;
    }
    if (action === 'searchDocs') {
      docQuery = $('#doc-search').value;
      docScope = $('#doc-scope').value;
      render();
      return;
    }
    if (action === 'archive') {
      if (!await confirmBox(tr('归档后该助手将无法访问。内容仍保留在数据库中。确认归档？'))) return;
      await api(ap(), 'DELETE', {});
      await route('assistants');
      return;
    }
    if (action === 'historyChat') {
      chatItems = (await api(ap() + '/chats')).reverse();
      render();
      return;
    }
    if (action === 'feedback') {
      await api(ap() + '/feedback', 'POST', { id: b.dataset.id, value: b.dataset.value });
      toast(tr('反馈已保存'));
      return;
    }
    // F3: questions written by the business experts in Excel.
    if (action === 'importTests') return modal(L('从 Excel 导入验收题', 'Excel から検証問題を取り込み', 'Import acceptance questions'), testImportForm());
    if (action === 'testTemplate') {
      const head = getLocale() === 'ja' ? ['質問', 'キーワード', '種類'] : getLocale() === 'en' ? ['question', 'expected', 'type'] : ['问题', '必须包含', '类型'];
      const rows = getLocale() === 'ja' ? [['有給休暇は入社何か月後から？', '6か月', '資料'], ['鋼管 Φ25 の在庫は？', '鋼管|在庫', 'データ'], ['来月の株価は？', '', '回答不能']]
        : getLocale() === 'en' ? [['After how many months do new staff get paid leave?', '6 months', 'knowledge'], ['How many Φ25 steel tubes are in stock?', 'steel tube|stock', 'data'], ['Will our share price rise next month?', '', 'no answer']]
        : [['新员工入职多久可以休年假？', '6个月', '资料'], ['钢管 Φ25 还有多少库存？', '钢管|库存', '查数据'], ['下个月公司股价会涨吗？', '', '拒答']];
      const csv = [head, ...rows].map((r) => r.map((c) => (/[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c)).join(',')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
      a.download = 'acceptance-questions.csv'; a.click(); URL.revokeObjectURL(a.href);
      return;
    }
    if (action === 'newTest' || action === 'editTest') return modal(tr('添加测试题'),await testForm(action==='editTest'?b.dataset.id:''));
    if (action === 'deleteTest') {
      await api(ap() + '/tests/' + b.dataset.id, 'DELETE', {});
      await renderTests();
      return;
    }
    if (action === 'evaluate') {
      b.disabled = true;
      await api(ap() + '/evaluate', 'POST', { mode: b.dataset.mode,background:true,requestKey:crypto.randomUUID() });
      evalResults=[];
      await renderTests();
      return;
    }
    if(action==='cancelEvaluation'||action==='resumeEvaluation'){
      if(action==='resumeEvaluation'&&!await confirmBox(getLocale()==='ja'?'未完了の問題を再試行します。再課金される場合があります。続行しますか？':tr('将重试尚未完成的一题，可能再次计费。继续？')))return;
      await api(ap()+'/evaluation-jobs/'+b.dataset.id+'/'+(action==='cancelEvaluation'?'cancel':'resume'),'POST',{});
      await renderJobs();return;
    }
    if(action==='refreshEvaluations'){await renderTests($('#quality-target')?.value||'draft');return;}
    if (action === 'evaluateRelease') {
      b.disabled = true;
      const gate = await api(ap() + '/acceptance?target=' + encodeURIComponent(b.dataset.id));
      await api(ap() + '/evaluate', 'POST', {
        target: b.dataset.id,
        mode: gate.requiredMode,
        background:true,requestKey:crypto.randomUUID(),
      });
      await renderReleases();
      toast(getLocale()==='ja'?'検証タスクを作成しました。回帰テストで進捗を確認できます。':tr('验收任务已创建，可在回归测试页查看进度。'));
      return;
    }
    // E6 灰度发布.
    if (action === 'startCanary') return modal(L('灰度发布', '段階公開', 'Trial release'), await canaryForm());
    if (action === 'promoteCanary' || action === 'endCanary') {
      const promote = action === 'promoteCanary';
      if (!await confirmBox(promote ? L('让所有人都用新版本？', '全員に新しい版を公開しますか？', 'Give the new version to everyone?') : L('结束灰度？试用的人回到上一个版本。', '段階公開を終了しますか？試用の人は前の版に戻ります。', 'End the trial? The trial group goes back to the previous version.'))) return;
      await api(ap() + '/canary' + (promote ? '/promote' : ''), promote ? 'POST' : 'DELETE', {});
      await loadCurrent(); render(); await extra(); toast(promote ? L('已全员使用', '全員に公開しました', 'Now everyone’s version') : L('已结束灰度', '段階公開を終了しました', 'Trial ended'));
      return;
    }
    if (action === 'rollback') {
      if (!await confirmBox(html`将已发布内容回滚到 v${b.dataset.version}，草稿保持不变。继续？`)) return;
      await api(ap() + '/releases', 'POST', { id: b.dataset.id });
      await loadCurrent();
      render();
      await extra();
      toast(tr('已生成回滚发布版本'));
      return;
    }
    if (action === 'inviteModal')
      return modal(
        tr('邀请成员'),
        html`<form data-form="invite">
          <label
            >角色<select name="role">
              <option value="member">普通成员：使用已发布助手</option>
              <option value="editor">编辑者：维护资料、助手和发布</option>
              <option value="implementer">实施维护：安装配置插件和排障，不能查看资料与对话</option>
            </select></label
          ><button class="primary">生成一次性邀请码</button>
        </form>`,
      );
    if (action === 'joinModal')
      return modal(
        tr('加入其他企业'),
        html`<form data-form="join">
          ${field(tr('邀请码'), 'invite', '', 'text', 'required')}<button class="primary">
            加入
          </button>
        </form>`,
      );
    if (action === 'memberRole') {
      await api(base() + '/members/' + b.dataset.id, 'PUT', { role: b.dataset.role });
      await route('members');
      return;
    }
    if(action==='ownerRole'){
      const L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?(en??translateMessage(zh,'en')):zh;
      modal(L('确认管理员交接','管理権限の変更'),`<form data-form="ownerRole"><input type="hidden" name="id" value="${esc(b.dataset.id)}"><input type="hidden" name="role" value="${esc(b.dataset.role)}"><p>${L('增加管理员后可交接原管理员权限。企业必须至少保留一位管理员。','管理者を追加してから元の管理者の権限を解除できます。管理者は最低1名必要です。')}</p><p>${b.dataset.role==='owner'?L('将此成员设为管理员','このメンバーを管理者にします'):L('将此管理员改为资料编辑者','この管理者を編集者に変更します')}</p>${field(L('你的当前密码','あなたの現在のパスワード'),'currentPassword','','password','required maxlength="128" autocomplete="current-password"')}<button class="primary">${L('确认变更','変更を確定')}</button></form>`);return;
    }
    if (action === 'removeMember') {
      if (!await confirmBox(tr('确认移除此成员？其对本企业的访问将立即失效。'))) return;
      await api(base() + '/members/' + b.dataset.id, 'DELETE', {});
      await route('members');
      return;
    }
    // One-click presets: fill the form, never the key; nothing is saved until the form is.
    if (action === 'modelPreset' || action === 'embeddingPreset') {
      const model = action === 'modelPreset',
        preset = (model ? MODEL_PRESETS : EMBEDDING_PRESETS).find((x) => x.id === b.dataset.preset),
        form = document.querySelector(model ? 'form[data-form="model"]' : 'form[data-form="embedding"]');
      if (!preset || !form) return;
      for (const [key, value] of Object.entries(preset.values)) if (form.elements[key]) form.elements[key].value = String(value);
      (form.elements[preset.values.model ? 'apiKey' : 'model'] || form.elements.model)?.focus();
      toast(preset.values.mode === 'cloud' ? tr('已填好，填上密钥后保存') : tr('已填好，确认后保存'));
      return;
    }
    if (action === 'pickModel') {
      const form = document.querySelector('form[data-form="model"]');
      if (form?.elements.model) form.elements.model.value = b.dataset.name;
      toast(tr('已填入模型名称，保存后生效'));
      return;
    }
    if (action === 'testModel') {
      b.disabled = true;
      $('#model-result').textContent = tr('正在连接模型服务…');
      const r = await api(base() + '/model/test', 'POST', {});
      $('#model-result').innerHTML = html`<div class="note">
        连接成功。${r.selectedAvailable
          ? tr('已找到所配置的模型。')
          : tr('未找到配置的模型名称，请核对。')}<br />${tr('可用模型（点一下填入）：')}${r.models.map((name) => `<button type="button" class="link" data-action="pickModel" data-name="${esc(name)}">${esc(name)}</button>`).join(' ') ||
        tr('未返回列表')}
      </div>`;
      const names = $('#model-names');
      if (names) for (const name of r.models) if (![...names.options].some((o) => o.value === name)) names.insertAdjacentHTML('beforeend', `<option value="${esc(name)}"></option>`);
      return;
    }
    if(action==='probeModel') {
      b.disabled=true;
      $('#model-result').textContent=tr('正在生成测试回答…');
      const r=await api(base()+'/model/probe','POST',{confirm:true});
      $('#model-result').textContent=tr('生成与引用协议测试通过。')+' tokens: '+r.tokens;
      return;
    }
    if (action === 'backup') {
      const data = await api(base() + '/backup');
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = tr('知筑-企业内容备份.json');
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }
  } catch (err) {
    toast(err.message);
    if (['testModel','probeModel'].includes(action) && $('#model-result')) $('#model-result').textContent = err.message;
  } finally {
    b.disabled = false;
  }
});
// F3: why a row of an imported question file was not taken, as the server words it.
const IMPORT_PROBLEMS = {
  '没有必须包含的关键词': ['キーワードがありません', 'no expected words'], '类型只能是 资料、查数据 或 拒答': ['種類は 資料・データ・回答不能 のいずれかです', 'type must be knowledge, data or no answer'],
  '没有问题': ['質問がありません', 'no question'], '问题太长（最多 2000 字）': ['質問が長すぎます（2000 字まで）', 'question too long (2000 characters at most)'], '关键词太长': ['キーワードが長すぎます', 'expected words too long'],
  '查数据验收题已达上限（50 道）': ['データの検証問題は上限（50 問）です', 'data questions are at the limit (50)'], '资料验收题已达上限（300 道）': ['資料の検証問題は上限（300 問）です', 'knowledge questions are at the limit (300)'],
};
document.addEventListener('submit', async (e) => {
  const f = e.target;
  if (!f.dataset.form) return;
  e.preventDefault();
  if(!beginForm(f))return;
  const b = Object.fromEntries(new FormData(f)),
    submit = f.querySelector('button[type="submit"],button.primary'),
    type = f.dataset.form;
  if (submit) submit.disabled = true;
  try {
    if (type === 'login' || type === 'register') {
      await api('/' + type, 'POST', b);
      // Signing in for another tool (Teable): back to where it asked, only to 知筑's own sign-on address.
      const next = new URLSearchParams(location.search).get('next');
      if (next && /^\/oidc\/authorize\?/.test(next)) { location.href = next; return; }
      await boot();
      return;
    }
    if (type === 'askHome') {
      // Handed over inside this tab, not in the address: a question may hold names.
      sessionStorage.setItem('zz_ask_now', b.question);
      location.assign('/ask');
      return;
    }
    if (type === 'commitImport') {
      const saved = await api(ap() + '/imports/' + b.jobId + '/commit', 'POST', { ...b, prepareSummary: !!b.prepareSummary, targetVersion:b.targetDocId?Number(b.targetVersion):undefined,confirmUpdate:!!b.confirmUpdate,confirmSensitive:!!b.confirmSensitive });
      $('#modal').close();
      await loadCurrent();
      render();
      await extra();
      toast(saved.summaryError ? (getLocale()==='ja'?'原文は保存済み。要約タスクを作成できませんでした。資料整理で確認し再試行してください。':saved.summaryError) : saved.summary ? (getLocale()==='ja'?'原文を保存し、要約タスクを作成しました。要約 Wiki で確認してください。':tr('原文已保存，摘要任务已建立；请打开摘要 Wiki 核对，尚未发布。')) : tr('资料已保存到草稿，发布前需要重新验收'));
      return;
    }
    if (type === 'requirements') {
      const parsed = JSON.parse(b.package);
      const preview = await api(base() + '/requirements', 'POST', parsed);
      pendingRequirements = parsed;
      modal(tr('检查需求'), importPreview(preview));
      return;
    }
    if (type === 'requirementsWizard') {
      wizardDraft = b;
      const parsed = wizardPackage(b);
      const preview = await api(base() + '/requirements', 'POST', parsed);
      pendingRequirements = parsed;
      modal(tr('检查需求'), importPreview(preview) + button(getLocale() === 'ja' ? '入力内容に戻る' : tr('返回修改'), 'editRequirementsWizard'));
      return;
    }
    if (type === 'qualityPolicy') {
      await api(ap()+'/quality','PUT',{revision:Number(b.revision),enabled:!!b.enabled});
      await renderTests();return;
    }
    if(type==='ownerRole'){
      await api(base()+'/members/'+b.id,'PUT',{role:b.role,currentPassword:b.currentPassword});
      f.reset();$('#modal').close();await loadMe();await route(isOwner()?'members':'assistants');return;
    }
    if (type === 'qualityReview') {
      await api(ap()+'/quality?target='+encodeURIComponent(b.target||'draft'),'POST',{seq:Number(b.seq),checks:Array.from({length:Number(b.count)},(_,i)=>({facts:!!b['facts'+i],citations:!!b['citations'+i],scope:!!b['scope'+i]}))});
      await renderTests();return;
    }
    if (type === 'template') {
      const r = await api(base() + '/assistants', 'POST', b);
      $('#modal').close();
      current = { id: r.id };
      await loadCurrent();
      page = 'detail';
      tab = 'brand';
      evalResults = [];
      render();
      await extra();
      return;
    }
    if (type === 'brand') {
      const data = readBrand(f);
      await api(ap(), 'PUT', { ...current.config, ...data, revision: current.revision });
      await loadCurrent();
      render();
      await extra();
      toast(tr('品牌已保存，需要重新验收后发布'));
      return;
    }
    if (type === 'newAssistant') {
      const r = await api(base() + '/assistants', 'POST', {
        ...b,
        tone: '专业、友好',
        welcome: '你好，请问有什么可以帮你？',
        grounded: true,
      });
      $('#modal').close();
      current = { id: r.id };
      await loadCurrent();
      page = 'detail';
      tab = 'config';
      render();
      return;
    }
    if (type === 'config') {
      await api(ap(), 'PUT', {
        ...current.config,
        ...b,
        grounded: b.grounded === 'true',
        revision: current.revision,
      });
      await loadCurrent();
      render();
      toast(tr('配置已保存，发布后用于员工问答'));
      return;
    }
    if (type === 'doc') {
      await api(
        ap() + '/docs' + (selectedDoc?.id ? '/' + selectedDoc.id : ''),
        selectedDoc?.id ? 'PUT' : 'POST',
        { ...b, version: selectedDoc?.version },
      );
      $('#modal').close();
      await loadCurrent();
      render();
      toast(tr('资料已保存'));
      return;
    }
    if (type === 'chat') {
      const q = b.question;
      const r = await api(ap() + '/chat', 'POST', {
        question: q,
        mode: chatMode,
        draft: canEdit() && chatDraft,
      });
      chatItems.push({ ...r, question: q });
      render();
      $('#chat-list').scrollTop = $('#chat-list').scrollHeight;
      return;
    }
    if (type === 'canary') {
      const users = new FormData(f).getAll('users');
      if (!users.length) throw Error(L('请至少选一个人', '少なくとも 1 人選んでください', 'Choose at least one person'));
      await api(ap() + '/canary', 'POST', { users });
      $('#modal').close(); await loadCurrent(); render(); await extra(); toast(L('已开始灰度', '段階公開を開始しました', 'Trial started'));
      return;
    }
    if (type === 'translate' || type === 'translation-of') {
      if (type === 'translate') toast(L('正在翻译，请稍候…', '翻訳中です…', 'Translating…'));
      await api(ap() + '/docs/' + b.id + (type === 'translate' ? '/translate' : '/translation'), 'POST', type === 'translate' ? { lang: b.lang } : { of: b.of });
      $('#modal').close(); await loadCurrent(); render(); toast(type === 'translate' ? L('译本已生成，请核对', '翻訳を作成しました。確認してください', 'Translation made: please check it') : L('已关联', '関連付けました', 'Linked'));
      return;
    }
    if (type === 'supersede') {
      if (!await confirmBox(L('确认取代？旧资料会立即停止用于回答。', '置き換えますか？古い資料はすぐに回答で使われなくなります。', 'Replace it? The old document stops being used in answers at once.'))) return;
      await api(ap() + '/docs/' + b.id + '/supersede', 'POST', { by: b.by });
      $('#modal').close(); await loadCurrent(); render(); await extra(); toast(L('已取代，旧资料停用留档', '置き換えました（古い資料は保管）', 'Replaced; the old document is kept on file'));
      return;
    }
    if (type === 'test-import') {
      const file = new FormData(f).get('file');
      const base64 = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1]); r.onerror = reject; r.readAsDataURL(file); });
      const r = await api(ap() + '/tests/import', 'POST', { file: { name: file.name, base64 } });
      const L3 = (zh, ja, en) => (getLocale() === 'ja' ? ja : getLocale() === 'en' ? en : zh);
      $('#import-result').innerHTML = `<div class="${r.problems.length ? 'notice' : 'note'}">${esc(L3(`已导入：资料 ${r.added.knowledge} 道、查数据 ${r.added.agent} 道；已有而跳过 ${r.skipped} 道。`, `取り込み：資料 ${r.added.knowledge} 問、データ ${r.added.agent} 問。既存のため ${r.skipped} 問を飛ばしました。`, `Imported ${r.added.knowledge} knowledge and ${r.added.agent} data questions; ${r.skipped} already there.`))}${r.problems.length ? '<br>' + esc(L3('没有导入的：', '取り込まなかった行：', 'Not imported: ')) + r.problems.map((x) => esc(getLocale() === 'zh-CN' ? x : Object.entries(IMPORT_PROBLEMS).reduce((text, [zh, [ja, en]]) => text.replace(zh, getLocale() === 'ja' ? ja : en), x))).join('<br>') : ''}${r.added.agent ? '<br>' + esc(L3('查数据的题在“查数据 · 工具”页的验收里。', 'データの問題は「データ照会・ツール」の検証にあります。', 'Data questions are in the tools page’s acceptance.')) : ''}</div>`;
      await renderTests();
      return;
    }
    if (type === 'test') {
      await api(ap() + '/tests'+(b.id?'/'+b.id:''), b.id?'PUT':'POST', {...b,rule:{kind:b.kind,audienceUserId:b.audienceUserId,expectedRoute:b.expectedRoute||'',expectedSources:new FormData(f).getAll('expectedSources'),forbiddenSources:new FormData(f).getAll('forbiddenSources')}});
      $('#modal').close();
      await renderTests();
      return;
    }
    if (type === 'publish') {
      await api(ap() + '/publish', 'POST', b);
      await loadCurrent();
      render();
      await extra();
      toast(tr('已发布，可切换到已发布版本测试'));
      return;
    }
    if (type === 'invite') {
      const r = await api(base() + '/invites', 'POST', b);
      $('#modal-content').innerHTML = html`<div class="modal-title">
          <h2>一次性邀请码</h2>
          ${button('×', 'close', 'close-modal')}
        </div>
        <p>24 小时内有效，可用于注册加入或已有账号加入。请自行发送给指定同事。</p>
        <div class="code-value">${esc(r.token)}</div>
        <p>${tr('可以直接把下面这段发给同事：')}</p>
        <pre class="invite-message">${esc(tr('请用手机或电脑打开') + ' ' + location.origin + '/ ' + tr('，点“创建账号”，填写邀请码：') + r.token + tr('（24 小时内有效）'))}</pre>`;
      return;
    }
    if (type === 'join') {
      await api('/join', 'POST', b);
      $('#modal').close();
      await boot();
      return;
    }
    if (type === 'embedding') {
      await api(base() + '/embedding', 'PUT', {
        ...b,
        enabled: b.enabled === 'true',
        clearKey: b.clearKey === 'true',
        minScore: Number(b.minScore),
      });
      await route('model');
      toast(tr('嵌入配置已保存，索引将自动同步'));
      return;
    }
    if (type === 'feedbackTest') {
      const where = base() + '/assistants/' + encodeURIComponent(b.assistant) + (b.kind === 'agent' ? '/agent/tests' : '/tests');
      await api(where, 'POST', { question: b.question, expected: b.expected });
      await route('stats');
      toast(tr('已加入验收题：去助手的验收页重新验收后再发布'));
      return;
    }
    if (type === 'model') {
      await api(base() + '/model', 'PUT', { ...b, clearKey: b.clearKey === 'true',revision:Number(b.revision),outputTokens:Number(b.outputTokens),contextTokens:Number(b.contextTokens),timeoutSeconds:Number(b.timeoutSeconds) });
      await route('model');
      toast(tr('模型配置已保存在服务端'));
      return;
    }
  } catch (err) {
    formError(f,err);
    toast(err.message);
  } finally {
    endForm(f);
    if (submit) submit.disabled = false;
  }
});
// The data destination and protocol follow the address typed in (both stay changeable under the advanced settings).
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.name !== 'baseUrl' || !el.form?.matches('form[data-form="model"],form[data-form="embedding"]')) return;
  let url;
  try { url = new URL(el.value.trim()); } catch { return; }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fd|fc)/i.test(host) || host.endsWith('.local') || !host.includes('.');
  const form = el.form;
  if (form.elements.mode) form.elements.mode.value = local ? 'local' : 'cloud';
  if (form.elements.protocol && form.matches('[data-form="model"]')) {
    if (url.port === '11434') form.elements.protocol.value = 'ollama';
    else if (form.elements.protocol.value === 'ollama') form.elements.protocol.value = 'compatible';
  }
});
document.addEventListener('change', async (e) => {
  const el = e.target;
  try {
    if (el.id === 'quality-target') { await renderTests(el.value); return; }
    if (el.id === 'ui-language') {
      await switchLanguage(el.value);
      return;
    }
    if (el.id === 'template-select') {
      $('#template-description').innerHTML = templateDescription(
        templateCatalog.find((x) => x.id === el.value),
      );
      return;
    }
    if (el.id === 'preview-language') {
      setPreviewLanguage(el.value);
      updatePreview(current.config);
      return;
    }
    if (el.id === 'preview-device') {
      setPreviewDevice(el.value);
      updatePreview(current.config);
      return;
    }
    if (el.id === 'requirements-file') {
      const file = el.files[0];
      if (!file) return;
      if (file.size > 65536) throw new Error(tr('需求包超过 64 KB'));
      const text = await file.text();
      JSON.parse(text);
      el.closest('form').elements.namedItem('package').value = text;
      return;
    }
    if (el.id === 'brand-logo') {
      await uploadLogo(el.files[0]);
      updatePreview(current.config);
      return;
    }
    if (el.id === 'chat-mode') chatMode = el.value;
    if (el.id === 'chat-draft') {
      chatDraft = el.value === 'true';
      chatItems = [];
      render();
    }
    if (el.name === 'targetDocId' && el.form?.dataset.form === 'commitImport') updateImportTarget(el.form, importPreviewDocs);
    if (el.id === 'upload') {
      const files = [...el.files];
      const encoding = $('#import-encoding')?.value || 'utf-8';
      if (files.length > 10) throw Error(tr('一次最多选择 10 个文件'));
      const target = ap();
      let submitted = 0,
        errors = [];
      for (const file of files) {
        try {
          if (file.size > 8 * 1024 * 1024) throw Error(tr('文件不能超过 8 MB'));
          const bytes = new Uint8Array(await file.arrayBuffer());
          let binary = '';
          for (let i = 0; i < bytes.length; i += 32768)
            binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
          const body = { name: file.name, base64: btoa(binary), requestKey: crypto.randomUUID(),forceOcr:/\.pdf$/i.test(file.name)&&!!$('#force-ocr')?.checked, encoding:/\.(txt|md|csv)$/i.test(file.name)?encoding:'utf-8' };
          await api(target + '/imports', 'POST', body);
          submitted++;
        } catch (error) {
          errors.push(file.name + ': ' + error.message);
        }
      }
      if (target === ap()) await refreshImports();
      toast(tr('已提交任务：') + submitted + (errors.length ? ' · ' + errors.join('；') : ''));
    }
    if (el.id === 'restore-file') {
      const file = el.files[0];
      if (!file) return;
      if (file.size > 12 * 1024 * 1024) throw Error(tr('备份超过 12 MB，请拆分'));
      const b = JSON.parse(await file.text());
      if (!await confirmBox(tr('将从备份创建新的助手草稿，不覆盖现有内容。继续？'))) return;
      await api(base() + '/restore', 'POST', b);
      toast(tr('恢复完成，请检查新建助手并发布'));
      await route('assistants');
    }
  } catch (err) {
    toast(err.message);
  } finally {
    // The files picked here are uploaded at once; a file chosen in a form (Excel questions) waits for its button.
    if (el.type === 'file' && !el.closest('form[data-form="test-import"]')) el.value = '';
  }
});
function viewState() {
  return {
    authTab,
    assistants,
    setup,
    current,
    canEdit,
    tab,
    docsPanel,
    chatPanel,
    releasePanel,
    brandPanel,
    docQuery,
    docScope,
    chatMode,
    chatDraft,
    chatItems,
    modelConfig,
    diff,
    api,
    ap,
    base,
    evalResults,
  };
}
const { renderAuth } = createIdentityViews(viewState);
const { setupGuide, assistantList, diff, detailPage, configPanel } = createAssistantViews(viewState);
const { docsPanel, supersedeForm, translateForm, translationOfForm } = createKnowledgeViews(viewState);
const { chatPanel, chatHTML } = createConversationViews(viewState);
const { modelPanel } = createModelViews(viewState);
const { canaryForm, testImportForm, testForm, releasePanel, renderTests, renderJobs, renderReleases, renderGate, renderAcceptance } =
  createEvaluationViews(viewState);
boot();

document.addEventListener('input', (e) => {
  if(e.target.name==='text'&&e.target.form?.dataset.form==='commitImport')updateImportTarget(e.target.form,importPreviewDocs,false);
  if (e.target.closest('form[data-form="brand"]')) updatePreview(current.config);
  if (e.target.setCustomValidity) e.target.setCustomValidity('');
});
document.addEventListener(
  'invalid',
  (e) => {
    const el = e.target;
    if (!el.setCustomValidity) return;
    el.setCustomValidity('');
    const v = el.validity;
    el.setCustomValidity(
      tr(
        v.valueMissing
          ? '请填写此字段。'
          : v.typeMismatch
            ? '请填写有效的邮箱地址。'
            : v.tooShort || v.tooLong
              ? '输入长度不符合要求。'
              : '请检查输入格式。',
      ),
    );
  },
  true,
);
async function switchLanguage(next) {
  const forms = [...document.querySelectorAll('form[data-form]')].map((f) => ({
    type: f.dataset.form,
    values: [...f.elements]
      .filter((el) => el.name && el.type !== 'file')
      .map((el) => [el.name, el.value]),
  }));
  const preview = page === 'detail' && tab === 'brand' ? preservePreview() : null;
  setLocale(next);
  if (!me) renderAuth();
  else if (page === 'detail') {
    render();
    await extra();
  } else await route(page);
  for (const saved of forms) {
    const form = document.querySelector('form[data-form="' + saved.type + '"]');
    if (form)
      for (const [name, value] of saved.values) {
        const el = form.elements.namedItem(name);
        if (el) el.value = value;
      }
  }
  if (preview) {
    restorePreview(preview);
    updatePreview(current.config);
  }
}

let importRefreshBusy = false;
let evaluationRefreshBusy=false;
setInterval(async()=>{
  if(evaluationRefreshBusy||document.hidden||page!=='detail'||tab!=='tests'||$('#modal').open||document.activeElement?.closest('#evaluation-jobs'))return;
  evaluationRefreshBusy=true;
  try{await renderJobs();}catch{}finally{evaluationRefreshBusy=false;}
},2000);
setInterval(async () => {
  if (
    importRefreshBusy ||
    document.hidden ||
    page !== 'detail' ||
    tab !== 'docs' ||
    $('#modal').open ||
    document.activeElement?.closest('#import-jobs')
  )
    return;
  importRefreshBusy = true;
  try {
    await refreshImports();
  } catch {
  } finally {
    importRefreshBusy = false;
  }
}, 3000);
