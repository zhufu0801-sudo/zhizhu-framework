// 管理: every settings page with a sentence saying what it is for, grouped by what one wants to do.
import { esc } from '../../ui/primitives.js';
import { icon } from '../../ui/icons.js';
import { GROUPS, managePages, may, say } from '../../ui/pages.js';

const root = document.querySelector('#manage'), LANGS = ['zh-CN', 'ja', 'en'];
let lang = localStorage.getItem('zz_portal_locale') || localStorage.getItem('zz_locale') || 'zh-CN', role = '', plugins = [], words = '', failed = '';
if (!LANGS.includes(lang)) lang = 'zh-CN';
const L = (zh, ja, en) => (lang === 'ja' ? ja : lang === 'en' ? en : zh);
document.documentElement.lang = lang;

function rows() {
  const find = words.trim().toLowerCase(), hit = (x) => !find || [...x.title, ...x.about].some((s) => s.toLowerCase().includes(find));
  const groups = GROUPS.map(([id, title]) => [title, managePages(plugins, role).filter((x) => x.group === id && hit(x))]).filter(([, list]) => list.length);
  return groups.length ? groups.map(([title, list]) => `<section><h2>${esc(say(title, lang))}</h2><ul class="manage-list">${list.map((x) => `<li><a href="${x.href}">${icon(x.icon)}<span><b>${esc(say(x.title, lang))}</b><small>${esc(say(x.about, lang))}</small></span></a></li>`).join('')}</ul></section>`).join('')
    : `<p class="muted">${L('没有找到。换个词试试，例如“密钥”“备份”。', '見つかりません。「キー」「バックアップ」など別の言葉でお試しください。', 'Nothing found. Try another word, such as “key” or “backup”.')}</p>`;
}
function render() {
  if (failed) { root.innerHTML = `<main class="manage"><p class="muted">${esc(failed)}</p></main>`; return; }
  if (!role) { root.innerHTML = `<main class="manage"><p class="muted">${L('读取中…', '読み込み中…', 'Loading…')}</p></main>`; return; }
  root.innerHTML = `<main class="manage"><h1>${L('管理', '管理', 'Manage')}</h1>
    <label class="manage-find">${L('想设置什么', '何を設定しますか', 'What do you want to set up?')}<input type="search" id="find" value="${esc(words)}" placeholder="${L('例如：密钥、备份、权限', '例：キー、バックアップ、権限', 'For example: key, backup, access')}"></label>
    <div id="rows">${rows()}</div></main>`;
}
root.addEventListener('input', (e) => { if (e.target.id === 'find') { words = e.target.value; document.querySelector('#rows').innerHTML = rows(); } });
(async () => {
  render();
  try {
    const r = await fetch('/api/me');
    if (r.status === 401) { location.replace('/'); return; }
    const spaces = (await r.json()).workspaces || [], saved = localStorage.getItem('zz_workspace');
    const space = spaces.find((s) => s.id === saved) || spaces[0];
    role = space?.role || 'member';
    if (space) plugins = await fetch('/api/workspaces/' + space.id + '/plugins/pages').then((x) => (x.ok ? x.json() : [])).catch(() => []);
    if (!may(role, 'editor')) failed = L('这里只有管理员和编辑者能用。', 'ここは管理者と編集者だけが使えます。', 'Only administrators and editors use this page.');
  } catch (e) { failed = e.message; }
  render();
})();
