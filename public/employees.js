import {translateMessage} from './i18n.js';
import { esc } from './ui/primitives.js';
import { formError, beginForm, endForm } from './ui/forms.js';
let lang = localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN';
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?(e??translateMessage(z,'en')):z;
const activation = !!document.querySelector('#activation');
const root = document.querySelector(activation ? '#activation' : '#employees');
let tenant = '', spaces = [], data, preview, info, busy = false;
const token = new URLSearchParams(location.hash.slice(1)).get('invite') || '';
if (activation) history.replaceState(null, '', location.pathname);
const base = () => '/workspaces/' + tenant + '/employees';
async function api(p, method = 'GET', body) {
  const r = await fetch('/api' + p, { method, headers: { 'Content-Type': 'application/json', 'Accept-Language': lang }, body: body === undefined ? undefined : JSON.stringify(body) });
  const v = await r.json(); if (!r.ok) throw Error(v.error); return v;
}
function shell(body) {
  document.documentElement.lang = lang;
  root.innerHTML = `<header><strong>${L('员工接入', '従業員の招待')}</strong><nav><a href="/">${L('工作台', '管理画面')}</a><a href="/people">${L('成员状态', 'メンバー状態')}</a><a href="/access">${L('部门与SSO', '部門とSSO')}</a><select id="language" aria-label="Language"><option value="zh-CN" ${lang==='zh-CN'?'selected' : ''}>简体中文</option><option value="ja" ${lang === 'ja' ? 'selected' : ''}>日本語</option><option value="en" ${lang==='en'?'selected':''}>English</option></select></nav></header><main class="content employee-content">${body}<p id="result" role="status"></p></main>`;
}
const status = s => ({ pending: L('待激活','承認待ち'), accepted:L('已激活','承認済み'), revoked:L('已撤销','取消済み'), expired:L('已过期','期限切れ'), unsent:L('未发送','未送信'), sent:L('已提交SMTP','SMTP受付済み'), failed:L('投递未确认','送信未確認'), unknown:L('投递结果未知','送信結果不明'), sending:L('投递中','送信中') })[s] || s;
function render() {
  if (activation) { renderActivation(); return; }
  shell(`<label>${L('企业空间','ワークスペース')}<select id="tenant">${spaces.map(s => `<option value="${esc(s.id)}" ${s.id === tenant ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    <section class="panel"><h1>${L('批量邀请员工','従業員を一括招待')}</h1><p>${L('先创建部门，再上传名单。每批最多300人、1MB；XLSX须只有一个工作表和文本单元格。已有成员和待激活邀请会跳过，不修改现有权限。','先に部門を作成してください。1回300人・1MBまで。XLSXは1シートの文字列セルのみ対応。既存メンバーと承認待ちの招待はスキップし、現在の権限は変更しません。')}</p>
    <p>${L('固定表头','列名')}: <code>name,email,department,role</code><br>${L('部门填写已有部门的完整名称。role留空为member；editor可管理全企业资料，请仔细核对。','departmentには既存部門の正式名を記入。roleが空欄ならmember。editorは企業全体の資料を管理できるため慎重に確認してください。')}</p>
    <form data-action="preview"><label>${L('名单文件','名簿ファイル')}<input type="file" name="file" accept=".csv,.xlsx" required></label><label>${L('CSV编码','CSV文字コード')}<select name="encoding"><option value="utf-8">UTF-8</option><option value="shift_jis">Shift_JIS</option><option value="gbk">GBK</option><option value="utf-16le">UTF-16LE</option><option value="utf-16be">UTF-16BE</option></select></label><button>${L('预检名单','名簿を確認')}</button></form></section>
    ${preview ? `<section class="panel"><h2>${L('核对名单与权限','名簿と権限の確認')}</h2><p>${L('预览15分钟有效；确认只生成24小时一次性链接，不自动发邮件。','確認結果は15分有効。確定すると24時間有効の使い捨てリンクを作成します。メールは自動送信しません。')}</p><div class="answer-table"><table><thead><tr>${[L('姓名','氏名'),L('邮箱','メール'),L('部门','部門'),L('角色','役割'),L('处理','処理')].map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${preview.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.email)}</td><td>${esc(r.department)}</td><td>${esc(r.role)}</td><td>${r.action === 'invite' ? L('创建邀请','招待作成') : r.action === 'suspended' ? L('跳过已停用成员','無効メンバーをスキップ') : r.action === 'member' ? L('跳过已有成员','既存メンバーをスキップ') : L('跳过待激活邀请','承認待ちをスキップ')}</td></tr>`).join('')}</tbody></table></div><form data-action="confirm"><label class="check"><input type="checkbox" name="confirm" required>${L('已核对邮箱、部门与角色','メール・部門・役割を確認しました')}</label><button>${L('确认并生成邀请','確定して招待を作成')}</button></form></section>` : ''}
    <section class="panel"><h2>${L('邀请记录','招待履歴')}</h2><p>${L('仅显示最近20批，可复制链接交给指定员工。SMTP受理不代表邮件已送达；投递未确认时请先核实，再手动重试。','直近20件のバッチを表示。リンクを対象者に渡せます。SMTP受付は到着保証ではありません。未確認の送信は状況を確認してから再試行してください。')}</p>
    <label>${L('批次','バッチ')}<select id="batch">${data.batches.map(b => `<option value="${esc(b.id)}" ${b.id === data.batch ? 'selected' : ''}>${esc(b.id.slice(0, 8))} · ${b.committed ? L('已确认','確定済み') : L('仅预览','プレビューのみ')}</option>`).join('')}</select></label>
    ${data.mailConfigured ? `<form data-action="sendAll"><button ${data.invitations.some(i => i.state === 'pending' && i.delivery === 'unsent') ? '' : 'disabled'}>${L('发送本批未发送邮件','このバッチの未送信メールを送る')}</button></form>` : `<p>${L('尚未配置SMTP，请复制激活链接分发。','SMTP未設定です。承認リンクをコピーして配布してください。')}</p>`}
    ${data.invitations.map(i => `<details class="employee-invite"><summary>${esc(i.name)} · ${esc(i.email)} · ${status(i.state)}</summary><p>${esc(i.department)} · ${esc(i.role)} · ${status(i.delivery)}</p>${i.link ? `<label>${L('一次性激活链接','使い捨て承認リンク')}<input readonly value="${esc(new URL(i.link, location.origin).href)}"></label><p>${L('有效至','有効期限')}: ${esc(new Date(i.expires).toLocaleString(lang))}</p><form data-action="revoke" data-id="${esc(i.id)}"><label class="check"><input type="checkbox" required>${L('确认撤销此邀请','この招待を取り消す')}</label><button>${L('撤销邀请','招待を取消')}</button></form>${data.mailConfigured && ['failed','unknown'].includes(i.delivery) ? `<form data-action="resend" data-id="${esc(i.id)}"><label class="check"><input type="checkbox" required>${L('已核实，允许再次投递','確認済み。再送信を許可します')}</label><button>${L('重试邮件','メール再送')}</button></form>` : ''}` : ''}</details>`).join('') || `<p>${L('本批暂无邀请','このバッチには招待がありません')}</p>`}</section>`);
}
function renderActivation() {
  if (!info) return shell(`<p>${L('正在核对邀请…','招待を確認中…')}</p>`);
  const mismatch = info.ssoSession || (info.signedInEmail && info.signedInEmail !== info.email);
  shell(`<section class="panel"><h1>${L('接受企业邀请','企業の招待を承認')}</h1><p>${esc(info.company)} · ${esc(info.department)} · ${esc(info.role)}</p><p>${esc(info.name)} · ${esc(info.email)}</p>
    ${mismatch ? `<p>${L('请先退出当前账号，再使用受邀邮箱的密码账号继续。','一度ログアウトして、招待されたメールのパスワードアカウントで続行してください。')}</p><form data-action="logout"><button>${L('退出当前账号','ログアウト')}</button></form>`
      : info.existingAccount && !info.signedInEmail ? `<p>${L('已有账号，请输入此邮箱的原密码；不会重置密码。','既存アカウントのパスワードでログインしてください。パスワードは変更されません。')}</p><form data-action="login"><label>${L('密码','パスワード')}<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label><button>${L('登录并继续','ログインして続行')}</button></form>`
      : `<form data-action="accept">${!info.existingAccount ? `<label>${L('设置密码（10–128字符）','パスワードを設定（10〜128文字）')}<input type="password" name="password" autocomplete="new-password" minlength="10" maxlength="128" required></label>` : ''}<label class="check"><input type="checkbox" required>${L('已核对企业和权限，接受邀请','企業と権限を確認し、招待を承認します')}</label><button>${L('激活并加入','承認して参加')}</button></form>`}</section>`);
}
async function loadActivation() { info = await api('/employee-activation/info', 'POST', { token }); renderActivation(); }
function lock(locked) { busy = locked; root.querySelectorAll('button,select,input').forEach(x => { if (locked) { x.dataset.wasDisabled = x.disabled ? 'true' : 'false'; x.disabled = true; } else if (x.dataset.wasDisabled !== undefined) { x.disabled = x.dataset.wasDisabled === 'true'; delete x.dataset.wasDisabled; } }); }
root.addEventListener('change', async e => {
  if (busy) return;
  lock(true);
  try {
    if (e.target.id === 'language') { lang = e.target.value; (localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang)); render(); }
    if (e.target.id === 'tenant') { tenant = e.target.value; localStorage.setItem('zz_workspace', tenant); preview = null; data = await api(base()); render(); }
    if (e.target.id === 'batch') { data = await api(base() + '?batch=' + encodeURIComponent(e.target.value)); render(); }
  } catch (error) { document.querySelector('#result').textContent = error.message; }
  finally { lock(false); }
});
root.addEventListener('submit', async e => {
  e.preventDefault(); const form = e.target;
  if (busy || !beginForm(form)) return;
  const fd = new FormData(form), action = form.dataset.action;
  lock(true);
  try {
    if (action === 'preview') {
      const file = fd.get('file'); if (file.size > 1024 * 1024) throw Error(L('员工名单不能超过1MB','名簿は1MBまでです'));
      const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''; for (const b of bytes) binary += String.fromCharCode(b);
      preview = await api(base() + '/preview', 'POST', { name: file.name, base64: btoa(binary), encoding: /\.csv$/i.test(file.name) ? fd.get('encoding') : 'utf-8' });
    }
    if (action === 'confirm') { data = await api(base() + '/confirm', 'POST', { batch: preview.batch, confirm: true }); preview = null; }
    if (action === 'revoke') { await api(base() + '/' + form.dataset.id, 'DELETE', {}); data = await api(base() + '?batch=' + data.batch); }
    if (action === 'resend') { await api(base() + '/' + form.dataset.id + '/send', 'POST', { retry: true }); data = await api(base() + '?batch=' + data.batch); }
    if (action === 'sendAll') {
      const rows = data.invitations.filter(i => i.state === 'pending' && i.delivery === 'unsent');
      for (let i = 0; i < rows.length; i++) { document.querySelector('#result').textContent = `${L('投递进度','送信状況')} ${i + 1}/${rows.length}`; await api(base() + '/' + rows[i].id + '/send', 'POST', {}); }
      data = await api(base() + '?batch=' + data.batch);
    }
    if (action === 'login') { await api('/login', 'POST', { email: info.email, password: fd.get('password') }); await loadActivation(); }
    if (action === 'logout') { await api('/logout', 'POST', {}); await loadActivation(); }
    if (action === 'accept') { await api('/employee-activation/accept', 'POST', { token, password: fd.get('password') }); location.assign('/portal'); return; }
    render();
  } catch (error) { formError(form, error); }
  finally { endForm(form); lock(false); }
});
async function start() {
  if (activation) { renderActivation(); await loadActivation(); return; }
  spaces = (await api('/me')).workspaces.filter(s => s.role === 'owner');
  if (!spaces.length) throw Error(L('仅企业管理员可导入员工名单','管理者のみ名簿をインポートできます'));
  tenant = spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id; data = await api(base()); render();
}
start().catch(e => shell(`<p role="alert">${esc(e.message)}</p><a href="/">${L('返回登录','ログインへ')}</a>`));
