// D8: the language a text is written in, judged from its letters: kana → Japanese; Chinese characters without
// kana → Chinese; otherwise English. Shared by the answer pages (to say a source's original language) and the
// server (modules/knowledge/bilingual.mjs has the same rule; a test checks they agree).
export function langOf(text){
  const s=String(text||'').slice(0,4000);
  const kana=(s.match(/[぀-ヿ]/g)||[]).length,han=(s.match(/[一-鿿]/g)||[]).length,latin=(s.match(/[A-Za-z]/g)||[]).length;
  if(kana>=3&&kana>=han*0.05)return 'ja';
  if(han>=3)return 'zh-CN';
  return latin>=3?'en':'';
}
const NAME={'zh-CN':{'zh-CN':'中文原文',ja:'日文原文',en:'英文原文'},ja:{'zh-CN':'中国語の原文',ja:'日本語の原文',en:'英語の原文'},en:{'zh-CN':'Chinese original',ja:'Japanese original',en:'English original'}};
// A small label when the source is in another language than the page.
export function langBadge(text,ui){const l=langOf(text),u=['zh-CN','ja','en'].includes(ui)?ui:'zh-CN';return l&&l!==u?`<span class="lang-badge">${NAME[u][l]}</span>`:'';}
