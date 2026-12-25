// The menu every page of 知筑 shares: six entries on the left, and a line on top saying where one is and what the
// page is for. Pages used to have their own headers with different links, and the workbench's list of 47 entries was
// only on the workbench; opening any page felt like leaving for another site.
//
// A standalone page gets it through back-nav.js, the workbench (app.js) and the ask page import it themselves. It
// draws at once from what the last page knew (sessionStorage), then asks the server again. Nobody signed in, a
// visitor of the demo company or maintenance staff: no menu, the page stays as it is (startMenu answers false).
import { icon } from './icons.js';
import { esc } from './primitives.js';
import { PAGES, GROUPS, closedTo, managePages, may, pageAt, say, workPages } from './pages.js';
import { noAccessHtml } from './no-access.js';

const LANGS = ['zh-CN', 'ja', 'en'], CACHE = 'zz_menu';
const TEXT = {
  work: ['业务', '業務', 'Business'], manage: ['管理', '管理', 'Manage'], open: ['打开菜单', 'メニューを開く', 'Open the menu'], close: ['关闭菜单', 'メニューを閉じる', 'Close the menu'],
  menu: ['主菜单', 'メインメニュー', 'Main menu'], company: ['企业', '企業', 'Company'], lang: ['界面语言', '表示言語', 'Language'], staff: ['员工看到的页面', '従業員ページ', 'What employees see'],
  out: ['退出', 'ログアウト', 'Sign out'], back: ['返回', '戻る', 'Back'], join: ['加入其他企业', '別の企業に参加', 'Join another company'],
};
const written = typeof document === 'undefined' ? '' : document.documentElement.lang;
const lang = () => { const now = document.documentElement.lang, l = (now !== written && now) || localStorage.getItem('zz_portal_locale') || localStorage.getItem('zz_locale') || now || 'zh-CN'; return l.startsWith('ja') ? 'ja' : l.startsWith('en') ? 'en' : 'zh-CN'; };
const t = (key) => say(TEXT[key], lang());

const STYLE = `
.zz-menu,.zz-top{font:14px/1.5 -apple-system,BlinkMacSystemFont,'SF Pro Text','PingFang SC','Hiragino Sans','Segoe UI','Microsoft YaHei UI','Microsoft YaHei',sans-serif;color:#1d1d1f;letter-spacing:0;text-align:left}
.zz-menu *,.zz-top *{box-sizing:border-box}
.zz-menu{position:fixed;left:0;top:0;bottom:0;width:216px;z-index:9;background:#ececf0;border-right:1px solid rgba(0,0,0,.08);padding:14px 10px 12px;display:flex;flex-direction:column;gap:2px;overflow-y:auto;overscroll-behavior:contain}
.zz-menu select{width:100%;margin:0 0 10px;min-height:34px;border:0;border-radius:8px;background-color:rgba(0,0,0,.05);color:inherit;font:inherit;font-weight:600;padding:5px 8px}
.zz-menu .co{font-weight:600;padding:5px 8px;margin:0 0 10px}
.zz-menu a,.zz-menu summary,.zz-menu button{display:flex;align-items:center;gap:10px;width:100%;min-height:36px;margin:0;padding:7px 10px;border:0;border-radius:8px;background:none;color:#1d1d1f;font:inherit;font-weight:400;text-decoration:none;text-align:left;cursor:pointer;list-style:none;box-shadow:none}
.zz-menu summary::-webkit-details-marker{display:none}
.zz-menu a:hover,.zz-menu summary:hover,.zz-menu button:hover{background:rgba(0,0,0,.05);color:#1d1d1f;text-decoration:none}
.zz-menu a[aria-current]{background:rgba(0,0,0,.09);font-weight:600}
.zz-menu :focus-visible,.zz-top :focus-visible{outline:2px solid #0071e3;outline-offset:1px}
.zz-menu .icon{width:18px;height:18px;color:#0071e3;flex:0 0 auto}
.zz-menu .n{margin-left:auto;min-width:20px;padding:0 6px;border-radius:10px;background:#d93025;color:#fff;font-size:12px;font-weight:600;line-height:20px;text-align:center}
.zz-menu summary .icon:last-child{margin-left:auto;width:14px;height:14px;color:#6e6e73;transition:transform .15s;transform:rotate(-90deg)}
.zz-menu details[open]>summary .icon:last-child{transform:none}
.zz-menu details a{padding-left:38px;min-height:32px;padding-top:5px;padding-bottom:5px;color:#3a3a3c}
.zz-menu details{margin:0;padding:0;border:0;background:none}
.zz-menu .foot{margin-top:auto;padding-top:14px;font-size:13px;color:#6e6e73}
.zz-menu .foot select{font-weight:400;margin:4px 0}
.zz-menu .foot a,.zz-menu .foot button{color:#3a3a3c;min-height:32px;padding:5px 10px}
.zz-menu .foot p{margin:6px 10px 0;overflow-wrap:anywhere}
.zz-top{display:flex;align-items:center;gap:10px;min-height:48px;padding:7px 20px;background:rgba(255,255,255,.86);border-bottom:1px solid rgba(0,0,0,.08);position:sticky;top:0;z-index:8;-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
.zz-top .where{min-width:0;flex:1;display:flex;align-items:baseline;gap:4px 12px;flex-wrap:wrap}
.zz-top .where b{font-size:15px;font-weight:600;white-space:nowrap}
.zz-top .where span{color:#6e6e73;font-size:13px;min-width:0}
.zz-top button.open,.zz-top button.back{display:grid;place-items:center;width:36px;height:36px;min-width:36px;min-height:36px;margin:0;padding:0;border:0;border-radius:8px;background:rgba(0,0,0,.05);color:inherit;cursor:pointer;font:inherit}
.zz-top button.open:hover,.zz-top button.back:hover{background:rgba(0,0,0,.09)}
.zz-top button.open{display:none}
.zz-shade{display:none}
html.zz-framed body{padding-left:216px}
html.zz-framed.zz-rail body{padding-left:58px}
html.zz-framed.zz-rail .zz-menu{width:58px;padding-left:8px;padding-right:8px;overflow:hidden}
html.zz-framed.zz-rail .zz-menu:hover,html.zz-framed.zz-rail .zz-menu:focus-within{width:216px;overflow-y:auto;box-shadow:0 12px 40px rgba(0,0,0,.16)}
html.zz-framed.zz-rail .zz-menu:not(:hover):not(:focus-within) :is(.co,select,.foot,details a,.label){display:none}
html.zz-framed.zz-rail .zz-menu:not(:hover):not(:focus-within) :is(a,summary){justify-content:center;gap:0;padding-left:0;padding-right:0}
html.zz-framed.zz-rail .zz-menu:not(:hover):not(:focus-within) .n{position:absolute;margin:-22px 0 0 22px;min-width:16px;line-height:16px;font-size:10px;padding:0 4px}
html.zz-framed.zz-rail .zz-menu:not(:hover):not(:focus-within) summary .icon:last-child{display:none}
html.zz-framed header:has(>strong):has(>nav){display:none}
html.zz-framed :is(label:has(>#tenant),label:has(>#language),label:has(>#locale),label:has(>#workspace),#tenant,#language,#locale){display:none}
@media(max-width:819px){
  html.zz-framed body,html.zz-framed.zz-rail body{padding-left:0}
  html.zz-framed .zz-menu,html.zz-framed.zz-rail .zz-menu{width:min(284px,84vw);padding:14px 10px calc(14px + env(safe-area-inset-bottom));overflow-y:auto;transform:translateX(-102%);visibility:hidden;transition:transform .2s ease,visibility 0s linear .2s}
  html.zz-framed.zz-menu-open .zz-menu{z-index:950;transform:none;visibility:visible;transition:transform .2s ease,visibility 0s;box-shadow:0 0 40px rgba(0,0,0,.2)}
  html.zz-framed.zz-menu-open .zz-shade{display:block;position:fixed;inset:0;background:rgba(0,0,0,.28);z-index:940;border:0;border-radius:0;margin:0;padding:0;width:auto;height:auto}
  .zz-menu a,.zz-menu summary,.zz-menu button{min-height:44px}
  .zz-menu details a{min-height:40px}
  .zz-top{padding:7px 12px}
  .zz-top button.open{display:grid}
  .zz-top button.back{display:none}
  .zz-top .where{display:block}
  .zz-top .where b,.zz-top .where span{display:block}
  .zz-top .where span{font-size:12px;line-height:1.4}
}
@media(max-width:819px) and (pointer:coarse){.zz-menu select{font-size:16px}}
@media(prefers-reduced-motion:reduce){.zz-menu,.zz-menu *{transition:none!important}}
html.zz-no-access body>:not(.zz-menu,.zz-top,.zz-shade,.zz-no-access-note){display:none!important}
@media print{.zz-menu,.zz-top,.zz-shade{display:none!important}html.zz-framed body{padding-left:0!important}}`;

let state = null, shown = '', extra = '', drawn = '', started = null, out = false;
const here = () => pageAt(location.pathname, shown);
// Pages of the business group: the plugins' pages and the everyday pages of 知筑 itself.
export const workOf = (s) => workPages(s?.plugins, s?.role);
function whereNow() {
  const same = (x) => x.href.replace(/\.html$/, '') === location.pathname.replace(/\.html$/, '');
  const page = here() || managePages(state?.plugins, state?.role).find(same);
  if (page) return { page, title: say(page.title, lang()), about: say(page.about, lang()), group: page.group };
  const work = workOf(state).find(same);
  return work ? { page: work, title: say(work.title, lang()), about: say(work.about, lang()), group: 'work' } : { page: null, title: '', about: '', group: '' };
}
// The group a page of 管理 belongs to is in its line on top, so one knows the way back.
const crumb = (w) => (GROUPS.some(([id]) => id === w.group) ? t('manage') + ' › ' : w.group === 'work' ? t('work') + ' › ' : '') + w.title + (extra ? ' › ' + extra : '');

function menuHtml() {
  const w = whereNow(), inManage = GROUPS.some(([id]) => id === w.group), link = (x, on, n = 0) =>
    `<a href="${esc(x.href)}" ${on ? 'aria-current="page"' : ''} title="${esc(say(x.about, lang()))}">${icon(x.icon)}<span class="label">${esc(say(x.title, lang()))}</span>${n ? `<span class="n">${n > 99 ? '99+' : n}</span>` : ''}</a>`;
  const main = PAGES.filter((x) => x.group === 'main' && may(state.role, x.role)), work = workOf(state);
  const business = work.length ? `<details ${w.group === 'work' ? 'open' : ''}><summary>${icon('inventory')}<span class="label">${t('work')}</span>${icon('chevron')}</summary>${work.map((x) => `<a href="${esc(x.href)}" ${x.id === w.page?.id ? 'aria-current="page"' : ''}>${esc(say(x.title, lang()))}</a>`).join('')}</details>` : '';
  const company = state.spaces.find((s) => s.id === state.tenant);
  return `${state.spaces.length > 1 ? `<select id="zz-company" aria-label="${t('company')}">${state.spaces.map((s) => `<option value="${esc(s.id)}" ${s.id === state.tenant ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : `<div class="co">${esc(company?.name || '知筑')}</div>`}
  ${main.map((x) => link(x, x.id === w.page?.id || (x.id === 'manage' && inManage), x.id === 'approvals' ? state.waiting : 0) + (x.id === 'approvals' ? business : '')).join('')}
  <div class="foot">${state.role === 'member' ? '' : `<a href="/portal" target="_blank" rel="noopener">${t('staff')}</a>`}
   <select id="zz-lang" aria-label="${t('lang')}">${[['zh-CN', '简体中文'], ['ja', '日本語'], ['en', 'English']].map(([v, n]) => `<option value="${v}" ${v === lang() ? 'selected' : ''}>${n}</option>`).join('')}</select>
   <a href="/account">${esc(state.name)}</a><button type="button" data-menu="out">${t('out')}</button></div>`;
}
function topHtml() {
  const w = whereNow(), back = w.group !== 'main' && cameFromSite();
  return `<button type="button" class="open" data-menu="open" aria-label="${t('open')}" aria-controls="zz-menu" aria-expanded="false">${icon('sidebar')}</button>
  ${back ? `<button type="button" class="back" data-menu="back" aria-label="${t('back')}" title="${t('back')}">←</button>` : ''}
  <div class="where"><b>${esc(crumb(w) || document.title.split(' · ')[0])}</b>${w.about ? `<span>${esc(w.about)}</span>` : ''}</div><span id="zz-bell-slot"></span>`;
}
const cameFromSite = () => { try { return history.length > 1 && !!document.referrer && new URL(document.referrer).origin === location.origin; } catch { return false; } };

function draw() {
  if (!state) return;
  const next = menuHtml() + '\u0000' + topHtml();
  if (next === drawn) return;
  drawn = next;
  let menu = document.getElementById('zz-menu');
  if (!menu) {
    if (!document.getElementById('zz-menu-style')) document.head.append(Object.assign(document.createElement('style'), { id: 'zz-menu-style', textContent: STYLE }));
    menu = Object.assign(document.createElement('aside'), { id: 'zz-menu', className: 'zz-menu' });
    const top = Object.assign(document.createElement('div'), { className: 'zz-top' }), shade = Object.assign(document.createElement('button'), { className: 'zz-shade', type: 'button' });
    shade.dataset.menu = 'close';
    document.body.prepend(menu, shade, top);
    document.documentElement.classList.add('zz-framed');
    menu.addEventListener('click', act); top.addEventListener('click', act); shade.addEventListener('click', act);
    menu.addEventListener('change', choose);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggle(false); });
  }
  document.documentElement.classList.toggle('zz-rail', !!(here() || whereNow().page)?.rail || document.documentElement.hasAttribute('data-rail'));
  // Kept open or closed as the reader left it while the counts change.
  const open = menu.querySelector('details')?.open;
  menu.innerHTML = menuHtml();
  menu.setAttribute('aria-label', t('menu'));
  if (open && menu.querySelector('details')) menu.querySelector('details').open = true;
  document.querySelector('.zz-shade').setAttribute('aria-label', t('close'));
  const top = document.querySelector('.zz-top'), bell = document.querySelector('.zz-bell');
  top.innerHTML = topHtml();
  if (bell) document.getElementById('zz-bell-slot').append(bell);
  sayClosed();
  measure();
}
// A page this role cannot use: one plain sentence in its place. The workbench (/) sends people home by itself.
function sayClosed() {
  const need = location.pathname === '/' ? '' : closedTo(here(), state.role);
  document.documentElement.classList.toggle('zz-no-access', !!need);
  let note = document.querySelector('.zz-no-access-note');
  if (!need) return note?.remove();
  if (!note) document.body.append(note = Object.assign(document.createElement('main'), { className: 'zz-no-access-note' }));
  note.innerHTML = noAccessHtml(lang(), need);
}
// Pages with their own column or full-height layout leave this much room for the line on top.
const measure = () => { const top = document.querySelector('.zz-top'); if (top) document.documentElement.style.setProperty('--zz-top', top.offsetHeight + 'px'); };
addEventListener('resize', measure);
function toggle(open) {
  const root = document.documentElement, was = root.classList.contains('zz-menu-open');
  if (open === was) return;
  root.classList.toggle('zz-menu-open', open);
  const button = document.querySelector('.zz-top .open');
  button?.setAttribute('aria-expanded', String(open));
  if (open) document.querySelector('.zz-menu a')?.focus(); else button?.focus();
}
async function act(e) {
  const what = e.target.closest('[data-menu]')?.dataset.menu;
  if (what === 'open') toggle(true);
  else if (what === 'close') toggle(false);
  else if (what === 'back') history.back();
  else if (what === 'out') {
    await fetch('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
    sessionStorage.removeItem(CACHE);
    location.assign('/');
  }
}
function choose(e) {
  const el = e.target;
  if (el.id === 'zz-lang' && LANGS.includes(el.value)) { localStorage.setItem('zz_locale', el.value); localStorage.setItem('zz_portal_locale', el.value); location.reload(); }
  // Another company may not have this plugin or record: business pages start again from the start page.
  if (el.id === 'zz-company') { localStorage.setItem('zz_workspace', el.value); location.assign(location.pathname.startsWith('/plugins/') || location.pathname === '/' ? '/' : location.pathname); }
}
const read = async (path) => { const r = await fetch('/api' + path); if (!r.ok) throw Object.assign(Error(''), { status: r.status }); return r.json(); };
async function load() {
  const me = await read('/me');
  if (me.user?.guest) return null;
  const spaces = (me.workspaces || []).filter((w) => w.role !== 'implementer');
  if (!spaces.length) return null;
  const saved = localStorage.getItem('zz_workspace'), tenant = spaces.some((s) => s.id === saved) ? saved : spaces[0].id;
  // Written down also when nobody chose: the first change of company has to know which one is being left.
  if (!saved) localStorage.setItem('zz_workspace', tenant);
  const [plugins, day] = await Promise.all([read('/workspaces/' + tenant + '/plugins/pages').catch(() => []), read('/workspaces/' + tenant + '/my-day').catch(() => null)]);
  return { user: me.user.id, name: me.user.name || me.user.email || '', role: spaces.find((s) => s.id === tenant).role, tenant, spaces: spaces.map((s) => ({ id: s.id, name: s.name })), plugins, waiting: day?.counts?.toDecide || 0 };
}
// Whether the last look found nobody signed in.
export const signedOut = () => out;
// Shows the menu if somebody is signed in. Answers whether there is one.
export function startMenu() {
  if (started) return started;
  try { const kept = JSON.parse(sessionStorage.getItem(CACHE) || 'null'); if (kept?.spaces?.length && kept.tenant === (localStorage.getItem('zz_workspace') || kept.tenant)) { state = kept; draw(); } } catch { /* asked anew below */ }
  started = refreshMenu();
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshMenu(); });
  return started;
}
export async function refreshMenu() {
  let next = null;
  try { next = await load(); out = false; } catch (e) { out = e.status === 401; if (state && e.status !== 401 && e.status !== 403) return true; }
  if (!next) { stopMenu(); return false; }
  state = next;
  try { sessionStorage.setItem(CACHE, JSON.stringify(next)); } catch { /* full: drawn from the server next time */ }
  draw();
  return true;
}
export function stopMenu() {
  state = null; drawn = ''; started = null;
  try { sessionStorage.removeItem(CACHE); } catch { /* nothing kept */ }
  document.documentElement.classList.remove('zz-framed', 'zz-rail', 'zz-menu-open', 'zz-no-access');
  document.documentElement.style.removeProperty('--zz-top');
  for (const el of document.querySelectorAll('.zz-menu,.zz-shade,.zz-top,.zz-no-access-note')) el.remove();
}
// The workbench changes its page without loading: which page is shown, and what is open on it.
export function menuAt(page, detail = '') { shown = page; extra = detail; toggle(false); draw(); }
export const menuState = () => state;
