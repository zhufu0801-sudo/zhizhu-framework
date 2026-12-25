import { esc } from './ui/primitives.js';
import {beginForm,endForm,formError} from './ui/forms.js';
import { translateMessage } from './i18n.js';
let lang = localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',
  me,
  t,
  aid,
  assistants = [],
  pages = [],
  docs = [],
  lintReport = null,
  current = null,
  epoch = 0;
const root = document.querySelector('#wiki'),
  L=(z,j,e)=>lang==='ja'?j:lang==='en'?(e??translateMessage(z,'en')):z;
const base = () => '/workspaces/' + t + '/assistants/' + aid;
const isEditor = () => ['owner', 'editor'].includes(me?.workspaces.find((w) => w.id === t)?.role);
function note(text) {
  document.querySelector('#notice').textContent = text;
  clearTimeout(window.wikiNote);
  window.wikiNote = setTimeout(() => (document.querySelector('#notice').textContent = ''), 7000);
}
async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'Accept-Language': lang },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error+(data.traceId?' ['+data.traceId+']':''));
  return data;
}
const option = (id, label, selected) =>
  `<option value="${esc(id)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`;
const labelState = (p) =>
  !isEditor()
    ? L('已发布', '公開済み')
    : p.status === 'stale'
      ? L('来源已变化', '出典に変更あり')
      : p.status === 'empty'
        ? L('待生成', '生成待ち')
        : p.status === 'reviewed'
          ? L('已审核', '確認済み')
          : L('草稿', '下書き');
function bodyHtml(text) {
  return text
    .split('\n')
    .map((line) => {
      const m = /^(#{1,3})\s+(.+)$/.exec(line),
        tag = m ? 'h' + Math.min(m[1].length + 1, 4) : 'p';
      return `<${tag}>${esc(m ? m[2] : line).replace(/\[(\d+)\]/g, '<a href="#source-$1">[$1]</a>')}</${tag}>`;
    })
    .join('');
}
function render() {
  document.documentElement.lang = lang;
  document.title = L('企业 Wiki', '企業 Wiki', 'Company wiki');
  root.innerHTML = `<header><strong>${L('企业 Wiki', '企業 Wiki')}</strong><nav><a href="/portal">${L('员工问答', '従業員チャット')}</a><a href="/">${L('工作台', '管理画面')}</a><select id="locale" aria-label="Language">${option('zh-CN', '简体中文', lang === 'zh-CN')}${option('ja', '日本語', lang === 'ja')}${option('en', 'English', lang === 'en')}</select></nav></header>`;
  if (!me) {
    root.innerHTML += `<main class="auth"><h1>${L('先登录企业账号', '企業アカウントでログイン')}</h1><p><a href="/portal">${L('前往登录', 'ログインページへ')}</a></p></main>`;
    return;
  }
  root.innerHTML += `<div class="layout"><aside><label>${L('企业空间', 'ワークスペース')}<select id="workspace">${me.workspaces.map((w) => option(w.id, w.name, w.id === t)).join('')}</select></label><label>${L('助手', 'アシスタント')}<select id="assistant">${assistants.map((a) => option(a.id, a.name, a.id === aid)).join('')}</select></label><button data-action="refresh">${L('刷新状态', '状態を更新')}</button>${isEditor() && aid ? `<button data-action="lint">${L('检查知识页面', 'ナレッジを点検')}</button><button data-action="new">${L('＋ 整理新主题', '＋ 新しいテーマを整理')}</button>` : ''}${pages.map((p) => `<button data-page="${esc(p.id)}" class="${current?.id === p.id ? 'selected' : ''}">${esc(p.title)}<br><small>${labelState(p)}</small></button>`).join('')}</aside><main class="content">${lintReport ? lintHtml() : current ? detail() : createForm()}</main></div>`;
}
function lintHtml() {
  const labels = {
    missing_sources: L('来源记录缺失或格式损坏，请重新选择资料生成。', '出典情報が不足・破損しています。資料を選び直して生成してください。'),
    stale_sources: L('来源已变化、删除、过期或撤权，请核对后重新生成。', '出典の変更・削除・期限切れ・権限変更を確認し、再生成してください。'),
    empty_body: L('正文为空，请检查生成任务。', '本文が空です。生成タスクを確認してください。'),
    missing_citations: L('正文没有来源编号，请补充并核对引用。', '本文に引用番号がありません。出典を確認して追加してください。'),
    invalid_citations: L('存在越界来源编号，请修正引用。', '範囲外の引用番号があります。修正してください。'),
    paragraph_without_citation: L('此段可能缺少引用，请人工核对。', 'この段落には引用がない可能性があります。確認してください。'),
    duplicate_title: L('存在同名主题，请比较适用范围；不会自动合并。', '同名テーマがあります。適用範囲を比較してください。自動統合はしません。'),
  };
  return '<h1>' + L('知识页面检查', 'ナレッジ点検') + '</h1><p>' +
    L('只检查结构与来源状态，不判断事实真伪，也不会自动修改页面。结果是检查时的快照；资料变化后请重新检查。', '構造と出典の状態を点検します。事実の正誤は判定せず、ページも変更しません。結果は点検時の状態です。変更後は再点検してください。') +
    '</p><p>' + L('已检查页面：', '点検済みページ：') + lintReport.checkedPages + ' · ' + L('问题提示：', '指摘：') + lintReport.issueCount +
    '</p>' + lintReport.pages.filter(p => p.issues.length).map(p => '<section class="panel"><button data-page="' + esc(p.id) + '">' + esc(p.title) + '</button><ul>' +
      p.issues.map(i => '<li>' + esc(labels[i.code] || i.code) + (i.line ? ' (' + L('行 ', '行 ') + i.line + ')' : '') +
        (i.numbers ? ' [' + esc(i.numbers.join(', ')) + ']' : '') + '</li>').join('') + '</ul></section>').join('') +
    (!lintReport.issueCount ? '<p>' + L('本次未发现规则范围内的问题，仍需人工核实事实与引用。', 'ルールの範囲内では問題はありません。事実と引用は引き続き人による確認が必要です。') + '</p>' : '');
}
function createForm() {
  if (!aid) return `<h1>${L('还没有助手', 'アシスタントがありません')}</h1>`;
  if (!isEditor())
    return `<h1>${L('知识正在整理中', 'ナレッジを整理中です')}</h1><p>${L('审核并发布的知识页面会显示在这里。', '確認・公開済みのページがここに表示されます。')}</p>`;
  return `<h1>${L('整理新主题', '新しいテーマを整理', 'Write up a new topic')}</h1><p class="muted">${L('选择一个主题与来源。模型生成带编号引用的草稿，审核后再发布，不修改原始资料。', 'テーマと出典を選択すると、モデルが引用付きの下書きを作成します。確認してから公開し、原資料は変更しません。')}</p><form id="create"><label>${L('页面主题', 'ページのテーマ')}<input name="title" required maxlength="100" placeholder="${L('例如：新员工差旅与报销指南', '例：新入社員の出張・経費精算ガイド')}"></label>${sourcesForm([])}<label class="check"><input type="checkbox" name="autoRefresh">${L('来源变化后自动生成新草稿（消耗模型额度，仍需审核）', '出典変更時に新しい下書きを自動生成（モデル使用量を消費・確認が必要）')}</label><button class="primary">${L('生成 Wiki 草稿', 'Wiki 下書きを生成')}</button></form>`;
}
function sourcesForm(ids) {
  return `<p>${L('来源资料（1–12 份，合计不超过 600000 字符）。长资料会分段多次调用模型并计入预算，可查看进度或取消。', '出典資料（1〜12件、合計600000文字以内）。長い資料は分割し複数回の呼び出しを予算に計上します。進捗確認・取消ができます。')}</p>${docs.map((d) => `<label class="check"><input type="checkbox" name="sourceIds" value="${esc(d.id)}" ${ids.includes(d.id) ? 'checked' : ''}>${esc(d.name)} · v${d.version} · ${d.access === 'admin' ? L('管理员', '管理者') : L('全体成员', '全メンバー')}${d.expires ? ' · ' + esc(d.expires) : ''}</label>`).join('') || `<p>${L('请先在“助手”页导入资料。', 'まず「アシスタント」で資料を取り込んでください。')}</p>`}`;
}
function detail() {
  const p = current,
    deps = p.deps || p.sources || [],
    jobs = p.jobs || [];
  return `<p class="muted">${L('企业知识页面', '企業ナレッジページ')} · ${labelState(p)}</p><h1>${esc(p.title)}</h1>${isEditor() ? `<p>${L('员工可见需两步：审核此页面，再到“助手”页重新验收并发布。', '従業員への公開は2段階です。このページを確認後、「アシスタント」で再検証・公開します。')}</p>${!p.valid && p.body ? `<p role="alert">${L('来源已更新、删除、过期或权限变化。旧页面已停止提供给员工，请重新生成并审核。', '出典の更新・削除・期限切れ・権限変更により、古いページの提供を停止しました。再生成して確認してください。')}</p>` : ''}${jobs.map((j) => `<p>${L('生成任务', '生成タスク')}: ${esc({ queued: L('排队中', '待機中'), running: L('生成中', '生成中'), ready: L('草稿已生成', '下書き生成済み'), failed: L('失败，可重新生成', '失敗・再生成できます'), cancelled: L('已取消', 'キャンセル済み') }[j.state] || j.state)} ${esc(translateMessage(j.error, lang))}${j.progress ? ` · ${j.progress.completed}/${j.progress.total} ${L('次模型调用；已读取', '回のモデル呼出・読取済み')} ${j.progress.readCharacters}/${j.progress.inputCharacters} ${L('字符', '文字')}` : ''}</p>`).join('')}<div class="row"><button data-action="cancel">${L('取消生成任务', '生成タスクを取消')}</button><button data-action="versions">${L('查看已审核版本', '確認済みバージョン')}</button><button data-action="archive">${L('归档页面', 'ページをアーカイブ')}</button></div>` : ''}
<article class="message">${p.body ? bodyHtml(p.body) : `<p>${L('任务完成后会显示草稿。', 'タスク完了後に下書きが表示されます。')}</p>`}</article><section class="panel"><h2>${L('来源与依据', '出典と根拠')}</h2>${deps.map((s, i) => `<div id="source-${i + 1}"><p>[${i + 1}] ${esc(s.name)} · v${s.version}</p>${isEditor() ? `<details><summary>${L('查看当前原文', '現在の原文を表示')}</summary><pre>${esc(docs.find((d) => d.id === s.id)?.text || L('来源已不可用', '出典は利用できません'))}</pre></details>` : ''}</div>`).join('')}</section>
${
  (p.related || []).filter((id) => pages.some((x) => x.id === id)).length
    ? `<section class="panel"><h2>${L('相关页面', '関連ページ')}</h2>${p.related
        .filter((id) => pages.some((x) => x.id === id))
        .map(
          (id) =>
            `<button data-page="${esc(id)}">${esc(pages.find((x) => x.id === id).title)}</button>`,
        )
        .join('')}</section>`
    : ''
}
${isEditor() ? `<details><summary>${L('编辑草稿', '下書きを編集')}</summary><form id="edit"><label>${L('页面标题', 'ページタイトル')}<input name="title" value="${esc(p.title)}" required maxlength="100"></label><label>${L('正文（保留 [1] 等引用编号）', '本文（[1]などの引用番号を維持）')}<textarea name="body" rows="16" maxlength="30000" required>${esc(p.body)}</textarea></label><label class="check"><input type="checkbox" name="autoRefresh" ${p.auto_refresh ? 'checked' : ''}>${L('来源变化后自动生成新草稿', '出典変更時に新しい下書きを自動生成')}</label><button>${L('保存人工修改', '編集を保存')}</button></form></details><form id="maintenance"><label class="check"><input type="checkbox" name="autoRefresh" ${p.auto_refresh ? 'checked' : ''}>${L('来源变化后自动生成草稿（需人工审核）', '出典変更時に下書きを自動生成（確認が必要）')}</label><button>${L('保存自动维护设置', '自動メンテナンス設定を保存')}</button></form><form id="publish"><label class="check"><input type="checkbox" name="reviewed" required>${L('已逐项核对来源、事实和保密范围，确认可用于员工知识库', '出典・事実・機密範囲を確認し、従業員ナレッジでの利用を承認します')}</label><button class="primary" ${p.valid && p.body ? '' : 'disabled'}>${L('审核此版本', 'このバージョンを承認')}</button></form><details><summary>${L('更新来源并重新生成', '出典を更新して再生成')}</summary><p>${L('会替换当前草稿；已审核版本保留。生成期间若有人编辑，结果不会覆盖其修改。', '現在の下書きを置き換えます。確認済みの版は保持します。生成中の手動編集は上書きしません。')}</p><form id="generate">${sourcesForm(deps.map((d) => d.id))}<button>${L('重新生成草稿', '下書きを再生成')}</button></form></details>` : ''}`;
}
async function load(keep) {
  lintReport = null;
  const ticket = ++epoch,
    b = base();
  const [list, sourceList] = await Promise.all([
    api(b + '/wiki'),
    isEditor() ? api(b + '/docs') : Promise.resolve([]),
  ]);
  if (ticket !== epoch) return;
  pages = list;
  docs = sourceList;
  current = pages.find((p) => p.id === keep) || null;
  render();
}
async function workspace(preferredAssistant, preferredPage) {
  lintReport = null;
  const ticket = ++epoch;
  const list = await api('/workspaces/' + t + '/assistants');
  if (ticket !== epoch) return;
  assistants = list;
  aid = list.find(x => x.id === preferredAssistant)?.id || list[0]?.id;
  pages = [];
  docs = [];
  current = null;
  if (aid) await load(preferredPage);
  else render();
}
root.addEventListener('change', async (e) => {
  try {
    if (e.target.id === 'locale') {
      lang = e.target.value;
      (localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));
      render();
    }
    if (e.target.id === 'workspace') {
      t = e.target.value;
      localStorage.setItem('zz_workspace', t);
      await workspace();
    }
    if (e.target.id === 'assistant') {
      aid = e.target.value;
      await load();
    }
  } catch (e) {
    note(e.message);
  }
});
root.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const ticket = epoch,
    p = current,
    route = base() + '/wiki/';
  try {
    if (b.dataset.page) {
      ++epoch;
      lintReport = null;
      current = pages.find((p) => p.id === b.dataset.page);
      render();
    }
    switch (b.dataset.action) {
      case 'lint': {
        const lintTicket = ++epoch;
        const report = await api(route + 'lint');
        if (lintTicket !== epoch) return;
        lintReport = report;
        render();
        break;
      }
      case 'new':
        ++epoch;
        lintReport = null;
        current = null;
        render();
        break;
      case 'refresh':
        await load(p?.id);
        break;
      case 'archive':
        await api(route + p.id, 'DELETE', {});
        if (ticket === epoch) await load();
        break;
      case 'cancel':
        await api(route + p.id + '/cancel', 'POST', {});
        if (ticket === epoch) await load(p.id);
        break;
      case 'versions': {
        const versions = await api(route + p.id + '/versions');
        if (ticket !== epoch) return;
        const section = document.createElement('section');
        section.className = 'panel';
        for (const v of versions) {
          const details = document.createElement('details'),
            summary = document.createElement('summary'),
            pre = document.createElement('pre');
          summary.textContent = 'v' + v.version + ' · ' + v.created;
          pre.textContent = v.snapshot.text;
          details.append(summary, pre);
          section.append(details);
        }
        document.querySelector('main').append(section);
        break;
      }
    }
  } catch (e) {
    note(e.message);
  }
});
root.addEventListener('submit', async (e) => {
  e.preventDefault();
  if(!beginForm(e.target))return;
  const form = e.target,
    fd = new FormData(form),
    data = Object.fromEntries(fd),
    p = current,
    ticket = epoch,
    route = base() + '/wiki',
    button = form.querySelector('button');
  button.disabled = true;
  try {
    let result;
    if (form.id === 'create')
      result = await api(route, 'POST', {
        title: data.title,
        sourceIds: fd.getAll('sourceIds'),
        autoRefresh: !!data.autoRefresh,
      });
    if (form.id === 'generate')
      result = await api(route + '/' + p.id + '/generate', 'POST', {
        revision: p.revision,
        sourceIds: fd.getAll('sourceIds'),
      });
    if (form.id === 'edit')
      await api(route + '/' + p.id, 'PUT', {
        ...data,
        revision: p.revision,
        autoRefresh: !!data.autoRefresh,
      });
    if (form.id === 'maintenance')
      await api(route + '/' + p.id + '/maintenance', 'POST', {
        revision: p.revision,
        autoRefresh: !!data.autoRefresh,
      });
    if (form.id === 'publish') {
      await api(route + '/' + p.id + '/publish', 'POST', {
        revision: p.revision,
        reviewed: !!data.reviewed,
      });
      note(
        L(
          '页面已审核。请到“助手”页验收并发布。',
          'ページを承認しました。「アシスタント」で検証・公開してください。',
        ),
      );
    }
    if (ticket === epoch) await load(result?.id || p?.id);
  } catch (e) {
    formError(form,e);
    note(e.message);
  } finally {
    endForm(form);
    button.disabled = false;
  }
});
setInterval(() => {
  if (
    aid &&
    !lintReport &&
    !root.querySelector('form[data-dirty="true"],form[data-pending="true"]') &&
    pages.some((p) => p.jobs?.some((j) => ['queued', 'running'].includes(j.state))) &&
    !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
  )
    load(current?.id).catch((e) => note(e.message));
}, 3000);
root.addEventListener('input',e=>{const f=e.target.closest('form');if(f)f.dataset.dirty='true';});
root.addEventListener('change',e=>{const f=e.target.closest('form');if(f)f.dataset.dirty='true';});
try {
  me = await api('/me');
  me.workspaces = me.workspaces.filter(w => w.role !== 'implementer');
  const query = new URLSearchParams(location.search);
  if (['zh-CN', 'ja', 'en'].includes(query.get('lang'))) lang = query.get('lang');
  t = me.workspaces.find(w => w.id === query.get('workspace'))?.id || (me.workspaces.find(w => w.id === localStorage.getItem('zz_workspace')) || me.workspaces[0])?.id;
  if (t) await workspace(query.get('assistant'), query.get('page'));
  else render();
} catch {
  render();
}
