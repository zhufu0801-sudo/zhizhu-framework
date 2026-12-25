// 到期与更新: the model quota, things with an end date, and content that has to be looked at again.
// Administrators only. Server messages come translated through i18n.js.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {confirmBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,busy=false,checking=false,failed='',editing='',kind='expiry';
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#renewals'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const tm=v=>translateMessage(String(v||''),lang);
const text=v=>typeof v==='string'?v:v?.[lang]||v?.['zh-CN']||'';
const W=()=>'/workspaces/'+tenant+'/renewals';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(tm(v.error||r.status));
  return v;
}
const CATEGORY=()=>({api_key:L('API 密钥','API キー','API key'),server:L('服务器','サーバー','Server'),domain:L('域名','ドメイン','Domain'),certificate:L('证书','証明書','Certificate'),subscription:L('订阅·试用','契約・試用','Subscription or trial'),data:L('数据·内容','データ・内容','Data or content'),other:L('其他','その他','Other')});
const num=n=>Number(n).toLocaleString(lang);
function left(i){
  if(i.daysLeft===null)return L('日期未知','日付不明','Date unknown');
  const r=i.kind==='refresh';
  if(i.daysLeft<0)return r?L('已超过 '+(-i.daysLeft)+' 天没更新','更新時期を '+(-i.daysLeft)+' 日過ぎています',(-i.daysLeft)+' days overdue for an update'):L('已过期 '+(-i.daysLeft)+' 天','期限を '+(-i.daysLeft)+' 日過ぎています','Expired '+(-i.daysLeft)+' days ago');
  if(i.daysLeft===0)return r?L('今天该更新','本日が更新時期','Due for an update today'):L('今天到期','本日が期限','Expires today');
  return r?L('还有 '+i.daysLeft+' 天该更新','あと '+i.daysLeft+' 日で更新時期',i.daysLeft+' days until an update is due'):L('还有 '+i.daysLeft+' 天到期','あと '+i.daysLeft+' 日で期限',i.daysLeft+' days left');
}
function quota(){
  const b=data.budget,s=data.settings,bal=data.balance,at=data.balanceLine||{mode:'unknown'};
  // Which line is in force: the company's own, the default share of the balance, or none.
  const lineText=at.mode==='line'?L('；低于 ','。','; a notice goes out below ')+num(at.line)+' '+esc(at.currency)+L(' 时提醒',' を下回ると通知します','')
    :at.mode==='percent'?L('；用掉 ','。','; a notice goes out once ')+at.percent+L('% 时提醒：从 ','% を使うと通知します：','% is used, starting at ')+num(at.reference)+' '+esc(at.currency)+L(' 起算，剩 ',' から計算し、残り ',', that is at ')+num(at.line)+' '+esc(at.currency)+L(' 时提醒',' で通知',' left')
    :at.mode==='off'?L('；没有设置余额提醒','。残高の通知は未設定です','; no balance notice is set'):'';
  const meter=b.enabled?`<progress class="meter ${b.percent>=100?'over':s.budgetWarnPercent&&b.percent>=s.budgetWarnPercent?'near':''}" max="100" value="${Math.min(100,b.percent)}" aria-label="${b.percent}%">${b.percent}%</progress>
    <p class="small">${L('今天已用 ','本日の使用 ','Used today: ')}<b>${b.percent}%</b> · ${num(b.usedTokens)} / ${num(b.dailyTokens)} tokens${s.budgetWarnPercent?L('；用到 ','。','; a notice goes out at ')+s.budgetWarnPercent+L('% 时提醒管理员','% に達すると管理者に通知します','%'):L('；没有设置提前提醒','。事前通知は未設定です','; no early notice is set')}</p>`
    :`<p class="muted">${L('还没有打开每日预算，所以没有“快用完”的提醒。在“管理 › 运营设置”里打开后，这里会显示今天用了多少。','1 日の予算がまだ有効ではないため、「もうすぐ使い切る」通知はありません。「管理 › 運用設定」で有効にすると、ここに本日の使用量が表示されます。','The daily budget is not switched on, so there is no “nearly used up” notice. Switch it on under Manage › Operations and today’s use shows here.')}</p>`;
  const state={
    ok:()=>`<p>${bal.available?'':`<span class="pill overdue">${L('余额不足，已不能调用','残高不足で呼び出せません','Too low to make calls')}</span> `}${bal.balances.map(x=>`<b>${num(x.total)} ${esc(x.currency)}</b>`).join(' · ')||L('服务商没有返回余额','提供元から残高が返されませんでした','The provider returned no balance')}</p><p class="muted small">${esc(bal.host)} · ${L('读取于 ','取得 ','read ')}${new Date(bal.readAt).toLocaleString(lang)}${lineText}</p>`,
    failed:()=>`<p class="warn">${L('没有读到余额（','残高を取得できませんでした（','The balance could not be read (')}${esc(bal.problem==='unreachable'?L('连不上服务商','提供元に接続できません','provider unreachable'):bal.problem)}${L('）。密钥失效时也会这样；模型能正常回答的话，稍后点“现在检查”再试。','）。キーが無効な場合も同じ表示になります。モデルが正常に答えているなら、あとで「今すぐ確認」を押してください。','). An invalid key shows the same way; if the model answers normally, press “Check now” later.')}</p>`,
    unsupported:()=>`<p class="muted">${L('现在用的模型服务（','現在のモデル提供元（','The model service in use (')}${esc(bal.host)}${L('）没有可以查余额的接口，知筑看不到账户里还剩多少。可以在下面登记一条“充值/额度到期”自己盯。','）には残高を調べる方法がなく、知筑からは残りが見えません。下に「チャージ・利用枠の期限」を登録して管理できます。',') offers no way to ask for the balance, so 知筑 cannot see what is left. Add an item below to keep an eye on a top-up or allowance date yourself.')}</p>`,
    no_key:()=>`<p class="muted">${L('还没有填模型密钥。','モデルのキーが未設定です。','No model key has been entered yet.')}</p>`,
    no_model:()=>`<p class="muted">${L('还没有设置模型。','モデルが未設定です。','No model is set up yet.')}</p>`,
  }[bal.state]?.()||'';
  return `<section class="card"><h2>${L('模型额度','モデルの利用枠','Model quota')}</h2>
   <h3>${L('知筑里的每日预算','知筑内の 1 日の予算','The daily budget inside 知筑')}</h3>${meter}
   <h3>${L('服务商账户余额','提供元アカウントの残高','Balance on the provider account')}</h3>${state}
   <form data-form="settings" class="inline"><label>${L('预算用到百分之几时提醒（0 = 不提醒）','予算の何 % で通知するか（0 = 通知しない）','Notice at this share of the budget (0 = none)')}<input name="budgetWarnPercent" type="number" min="0" max="99" step="1" value="${s.budgetWarnPercent}" inputmode="numeric" required></label>
    <label>${L('余额低于多少时提醒（留空 = 按用掉的比例）','残高がいくらを下回ったら通知するか（空欄 = 使った割合で通知）','Notice when the balance is below (empty = by the share used)')}<input name="balanceWarn" type="number" min="0" step="any" value="${s.balanceWarn??''}" inputmode="decimal"></label>
    <label>${L('没填提醒线时：余额用掉百分之几提醒（0 = 不提醒）','通知ラインが空欄のとき：残高の何 % を使ったら通知するか（0 = 通知しない）','With no line set: notice at this share of the balance used (0 = none)')}<input name="balanceWarnPercent" type="number" min="0" max="99" step="1" value="${s.balanceWarnPercent}" inputmode="numeric" required></label>
    ${bal.state==='ok'&&bal.balances.length>1?`<label>${L('按哪种货币','通貨','Currency')}<select name="balanceCurrency">${bal.balances.map(x=>`<option ${x.currency===(s.balanceCurrency||at.currency)?'selected':''}>${esc(x.currency)}</option>`).join('')}</select></label>`:`<input type="hidden" name="balanceCurrency" value="${esc(bal.state==='ok'?at.currency||bal.balances[0]?.currency||'':s.balanceCurrency)}">`}
    <button class="secondary">${L('保存提醒设置','通知設定を保存','Save notice settings')}</button></form>
   <p class="muted small">${L('“用掉的比例”从第一次读到的余额算起；充值后、或换了密钥后，从新的余额重新算。','「使った割合」は最初に取得した残高から計算します。チャージ後やキーを替えた後は、新しい残高から計算し直します。','“The share used” is counted from the first balance read; after a top-up or another key it is counted again from the new balance.')}</p>
   <p class="muted small">${L('余额每小时最多读一次，用的是模型调用的同一把密钥，只发给服务商自己的地址。','残高の取得は 1 時間に 1 回までで、モデル呼び出しと同じキーを使い、提供元自身のアドレスにだけ送ります。','The balance is read at most once an hour, with the same key the model calls use, and only at the provider’s own address.')}</p></section>`;
}
function itemRow(i){
  const own=i.source==='own',pill=i.level==='ok'||i.level==='unknown'?'':`<span class="pill ${i.level}">${esc(left(i))}</span>`;
  const meta=[CATEGORY()[i.category]||i.category,i.source==='plugin'?L('来自扩展“','拡張「','from the add-on “')+esc(text(i.pluginTitle)||i.plugin)+L('”','」','”'):i.source==='auto'?L('自动读取','自動取得','read automatically'):'',i.kind==='refresh'?L('上次核对 ','前回の確認 ','last checked ')+esc(i.checked)+L('，每 ','、',', every ')+i.everyDays+L(' 天更新一次',' 日ごとに更新',' days'):''].filter(Boolean).join(' · ');
  const done=i.source==='auto'?'':i.kind==='refresh'
    ?`<form data-form="done" data-id="${esc(i.id)}"><button class="secondary">${L('今天核对过了','本日確認済み','Checked today')}</button></form>`
    :`<form data-form="done" data-id="${esc(i.id)}"><label>${L('续期后新的到期日','更新後の新しい期限','New end date after renewal')}<input type="date" name="due" min="${esc(i.due)}" required></label><button class="secondary">${L('已续期','更新済みにする','Renewed')}</button></form>`;
  return `<div class="item" data-item="${esc(i.id)}"><div><h3>${esc(text(i.name))}</h3><p class="muted small">${meta}</p>${text(i.note)?`<p class="small">${esc(text(i.note))}</p>`:''}${i.problem?`<p class="warn small">${L('这次没有读到（','今回は取得できませんでした（','Could not be read this time (')}${esc(i.problem)}${L('），显示的是上次读到的日期。','）。前回取得した日付を表示しています。','); the date shown is the one read before.')}</p>`:''}</div>
   <div class="when"><b>${i.nextDue?esc(i.nextDue):'—'}</b>${pill||`<span class="muted small">${esc(left(i))}</span>`}</div>
   <div class="tools">${done}${i.link?`<a class="secondary" href="${esc(i.link)}">${L('打开','開く','Open')}</a>`:''}${own?`<button type="button" class="ghost" data-edit="${esc(i.id)}">${L('修改','編集','Edit')}</button><button type="button" class="danger-link" data-delete="${esc(i.id)}" data-name="${esc(text(i.name))}">${L('删除','削除','Delete')}</button>`:''}</div>
   ${editing===i.id?editor(i):''}</div>`;
}
function editor(i){
  const k=i?i.kind:kind,c=CATEGORY();
  return `<form data-form="${i?'edit':'add'}" ${i?`data-id="${esc(i.id)}" data-revision="${i.revision}"`:''} class="fields whole">
   ${i?`<input type="hidden" name="kind" value="${k}">`:`<div class="kindrow wide"><label class="check"><input type="radio" name="kind" value="expiry" ${k==='expiry'?'checked':''}> ${L('有到期日的东西（密钥、服务器、域名、试用）','期限があるもの（キー・サーバー・ドメイン・試用）','Something with an end date (key, server, domain, trial)')}</label><label class="check"><input type="radio" name="kind" value="refresh" ${k==='refresh'?'checked':''}> ${L('要定期核对更新的内容（价格表、税率、名单）','定期的に確認・更新する内容（価格表・税率・名簿）','Content to check again regularly (price list, tax rates, a roster)')}</label></div>`}
   <label>${L('名称','名称','Name')}<input name="name" maxlength="120" required value="${esc(i?text(i.name):'')}" placeholder="${k==='expiry'?L('例如：DeepSeek API 密钥','例：DeepSeek API キー','e.g. DeepSeek API key'):L('例如：供应商价格表','例：仕入先の価格表','e.g. supplier price list')}"></label>
   <label>${L('类别','種類','Category')}<select name="category">${Object.keys(c).map(x=>`<option value="${x}" ${(i?i.category:k==='refresh'?'data':'api_key')===x?'selected':''}>${esc(c[x])}</option>`).join('')}</select></label>
   ${k==='expiry'?`<label>${L('到期日','期限','End date')}<input type="date" name="due" required value="${esc(i?.due||'')}"></label>`
     :`<label>${L('上次核对的日期','前回確認した日','Last checked on')}<input type="date" name="checked" required max="${esc(data.today)}" value="${esc(i?.checked||data.today)}"></label><label>${L('多少天更新一次','何日ごとに更新するか','Update every (days)')}<input type="number" name="everyDays" min="1" max="3650" step="1" required value="${i?.everyDays||90}" inputmode="numeric"></label>`}
   <label>${L('提前几天提醒（逗号分开）','何日前に通知するか（カンマ区切り）','Notice this many days before (comma separated)')}<input name="leads" required value="${esc((i?.leads||[30,7,1]).join(', '))}" inputmode="numeric"></label>
   <label class="wide">${L('备注（在哪里续、找谁、多少钱）','メモ（どこで更新するか、担当、費用）','Note (where to renew, who, how much)')}<input name="note" maxlength="500" value="${esc(i?text(i.note):'')}"></label>
   <p class="muted small wide">${L('不要在这里写密钥或密码本身，只写名字和日期。','キーやパスワードそのものは書かず、名前と日付だけを書いてください。','Do not write the key or password itself here: only its name and the date.')}</p>
   <div class="actions wide"><button class="primary">${i?L('保存','保存','Save'):L('登记','登録','Add')}</button>${i?`<button type="button" class="ghost" data-edit="">${L('取消','キャンセル','Cancel')}</button>`:''}</div></form>`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('到期与更新','期限と更新','Expiry and updates')+' · 知筑';
  if(failed){root.innerHTML=`<main class="captures renewals"><p class="warn">${esc(failed)}</p></main>`;return;}
  if(!data){root.innerHTML=`<main class="captures renewals"><p class="muted">${L('正在读取…','読み込み中…','Loading…')}</p></main>`;return;}
  const due=data.items.filter(i=>i.daysLeft!==null&&i.daysLeft<=30).length;
  root.innerHTML=`<main class="captures renewals"><h1>${L('到期与更新','期限と更新','Expiry and updates')}</h1>
  <p class="lead">${L('模型额度还剩多少、哪些东西快到期、哪些内容该重新核对，都在这一页。到了提醒的日子，管理员会在铃铛里收到通知（设置了邮件或群通知的也会收到）。','モデルの利用枠の残り、期限が近いもの、確認し直す時期の内容をこのページにまとめています。通知の日になると、管理者にベルで知らせます（メールやグループ通知を設定していればそちらにも届きます）。','How much model quota is left, what is about to run out and what content is due to be checked again, on one page. On the notice days the administrators hear of it in the bell, and by mail or group chat where that is set up.')}</p>
  ${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
  ${quota()}
  <section class="card"><h2>${L('到期日和该更新的内容','期限と更新時期','End dates and content to update')}${due?` <span class="pill soon">${L('30 天内 ','30 日以内 ','Within 30 days: ')}${due}</span>`:''}</h2>
   ${data.items.length?data.items.map(itemRow).join(''):`<p class="empty">${L('还没有登记任何项目。把会到期的东西（API 密钥、服务器、域名、试用账号）和要定期核对的内容登记在下面，到时间会提醒你。','まだ何も登録されていません。期限があるもの（API キー・サーバー・ドメイン・試用アカウント）や定期的に確認する内容を下に登録すると、時期が来たら通知します。','Nothing is listed yet. Add below what runs out (an API key, the server, the domain, a trial) and what has to be checked again; you are told when the time comes.')}</p>`}
   <p><button type="button" class="secondary" data-check ${checking?'disabled':''}>${checking?L('正在检查…','確認中…','Checking…'):L('现在检查','今すぐ確認','Check now')}</button> <span class="muted small">${L('重新读一次余额和证书，并把该发的提醒发出去。','残高と証明書を読み直し、必要な通知を送ります。','Reads the balance and the certificate again and sends any notice that is due.')}</span></p></section>
  <section class="card"><h2>${L('登记一项','項目を登録','Add an item')}</h2>${editor(null)}</section></main>`;
}
async function load(){data=await api(W());render();}
const leadsOf=v=>String(v||'').split(/[,，、\s]+/).filter(Boolean).map(Number);
function bodyOf(f){
  const d=new FormData(f),k=d.get('kind');
  return {kind:k,category:d.get('category'),name:String(d.get('name')||'').trim(),note:String(d.get('note')||'').trim(),leads:leadsOf(d.get('leads')),...(k==='expiry'?{due:d.get('due')}:{checked:d.get('checked'),everyDays:Number(d.get('everyDays'))})};
}
root.addEventListener('change',async e=>{
  try{
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);editing='';await load();}
    if(e.target.name==='kind'&&e.target.type==='radio'){kind=e.target.value;render();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('click',async e=>{
  const edit=e.target.closest('[data-edit]'),del=e.target.closest('[data-delete]'),check=e.target.closest('[data-check]');
  if(edit){editing=edit.dataset.edit;render();return;}
  if(busy||(!del&&!check))return;
  if(del&&!await confirmBox(L('删除“','「','Delete “')+del.dataset.name+L('”？删除后不再提醒。','」を削除しますか？削除すると通知されなくなります。','”? You will no longer be reminded of it.')))return;
  busy=true;notice.textContent='';if(check){checking=true;render();}
  try{
    if(del){await api(W()+'/'+encodeURIComponent(del.dataset.delete),'DELETE');await load();notice.textContent=L('已删除','削除しました','Deleted');}
    if(check){data=await api(W()+'/check','POST',{});notice.textContent=L('已检查','確認しました','Checked');}
  }catch(error){notice.textContent=error.message;}
  finally{busy=false;checking=false;render();}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target,d=new FormData(f);
  if(busy)return;busy=true;notice.textContent='';
  const button=f.querySelector('button');if(button)button.disabled=true;
  try{
    if(f.dataset.form==='settings'){const w=String(d.get('balanceWarn')||'').trim();await api(W()+'/settings','PUT',{revision:data.settings.revision,budgetWarnPercent:Number(d.get('budgetWarnPercent')),balanceWarn:w===''?null:Number(w),balanceCurrency:String(d.get('balanceCurrency')||''),balanceWarnPercent:Number(d.get('balanceWarnPercent'))});await load();notice.textContent=L('已保存','保存しました','Saved');}
    if(f.dataset.form==='add'){await api(W(),'POST',bodyOf(f));kind='expiry';await load();notice.textContent=L('已登记','登録しました','Added');}
    if(f.dataset.form==='edit'){await api(W()+'/'+encodeURIComponent(f.dataset.id),'PUT',{revision:Number(f.dataset.revision),...bodyOf(f)});editing='';await load();notice.textContent=L('已保存','保存しました','Saved');}
    if(f.dataset.form==='done'){await api(W()+'/'+encodeURIComponent(f.dataset.id)+'/done','POST',d.get('due')?{due:d.get('due')}:{});await load();notice.textContent=L('已更新日期','日付を更新しました','Date updated');}
  }catch(error){notice.textContent=error.message;if(button)button.disabled=false;}
  finally{busy=false;}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role==='owner');
  if(!spaces.length)throw Error(L('需要企业管理员权限','企業管理者の権限が必要です','Company administrator access is needed'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){failed=error.message;render();}
