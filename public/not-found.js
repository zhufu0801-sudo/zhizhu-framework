// An address that does not exist (a mistyped or old link): said in the reader's language, with the way on.
import './ui/page-title.js';
const lang = localStorage.getItem('zz_portal_locale') || localStorage.getItem('zz_locale') || (/^ja/.test(navigator.language) ? 'ja' : /^zh/.test(navigator.language) ? 'zh-CN' : 'en');
const L = (zh, ja, en) => (lang === 'ja' ? ja : lang === 'en' ? en : zh);
document.documentElement.lang = lang;
const add = (tag, text, props = {}) => document.getElementById('not-found').append(Object.assign(document.createElement(tag), { textContent: text, ...props }), ' ');
add('h1', L('没有这个页面', 'ページが見つかりません', 'Page not found'));
add('p', L('地址可能打错了，或者这个功能已经停用、改了位置。', 'アドレスが間違っているか、機能が停止・移動した可能性があります。', 'The address may be wrong, or the feature was turned off or moved.'));
add('a', L('回到首页', 'ホームへ', 'Go to the start page'), { href: '/', className: 'button primary' });
