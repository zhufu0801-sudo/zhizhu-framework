import {esc} from '/ui/primitives.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#factory'),L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
async function api(p,method='GET',body){const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});const v=await r.json();if(!r.ok)throw Error(v.error);return v;}
const table=(head,rows)=>`<table><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
function render(){
  document.documentElement.lang=lang;
  const name=code=>data.materials.find(m=>m.code===code)?.name||code;
  root.innerHTML=`<header><strong>${L('模拟工厂','模擬工場','Demo factory')}</strong><nav><a href="/portal">${L('员工入口','従業員ポータル','Employee portal')}</a><select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <section class="panel"><p class="form-error">${L('以下全部是虚构的演示数据，不代表任何真实企业。','以下はすべて架空のデモデータで、実在の企業とは関係ありません。','Everything below is fictional demo data and does not represent any real company.')}</p>
  ${data?`<h2>${L('物料库存','資材在庫','Material stock')}</h2>${table([L('编码','コード','Code'),L('名称','名称','Name'),L('单位','単位','Unit'),L('库存','在庫','Stock'),L('安全库存','安全在庫','Safety stock')],data.materials.map(m=>[m.code,m.name,m.unit,m.stock,m.safetyStock]))}
  <h2>${L('产品用料（每件）','部品表（1個あたり）','Bill of materials (per unit)')}</h2>${data.boms.map(b=>`<h3>${esc(b.product)}</h3>${table([L('物料','資材','Material'),L('用量','使用量','Quantity')],b.items.map(i=>[i.materialCode+' '+name(i.materialCode),i.quantityPerUnit]))}`).join('')}
  <h2>${L('生产计划','生産計画','Production plans')}</h2>${table([L('产品','製品','Product'),L('数量','数量','Quantity'),L('交期','納期','Due')],data.plans.map(p=>[p.product,p.quantity,p.due]))}
  <h2>${L('采购申请','購買依頼','Purchase requests')}</h2>
  ${data.purchaseRequests.length?table([L('单号','番号','Number'),L('物料','資材','Material'),L('数量','数量','Quantity'),L('原因','理由','Reason'),L('申请人','申請者','Requested by'),L('批准人','承認者','Approved by')],data.purchaseRequests.map(r=>[r.number,r.materialCode+' '+name(r.materialCode),r.quantity,r.reason,r.requestedBy,r.approvedBy])):`<p class="muted">${L('还没有采购申请。','購買依頼はまだありません。','No purchase requests yet.')}</p>`}
  <form id="purchase"><h3>${L('提交采购申请（需要管理员审批）','購買依頼を申請（管理者の承認が必要）','Request a purchase (needs administrator approval)')}</h3>
   <label>${L('物料','資材','Material')}<select name="materialCode">${data.materials.map(m=>`<option value="${esc(m.code)}">${esc(m.code+' '+m.name)}</option>`).join('')}</select></label>
   <label>${L('数量','数量','Quantity')}<input name="quantity" type="number" min="1" max="100000" step="any" required></label>
   <label>${L('原因','理由','Reason')}<input name="reason" maxlength="200"></label>
   <p class="field-help">${L('提交后不会马上创建：申请进入审批收件箱，企业管理员批准后才写入。','申請してもすぐには作成されません。承認受信箱に入り、企業管理者が承認した後に登録されます。','Nothing is created right away: the request goes to the approval inbox and is written only after a company administrator approves it.')}</p>
   <button>${L('提交申请','申請する','File request')}</button></form>`:''}</section></main>`;
}
async function load(){data=null;try{data=await api('/workspaces/'+tenant+'/factory');}finally{render();}}
root.addEventListener('change',async e=>{
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);await load();}
  }catch(error){document.querySelector('#notice').textContent=error.message;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const form=new FormData(e.target),notice=document.querySelector('#notice'),button=e.target.querySelector('button');
  button.disabled=true;notice.textContent='';
  try{
    const filed=await api('/workspaces/'+tenant+'/plugins/demo-factory/tools/factory_create_purchase_request','POST',{arguments:{materialCode:form.get('materialCode'),quantity:Number(form.get('quantity')),...(form.get('reason')?{reason:form.get('reason')}:{})}});
    e.target.reset();
    notice.innerHTML=(filed.duplicate?L('相同的申请已经在等待审批，没有重复提交。','同じ内容の申請がすでに承認待ちです。重複して申請していません。','The same request is already waiting for approval; nothing was filed twice.'):L('已提交审批，批准后才会创建。','承認申請しました。承認されると作成されます。','Filed for approval. It will be created once it is approved.'))+' <a href="/approvals">'+L('查看我的申请','自分の申請を確認','See my requests')+'</a>';
  }catch(error){notice.textContent=error.message;}
  finally{button.disabled=false;}
});
try{spaces=(await api('/me')).workspaces.filter(x=>x.role!=='implementer');if(!spaces.length)throw Error(L('请先登录','先にログインしてください','Please sign in first'));tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();}
catch(error){if(!root.innerHTML)root.textContent=error.message;else document.querySelector('#notice').textContent=error.message;}
