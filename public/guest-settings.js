// 访客入口 settings: whether people without an account may look at this company, and how many questions a day.
// Administrators only (modules/identity/guest.mjs).
import { getLocale, translateMessage } from './i18n.js';
import { esc } from './ui/primitives.js';

const root = document.querySelector('#guest-settings'), notice = document.querySelector('#notice');
const L = (zh, ja, en) => (getLocale() === 'ja' ? ja : getLocale() === 'en' ? en : zh);
let tenant = '', spaces = [], data = null;
async function api(route, method = 'GET', body) {
  const r = await fetch('/api' + route, { method, headers: { 'Content-Type': 'application/json', 'Accept-Language': getLocale() }, body: body === undefined ? undefined : JSON.stringify(body) });
  const v = await r.json();
  if (!r.ok) throw Error(translateMessage(v.error, getLocale()));
  return v;
}
const at = () => '/workspaces/' + tenant + '/guest-access';
function render() {
  document.documentElement.lang = getLocale();
  document.title = L('访客入口', 'ゲスト入口', 'Visitor entrance') + ' · 知筑';
  const link = location.origin + data.path, name = spaces.find((s) => s.id === tenant)?.name || '';
  root.innerHTML = `<main class="content"><h1>${L('访客入口', 'ゲスト入口', 'Visitor entrance')}</h1>
  <section class="panel">
    ${spaces.length > 1 ? `<label>${L('企业', '企業', 'Company')}<select id="tenant">${spaces.map((s) => `<option value="${esc(s.id)}" ${s.id === tenant ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : `<h2>${esc(name)}</h2>`}
    <p>${L('开放后，任何人打开下面的网址，不用登录就能看到这个企业已发布的助手和生产采购数据，并向助手提问。访客不能修改数据和设置，也看不到其他企业。只适合放虚构数据的演示企业。', '公開すると、下の URL を開いた人は誰でもログインなしで、この企業の公開済みアシスタントと生産・購買データを閲覧し、質問できます。データや設定の変更はできず、他の企業も見えません。架空データのデモ企業だけで使ってください。', 'Once open, anyone with the address below can see this company\'s published assistants and production data and ask questions without signing in. Visitors cannot change data or settings and cannot see other companies. Use it only for a demo company with fictional data.')}</p>
    <p><b>${data.enabled ? L('已开放', '公開中', 'Open') : L('未开放', '停止中', 'Closed')}</b>${data.enabled ? ` · <a href="${esc(data.path)}">${esc(link)}</a>` : ''}</p>
    <p>${L('今天：', '本日：', 'Today: ')}${data.today.questions} / ${data.daily} ${L('次提问', '件の質問', 'questions')} · ${data.today.visitors} ${L('位访客', '人の訪問', 'visitors')}</p>
    <form>
      <label>${L('全部访客每天最多提问', '全ゲスト合計の1日の質問上限', 'Questions a day, all visitors together')}<input name="daily" type="number" min="1" max="1000" required value="${data.daily}"></label>
      <label>${L('每位访客每天最多提问', 'ゲスト1人の1日の質問上限', 'Questions a day for each visitor')}<input name="each" type="number" min="1" max="100" required value="${data.each}"></label>
      ${data.enabled ? '' : `<label class="check"><input type="checkbox" name="confirm" required>${L('我确认这个企业里都是可以公开的内容', 'この企業の内容は公開してよいものだけであることを確認しました', 'I confirm everything in this company may be shown publicly')}</label>`}
      <button class="primary">${data.enabled ? L('保存次数', '上限を保存', 'Save the limits') : L('开放访客入口', 'ゲスト入口を公開', 'Open the entrance')}</button>
      ${data.enabled ? `<button type="button" data-close="1">${L('关闭访客入口', 'ゲスト入口を停止', 'Close the entrance')}</button>` : ''}
    </form>
  </section></main>`;
}
async function save(enabled) {
  const f = root.querySelector('form');
  notice.textContent = '';
  try {
    data = await api(at(), 'PUT', { enabled, daily: Number(f.daily.value), each: Number(f.each.value), confirm: true });
    render();
    notice.textContent = L('已保存', '保存しました', 'Saved');
  } catch (error) { notice.textContent = error.message; }
}
root.addEventListener('submit', (e) => { e.preventDefault(); save(true); });
root.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) save(false); });
root.addEventListener('change', async (e) => { if (e.target.id === 'tenant') { tenant = e.target.value; localStorage.setItem('zz_workspace', tenant); data = await api(at()); render(); } });
try {
  spaces = (await api('/me')).workspaces.filter((w) => w.role === 'owner');
  if (!spaces.length) throw Error(L('需要企业管理员权限', '企業管理者の権限が必要です', 'Company administrator permission is required'));
  const saved = localStorage.getItem('zz_workspace');
  tenant = spaces.some((s) => s.id === saved) ? saved : spaces[0].id;
  data = await api(at());
  render();
} catch (error) { root.textContent = error.message; }
