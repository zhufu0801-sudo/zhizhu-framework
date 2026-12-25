import {translateMessage} from './i18n.js';
import { esc } from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {confirmBox} from './ui/dialog.js';
let lang = localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',
  tenant = '',
  me,
  departmentData,
  sso,
  assistants = [],
  docs = [],
  aid = '';
const root = document.querySelector('#access'),
  L=(z,j,e)=>lang==='ja'?j:lang==='en'?(e??translateMessage(z,'en')):z,
  base = () => '/workspaces/' + tenant;
async function api(p, method = 'GET', body) {
  const r = await fetch('/api' + p, {
    method,
    headers: { 'Content-Type': 'application/json', 'Accept-Language': lang },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const v = await r.json();
  if (!r.ok) throw Error(v.error);
  return v;
}
const input = (name, label, value = '', type = 'text') =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${type === 'password' ? 'autocomplete="new-password"' : ''}></label>`;
const check = (name, label, value, checked) =>
  `<label class="check"><input type="checkbox" name="${name}" value="${esc(value)}" ${checked ? 'checked' : ''}>${esc(label)}</label>`;
function shell(body) {
  document.documentElement.lang = lang;
  root.innerHTML = `<header><strong>${L('部门权限与企业登录', '部門権限と企業ログイン')}</strong><nav><a href="/">${L('工作台', '管理画面')}</a><a href="/employees">${L('员工批量接入', '従業員の一括招待')}</a><a href="/operations">${L('运营设置', '運用設定')}</a><a href="/sso">SSO ${L('登录', 'ログイン')}</a><select id="language" aria-label="Language"><option value="zh-CN" ${lang==='zh-CN'?'selected' : ''}>简体中文</option><option value="ja" ${lang === 'ja' ? 'selected' : ''}>日本語</option><option value="en" ${lang==='en'?'selected':''}>English</option></select></nav></header><main class="content">${body}</main>`;
}
async function load() {
  me = await api('/me');
  const spaces = me.workspaces.filter((x) => x.role === 'owner');
  if (!spaces.length) {
    shell(
      `<p>${L('仅企业管理员可管理部门和SSO。', '部門・SSO管理には企業管理者権限が必要です。')}</p>`,
    );
    return;
  }
  if (!spaces.some((x) => x.id === tenant)) tenant = spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;
  [departmentData, sso, assistants] = await Promise.all([
    api(base() + '/departments'),
    api(base() + '/sso'),
    api(base() + '/assistants'),
  ]);
  if (!assistants.some((x) => x.id === aid)) aid = assistants[0]?.id || '';
  docs = aid ? await api(base() + '/assistants/' + aid + '/docs') : [];
  render(spaces);
}
function render(spaces = me.workspaces.filter((x) => x.role === 'owner')) {
  const d = departmentData,
    c = sso.config || {};
  shell(`<label>${L('企业空间', 'ワークスペース')}<select id="tenant">${spaces.map((x) => `<option value="${esc(x.id)}" ${x.id === tenant ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
 <section class="panel"><h1>${pageName('access',lang)}</h1><p>${L('部门限制用于员工。管理员和编辑者管理全企业资料。员工属于多个部门时取并集；仅管理层可见的资料仍不对员工开放。', '部門制限は従業員に適用されます。管理者・編集者は企業全体の資料を管理します。所属部門は和集合で判定しますが、管理専用資料は従業員には公開されません。')}</p>
 <form data-action="createDepartment">${input('name', L('新部门名称', '新しい部門名'))}<button>${L('创建部门', '部門を作成')}</button></form>
 ${
   d.departments
     .map(
       (dep) =>
         `<details><summary>${esc(dep.name)}</summary><form data-action="members" data-id="${esc(dep.id)}"><input type="hidden" name="revision" value="${dep.revision}">${d.members
           .map((m) =>
             check(
               'users',
               m.name + ' · ' + m.email,
               m.id,
               d.assignments.some((a) => a.department === dep.id && a.user === m.id),
             ),
           )
           .join(
             '',
           )}<button>${L('保存部门成员', '所属メンバーを保存')}</button><button type="button" data-deactivate="${esc(dep.id)}" data-revision="${dep.revision}">${L('停用部门', '部門を無効化')}</button></form></details>`,
     )
     .join('') || `<p>${L('尚无部门', '部門はありません')}</p>`
 }</section>
 <section class="panel"><h2>${L('资料的部门范围', '資料の閲覧部門')}</h2><p>${L('部门全部取消勾选但保留限制时，员工均不可见。停用部门不会扩大资料权限。保存会使旧索引和发布验收失效，请重新验收。', '制限を有効にしたまま所属部門を空にすると、全従業員が閲覧不可になります。部門無効化で権限が広がることはありません。保存後は索引と公開条件を再検証してください。')}</p>
 <label>${L('助手', 'アシスタント')}<select id="assistant">${assistants.map((a) => `<option value="${esc(a.id)}" ${a.id === aid ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
 ${docs.map((doc) => `<details><summary>${esc(doc.name)} · v${doc.version} · ${doc.departmentRestricted ? L('部门限制', '部門制限') : L('未限制部门', '部門制限なし')}</summary><form data-action="scope" data-id="${esc(doc.id)}"><input type="hidden" name="version" value="${doc.version}">${check('restricted', L('启用部门限制', '部門制限を有効化'), 'on', doc.departmentRestricted)}${d.departments.map((dep) => check('departments', dep.name, dep.id, doc.departments.includes(dep.id))).join('')}<button>${L('保存资料范围', '資料の閲覧範囲を保存')}</button></form></details>`).join('') || `<p>${L('先添加资料', '資料を追加してください')}</p>`}</section>
 <section class="panel"><h2>SSO · OpenID Connect</h2><p>${L('授权码 + PKCE，仅RS256。按提供方的issuer和sub绑定已有成员，不按邮箱自动合并，不自动提升角色。支持client_secret_post或无客户端密钥的PKCE；配置变化撤销旧SSO会话。', '認可コード + PKCE、RS256のみ。issuerとsubで既存メンバーに結び付け、メールによる自動統合や権限昇格は行いません。client_secret_postまたは秘密鍵なしのPKCEに対応。設定変更時に既存SSOセッションを無効化します。')}</p>
 <p>${L('回调地址', 'コールバックURL')}: <code>${esc(location.origin + sso.callbackPath)}</code></p><p>${L('企业登录标识', '企業ログインID')}: <code>${esc(tenant)}</code></p>
 <form data-action="sso"><input type="hidden" name="revision" value="${sso.revision}">${check('enabled', L('启用SSO', 'SSOを有効化'), 'on', sso.enabled)}<label>${L('提供方网络', 'プロバイダーのネットワーク')}<select name="mode"><option value="cloud" ${c.mode !== 'local' ? 'selected' : ''}>HTTPS ${L('公网', 'パブリック')}</option><option value="local" ${c.mode === 'local' ? 'selected' : ''}>${L('内网／本机测试', '社内／ローカルテスト')}</option></select></label>${['issuer', 'authorizationEndpoint', 'tokenEndpoint', 'jwksUri', 'clientId'].map((k) => input(k, k, c[k] || '')).join('')}${input('clientSecret', L('新客户端密钥（留空保留）', '新しいクライアントシークレット（空欄で維持）'), '', 'password')}${check('clearSecret', L('清除已存客户端密钥', '保存済みシークレットを消去'), 'on', false)}<p>${c.hasSecret ? L('已保存加密密钥', '暗号化済みシークレットあり') : L('未保存客户端密钥', 'シークレット未設定')}</p><button>${L('保存SSO设置', 'SSO設定を保存')}</button></form></section>
 <section class="panel"><h2>${L('SSO身份绑定', 'SSO ID の紐付け')}</h2><form data-action="binding">${input('subject', L('提供方用户sub（不是邮箱）', 'プロバイダーのsub（メールではありません）'))}<label>${L('已有成员', '既存メンバー')}<select name="user">${d.members.map((m) => `<option value="${esc(m.id)}">${esc(m.name + ' · ' + m.email)}</option>`).join('')}</select></label><button>${L('绑定身份', 'IDを紐付け')}</button></form>${sso.bindings.map((b) => `<p>${esc(b.subject)} → ${esc(d.members.find((m) => m.id === b.user)?.name || b.user)} <button data-unbind="${esc(b.subject)}">${L('撤销绑定', '紐付け解除')}</button></p>`).join('')}</section>`);
}
root.addEventListener('change', async (e) => {
  try {
    if (e.target.id === 'language') {
      lang = e.target.value;
      (localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));
      notice('');
      if (departmentData) render();
      else await load();
    } else if (e.target.id === 'tenant') {
      tenant = e.target.value; localStorage.setItem('zz_workspace', tenant);
      aid = '';
      await load();
    } else if (e.target.id === 'assistant') {
      aid = e.target.value;
      await load();
    }
  } catch (e) {
    notice(e.message);
  }
});
root.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target,
    fd = new FormData(f),
    b = Object.fromEntries(fd),
    action = f.dataset.action;
  try {
    if (action === 'createDepartment') await api(base() + '/departments', 'POST', b);
    if (action === 'members')
      await api(base() + '/departments/' + f.dataset.id, 'PUT', {
        revision: Number(b.revision),
        users: fd.getAll('users'),
      });
    if (action === 'scope')
      await api(base() + '/departments/documents', 'PUT', {
        assistant: aid,
        doc: f.dataset.id,
        version: Number(b.version),
        restricted: fd.has('restricted'),
        departments: fd.getAll('departments'),
      });
    if (action === 'sso')
      await api(base() + '/sso', 'PUT', {
        ...b,
        revision: Number(b.revision),
        enabled: fd.has('enabled'),
        clearSecret: fd.has('clearSecret'),
      });
    if (action === 'binding') await api(base() + '/sso/bindings', 'POST', b);
    await load();
    notice(L('已保存', '保存しました'));
  } catch (e) {
    notice(e.message);
  }
});
root.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  try {
    if (b.dataset.deactivate) {
      if (
        !await confirmBox(
          L('停用此部门？资料限制仍保留。', '部門を無効にしますか？資料の制限は維持されます。'),
        )
      )
        return;
      await api(base() + '/departments/' + b.dataset.deactivate, 'DELETE', {
        revision: Number(b.dataset.revision),
      });
      await load();
    }
    if (b.dataset.unbind) {
      await api(base() + '/sso/bindings', 'DELETE', { subject: b.dataset.unbind });
      await load();
    }
  } catch (e) {
    notice(e.message);
  }
});
function notice(text) {
  document.querySelector('#notice').textContent = text;
}
load().catch((e) =>
  shell(`<p>${esc(e.message)}</p><a href="/">${L('返回登录', 'ログインに戻る')}</a>`),
);
