import {ja} from './ja.js';
import {en} from './en.js';
import {messages} from './messages.js';
export const locales=['zh-CN','ja','en'];
let locale='zh-CN';
if(typeof localStorage!=='undefined')try{const saved=localStorage.getItem('zz_locale')||localStorage.getItem('zz_portal_locale');if(locales.includes(saved))locale=saved}catch{}
export const getLocale=()=>locale;
export function setLocale(value){if(!locales.includes(value))throw Error('Unsupported locale');locale=value;if(typeof localStorage!=='undefined')try{localStorage.setItem('zz_locale',value);localStorage.setItem('zz_portal_locale',value)}catch{};if(typeof document!=='undefined')document.documentElement.lang=value}
const escapeRegex=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const compile=catalog=>new RegExp(Object.keys(catalog).sort((a,b)=>b.length-a.length).map(escapeRegex).join('|')||'(?!)','g');
const catalogs={ja:[ja,compile(ja)],en:[en,compile(en)]};
// Whole sentences the server says (messages.js): the plain ones by lookup, the ones with a name or a number in them by pattern.
const HAN=/[\u3400-\u9fff]/,column={ja:1,en:2},plain=new Map(),patterns=[];
for(const row of messages){if(/\{\}/.test(row[0]))patterns.push([RegExp('^'+row[0].split('{}').map(escapeRegex).join('([\\s\\S]*?)')+'$'),row]);else plain.set(row[0],row)}
// A flow names the step before the sentence: “第 2 步：…”.
const STEP=/^第 (\d+) 步：([\s\S]+)$/;
function sentence(s,lang){
  const i=column[lang];
  if(!i||s.length>600||!HAN.test(s))return null;
  const row=plain.get(s);if(row)return row[i];
  for(const [re,item] of patterns){const m=re.exec(s);if(m)return item[i].replace(/\{(\d)\}/g,(_,n)=>m[n]??'')}
  const step=STEP.exec(s);if(step){const rest=sentence(step[2],lang);if(rest!==null)return (lang==='ja'?'ステップ '+step[1]+'：':'Step '+step[1]+': ')+rest}
  return null;
}
// Only explicit UI strings and static template segments enter this function.
// Interpolated business content, form values, documents and answers are untouched.
export function translateMessage(value,lang=locale){const s=String(value??''),c=catalogs[lang];return c?sentence(s,lang)??s.replace(c[1],match=>c[0][match]):s}
// For a message on its way out of the server: translated as a whole or not at all. Word by word is fine when the
// catalogs cover all of it; otherwise the page would show half of each language, and a plugin page could no longer
// find the sentence in its own list. Names in quotes and the detail after the last colon stay as they are.
export function translateSentence(value,lang=locale){
  const s=String(value??''),c=catalogs[lang];
  if(!c)return s;
  const whole=sentence(s,lang);if(whole!==null)return whole;
  const left=(x)=>HAN.test(x.replace(c[1],'').replace(/“[^”]*”|「[^」]*」|《[^》]*》|知筑/g,'')),colon=s.lastIndexOf('：');
  return left(s)&&(colon<1||left(s.slice(0,colon+1)))?s:translateMessage(s,lang);
}
export function t(value){return translateMessage(value)}
export function html(strings,...values){return strings.reduce((out,part,i)=>out+part.split(/((?:data-value|value)="[^"]*")/g).map((s,n)=>n%2?s:t(s)).join('')+(i<values.length?values[i]:''),'')}
export function languageSwitch(){return `<label class="language-switch"><span>${t('界面语言')}</span><select id="ui-language" aria-label="${t('界面语言')}"><option value="zh-CN" ${locale==='zh-CN'?'selected':''}>简体中文</option><option value="ja" ${locale==='ja'?'selected':''}>日本語</option><option value="en" ${locale==='en'?'selected':''}>English</option></select></label>`}
