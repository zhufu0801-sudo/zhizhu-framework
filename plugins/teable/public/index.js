// Page of the Teable plugin: the project's tables and a look at one table's records, with a button that
// opens Teable itself (editing, views and imports happen there). Everything from data is escaped.
import { esc } from '/ui/primitives.js';
const LANGS = ['zh-CN', 'ja', 'en'];
let lang = localStorage.getItem('zz_portal_locale') || localStorage.getItem('zz_locale') || 'zh-CN';
if (!LANGS.includes(lang)) lang = 'zh-CN';
const L = (z, j, e) => (lang === 'ja' ? j : lang === 'en' ? e : z);
const root = document.querySelector('#teable'), notice = document.querySelector('#notice');
let tenant = '', role = '', view = null, current = '', records = null, keyword = '', error = '', erpRows = null, syncing = false, auto = null, autoBusy = false, autoError = '';
// Teable itself inside the page: on a screen wide enough for a grid, when the server allows this address in a
// frame. A refusal by the page's security policy is reported as an event; the list below then takes over.
const WIDE = matchMedia('(min-width: 900px)');
// A computer shows Teable unless the person chose the list; a phone shows the list unless the person chose Teable.
let frameBlocked = false, listMode = localStorage.getItem('zz_teable_view') === 'list', phoneFrame = localStorage.getItem('zz_teable_phone') === 'frame';
const embedded = () => !!view?.openAt && !frameBlocked && (WIDE.matches ? !listMode : phoneFrame);
document.addEventListener('securitypolicyviolation', (e) => { if (/frame-src|child-src|default-src/.test(e.effectiveDirective || e.violatedDirective || '') && view?.openAt && String(e.blockedURI || '').startsWith(new URL(view.openAt).origin)) { frameBlocked = true; render(); if (view.tables[0] && !current) open(view.tables[0].table); } });
WIDE.addEventListener?.('change', () => { render(); if (!embedded() && view?.tables[0] && !current) open(view.tables[0].table); });

async function api(route, method = 'GET', body) {
  const r = await fetch('/api' + route, { method, headers: { 'Accept-Language': lang, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(data.error || String(r.status));
  return data;
}
const tool = async (name, args = {}) => (await api('/workspaces/' + tenant + '/plugins/teable/tools/' + name, 'POST', { arguments: args })).result;
const show = (v) => (Array.isArray(v) ? v.join('、') : v === true ? '✓' : v === false ? '' : String(v ?? ''));

const when = (iso) => { const d = new Date(iso); return iso && !Number.isNaN(d.getTime()) ? d.toLocaleString(lang, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; };
const autoButton = () => (auto ? `<button type="button" class="secondary" id="auto-open">${L('自动同步与流程', '自動同期とフロー', 'Automation')}${auto.sync.on || auto.watch.tables.length ? ' ●' : ''}</button>` : '');
// Settings for what runs on a timer: the ERP's stock copied into Teable, and tables watched so that flows can start.
function autoHtml() {
  const a = auto, tables = view?.tables.map((t) => t.table) || [];
  const secs = [[30, L('30 秒', '30 秒', '30 seconds')], [60, L('1 分钟', '1 分', '1 minute')], [300, L('5 分钟', '5 分', '5 minutes')], [900, L('15 分钟', '15 分', '15 minutes')]];
  const mins = [[1, L('1 分钟', '1 分', '1 minute')], [5, L('5 分钟', '5 分', '5 minutes')], [10, L('10 分钟', '10 分', '10 minutes')], [30, L('30 分钟', '30 分', '30 minutes')], [60, L('1 小时', '1 時間', '1 hour')]];
  const pick = (list, value) => (list.some(([v]) => v === value) ? list : [...list, [value, String(value)]]).map(([v, l]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${esc(l)}</option>`).join('');
  return `<form method="dialog" id="auto-form"><div class="row"><h2>${L('自动同步与流程', '自動同期とフロー', 'Automation')}</h2><span class="spacer"></span><button type="button" id="auto-close" aria-label="${L('关闭', '閉じる', 'Close')}">×</button></div>
  <h3>${L('ERP 库存自动同步到 Teable', 'ERP 在庫を Teable に自動同期', 'Copy ERP stock into Teable on a timer')}</h3>
  ${a.erp ? `<label class="check"><input type="checkbox" name="syncOn" ${a.sync.on ? 'checked' : ''}>${L('按间隔把 ERP 的库存写进“ERP 库存”表', '一定間隔で ERP の在庫を「ERP 库存」表に書き込む', 'Write the ERP stock into the "ERP 库存" table at an interval')}</label>
  <label>${L('间隔', '間隔', 'Every')}<select name="syncMinutes">${pick(mins, a.sync.minutes)}</select></label>
  <p class="muted small">${L('写进 Teable 以后，这些库存就是 Teable 里的数据：能看这张表的人、以及允许助手查 Teable 时的助手，都能看到。', 'Teable に書き込まれた在庫は Teable のデータになります。この表を見られる人と、Teable の参照を許可されたアシスタントが見られます。', 'Once in Teable, this stock is Teable data: whoever can open the table sees it, and so does the assistant when it may read Teable.')}</p>
  ${a.sync.error ? `<p class="form-error">${L('上次没有成功：', '前回は失敗：', 'Last run failed: ')}${esc(a.sync.error)}</p>` : a.sync.last ? `<p class="muted small">${L('上次：', '前回：', 'Last run: ')}${esc(when(a.sync.last))} · ${esc(a.sync.note)}</p>` : ''}` : `<p class="muted">${L('要先在“插件”页启用“ERP 连接与扫码”。', '先に「プラグイン」ページで「ERP 連携とスキャン」を有効にしてください。', 'Enable the ERP plugin on the Plugins page first.')}</p>`}
  <h3>${L('Teable 里改了记录，启动知筑的流程', 'Teable のレコード変更で知筑のフローを開始', 'Start a 知筑 flow when a Teable record changes')}</h3>
  <p class="muted small">${L('选要监视的表（最多 ' + a.limits.tables + ' 张，每张不超过 ' + a.limits.records + ' 条）。知筑按间隔去 Teable 看一遍，发现新增、修改或删除的记录就交给流程，所以会晚一个间隔，不是即时的（删除要连续两次没看到才算）。有人开着这个页面时、以及刚发现变化后的 5 分钟内，每 10 秒看一次。', '監視する表を選びます（最大 ' + a.limits.tables + ' 個、各 ' + a.limits.records + ' 件まで）。知筑が一定間隔で Teable を確認し、追加・変更・削除されたレコードをフローに渡します。即時ではなく、最大で 1 間隔遅れます（削除は 2 回続けて見つからない場合に確定）。このページを開いている間と、変更を見つけてから 5 分間は 10 秒ごとに確認します。', 'Choose the tables to watch (up to ' + a.limits.tables + ', ' + a.limits.records + ' records each). 知筑 looks at Teable at an interval and hands added, changed or deleted records to flows, so a change is noticed up to one interval late (a deletion after two looks). While this page is open, and for 5 minutes after a change was found, it looks every 10 seconds.')}</p>
  <div class="row">${tables.map((t) => `<label class="check inline"><input type="checkbox" name="watch" value="${esc(t)}" ${a.watch.tables.includes(t) ? 'checked' : ''}>${esc(t)}</label>`).join('')}</div>
  <label>${L('每隔', '確認間隔', 'Look every')}<select name="watchSeconds">${pick(secs, a.watch.seconds)}</select></label>
  ${a.watch.error ? `<p class="form-error">${esc(a.watch.error)}</p>` : ''}
  ${a.watch.tables.length && a.watch.last ? `<p class="muted small">${L('上次检查：', '前回の確認：', 'Last look: ')}${esc(when(a.watch.last))}${a.watch.found ? ' · ' + L('最近一次发现变化：', '直近の変更検出：', 'last change found: ') + esc(when(a.watch.found.at)) + L('，' + a.watch.found.count + ' 条', '、' + a.watch.found.count + ' 件', ', ' + a.watch.found.count + ' record(s)') + (a.watch.found.more ? ' · ' + esc(a.watch.found.more) : '') : ''}</p>` : ''}
  <p class="muted small">${L('保存后到“流程”页新建流程：触发方式选“数据表的记录”，表选“Teable · 表名”。流程能读这些记录的字段，也可以加“改数据表”的步骤写回 Teable；流程写的内容不会再启动流程。', '保存後、「フロー」ページでフローを作成します。きっかけは「データ表のレコード」、表は「Teable · 表名」を選びます。フローはレコードの項目を読め、「データ表を変更」ステップで Teable に書き戻すこともできます。フローが書いた内容では再びフローは動きません。', 'After saving, make a flow on the Flows page: trigger "A data-table record", table "Teable · name". Flows read these records and may write back to Teable with an "update table" step; what a flow writes starts no flow.')} <a href="/flows">${L('去流程页', 'フローページへ', 'Open Flows')}</a></p>
  ${autoError ? `<p class="form-error">${esc(autoError)}</p>` : ''}
  <div class="row"><button class="primary" id="auto-save" ${autoBusy ? 'disabled' : ''}>${autoBusy ? L('正在保存并运行一次…', '保存して 1 回実行中…', 'Saving and running once…') : L('保存', '保存', 'Save')}</button><button type="button" id="auto-run" ${autoBusy || !(a.sync.on || a.watch.tables.length) ? 'disabled' : ''}>${L('现在运行一次', '今すぐ 1 回実行', 'Run once now')}</button></div></form>`;
}
function drawAuto() { const d = document.querySelector('#auto-dialog'); if (d && auto) d.innerHTML = autoHtml(); }
async function autoDo(method, route, body) {
  if (autoBusy) return;
  autoBusy = true; autoError = ''; drawAuto();
  try { auto = await api('/workspaces/' + tenant + '/teable/auto' + route, method, body); } catch (e) { autoError = e.message; }
  autoBusy = false; drawAuto(); render();
}
const header = () => `<header><strong>${L('多维表格', '多次元テーブル', 'Teable tables')}</strong><nav><a href="/portal">${L('员工入口', '従業員ポータル', 'Employee portal')}</a><a href="/">${L('工作台', '管理画面', 'Workbench')}</a></nav></header>`;
function render() {
  document.documentElement.lang = lang;
  document.title = L('多维表格', '多次元テーブル', 'Teable tables') + ' · 知筑';
  if (error) { root.innerHTML = `${header()}<main class="content"><section class="panel"><h1>${L('多维表格', '多次元テーブル', 'Teable tables')}</h1><p class="form-error">${esc(error)}</p><p class="muted">${L('管理员可以在“插件”页检查 Teable 的地址、项目 ID 和访问令牌。', '管理者は「プラグイン」ページで Teable のアドレス・プロジェクト ID・アクセストークンを確認できます。', 'An administrator can check the Teable address, project ID and access token on the Plugins page.')}</p></section></main>`; return; }
  if (!view) { root.innerHTML = `${header()}<main class="content"><p class="muted">${L('正在读取…', '読み込み中…', 'Loading…')}</p></main>`; return; }
  const syncButton = erpRows ? `<button type="button" class="${embedded() ? 'secondary' : 'primary'}" id="sync" ${syncing ? 'disabled' : ''} title="${L('把 ERP 现在的库存写进 Teable 的“ERP 库存”表', 'ERP の現在の在庫を Teable の「ERP 库存」表に書き込みます', 'Writes the current ERP stock into the "ERP 库存" table in Teable')}">${syncing ? L('正在同步…', '同期中…', 'Syncing…') : L('从 ERP 同步库存', 'ERP から在庫を同期', 'Sync stock from the ERP')}</button>` : '';
  if (embedded()) {
    // The frame is kept across redraws: redrawing it would reload Teable and lose the person's place.
    let main = root.querySelector('main.teable-embed');
    if (!main) {
      root.innerHTML = `${header()}<main class="teable-embed"><div class="row teable-bar"></div><iframe title="Teable" src="${esc(view.openAt)}" allow="clipboard-read; clipboard-write; fullscreen" referrerpolicy="no-referrer"></iframe></main>`;
      main = root.querySelector('main.teable-embed');
    }
    main.querySelector('.teable-bar').innerHTML = `<span class="muted">${L('下面是 Teable 本身，可以直接编辑；没登录过 Teable 时先在框里登录。', '下は Teable そのものです。そのまま編集できます。未ログインの場合は枠内でログインしてください。', 'Below is Teable itself; edit right here. Sign in inside the frame if you have not yet.')}</span>${syncButton}${autoButton()}<a class="button" href="${esc(view.openAt)}" target="_blank" rel="noopener">${L('在新标签页打开', '新しいタブで開く', 'Open in a new tab')}</a><button type="button" class="secondary" id="mode">${L('列表视图', 'リスト表示', 'List view')}</button>`;
    return;
  }
  const cols = records?.records?.length ? [...new Set(records.records.flatMap((r) => Object.keys(r)))].filter((k) => k !== 'id') : [];
  root.innerHTML = `${header()}<main class="content">
  <section class="panel"><h1>${L('多维表格', '多次元テーブル', 'Teable tables')}</h1>
   <p class="muted">${L('这里的表在 Teable 里，多人可以同时编辑、实时看到变化。助手可以查这些表；它要新增或修改记录时，先到“审批”页等批准。', 'ここの表は Teable にあり、複数人が同時に編集してすぐに反映されます。アシスタントはこれらの表を参照でき、レコードの追加・変更は「承認」ページで承認されてから実行されます。', 'These tables live in Teable, where people edit together and see changes at once. The assistant can read them; when it wants to add or change a record, the request waits on the Approvals page.')}</p>
   ${view.openAt ? `<p class="row"><a class="button primary" href="${esc(view.openAt)}" target="_blank" rel="noopener">${L('打开 Teable 编辑', 'Teable を開いて編集', 'Open Teable to edit')}</a>${!frameBlocked ? `<button type="button" class="secondary" id="mode">${L('在页面里显示 Teable', 'ページ内に Teable を表示', 'Show Teable in the page')}</button>` : ''}</p>` : ''}
  </section>
  ${erpRows ? `<section class="panel"><h2>${L('ERP 库存同步', 'ERP 在庫の同期', 'ERP stock sync')}</h2>
   <p class="muted">${L('把 ERP 现在的库存（' + erpRows.length + ' 行）写进 Teable 的“ERP 库存”表：已有的行更新，没有的行新增。开着 Teable 的人会马上看到变化。', 'ERP の現在の在庫（' + erpRows.length + ' 行）を Teable の「ERP 库存」表に書き込みます。既存の行は更新、無い行は追加。Teable を開いている人にはすぐ反映されます。', 'Writes the current ERP stock (' + erpRows.length + ' rows) into the "ERP 库存" table in Teable: existing rows are updated, missing ones added. People with Teable open see it at once.')}</p>
   <p class="row">${syncButton}${autoButton()}</p>
  </section>` : auto ? `<section class="panel"><h2>${L('自动同步与流程', '自動同期とフロー', 'Automation')}</h2><p class="muted">${L('让 Teable 里的记录变化启动知筑的流程。', 'Teable のレコード変更で知筑のフローを開始できます。', 'Let record changes in Teable start 知筑 flows.')}</p><p>${autoButton()}</p></section>` : ''}
  <section class="panel"><h2>${L('表', '表', 'Tables')}（${view.tables.length}）</h2>
   ${view.tables.length ? `<div class="row">${view.tables.map((t) => `<button type="button" class="${t.table === current ? 'primary' : ''}" data-table="${esc(t.table)}">${esc(t.table)}</button>`).join('')}</div>` : `<p class="muted">${L('这个项目里还没有表。在 Teable 里新建或导入一张。', 'このプロジェクトにはまだ表がありません。Teable で作成またはインポートしてください。', 'No tables in this project yet. Create or import one in Teable.')}</p>`}
  </section>
  ${current ? `<section class="panel"><h2>${esc(current)}</h2>
   <form id="search" class="row"><input name="keyword" value="${esc(keyword)}" placeholder="${L('在这张表里找', 'この表を検索', 'Search this table')}" aria-label="${L('在这张表里找', 'この表を検索', 'Search this table')}"><button>${L('查找', '検索', 'Search')}</button></form>
   ${!records ? `<p class="muted">${L('正在读取…', '読み込み中…', 'Loading…')}</p>` : records.records.length ? `<p class="muted">${L('共 ', '全 ', '')}${records.total}${L(' 条，显示 ', ' 件中 ', ' records, showing ')}${records.count}${L(' 条', ' 件を表示', '')}${records.note ? ' · ' + esc(records.note) : ''}</p>
   <div class="scroll"><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${records.records.map((r) => `<tr>${cols.map((c) => `<td>${esc(show(r[c]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<p class="muted">${L('没有符合的记录。', '該当するレコードはありません。', 'No matching records.')}</p>`}
  </section>` : ''}
 </main>`;
}
async function open(table) {
  current = table; records = null; render();
  try { records = await tool('teable_records', { table, limit: 50, ...(keyword ? { keyword } : {}) }); } catch (e) { notice.textContent = e.message; records = { records: [], total: 0, count: 0 }; }
  render();
}
async function sync() {
  if (syncing) return;
  syncing = true; notice.textContent = ''; render();
  try {
    // Read again at the click: the stock shown may be minutes old.
    erpRows = (await api('/workspaces/' + tenant + '/erp/items')).items;
    const done = await api('/workspaces/' + tenant + '/teable/sync-stock', 'POST', { rows: erpRows.map((i) => ({ code: i.code, name: i.name, warehouse: i.warehouse, qty: i.qty, unit: i.unit, updated: i.updated })) });
    notice.textContent = L('已同步到 Teable 的“' + done.table + '”表：新增 ' + done.created + ' 行，更新 ' + done.updated + ' 行，没有变化 ' + done.unchanged + ' 行。', 'Teable の「' + done.table + '」表に同期しました：追加 ' + done.created + ' 行、更新 ' + done.updated + ' 行、変更なし ' + done.unchanged + ' 行。', 'Synced into "' + done.table + '" in Teable: ' + done.created + ' added, ' + done.updated + ' updated, ' + done.unchanged + ' unchanged.');
    view = await tool('teable_tables');
    syncing = false;
    if (!embedded() && view.tables.some((t) => t.table === done.table)) { keyword = ''; await open(done.table); } else render();
  } catch (e) { syncing = false; notice.textContent = e.message; render(); }
}
document.addEventListener('click', (e) => {
  const d = document.querySelector('#auto-dialog');
  if (e.target.closest('#auto-open')) { autoError = ''; drawAuto(); d.showModal(); api('/workspaces/' + tenant + '/teable/auto').then((v) => { auto = v; drawAuto(); }).catch(() => {}); return; }
  if (e.target.closest('#auto-close')) { d.close(); return; }
  if (e.target.closest('#auto-run')) { autoDo('POST', '/run'); return; }
});
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'auto-form') return;
  e.preventDefault();
  const f = new FormData(e.target);
  autoDo('PUT', '', { ...(auto.erp ? { sync: { on: f.get('syncOn') === 'on', minutes: Number(f.get('syncMinutes')) } } : {}), watch: { tables: f.getAll('watch'), seconds: Number(f.get('watchSeconds')) } });
});
root.addEventListener('click', (e) => {
  if (e.target.closest('#sync')) { sync(); return; }
  if (e.target.closest('#mode')) { if (WIDE.matches) listMode = !listMode; else phoneFrame = !phoneFrame; try { localStorage.setItem('zz_teable_view', listMode ? 'list' : 'frame'); localStorage.setItem('zz_teable_phone', phoneFrame ? 'frame' : 'list'); } catch {} render(); if (!embedded() && view.tables[0] && !current) open(view.tables[0].table); return; }
  const b = e.target.closest('[data-table]'); if (b) { keyword = ''; notice.textContent = ''; open(b.dataset.table); }
});
root.addEventListener('submit', (e) => { if (e.target.id !== 'search') return; e.preventDefault(); keyword = new FormData(e.target).get('keyword').trim(); notice.textContent = ''; open(current); });

(async () => {
  render();
  try {
    const me = await api('/me');
    const saved = localStorage.getItem('zz_workspace');
    const space = me.workspaces.find((w) => w.id === saved) || me.workspaces[0];
    tenant = space?.id || ''; role = space?.role || '';
    if (!tenant) throw Error(L('还没有加入企业', '企業に参加していません', 'Not in a company yet'));
    view = await tool('teable_tables');
    // The sync is offered to administrators and editors of a company that also uses the ERP plugin.
    if (['owner', 'editor'].includes(role)) erpRows = await api('/workspaces/' + tenant + '/erp/items').then((v) => (v.items?.length ? v.items : null)).catch(() => null);
    if (['owner', 'editor'].includes(role)) auto = await api('/workspaces/' + tenant + '/teable/auto').catch(() => null);
    // While this page is open, changes made in Teable reach 知筑 within seconds (see the plugin's look interval).
    // Not the person's activity: the 30-minute sign-out still applies.
    const alive = () => { if (document.visibilityState === 'visible') fetch('/api/workspaces/' + tenant + '/teable/alive', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Zhizhu-Background': '1' }, body: '{}' }).catch(() => {}); };
    alive(); setInterval(alive, 30000); document.addEventListener('visibilitychange', alive);
    render();
    if (!embedded() && view.tables[0]) open(view.tables[0].table);
  } catch (e) { error = e.message; render(); }
})();
