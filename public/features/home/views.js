// The start page: ask, clear what waits for you, open what you need. Nothing else; settings are under 管理.
// Only builds HTML from what it is given, so the same code is checked in tests.
import { esc } from '../../ui/primitives.js';
import { icon } from '../../ui/icons.js';
import { say } from '../../ui/pages.js';

const TILES = 6;
// day: GET /my-day · work: workPages() · trouble: how many settings need a look (administrators) · guide: the
// getting-started steps while the company has no assistant that people can use.
export function homeHtml({ lang, day = null, work = [], trouble = 0, assistants = [], editor = false, guide = '' }) {
  const L = (zh, ja, en) => (lang === 'ja' ? ja : lang === 'en' ? en : zh);
  const waiting = day?.toDecide || [], rows = [
    ...waiting.slice(0, 3).map((a) => ({ href: '/approvals', text: L('批准：', '承認：', 'Approve: ') + say(a.title, lang), more: [a.requester, a.stage].filter(Boolean).join(' · ') })),
    ...(waiting.length > 3 ? [{ href: '/approvals', text: L(`还有 ${waiting.length - 3} 件等你批准`, `ほかに承認待ち ${waiting.length - 3} 件`, `${waiting.length - 3} more to approve`), more: '' }] : []),
    ...(day?.counts?.captures ? [{ href: '/captures', text: L(`确认拍照录入的单据 ${day.counts.captures} 张`, `読み取った伝票 ${day.counts.captures} 件を確認`, `Captured documents to confirm: ${day.counts.captures}`), more: '' }] : []),
    ...(trouble ? [{ href: '/status', text: L(`有 ${trouble} 处设置要处理`, `対応が必要な設定が ${trouble} 件あります`, `${trouble} setting${trouble === 1 ? ' needs' : 's need'} a look`), more: L('只有管理员看得到', '管理者にだけ表示', 'Shown to administrators only') }] : []),
  ];
  const tile = (x) => `<a class="home-tile" href="${esc(x.href)}">${icon(x.icon)}<b>${esc(say(x.title, lang))}</b><span>${esc(say(x.about, lang))}</span></a>`;
  // The notices and the reader's own list are a click away in the bell and below; as tiles they would only repeat it.
  const tiles = work.filter((x) => !['notifications', 'me'].includes(x.id));
  return `<div class="home">
    ${assistants.length ? `<section aria-labelledby="home-ask"><h1 id="home-ask">${L('想知道什么，直接问', '知りたいことをそのまま質問', 'Ask what you want to know')}</h1>
      <form class="home-ask" data-form="askHome"><input name="question" maxlength="2000" autocomplete="off" required aria-label="${L('你的问题', '質問', 'Your question')}" placeholder="${L('例如：哪些物料快缺货了？', '例：在庫が少なくなっている品目は？', 'For example: which items are running low?')}"><button class="primary">${L('提问', '質問する', 'Ask')}</button></form></section>`
      : `<h1>${L('先准备好一个助手', 'まずアシスタントを用意', 'First, set up an assistant')}</h1>`}
    ${guide}
    ${!assistants.length && !guide ? `<p class="muted">${editor ? `<a href="/?page=assistants">${L('去创建助手', 'アシスタントを作成', 'Create an assistant')}</a>` : L('还没有可以提问的助手，请联系管理员。', '質問できるアシスタントがまだありません。管理者に連絡してください。', 'There is no assistant to ask yet; contact an administrator.')}</p>` : ''}
    <section aria-labelledby="home-todo"><div class="home-head"><h2 id="home-todo">${L('等你处理', '対応待ち', 'Waiting for you')}</h2><a href="/me">${L('全部待办', 'すべて見る', 'See all')}</a></div>
      ${rows.length ? `<ul class="home-todo">${rows.map((r) => `<li><a href="${r.href}"><span>${esc(r.text)}</span>${r.more ? `<small>${esc(r.more)}</small>` : ''}${icon('chevron')}</a></li>`).join('')}</ul>` : `<p class="home-none">${L('现在没有要你处理的事。', '現在、対応が必要なものはありません。', 'Nothing is waiting for you.')}</p>`}</section>
    <section aria-labelledby="home-do"><div class="home-head"><h2 id="home-do">${L('你可以做什么', 'できること', 'What you can do')}</h2></div>
      <div class="home-tiles">${tiles.slice(0, TILES).map(tile).join('')}</div>
      ${tiles.length > TILES ? `<details class="home-more"><summary>${L(`其他 ${tiles.length - TILES} 个功能`, `その他 ${tiles.length - TILES} 件`, `${tiles.length - TILES} more`)}</summary><div class="home-tiles">${tiles.slice(TILES).map(tile).join('')}</div></details>` : ''}</section>
  </div>`;
}
