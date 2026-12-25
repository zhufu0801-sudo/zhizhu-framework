// 访客入口: opening this address goes straight to the ask page of the demo company, without signing in.
// Someone who is already signed in keeps their own session. Limits and permissions are the server's
// (modules/identity/guest.mjs); this page only starts the visit.
import { getLocale, setLocale } from './i18n.js';
import { esc } from './ui/primitives.js';

const box = document.querySelector('#guest .ask-boot');
const L = (zh, ja, en) => (getLocale() === 'ja' ? ja : getLocale() === 'en' ? en : zh);
// First visit: the browser's language; after that, whatever the visitor chose.
let chosen = null;
try { chosen = localStorage.getItem('zz_locale'); } catch { /* storage switched off */ }
if (!chosen) setLocale(navigator.language?.startsWith('zh') ? 'zh-CN' : navigator.language?.startsWith('en') ? 'en' : 'ja');
document.documentElement.lang = getLocale();
document.title = L('知筑 · 体验', '知筑 · 体験', 'Zhizhu · Demo');
box.textContent = L('正在进入演示公司…', 'デモ企業を開いています…', 'Opening the demo company…');
try {
  const r = await fetch('/api/guest', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Language': getLocale() }, body: '{}' });
  const v = await r.json();
  if (!r.ok) throw Error(v.error);
  if (v.workspace) {
    localStorage.setItem('zz_workspace', v.workspace);
    sessionStorage.setItem('zz_guest', '1');
  }
  location.replace('/ask');
} catch (error) {
  box.innerHTML = `${esc(error.message)}<br><a href="/?login">${L('用账号登录', 'アカウントでログイン', 'Sign in with an account')}</a>`;
}
