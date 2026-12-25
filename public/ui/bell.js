// The notification bell: unread count, the latest notices, "mark all read", and a way to the settings.
// A page puts <span id="zz-bell-slot"></span> where the bell belongs; without one it joins the back bar
// of standalone pages, or floats at the top right. It follows the company chosen last (zz_workspace).
const TEXT = {
  'zh-CN': { title: '通知', none: '没有通知', all: '全部标为已读', more: '查看全部' },
  ja: { title: '通知', none: '通知はありません', all: 'すべて既読にする', more: 'すべて表示' },
  en: { title: 'Notifications', none: 'No notifications', all: 'Mark all read', more: 'See all' },
};
const lang = () => {
  const l = document.documentElement.lang || localStorage.getItem('zz_locale') || 'zh-CN';
  return l.startsWith('ja') ? 'ja' : l.startsWith('en') ? 'en' : 'zh-CN';
};
const T = () => TEXT[lang()];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pick = (title) => (typeof title === 'string' ? title : title?.[lang()] || title?.['zh-CN'] || '');
const ago = (iso) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  const l = lang();
  if (s < 60) return l === 'ja' ? 'たった今' : l === 'en' ? 'just now' : '刚刚';
  const m = Math.floor(s / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d) return d + (l === 'ja' ? '日前' : l === 'en' ? 'd ago' : ' 天前');
  if (h) return h + (l === 'ja' ? '時間前' : l === 'en' ? 'h ago' : ' 小时前');
  return m + (l === 'ja' ? '分前' : l === 'en' ? 'm ago' : ' 分钟前');
};

// A matter that came back while unread is one entry; how often it came is said beside the time.
const times = (n) => (n > 1 ? ' · ' + (lang() === 'ja' ? n + ' 回目' : lang() === 'en' ? n + ' times' : '已提醒 ' + n + ' 次') : '');
let tenant = '', unread = 0, items = [], open = false, stopped = false;
async function api(path, method = 'GET', body) {
  const r = await fetch('/api/workspaces/' + tenant + '/notifications' + path, { method, keepalive: method !== 'GET', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (r.status === 401 || r.status === 403) { stopped = true; throw Error(''); }
  if (!r.ok) throw Error('');
  return r.json();
}
async function findTenant() {
  const saved = localStorage.getItem('zz_workspace');
  const r = await fetch('/api/me');
  if (!r.ok) return '';
  const me = await r.json();
  if (me.user?.guest) return ''; // visitors have no notifications
  const spaces = (me.workspaces || []).filter((w) => w.role !== 'implementer');
  return spaces.some((w) => w.id === saved) ? saved : spaces[0]?.id || '';
}

const style = document.createElement('style');
style.textContent = `
.zz-bell{position:relative;display:inline-flex;font:13px/1.4 system-ui,-apple-system,"Segoe UI","Microsoft YaHei","Hiragino Sans",sans-serif;color:#1d1d1f}
.zz-bell.float{position:fixed;top:10px;right:12px;z-index:900}
.zz-bell.in-bar{margin-left:auto}
.zz-bell>button{position:relative;width:34px;height:34px;min-width:0;border-radius:50% !important;border:1px solid rgba(0,0,0,.08);background:#fff;cursor:pointer;display:grid;place-items:center;padding:0;color:inherit}
.zz-bell>button:hover{background:#f2f2f4}
.zz-bell>button:focus-visible{outline:2px solid #2563eb;outline-offset:2px}
.zz-bell svg{width:17px;height:17px}
.zz-bell .n{position:absolute;top:-3px;right:-4px;min-width:17px;height:17px;padding:0 4px;border-radius:9px;background:#d93025;color:#fff;font-size:11px;font-weight:600;line-height:17px;text-align:center}
.zz-bell .zz-pop{position:absolute;top:40px;right:0;width:min(360px,92vw);max-height:70vh;overflow:auto;background:#fff;border:1px solid rgba(0,0,0,.1);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.14);z-index:901}
.zz-bell .head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid rgba(0,0,0,.07);position:sticky;top:0;background:#fff}
.zz-bell .head b{flex:1;font-size:14px}
.zz-bell .head button,.zz-bell .head a{border:0;background:none;color:#2563eb;cursor:pointer;font:inherit;padding:2px 4px;text-decoration:none}
.zz-bell ul{list-style:none;margin:0;padding:0}
.zz-bell li a{display:block;padding:10px 12px;border-bottom:1px solid rgba(0,0,0,.05);color:inherit;text-decoration:none}
.zz-bell li a:hover{background:#f6f6f8}
.zz-bell li.unread a{background:#f2f7ff}
.zz-bell li .t{font-weight:600;display:block}
.zz-bell li .b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:#555;margin-top:2px}
.zz-bell li .w{color:#888;font-size:12px}
.zz-bell .empty{padding:18px 12px;color:#888;text-align:center}
@media print{.zz-bell{display:none}}`;
document.head.append(style);

const box = document.createElement('div');
box.className = 'zz-bell';
const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
// The list hangs from the bell's right edge. When the bell sits near the left of a narrow screen
// (a phone), that would push the list off the screen: slide it back inside.
function fitPop() {
  const pop = box.querySelector('.zz-pop');
  if (!pop) return;
  pop.style.right = '';
  const overflow = 8 - pop.getBoundingClientRect().left;
  if (overflow > 0) pop.style.right = -overflow + 'px';
}
window.addEventListener('resize', fitPop);
function draw() {
  const t = T();
  box.innerHTML = `<button type="button" aria-haspopup="true" aria-expanded="${open}" aria-label="${esc(t.title + (unread ? ' (' + unread + ')' : ''))}" title="${esc(t.title)}">${ICON}${unread ? `<span class="n">${unread > 99 ? '99+' : unread}</span>` : ''}</button>${open ? `<div class="zz-pop" role="dialog" aria-label="${esc(t.title)}"><div class="head"><b>${esc(t.title)}</b>${unread ? `<button type="button" data-bell="all">${esc(t.all)}</button>` : ''}<a href="/notifications">${esc(t.more)}</a></div>${items.length ? `<ul>${items.map((n) => `<li class="${n.read ? '' : 'unread'}"><a href="${esc(n.link || '/notifications')}" data-bell-item="${esc(n.id)}"><span class="t">${esc(pick(n.title))}</span>${n.body ? `<span class="b">${esc(pick(n.body))}</span>` : ''}<span class="w">${esc(ago(n.created) + times(n.count))}</span></a></li>`).join('')}</ul>` : `<p class="empty">${esc(t.none)}</p>`}</div>` : ''}`;
  fitPop();
}
// Called on every change of the page: it must not move the bell when it is already where it belongs,
// or moving it would be a change of its own and never end.
function place() {
  const slot = document.getElementById('zz-bell-slot'), bar = document.querySelector('.zz-backbar');
  const target = slot || bar || document.body;
  if (box.isConnected && box.parentElement === target) return;
  box.classList.remove('float', 'in-bar');
  if (slot) slot.append(box);
  else if (bar) { box.classList.add('in-bar'); bar.append(box); }
  else { box.classList.add('float'); document.body.append(box); }
}
async function refresh(full) {
  if (stopped || !tenant) return;
  try {
    const saved = localStorage.getItem('zz_workspace');
    if (saved && saved !== tenant) { tenant = await findTenant(); items = []; }
    if (full) { const v = await api(''); items = v.items; unread = v.unread; }
    else unread = (await api('/count')).unread;
    draw();
  } catch {}
}
box.addEventListener('click', async (e) => {
  const all = e.target.closest('[data-bell="all"]'), item = e.target.closest('[data-bell-item]');
  if (all) { e.preventDefault(); await api('/read', 'POST', { all: true }).catch(() => {}); items = items.map((n) => ({ ...n, read: true })); unread = 0; draw(); return; }
  if (item) { await api('/read', 'POST', { ids: [item.dataset.bellItem] }).catch(() => {}); return; }
  if (e.target.closest('button[aria-haspopup]')) { open = !open; draw(); if (open) await refresh(true); }
});
// The path is taken at the click: the button clicked may already have been redrawn.
document.addEventListener('click', (e) => { if (open && !e.composedPath().includes(box)) { open = false; draw(); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { open = false; draw(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(open); });
// Pages that redraw themselves drop the bell's slot; put it back, and follow a change of company or language.
new MutationObserver(() => { if (tenant) place(); else if (document.getElementById('zz-bell-slot')) start(); }).observe(document.body, { childList: true, subtree: true });
let shownLang = lang();
new MutationObserver(() => { if (lang() !== shownLang) { shownLang = lang(); draw(); } }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
window.addEventListener('storage', async (e) => { if (e.key === 'zz_workspace') { tenant = await findTenant(); refresh(open); } });

// Started once signed in: right away on most pages, or when the workspace appears after signing in.
let starting = null, timer = null;
function start() {
  starting ||= (async () => {
    tenant = await findTenant().catch(() => '');
    if (!tenant) { starting = null; return; }
    stopped = false;
    draw();
    place();
    await refresh(false);
    timer ||= setInterval(() => { if (!document.hidden) refresh(open); }, 60000);
  })();
  return starting;
}
start();
