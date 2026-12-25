// A2: cards beside an answer, built by the server from tool results (components: object, shortage). A card's button
// calls the one action the server put on it; an action marked approval files a request and shows that it waits.
import {esc} from './primitives.js';
import {confirmBox} from './dialog.js';
const pick=(v,lang)=>typeof v==='string'?v:v?.[lang]||v?.['zh-CN']||'';
const COMPONENTS=new Set(['object','shortage']);
export function cardsHtml(cards,lang){
  const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
  return (cards||[]).filter(c=>COMPONENTS.has(c.component)).map((c,i)=>{
    if(c.component==='object')return `<div class="answer-card"><strong>${esc(pick(c.title,lang))}</strong><dl>${(c.fields||[]).map(([k,v])=>`<dt>${esc(pick(k,lang))}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${c.link?`<a href="${esc(c.link)}">${L('打开全貌','全体を開く','Open')}</a>`:''}</div>`;
    return `<div class="answer-card"><strong>${esc(pick(c.title,lang))}</strong><table>${(c.rows||[]).map(r=>`<tr><td>${esc(r.code)} ${esc(r.name)}</td><td class="num">${L('缺','不足','short')} ${esc(r.shortage)} ${esc(r.unit||'')}</td><td class="num">${L('建议','提案','buy')} ${esc(r.toBuy)}</td></tr>`).join('')}</table>${c.action?`<button type="button" class="card-action" data-card-action="${i}">${esc(pick(c.action.label,lang))}</button><span class="card-result" role="status"></span>`:''}</div>`;
  }).join('');
}
// One listener for every card on the page: the card list and the company travel on the container.
let lang_='zh-CN';
document.addEventListener('click',async e=>{
  const b=e.target.closest?.('[data-card-action]');if(!b)return;
  const box=b.closest('[data-cards]');let cards=[];try{cards=JSON.parse(box.dataset.cards);}catch{return;}
  const lang=box.dataset.lang||lang_,L=(z,j,en)=>lang==='ja'?j:lang==='en'?en:z;
  const c=cards[Number(b.dataset.cardAction)],a=c?.action;if(!a||a.path!=='/inventory/bom/purchase')return;
  if(!await confirmBox(L('提交采购申请？批准后才会生成采购单。','購入を申請しますか？承認後に発注書が作成されます。','File a purchase request? The order is made once approved.')))return;
  b.disabled=true;const out=b.nextElementSibling;
  try{const r=await fetch('/api/workspaces/'+box.dataset.tenant+a.path,{method:a.method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:JSON.stringify(a.body)});const v=await r.json().catch(()=>({}));if(!r.ok)throw Error(v.error||r.status);out.textContent=L('已提交，等审批','申請しました（承認待ち）','Filed; waiting for approval');}
  catch(err){out.textContent=err.message;b.disabled=false;}
});
export function cardsBox(cards,lang,tenant){lang_=lang;return cards?.length?`<div class="answer-cards" data-cards="${esc(JSON.stringify(cards))}" data-tenant="${esc(tenant)}" data-lang="${esc(lang)}">${cardsHtml(cards,lang)}</div>`:'';}
