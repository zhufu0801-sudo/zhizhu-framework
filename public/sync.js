// Data sync: rules that keep two tables the same, record by record (知筑's data tables, the company's Teable,
// the ERP's stock). Administrators and editors make them here. A new rule starts turned off: "看看会做什么"
// says what a run would write, and nothing is written until the rule is turned on or run by hand.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {signInFirst} from './ui/sign-in-first.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,draft=null,preview=null,busy=false;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#sync'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
// The run's summary in the page's language, from its figures (the text from the server is Chinese).
const summary=(st,text)=>{if(!st||lang==='zh-CN')return text||'';const p=[];
  for(const [side,add,to,rm] of [['B',st.addB,st.toB,st.removeB],['A',st.addA,st.toA,st.removeA]])if(add||to||rm)p.push(L('','表 '+side+'：追加 '+add+'、更新 '+to+(rm?'、削除 '+rm:''),'Table '+side+': '+add+' added, '+to+' updated'+(rm?', '+rm+' removed':'')));
  if(!p.length)p.push(L('','両方とも同じで、書き込みはありません','Both sides match; nothing to write'));
  p.push(L('','一致 '+st.same+' 件',st.same+' matching'));
  if(st.conflicts)p.push(L('','両方で変更 '+st.conflicts+' 件（優先する側を採用）',st.conflicts+' changed on both sides (the leading side kept)'));
  if(st.missing)p.push(L('','片方だけで削除 '+st.missing+' 件',st.missing+' deleted on one side only'));
  if(st.noKey)p.push(L('','キー項目が空で同期しなかった '+st.noKey+' 件',st.noKey+' skipped: key field empty'));
  if(st.duplicates?.length)p.push(L('','キー項目が重複し同期しなかった：','Skipped, key used more than once: ')+st.duplicates.join(', '));
  return p.join(L('','；','; '));};
const tm=v=>translateMessage(v,lang);
const base=()=>'/workspaces/'+tenant+'/sync';
const when=v=>v?new Date(v).toLocaleString(lang,{hour12:false}):'—';
const say=m=>{notice.textContent=m||'';if(m)setTimeout(()=>{if(notice.textContent===m)notice.textContent='';},7000);};
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(r.status===401){signInFirst();throw Error('');}
  if(!r.ok)throw Error(tm(v.error)||L('处理失败','処理に失敗しました','Request failed'));
  return v;
}
const tableOf=id=>data.tables.find(t=>t.id===id);
const opts=(list,value)=>list.map(([v,l])=>`<option value="${esc(v)}" ${String(v)===String(value)?'selected':''}>${esc(l)}</option>`).join('');
const DIR={a2b:()=>L('A → B（B 跟着 A）','A → B（B が A に従う）','A → B (B follows A)'),b2a:()=>L('B → A（A 跟着 B）','B → A（A が B に従う）','B → A (A follows B)'),both:()=>L('双向（两边互相同步）','双方向','Both ways')};
const arrow=d=>d==='a2b'?'→':d==='b2a'?'←':'⇄';
const MIN=[[1,L('1 分钟','1 分','1 minute')],[5,L('5 分钟','5 分','5 minutes')],[10,L('10 分钟','10 分','10 minutes')],[30,L('30 分钟','30 分','30 minutes')],[60,L('1 小时','1 時間','1 hour')],[1440,L('1 天','1 日','1 day')]];
// Which side a run may write, and so which fields can be chosen there.
const writes=d=>({a:d.direction!=='a2b',b:d.direction!=='b2a'});
const usable=(table,side,d)=>table?table.fields.filter(f=>!(writes(d)[side]&&f.fixed)):[];
function listHtml(){
  const rules=data.rules;
  return `<section class="panel"><div class="row"><h2>${L('同步规则','同期ルール','Sync rules')}</h2><span class="spacer"></span><button class="primary" data-do="new">${L('新建规则','ルールを作成','New rule')}</button></div>
  ${data.problems.map(p=>`<p class="form-error">${esc(p.title)}：${esc(tm(p.error))}</p>`).join('')}
  ${rules.length?`<ul class="flow-list">${rules.map(r=>{const a=tableOf(r.a),b=tableOf(r.b),s=r.state||{};return `<li><div style="flex:1;min-width:0"><strong>${esc(r.name)}</strong> ${r.enabled?'':`<span class="muted small">（${L('未启用','停止中','off')}）</span>`}<div class="muted small">${esc(a?.name||L('（表不可用）','（利用不可）','(unavailable)'))} ${arrow(r.direction)} ${esc(b?.name||L('（表不可用）','（利用不可）','(unavailable)'))} · ${L('每','','every ')}${r.minutes}${L(' 分钟',' 分ごと',' min')}</div>
  <div class="small ${s.error?'form-error':'muted'}">${s.at?esc(when(s.at))+' · '+(s.error?esc(tm(s.error)):esc(summary(s.stats,s.text)))+(s.left?' · '+L('还有 '+s.left+' 条下次继续','残り '+s.left+' 件は次回',s.left+' more next time'):''):L('还没同步过','未実行','Not run yet')}</div></div>
  <button data-do="open" data-id="${esc(r.id)}">${L('打开','開く','Open')}</button></li>`;}).join('')}</ul>`:`<p class="muted">${L('还没有规则。例如：把 ERP 的库存同步进一张表；让知筑的“订单”表和 Teable 的“订单”表两边一致。','ルールはまだありません。例：ERP の在庫を表に同期する、知筑と Teable の「注文」表を一致させる。','No rules yet. For example: copy the ERP stock into a table; keep the order table in 知筑 and in Teable the same.')}</p>`}</section>`;
}
function editorHtml(){
  const d=draft,a=tableOf(d.a),b=tableOf(d.b),fa=usable(a,'a',d),fb=usable(b,'b',d);
  const pick=(fields,value,bind)=>`<select data-bind="${bind}"><option value=""></option>${opts(fields.map(f=>[f.id,f.name+(f.fixed?L('（只读）','（読取専用）',' (read only)'):'')]),value)}</select>`;
  const tables=side=>opts(data.tables.map(t=>[t.id,t.name+(t.readOnly?L('（只读）','（読取専用）',' (read only)'):'')]),d[side]);
  const state=d.id?data.rules.find(r=>r.id===d.id)?.state:null;
  return `<section class="panel editor"><div class="row"><h2>${d.id?L('修改规则','ルールを編集','Edit rule'):L('新建规则','ルールを作成','New rule')}</h2><span class="spacer"></span><button data-do="close">${L('关闭','閉じる','Close')}</button></div>
  <label>${L('名称','名前','Name')}<input data-bind="name" maxlength="80" value="${esc(d.name)}"></label>
  <div class="grid"><label>${L('表 A','表 A','Table A')}<select data-bind="a"><option value=""></option>${tables('a')}</select></label><label>${L('表 B','表 B','Table B')}<select data-bind="b"><option value=""></option>${tables('b')}</select></label></div>
  <label>${L('方向','方向','Direction')}<select data-bind="direction">${opts(Object.keys(DIR).map(k=>[k,DIR[k]()]),d.direction)}</select></label>
  <p class="muted small">${d.direction==='both'?L('双向：一边改了，另一边跟着改；新记录两边都会补上。两边都改了同一条时，以“领先的一边”为准。','双方向：片方の変更をもう片方に反映し、新しいレコードは両方に追加します。同じレコードを両方で変更した場合は「優先する側」に合わせます。','Both ways: a change on one side is copied to the other and new records are added on both. When the same record changed on both sides, the leading side wins.'):L('单向：被写入的一边跟着另一边。在被写入的一边改了这些字段，下次同步会被改回去；它多出来的记录不动。','片方向：書き込まれる側が相手に従います。書き込まれる側でこれらの項目を変えても、次の同期で戻されます。そちらにしかないレコードはそのままです。','One way: the side written to follows the other. A paired field changed there is put back at the next run; records only it has are left alone.')}</p>
  ${d.direction==='both'?`<label>${L('两边都改了同一条时，以谁为准','両方で変更された場合に優先する側','When both sides changed a record, which wins')}<select data-bind="lead">${opts([['a',L('表 A','表 A','Table A')],['b',L('表 B','表 B','Table B')]],d.lead)}</select></label>`:''}
  <h3>${L('用哪个字段对上记录（关键字段）','レコードを対応づける項目（キー）','The field that matches records (key)')}</h3>
  <p class="muted small">${L('两边这个字段的值相同，就当作同一条记录，例如订单号、物料编码。值为空或重复的记录不同步。','この項目の値が同じレコードを同じものとして扱います（注文番号、品目コードなど）。空や重複のレコードは同期しません。','Records whose key is equal are taken as the same record (an order number, an item code). Records with an empty or repeated key are not synced.')}</p>
  <div class="grid"><label>A${pick(a?a.fields:[],d.pairs[0][0],'pairs.0.0')}</label><label>B${pick(b?b.fields:[],d.pairs[0][1],'pairs.0.1')}</label></div>
  <h3>${L('要保持一致的字段','同期する項目','Fields to keep equal')}</h3>
  ${d.pairs.slice(1).map((p,i)=>`<div class="row">${pick(fa,p[0],'pairs.'+(i+1)+'.0')}<span>${arrow(d.direction)}</span>${pick(fb,p[1],'pairs.'+(i+1)+'.1')}<button type="button" data-do="drop-pair" data-i="${i+1}" aria-label="${L('删除','削除','Remove')}">×</button></div>`).join('')}
  <div class="row"><button type="button" data-do="add-pair">${L('添加一对字段','項目の組を追加','Add a pair')}</button><button type="button" data-do="match">${L('把名字相同的字段都配上','同じ名前の項目をまとめて対応づける','Pair fields with the same name')}</button></div>
  <label class="check"><input type="checkbox" data-check="deletes" ${d.deletes?'checked':''}>${L('删除也同步：一边删了记录，另一边也删（不勾：另一边保留，也不会被加回来）','削除も同期：片方で削除されたレコードをもう片方でも削除する（オフ：相手側は残し、再追加もしない）','Carry deletions over: a record deleted on one side is deleted on the other (off: the other keeps it, and it is not added back)')}</label>
  <label>${L('多久同步一次','同期の間隔','How often')}<select data-bind="minutes">${opts(MIN.some(([v])=>v===Number(d.minutes))?MIN:[...MIN,[d.minutes,String(d.minutes)]],d.minutes)}</select></label>
  <p class="muted small">${L('知筑的数据表或监视中的 Teable 表有人改动时，几秒后就会同步一次，不用等到间隔。每次最多写 '+data.limits.writes+' 条，剩下的下次继续。同步写进去的内容不会再启动流程或别的同步规则。','知筑のデータ表や監視中の Teable の表が変更されると、数秒後に同期します。1 回に書き込むのは最大 '+data.limits.writes+' 件で、残りは次回に続けます。同期で書き込んだ内容は、フローやほかの同期ルールを起動しません。','A change in a 知筑 table or a watched Teable table starts a run a few seconds later. A run writes at most '+data.limits.writes+' records; the rest follows next time. What a run writes starts neither flows nor other rules.')}</p>
  <div class="row"><button class="primary" data-do="save">${L('保存','保存','Save')}</button>${d.id?`<button data-do="preview">${L('看看会做什么（不写入）','何が行われるか確認（書き込みなし）','See what it would do (writes nothing)')}</button><button data-do="run">${L('现在同步一次','今すぐ同期','Sync now')}</button><button data-do="toggle">${d.enabled?L('停用','停止','Turn off'):L('启用（开始自动同步）','有効にする（自動同期を開始）','Turn on (start syncing)')}</button><button data-do="delete">${L('删除规则','ルールを削除','Delete rule')}</button>`:''}</div>
  ${d.id?`<p class="muted small">${d.enabled?L('已启用。','有効です。','On.'):L('未启用：保存后先点“看看会做什么”，确认无误再启用。','停止中：保存後に「何が行われるか確認」で内容を確かめてから有効にしてください。','Off: after saving, look at what it would do, then turn it on.')}</p>`:''}
  ${preview?`<div class="step"><p><strong>${L('如果现在同步：','いま同期すると：','If it ran now: ')}</strong>${esc(summary(preview.stats,preview.text))}</p>${preview.sample.length?`<ol class="small">${preview.sample.map(x=>`<li>${x.side==='a'?L('表 A','表 A','Table A'):L('表 B','表 B','Table B')} · ${({update:L('更新','更新','update'),create:L('新增','追加','add'),remove:L('删除','削除','delete')})[x.op]} · ${esc(x.key)}${x.op==='update'?' · '+x.fields+L(' 个字段',' 項目',' field(s)'):''}</li>`).join('')}</ol>${preview.more?`<p class="muted small">${L('另有 '+preview.more+' 条','ほか '+preview.more+' 件','and '+preview.more+' more')}</p>`:''}`:''}</div>`:''}
  ${state?.at?`<p class="small ${state.error?'form-error':'muted'}">${L('上次同步：','前回の同期：','Last run: ')}${esc(when(state.at))} · ${state.error?esc(tm(state.error)):esc(summary(state.stats,state.text))}${state.written?' · '+L('写了 '+state.written+' 条',state.written+' 件書き込み','wrote '+state.written):''}</p>`:''}
  </section>`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('数据同步','データ同期','Data sync')+' · 知筑';
  root.innerHTML=`<main class="content flows">${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}<h1>${L('数据同步','データ同期','Data sync')}</h1><p class="intro muted">${L('让两张表保持一致：知筑的数据表、Teable 的表、ERP 的库存之间，按一个关键字段对上记录，单向或双向同步。ERP 的库存只能读出来，不能通过这里写回 ERP。','2 つの表を一致させます。知筑のデータ表、Teable の表、ERP の在庫の間で、キー項目でレコードを対応づけ、片方向または双方向に同期します。ERP の在庫は読み取りのみで、ここから ERP へは書き戻せません。','Keep two tables the same: between 知筑 tables, Teable tables and the ERP stock, records are matched by a key field and synced one way or both ways. The ERP stock can only be read here.')}</p>
  ${draft?editorHtml():''}${data?listHtml():''}</main>`;
}
const blank=()=>({name:'',a:'',b:'',direction:'a2b',lead:'a',deletes:false,minutes:10,pairs:[['','']],enabled:false});
const getPath=(o,path)=>path.split('.').reduce((x,k)=>x?.[k],o);
function setPath(o,path,value){const keys=path.split('.'),last=keys.pop();keys.reduce((x,k)=>x[k],o)[last]=value;}
const body=()=>({name:draft.name,a:draft.a,b:draft.b,direction:draft.direction,lead:draft.lead,deletes:draft.deletes,minutes:Number(draft.minutes),pairs:draft.pairs.filter((p,i)=>i===0||p[0]||p[1])});
// Tables of ERP, bookkeeping and stock are named by their plugin, in Chinese: shown (and used for new fields) in the
// reader's language. A company's own tables and Teable's keep the names people gave them.
const FIXED={'记账':['記帳','Bookkeeping'],'进销存':['在庫・仕入・販売','Stock and orders'],'库存':['在庫','Stock'],'出入库（写进 ERP）':['入出庫（ERP に書き込む）','Stock movements (written to the ERP)'],'出入库':['入出庫','Stock movements'],'收支记录':['収支の記録','Entries'],'账户余额':['口座残高','Account balances'],'订单':['注文','Orders'],
 '编码@仓库':['コード@倉庫','Code@warehouse'],'物料编码':['品目コード','Item code'],'商品编码':['商品コード','Product code'],'物料编码或条码':['品目コードまたはバーコード','Item code or barcode'],'品名':['品名','Name'],'仓库':['倉庫','Warehouse'],'单位':['単位','Unit'],'工厂':['工場','Factory'],'ERP 更新时间':['ERP の更新時刻','Updated in ERP'],'登记号':['登録番号','Entry no.'],'数量':['数量','Quantity'],'方向':['入出庫の別','Direction'],'备注':['備考','Note'],'状态':['状態','State'],'ERP 单号':['ERP 番号','ERP ref'],'原因':['理由','Reason'],'登记时间':['登録時刻','Recorded at'],
 '编号':['番号','No.'],'日期':['日付','Date'],'类型':['種類','Type'],'分类':['分類','Category'],'金额':['金額','Amount'],'往来单位':['取引先','Party'],'账户':['口座','Account'],'到期日':['期日','Due date'],'收付日':['入出金日','Settled on'],'单据号':['伝票番号','Document no.'],'余额':['残高','Balance'],'已占用':['引当済み','Reserved'],'可用库存':['有効在庫','Available'],'在途':['入荷予定','On order'],'安全库存':['安全在庫','Safety stock'],'低于安全库存':['安全在庫割れ','Below safety stock'],'登记人':['登録者','Recorded by'],'单号':['注文番号','Order no.'],'客户或供应商':['顧客・仕入先','Customer or supplier'],'明细':['明細','Lines']};
const fixed=name=>name.split(' · ').map(x=>FIXED[x]?.[lang==='ja'?0:1]||x).join(' · ');
async function load(){
  data=await api(base());
  if(lang!=='zh-CN')data.tables=data.tables.map(t=>['erp','finance','inventory'].includes(t.source)?{...t,name:fixed(t.name),fields:t.fields.map(f=>({...f,name:fixed(f.name)}))}:t);
  render();
}
function openRule(id){const r=data.rules.find(x=>x.id===id);if(!r)return;draft=structuredClone({id:r.id,revision:r.revision,name:r.name,a:r.a,b:r.b,direction:r.direction,lead:r.lead,deletes:r.deletes,minutes:r.minutes,pairs:r.pairs,enabled:r.enabled});preview=null;render();window.scrollTo(0,0);}
async function work(job,ok){if(busy)return;busy=true;try{await job();if(ok)say(ok);}catch(e){say(e.message);}finally{busy=false;}}
root.addEventListener('input',e=>{const el=e.target;if(draft&&el.dataset.bind&&el.tagName!=='SELECT')setPath(draft,el.dataset.bind,el.value);});
root.addEventListener('change',e=>{
  const el=e.target;
  if(el.id==='tenant'){tenant=el.value;localStorage.setItem('zz_workspace',tenant);draft=null;preview=null;return work(load);}
  if(!draft)return;
  if(el.dataset.check){draft[el.dataset.check]=el.checked;return;}
  if(!el.dataset.bind)return;
  setPath(draft,el.dataset.bind,el.dataset.bind==='minutes'?Number(el.value):el.value);
  // Another table: its fields are other fields.
  if(el.dataset.bind==='a')draft.pairs=draft.pairs.map(p=>['',p[1]]);
  if(el.dataset.bind==='b')draft.pairs=draft.pairs.map(p=>[p[0],'']);
  preview=null;
  if(el.tagName==='SELECT')render();
});
root.addEventListener('click',e=>{
  const el=e.target.closest('[data-do]');if(!el)return;
  const act=el.dataset.do;
  if(act==='new'){draft=blank();preview=null;render();window.scrollTo(0,0);return;}
  if(act==='open')return openRule(el.dataset.id);
  if(act==='close'){draft=null;preview=null;render();return;}
  if(!draft)return;
  if(act==='add-pair'){draft.pairs.push(['','']);render();return;}
  if(act==='drop-pair'){draft.pairs.splice(Number(el.dataset.i),1);render();return;}
  if(act==='match'){
    const a=tableOf(draft.a),b=tableOf(draft.b);if(!a||!b)return say(L('先选两张表','先に 2 つの表を選んでください','Choose the two tables first'));
    const usedA=new Set(draft.pairs.map(p=>p[0])),usedB=new Set(draft.pairs.map(p=>p[1]));
    for(const f of usable(a,'a',draft)){const g=usable(b,'b',draft).find(x=>x.name===f.name);if(g&&!usedA.has(f.id)&&!usedB.has(g.id)){if(!draft.pairs[0][0]&&!draft.pairs[0][1])draft.pairs[0]=[f.id,g.id];else draft.pairs.push([f.id,g.id]);usedA.add(f.id);usedB.add(g.id);}}
    draft.pairs=draft.pairs.filter((p,i)=>i===0||p[0]||p[1]);render();return;
  }
  if(act==='save')return work(async()=>{const saved=draft.id?await api(base()+'/'+draft.id,'PUT',{...body(),revision:draft.revision,enabled:draft.enabled}):await api(base(),'POST',body());await load();openRule(saved.id);},L('已保存','保存しました','Saved'));
  if(act==='preview')return work(async()=>{preview=await api(base()+'/'+draft.id+'/preview','POST',{});render();});
  if(act==='run')return work(async()=>{await api(base()+'/'+draft.id+'/run','POST',{});await load();openRule(draft.id);},L('同步完成，结果见下面','同期しました。結果は下に表示されます','Done; see the result below'));
  if(act==='toggle')return work(async()=>{const saved=await api(base()+'/'+draft.id,'PUT',{only:'enabled',enabled:!draft.enabled,revision:draft.revision});await load();openRule(saved.id);},draft.enabled?L('已停用','停止しました','Turned off'):L('已启用，马上同步一次','有効にしました。すぐに同期します','Turned on; a run starts now'));
  if(act==='delete'){if(el.dataset.sure!=='1'){el.dataset.sure='1';el.textContent=L('再点一次确认删除','もう一度押して削除','Click again to delete');return;}return work(async()=>{await api(base()+'/'+draft.id,'DELETE');draft=null;preview=null;await load();},L('已删除（两边的数据都没动）','削除しました（両方のデータはそのまま）','Deleted (the data on both sides is untouched)'));}
});
(async()=>{
  try{
    const me=await api('/me');
    spaces=me.workspaces.filter(w=>['owner','editor'].includes(w.role));
    if(!spaces.length){root.innerHTML=`<main class="content"><p>${L('只有管理员和编辑者可以管理数据同步。','データ同期を管理できるのは管理者と編集者だけです。','Only administrators and editors manage data sync.')}</p></main>`;return;}
    const saved=localStorage.getItem('zz_workspace');tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    await load();
  }catch(e){if(e.message)say(e.message);}
})();
