// What every standalone page has around it. Somebody signed in gets the menu shared by all pages (menu.js). Without
// it (a visitor of the demo company, maintenance staff, the employee portal's readers) there is a slim bar: "back"
// to the page the person came from, and "home" to the main screen they started from. Each page only adds
// <script type="module" src="/ui/back-nav.js"></script>; nothing here touches the page's own content.
// A page with its own way back for those readers says so with <html data-own-back>.
import './bell.js';
import './reveal.js';
import './fit-tables.js';
import './page-title.js';
import './company-language.js';
import { startMenu, signedOut } from './menu.js';
import { signInFirst } from './sign-in-first.js';

const HOME_KEY = 'zz_home';
const here = location.pathname;
// The two main screens remember themselves as "home" for the pages opened from them.
if (here === '/' || here === '/index.html') sessionStorage.setItem(HOME_KEY, '/');
if (here === '/portal' || here === '/portal.html') sessionStorage.setItem(HOME_KEY, '/portal');
const home = sessionStorage.getItem(HOME_KEY) === '/portal' ? '/portal' : '/';
const onHome = here === home || here === home + '.html' || (home === '/' && here === '/index.html');

const TEXT = {
  'zh-CN': { back: '返回上一页', work: '回到工作台', portal: '回到员工入口' },
  ja: { back: '前のページに戻る', work: 'ワークスペースに戻る', portal: '従業員ポータルに戻る' },
  en: { back: 'Back', work: 'Back to the workspace', portal: 'Back to the employee portal' },
};
// <html lang> is what the file says until the page's own script has set it: until then, the reader's choice.
const written = document.documentElement.lang;
const language = () => {
  const now = document.documentElement.lang, lang = (now !== written && now) || localStorage.getItem('zz_portal_locale') || localStorage.getItem('zz_locale') || now || 'zh-CN';
  return lang.startsWith('ja') ? 'ja' : lang.startsWith('en') ? 'en' : 'zh-CN';
};
// Came here from another page of this site in this tab: go back to it; otherwise there is nothing to go back to.
const cameFromSite = () => {
  try { return history.length > 1 && !!document.referrer && new URL(document.referrer).origin === location.origin; } catch { return false; }
};

// The portal is the employees' own page and stays as simple as it is.
// These pages are for people who are not signed in (yet); every other one asks them to sign in and comes back to it.
const OPEN_PAGES = new Set(['/account', '/activate', '/employees', '/access', '/sso', '/setup', '/guest', '/portal', '/operations']);
if (!onHome && here !== '/portal') startMenu().then((framed) => {
  if (!framed && signedOut() && !OPEN_PAGES.has(here.replace(/\.html$/, ''))) return signInFirst();
  if (!framed && !document.documentElement.hasAttribute('data-own-back')) backBar();
});
function backBar() {
  if (document.querySelector('.zz-backbar')) return;
  const style = document.createElement('style');
  style.textContent = `
.zz-backbar{display:flex;gap:6px;align-items:center;padding:8px 16px 0;font:13px/1.4 system-ui,-apple-system,"Segoe UI","Microsoft YaHei","Hiragino Sans",sans-serif}
.zz-backbar a,.zz-backbar button{display:inline-flex;align-items:center;gap:5px;border:0;border-radius:7px;background:rgba(0,0,0,.05);color:inherit;padding:5px 11px;font:inherit;cursor:pointer;text-decoration:none}
.zz-backbar a:hover,.zz-backbar button:hover{background:rgba(0,0,0,.09)}
.zz-backbar a:focus-visible,.zz-backbar button:focus-visible{outline:2px solid #2563eb;outline-offset:2px}
@media print{.zz-backbar{display:none}}`;
  document.head.append(style);
  const bar = document.createElement('nav');
  bar.className = 'zz-backbar';
  const back = document.createElement('button'),
    main = document.createElement('a');
  back.type = 'button';
  main.href = home;
  back.addEventListener('click', () => (cameFromSite() ? history.back() : location.assign(home)));
  const label = () => {
    const t = TEXT[language()];
    bar.setAttribute('aria-label', t.back);
    back.textContent = '← ' + t.back;
    main.textContent = '⌂ ' + (home === '/portal' ? t.portal : t.work);
  };
  label();
  bar.append(back, main);
  document.body.prepend(bar);
  // Pages switch language without reloading; they set <html lang>, and the bar follows.
  new MutationObserver(label).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
}
