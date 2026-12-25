import {translateMessage} from './i18n.js';
let lang = localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN';
const root = document.querySelector('#sso'),
  L=(z,j,e)=>lang==='ja'?j:lang==='en'?(e??translateMessage(z,'en')):z;
function render() {
  root.innerHTML = `<h1>${L('企业SSO登录', '企業SSOログイン')}</h1><select id="language" aria-label="Language"><option value="zh-CN" ${lang==='zh-CN'?'selected' : ''}>简体中文</option><option value="ja" ${lang === 'ja' ? 'selected' : ''}>日本語</option><option value="en" ${lang==='en'?'selected':''}>English</option></select><p>${L('请输入管理员提供的企业标识，前往公司身份提供方登录。', '管理者から受け取った企業IDを入力し、会社のプロバイダーでログインしてください。')}</p><form><label>${L('企业标识', '企業ID')}<input name="tenant" required maxlength="100"></label><button>${L('继续企业登录', '企業ログインに進む')}</button></form><p id="error" role="alert"></p><a href="/">${L('账号密码登录', 'パスワードでログイン')}</a>`;
}
root.addEventListener('change', (e) => {
  if (e.target.id === 'language') {
    lang = e.target.value;
    (localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));
    render();
  }
});
root.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await fetch('/api/sso/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(e.target))),
      }),
      b = await r.json();
    if (!r.ok) throw Error(b.error);
    location.assign(b.url);
  } catch (e) {
    document.querySelector('#error').textContent = e.message;
  }
});
render();
