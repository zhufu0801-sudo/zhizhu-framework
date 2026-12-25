// C1 拍照录单 + G6: take a photo of a receipt, invoice or delivery note (or paste its text, or write one sentence such
// as "领了 20 根钢管"); check the fields the system read; confirm to book it. Nothing is booked before 确认.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {confirmBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],role='',data=null,state='pending',books=null,stock=[],busy=false,working='';
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#captures'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const tm=v=>translateMessage(String(v||''),lang);
const base=()=>'/workspaces/'+tenant+'/captures';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(Error(tm(v.error||r.status)),{status:r.status});
  return v;
}
const KIND={expense:L('支出','支出','Expense'),income:L('收入','収入','Income'),receive:L('送货单入库','納品書の入庫','Delivery in'),movement:L('出入库','入出庫','Stock movement')};
const SOURCE={photo:L('拍照','写真','Photo'),text:L('粘贴文字','貼り付け','Pasted'),chat:L('聊天','チャット','Chat')};
const FIELD={day:L('日期','日付','Date'),amount:L('金额','金額','Amount'),party:L('对方','取引先','Party'),rate:L('税率','税率','Tax rate'),partyTaxId:L('合格发票登记号','登録番号','Registration no.'),items:L('物料','品目','Items')};
const REASON={purchase:L('采购','仕入','Purchase'),production:L('生产领用','生産','Production'),sale:L('销售','販売','Sale'),return:L('退货','返品','Return'),other:L('其他','その他','Other')};
const when=v=>v?new Date(v).toLocaleString(lang,{hour12:false,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';

function takeHtml(){
  return `<section class="take" aria-label="${L('新的单据','新しい伝票','New document')}">
    <label class="camera">📷 ${L('拍照或选一张照片（收据、发票、送货单）','写真を撮る・選ぶ（領収書・請求書・納品書）','Take or choose a photo (receipt, invoice, delivery note)')}<input type="file" accept="image/png,image/jpeg" capture="environment" id="photo"></label>
    ${working?`<p class="working" aria-busy="true">${esc(working)}</p>`:''}
    <form data-form="text"><label for="text" class="muted small">${L('或者粘贴单据文字、写一句话（例如：领了 20 根钢管）','または伝票の文字を貼り付けるか、一言で（例：鋼管を 20 本出庫）','Or paste the document’s text, or write one sentence (e.g. took 20 steel tubes)')}</label>
    <textarea id="text" name="text" maxlength="4000"></textarea><button class="primary">${L('读取','読み取る','Read')}</button></form>
    <p class="muted small">${L('读出来的内容先放在下面“待确认”，你核对、改好后点“确认登记”才会记账或改库存。','読み取った内容はまず下の「確認待ち」に入ります。確認・修正して「確認して登録」を押すまで記帳も在庫も変わりません。','What is read goes to “Waiting” below; nothing is booked until you check it and press “Confirm”.')}</p></section>`;
}
function fieldsHtml(c){
  const f=c.fields,miss=new Set(f.missing||[]),edit=c.state==='pending';
  const input=(key,label,value,type='text',extra='')=>`<label class="${miss.has(key)?'missing':''}">${label}<input name="${key}" type="${type}" value="${esc(value??'')}" ${edit?'':'disabled'} ${extra}></label>`;
  if(c.kind==='expense'||c.kind==='income'){
    const rates=data.country==='JP'?[10,8,0]:data.country==='CN'?[13,9,6,3,1,0]:[];
    return `<div class="fields">
      <label>${L('类型','種類','Type')}<select name="kind" ${edit?'':'disabled'}>${['expense','income'].map(k=>`<option value="${k}" ${(f.kind||c.kind)===k?'selected':''}>${KIND[k]}</option>`).join('')}</select></label>
      ${input('day',FIELD.day,f.day,'date')}${input('amount',FIELD.amount,f.amount,'text','inputmode="decimal"')}${input('party',FIELD.party,f.party)}
      ${rates.length?`<label class="${miss.has('rate')?'missing':''}">${FIELD.rate}<select name="rate" ${edit?'':'disabled'}><option value="">—</option>${rates.map(r=>`<option value="${r}" ${f.tax?.rate===r?'selected':''}>${r}%</option>`).join('')}</select></label>
      ${input('invoiceNo',L('发票号码 / 请求书编号','請求書番号','Invoice no.'),f.tax?.invoiceNo)}<label class="wide ${miss.has('partyTaxId')?'missing':''}">${data.country==='JP'?L('对方的合格发票登记号（T+13 位）','インボイス登録番号（T＋13 桁）','Qualified invoice issuer no. (T+13 digits)'):L('对方税号','取引先の税番号','Party tax ID')}<input name="partyTaxId" value="${esc(f.tax?.partyTaxId||'')}" ${edit?'':'disabled'}></label>`:''}
      ${edit&&books?`<label>${L('付款账户','支払口座','Account')}<select name="account">${books.accounts.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label>
      <label>${L('分类','分類','Category')}<select name="category">${(books.settings.categories[f.kind||c.kind]||[]).map(x=>`<option>${esc(x)}</option>`).join('')}</select></label>`:''}
    </div>${edit&&!books?`<p class="warn">${L('记账要由企业管理员（或被允许看账的编辑者）确认。已经通知了企业管理员，你也可以先核对、改好。','記帳は企業の管理者（または許可された編集者）が確認します。管理者に通知済みです。先に内容を確認・修正しておけます。','Booking is confirmed by an administrator (or an editor allowed to see the books). They have been told; you can check and correct it meanwhile.')}</p>`:''}`;
  }
  if(c.kind==='receive') return `<div class="fields">${input('day',FIELD.day,f.day,'date')}${input('party',L('供应商','仕入先','Supplier'),f.party)}</div>
    ${f.items?.length?`<table class="items"><tbody>${f.items.map((i,n)=>`<tr><td>${esc(i.code)} ${esc(i.name)}</td><td><input name="qty-${n}" inputmode="decimal" value="${i.qty}" aria-label="${L('数量','数量','Quantity')}" ${edit?'':'disabled'}> ${esc(i.unit)}</td></tr>`).join('')}</tbody></table>`:''}`;
  return `<div class="fields">
    <label class="wide">${L('物料','品目','Item')}<select name="product" ${edit?'':'disabled'}>${stock.map(p=>`<option value="${esc(p.id)}" ${p.id===f.product?'selected':''}>${esc(p.code)} · ${esc(p.name)}（${L('可用','有効','avail.')} ${p.available??p.stock}${esc(p.unit)}）</option>`).join('')||`<option value="${esc(f.product)}">${esc(f.code)} ${esc(f.name)}</option>`}</select></label>
    <label>${L('方向','向き','Direction')}<select name="move" ${edit?'':'disabled'}><option value="out" ${f.move==='out'?'selected':''}>${L('出库','出庫','Out')}</option><option value="in" ${f.move==='in'?'selected':''}>${L('入库','入庫','In')}</option></select></label>
    ${input('qty',L('数量','数量','Quantity'),f.qty,'text','inputmode="decimal"')}
    <label>${L('原因','理由','Reason')}<select name="reason" ${edit?'':'disabled'}>${(f.move==='out'?['production','sale','other']:['purchase','return','other']).map(r=>`<option value="${r}" ${f.reason===r?'selected':''}>${REASON[r]}</option>`).join('')}</select></label>
  </div>${f.said?`<p class="muted small">${L('原话：','元の文：','Said: ')}${esc(f.said)}</p>`:''}`;
}
function resultHtml(c){
  if(c.state==='discarded')return `<p class="muted small">${L('已作废','取り消し済み','Discarded')} · ${esc(c.decidedBy)} ${when(c.decided)}</p>`;
  const r=c.result||{};
  return `<p class="muted small">${r.pending?L('已提交，等批准后登记','申請済み（承認後に登録）','Sent for approval'):r.booked==='finance'?L('已记账','記帳済み','Booked'):L('已登记库存','在庫に登録済み','Recorded in stock')}${r.lines?' · '+r.lines+L(' 行',' 行',' lines'):''}${r.stock!=null?' · '+L('现在库存 ','現在の在庫 ','stock now ')+r.stock:''} · ${esc(c.decidedBy)} ${when(c.decided)}</p>`;
}
function cardHtml(c){
  const miss=(c.fields.missing||[]).filter(k=>FIELD[k]);
  return `<article class="card" data-id="${esc(c.id)}" data-revision="${c.revision}"><h2>${KIND[c.kind]} <span class="pill">${SOURCE[c.source]}</span>${c.state==='pending'?`<span class="pill wait">${L('待确认','確認待ち','Waiting')}</span>`:c.state==='done'?`<span class="pill ok">${L('已登记','登録済み','Done')}</span>`:''}</h2>
    <p class="meta">${esc(c.by)} · ${when(c.created)}</p>
    ${c.state==='pending'&&miss.length?`<p class="warn">${L('没认出：','読み取れなかった項目：','Not read: ')}${miss.map(k=>FIELD[k]).join('、')}${L('。请对照原件补上。','。原本を見て補ってください。','. Fill them in from the original.')}</p>`:''}
    <form data-form="edit">${fieldsHtml(c)}
    ${c.raw?`<details class="raw"><summary>👁 ${L('识别出的原文','読み取った原文','Text that was read')}</summary><pre>${esc(c.raw)}</pre></details>`:''}
    ${c.state==='pending'?`<div class="actions"><button class="primary" name="do" value="confirm">${L('确认登记','確認して登録','Confirm')}</button><button name="do" value="save">${L('保存修改','修正を保存','Save changes')}</button><button type="button" class="danger-link" data-discard>${L('作废','取り消す','Discard')}</button></div>`:resultHtml(c)}</form></article>`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('拍照录单','伝票の読み取り','Capture documents')+' · 知筑';
  if(!data){root.innerHTML='';return;}
  const off=!data.finance&&!data.inventory;
  root.innerHTML=`<main class="captures">${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
    <h1>${L('拍照录单','伝票の読み取り','Capture documents')}</h1><p class="lead">${L('收据、发票进记账，送货单和“领了 20 根钢管”进库存。在聊天软件里直接说也可以。','領収書・請求書は記帳へ、納品書や「鋼管を 20 本出庫」は在庫へ。チャットで一言送っても登録できます。','Receipts and invoices go to the books; delivery notes and “took 20 tubes” go to stock. You can also just say it in chat.')}</p>
    ${off?`<p class="warn">${L('记账和进销存都没有启用，读出来也没地方登记。请企业管理员在“插件”里打开。','記帳と在庫がどちらも無効です。管理者が「プラグイン」で有効にしてください。','Neither Bookkeeping nor Stock is enabled. Ask an administrator to turn one on under Plugins.')}</p>`:takeHtml()}
    <div class="tabs" role="group">${[['pending',L('待确认','確認待ち','Waiting')],['done',L('已登记','登録済み','Done')],['discarded',L('已作废','取り消し','Discarded')]].map(([k,v])=>`<button data-state="${k}" aria-pressed="${state===k}">${v}</button>`).join('')}</div>
    ${data.items.length?data.items.map(cardHtml).join(''):`<p class="empty">${state==='pending'?L('没有待确认的登记。拍一张单据试试。','確認待ちはありません。伝票を撮ってみましょう。','Nothing waiting. Try taking a photo of a document.'):L('还没有。','まだありません。','None yet.')}</p>`}</main>`;
}
async function load(){
  data=await api(base()+'?state='+state);
  if(data.finance&&!books){try{books=await api('/workspaces/'+tenant+'/finance');}catch{books=null;}}
  if(data.inventory){try{stock=(await api('/workspaces/'+tenant+'/inventory')).products.filter(p=>p.active);}catch{stock=[];}}
  render();
}
const fileBase64=file=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});
async function run(work,message){
  if(busy)return;busy=true;notice.textContent='';
  try{await work();if(message)notice.textContent=message;}catch(e){notice.textContent=e.message;}finally{busy=false;working='';await load().catch(()=>{});}
}
root.addEventListener('change',e=>{
  if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);books=null;load().catch(err=>notice.textContent=err.message);}
  if(e.target.id==='photo'&&e.target.files[0]){
    const file=e.target.files[0];
    if(file.size>8*1024*1024){notice.textContent=L('照片不能超过 8 MB','写真は 8 MB 以下にしてください','The photo may not exceed 8 MB');return;}
    working=L('正在识别照片里的文字，通常要 10–30 秒…','写真の文字を読み取っています（通常 10〜30 秒）…','Reading the text in the photo, usually 10–30 seconds…');render();
    state='pending';
    run(async()=>{await api(base(),'POST',{file:{name:file.name.replace(/\.jpeg$/i,'.jpg')||'photo.jpg',base64:await fileBase64(file)}});},L('已读取，请核对下面的内容','読み取りました。下の内容を確認してください','Read: check the fields below'));
  }
  // The reasons offered follow the direction of a stock movement.
  if(e.target.name==='move'){const r=e.target.form.querySelector('[name=reason]');r.innerHTML=(e.target.value==='out'?['production','sale','other']:['purchase','return','other']).map(x=>`<option value="${x}">${REASON[x]}</option>`).join('');}
});
root.addEventListener('click',async e=>{
  const s=e.target.closest('[data-state]');
  if(s){state=s.dataset.state;load().catch(err=>notice.textContent=err.message);return;}
  const d=e.target.closest('[data-discard]');
  if(d){const card=d.closest('.card');if(!await confirmBox(L('作废这条登记？作废后不会记账或改库存。','この登録を取り消しますか？記帳も在庫の変更もされません。','Discard this entry? Nothing will be booked.')))return;
    run(()=>api(base()+'/'+card.dataset.id,'DELETE',{revision:Number(card.dataset.revision)}),L('已作废','取り消しました','Discarded'));}
});
// What the form says, in the shape the server takes.
function fieldsOf(form,c){
  const v=n=>form.elements[n]?.value;
  if(c.kind==='expense'||c.kind==='income')return{kind:v('kind'),day:v('day'),amount:v('amount'),party:v('party'),...(form.elements.rate?{tax:{rate:v('rate'),invoiceNo:v('invoiceNo'),partyTaxId:v('partyTaxId')}}:{})};
  if(c.kind==='receive')return{day:v('day'),party:v('party'),items:c.fields.items.map((i,n)=>({...i,qty:v('qty-'+n)}))};
  return{product:v('product'),move:v('move'),qty:v('qty'),reason:v('reason')};
}
root.addEventListener('submit',e=>{
  e.preventDefault();
  const form=e.target;
  if(form.dataset.form==='text'){const text=form.elements.text.value.trim();if(!text)return;state='pending';run(async()=>{await api(base(),'POST',{text});},L('已读取，请核对下面的内容','読み取りました。下の内容を確認してください','Read: check the fields below'));return;}
  const card=form.closest('.card'),c=data.items.find(x=>x.id===card.dataset.id),what=e.submitter?.value;
  run(async()=>{
    const saved=await api(base()+'/'+c.id,'PUT',{revision:c.revision,fields:fieldsOf(form,c)});
    if(what!=='confirm')return;
    const f=saved.fields,sum=c.kind==='movement'?`${f.move==='out'?L('出库','出庫','Out'):L('入库','入庫','In')} ${f.code||''} ${f.qty}`:c.kind==='receive'?`${f.items.length} ${L('行入库','行を入庫','lines in')}`:`${KIND[f.kind||c.kind]} ${f.amount}${f.party?' · '+f.party:''}`;
    if(!await confirmBox(L('确认登记：','登録します：','Book this: ')+sum+'？'))throw Error(L('已保存修改，还没有登记','修正を保存しました（未登録）','Saved, not booked yet'));
    const done=await api(base()+'/'+c.id+'/confirm','POST',{revision:saved.revision,account:form.elements.account?.value,category:form.elements.category?.value});
    notice.textContent=done.result?.pending?L('已提交，等批准后登记','申請しました（承認後に登録）','Sent for approval'):L('已登记','登録しました','Booked');
  },what==='confirm'?'':L('已保存','保存しました','Saved'));
});
(async()=>{
  try{
    const me=await api('/me');spaces=me.workspaces.filter(w=>w.role!=='implementer');
    if(!spaces.length)throw Error(L('请先登录并加入企业','先にログインして企業に参加してください','Please sign in and join a company first'));
    const saved=localStorage.getItem('zz_workspace');tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    await load();
    // A1: opened from the action catalogue with the sentence already written: it goes into the box, read on request.
    const said=new URLSearchParams(location.search).get('text');
    if(said&&root.querySelector('#text')){root.querySelector('#text').value=said.slice(0,4000);root.querySelector('#text').focus();}
  }catch(e){root.textContent=e.message;}
})();
