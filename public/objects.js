// 6 业务对象: A1 say what you want to do → the matching form or page, already filled in; G4 open an order, an item, a
// customer… and see everything that hangs on it; D7 attach documents to it; B1 say where customers, suppliers and
// equipment live. Nothing is saved from this page except attached documents and the object sources.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {confirmBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],role='',found=null,obj=null,loadingObj=false,cfg=null,tables=null,assistants=null,docsFor={},busy=false,query='';
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#objects'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const tx=v=>v?.[lang]||v?.['zh-CN']||'';
const tm=v=>translateMessage(String(v||''),lang);
const W=()=>'/workspaces/'+tenant;
const num=v=>v==null?'—':Number(v).toLocaleString(lang,{maximumFractionDigits:4});
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(tm(v.error||r.status));
  return v;
}
const params=()=>new URLSearchParams(location.search);
const editor=()=>role==='owner'||role==='editor';

function actionsHtml(){
  if(!found)return '';
  if(!found.actions.length)return `<p class="empty">${L('没找到对应的功能。可以换个说法，比如写上表单的名字、订单号或物料编码。','該当する機能が見つかりませんでした。フォーム名・注文番号・品目コードを入れて言い換えてみてください。','Nothing matched. Try naming the form, an order number or an item code.')}</p>`;
  return found.actions.map(a=>`<div class="action"><div><strong>${esc(tx(a.title))}</strong>${a.filled?.length?`<div class="filled">${L('会填好：','記入済み：','Filled in: ')}${a.filled.map(([k,v])=>esc(typeof k==='string'?k:tx(k))+' '+esc(String(v))).join(' · ')}</div>`:''}</div><a class="go" href="${esc(a.url)}">${L('打开','開く','Open')}</a></div>`).join('');
}
const tile=(label,value,tone='')=>`<div class="${tone}"><b>${value}</b><span>${label}</span></div>`;
function docsHtml(o){
  const list=o.docs||[];
  const attach=editor()?`<form data-form="attach" class="ask" style="margin-top:8px"><select name="assistant" aria-label="${L('助手','アシスタント','Assistant')}"><option value="">${L('选择助手…','アシスタントを選択…','Choose an assistant…')}</option>${(assistants||[]).map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select><select name="doc" aria-label="${L('资料','資料','Document')}"><option value="">—</option></select><button class="primary">${L('挂上','紐付ける','Attach')}</button></form>`:'';
  return `<h3>${L('相关资料','関連資料','Documents')}</h3>${list.length?`<ul class="docs">${list.map(d=>`<li>▤ ${esc(d.name)}${editor()?` <button class="link" data-detach="${esc(d.id)}">${L('取下','外す','Remove')}</button>`:''}</li>`).join('')}</ul>`:`<p class="muted small">${L('还没有挂资料（例如图纸、说明书、合同）。','まだ資料がありません（図面・取扱説明書・契約など）。','No documents yet (drawings, manuals, contracts…).')}</p>`}${attach}`;
}
function objectHtml(){
  if(loadingObj)return `<p class="working" aria-busy="true">${L('正在把相关信息备齐…','関連情報を集めています…','Gathering everything about it…')}</p>`;
  if(!obj)return '';
  const o=obj;let body='';
  if(o.type==='item'){const i=o.item;
    body=`<div class="tiles">${tile(L('现有','現在庫','On hand'),num(i.stock))}${tile(L('已占用','引当済','Reserved'),num(i.reserved))}${tile(L('可用','有効在庫','Available'),num(i.available),i.low?'warn':'')}${tile(L('在途','入荷予定','Incoming'),num(i.incoming))}${tile(L('安全库存','安全在庫','Safety'),num(i.safety))}</div>
    ${o.openOrders?.length?`<h3>${L('未完成订单','未完了の注文','Open orders')}</h3><ul>${o.openOrders.map(x=>`<li><a href="?type=order&key=${encodeURIComponent(x.no)}">${esc(x.no)}</a> ${esc(x.party)} · ${num(x.qty)} ${esc(i.unit)}</li>`).join('')}</ul>`:''}
    ${o.usedIn?.length?`<h3>${L('用在这些产品里','使われている製品','Used in')}</h3><ul>${o.usedIn.map(x=>`<li><a href="?type=item&key=${encodeURIComponent(x.product)}">${esc(x.product)} ${esc(x.name)}</a> × ${num(x.qty)}（BOM v${x.version}）</li>`).join('')}</ul>`:''}
    ${o.ownBom?.length?`<h3>BOM</h3><ul>${o.ownBom.map(x=>`<li><a href="?type=item&key=${encodeURIComponent(x.code)}">${esc(x.code)} ${esc(x.name)}</a> × ${num(x.qty)}${x.loss?` (+${num(x.loss)}%)`:''}</li>`).join('')}</ul>`:''}
    ${o.recent?.length?`<h3>${L('最近出入库','最近の入出庫','Recent movements')}</h3><ul>${o.recent.map(x=>`<li>${esc(x.day)} ${x.qty>0?'+':''}${num(x.qty)} ${esc(x.ref||'')}</li>`).join('')}</ul>`:''}`;}
  else if(o.type==='order'){const d=o.order;
    body=`<p class="meta">${esc(d.day)} · ${d.kind==='sale'?L('销售单','受注','Sales order'):L('采购单','発注','Purchase order')} · ${({open:L('未完成','未完了','Open'),done:L('已完成','完了','Done'),cancelled:L('已取消','取消','Cancelled')})[d.state]||esc(d.state)}${d.party?' · '+esc(d.party):''}${d.total!==undefined?' · '+num(d.total):''}</p>
    <div class="scroll"><table class="list"><thead><tr><th>${L('物料','品目','Item')}</th><th class="num">${L('数量','数量','Qty')}</th><th class="num">${L('可用','有効在庫','Available')}</th><th class="num">${L('在途','入荷予定','Incoming')}</th></tr></thead><tbody>${d.lines.map(l=>`<tr class="${l.available!=null&&l.available<l.qty?'short':''}"><td><a href="?type=item&key=${encodeURIComponent(l.code)}">${esc(l.code)}</a> ${esc(l.name)}</td><td class="num">${num(l.qty)} ${esc(l.unit)}</td><td class="num">${num(l.available)}</td><td class="num">${num(l.incoming)}</td></tr>`).join('')}</tbody></table></div>
    ${o.shortage?`<h3>${L('按 BOM 还缺的零件','BOM で不足する部品','Parts still short by BOM')}</h3>${o.shortage.parts.length?`<div class="scroll"><table class="list"><tbody>${o.shortage.parts.map(x=>`<tr class="short"><td>${esc(x.code)} ${esc(x.name)}</td><td class="num">${L('缺','不足','short')} ${num(x.shortage)} ${esc(x.unit)}</td><td class="num">${L('建议采购','購入提案','to buy')} ${num(x.toBuy)}</td></tr>`).join('')}</tbody></table></div>`:`<p class="ok-line">✓ ${L('零件都够','部品は足りています','All parts are available')}</p>`}`:''}
    ${o.party?`<h3>${o.party.type==='customer'?L('客户','顧客','Customer'):L('供应商','仕入先','Supplier')}：<a href="?type=${o.party.type}&key=${encodeURIComponent(o.party.key)}">${esc(o.party.key)}</a></h3>${o.party.record?.found===false?`<p class="muted small">${L('数据表「','データ表「','Not found in the table “')}${esc(o.party.record.table)}${L('」里没找到。','」に見つかりません。','”.')}</p>`:''}`:''}`;}
  else{const r=o.record;
    body=r&&r.found!==false?`<p class="meta">${L('数据表','データ表','Table')}「${esc(r.table)}」 #${r.no}</p><div class="scroll"><table class="list"><tbody>${Object.entries(r.values).map(([k,v])=>`<tr><th>${esc(k)}</th><td>${esc(Array.isArray(v)?v.join('、'):v??'—')}</td></tr>`).join('')}</tbody></table></div>${r.history?.length?`<h3>${L('最近的修改','最近の変更','Recent changes')}</h3><ul>${r.history.map(h=>`<li>${esc(new Date(h.at).toLocaleDateString('sv-SE'))} ${esc(h.by)}：${esc(h.changes.join('；'))}</li>`).join('')}</ul>`:''}`:`<p class="muted">${r?L('数据表里没找到这个名字。','データ表にこの名前がありません。','This name is not in the table.'):''}</p>`;
    if(o.orders?.length)body+=`<h3>${L('订单','注文','Orders')}</h3><ul>${o.orders.map(x=>`<li><a href="?type=order&key=${encodeURIComponent(x.no)}">${esc(x.no)}</a> ${esc(x.day)} · ${({open:L('未完成','未完了','Open'),done:L('已完成','完了','Done'),cancelled:L('已取消','取消','Cancelled')})[x.state]||esc(x.state)}${x.total!==undefined?' · '+num(x.total):''}</li>`).join('')}</ul>`;}
  return `<article class="card"><h2>${esc(tx(o.typeName))} ${esc(o.key)}</h2>${o.notes?.length?`<p class="warn">${o.notes.map(esc).join('<br>')}</p>`:''}${body}${docsHtml(o)}<p class="muted small">${L('截至 ','時点 ','As of ')}${new Date(o.asOf).toLocaleString(lang,{hour12:false})} · ${L('助手用“查看业务对象全貌”工具拿到的就是这些。','アシスタントは「業務対象の全体を確認」ツールでこの内容を受け取ります。','This is what the assistant’s “Look up a business object” tool returns.')}</p></article>`;
}
function sourcesHtml(){
  if(role!=='owner'||!cfg||!tables)return '';
  return `<details class="card sources"><summary><strong>${L('客户、供应商、设备在哪张表里','顧客・仕入先・設備はどの表にあるか','Where customers, suppliers and equipment live')}</strong></summary>
  <p class="muted small">${L('物料和订单来自进销存。客户、供应商、设备请指定数据表和用来识别的字段（例如“客户名”），订单里的对方名称会按这个字段对上。','品目と注文は在庫から。顧客・仕入先・設備はデータ表と識別用の項目（例：顧客名）を指定してください。注文の取引先名はこの項目で照合します。','Items and orders come from stock. For customers, suppliers and equipment choose a data table and the field that names each one; order parties are matched on it.')}</p>
  ${['customer','supplier','equipment'].map(type=>{const s=cfg.sources[type]||{},t=tables.find(x=>x.id===s.table);return `<form data-form="source" data-type="${type}" class="ask"><label>${esc(tx(cfg.types[type]))}<select name="table"><option value="">${L('不指定','指定しない','None')}</option>${tables.map(x=>`<option value="${esc(x.id)}" ${x.id===s.table?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label><label>${L('识别字段','識別項目','Key field')}<select name="field">${(t||tables[0])?.fields.filter(f=>['text','select'].includes(f.type)).map(f=>`<option value="${esc(f.id)}" ${f.id===s.field?'selected':''}>${esc(f.name)}</option>`).join('')||''}</select></label><button>${L('保存','保存','Save')}</button></form>`;}).join('')}</details>`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('业务对象','業務対象','Business objects')+' · 知筑';
  root.innerHTML=`<main class="captures objects">${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
    <h1>${pageName('objects',lang)}</h1>
    <form data-form="ask" class="ask"><input id="q" name="q" value="${esc(query)}" maxlength="300" placeholder="${L('例如：明天开始请假 3 天 / SO20261215-001 / 做 50 把办公椅缺什么料','例：明日から 3 日休暇 / SO20261215-001 / チェア 50 脚の欠品','e.g. leave for 3 days from tomorrow / SO20261215-001 / parts short for 50 chairs')}" aria-label="${L('一句话','一言で','One sentence')}"><button class="primary">${L('找','探す','Find')}</button></form>
    <div aria-live="polite">${actionsHtml()}</div>${objectHtml()}${sourcesHtml()}</main>`;
}
async function openObject(){
  const p=params();if(!p.get('type')||!p.get('key')){obj=null;return;}
  loadingObj=true;render();
  try{obj=await api(W()+'/objects/'+encodeURIComponent(p.get('type'))+'/'+encodeURIComponent(p.get('key')));}catch(e){obj=null;notice.textContent=e.message;}
  loadingObj=false;
}
async function load(){
  await openObject();
  if(editor()&&!assistants)assistants=await api(W()+'/assistants').then(v=>Array.isArray(v)?v:v.assistants||[]).catch(()=>[]);
  if(role==='owner'&&!cfg){cfg=await api(W()+'/objects/sources').catch(()=>null);const brief=await api(W()+'/tables').then(v=>v.tables||[]).catch(()=>[]);tables=brief;}
  render();
}
root.addEventListener('change',async e=>{
  if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);role=spaces.find(s=>s.id===tenant)?.role;cfg=null;assistants=null;await load();return;}
  if(e.target.name==='assistant'&&e.target.closest('[data-form="attach"]')){
    const sel=e.target.form.elements.doc,aid=e.target.value;sel.innerHTML='<option value="">—</option>';if(!aid)return;
    const docs=docsFor[aid]||(docsFor[aid]=await api(W()+'/assistants/'+aid+'/docs').catch(()=>[]));
    sel.innerHTML=docs.filter(d=>!d.replacedBy).map(d=>`<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')||`<option value="">${L('这个助手没有资料','資料がありません','No documents')}</option>`;
  }
  if(e.target.name==='table'&&e.target.closest('[data-form="source"]')){const t=tables.find(x=>x.id===e.target.value);e.target.form.elements.field.innerHTML=(t?.fields||[]).filter(f=>['text','select'].includes(f.type)).map(f=>`<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('');}
});
root.addEventListener('click',async e=>{
  const d=e.target.closest('[data-detach]');
  if(d&&!busy){if(!await confirmBox(L('从这个对象上取下这份资料？资料本身不会删除。','この資料を外しますか？資料自体は削除されません。','Remove this document from the object? The document itself stays.')))return;
    busy=true;try{const p=params();await api(W()+'/objects/'+p.get('type')+'/'+encodeURIComponent(p.get('key'))+'/docs/'+d.dataset.detach,'DELETE');notice.textContent=L('已取下','外しました','Removed');await load();}catch(err){notice.textContent=err.message;}finally{busy=false;}}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;busy=true;notice.textContent='';
  const f=e.target,kind=f.dataset.form;
  try{
    if(kind==='ask'){query=f.elements.q.value.trim();if(query){found=await api(W()+'/objects/actions?q='+encodeURIComponent(query));render();root.querySelector('#q').focus();}}
    if(kind==='attach'){const p=params();if(!f.elements.doc.value)throw Error(L('请选择资料','資料を選んでください','Choose a document'));await api(W()+'/objects/'+p.get('type')+'/'+encodeURIComponent(p.get('key'))+'/docs','POST',{doc:f.elements.doc.value});notice.textContent=L('已挂上','紐付けました','Attached');await load();}
    if(kind==='source'){cfg.sources=await api(W()+'/objects/sources','PUT',{type:f.dataset.type,table:f.elements.table.value,field:f.elements.field.value});notice.textContent=L('已保存','保存しました','Saved');render();}
  }catch(err){notice.textContent=err.message;}finally{busy=false;}
});
(async()=>{
  try{
    const me=await api('/me');spaces=me.workspaces.filter(w=>w.role!=='implementer');
    if(!spaces.length)throw Error(L('请先登录并加入企业','先にログインして企業に参加してください','Please sign in and join a company first'));
    const saved=localStorage.getItem('zz_workspace');tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;role=spaces.find(s=>s.id===tenant).role;
    query=params().get('q')||'';
    if(query)found=await api(W()+'/objects/actions?q='+encodeURIComponent(query)).catch(()=>null);
    await load();
  }catch(e){root.textContent=e.message;}
})();
