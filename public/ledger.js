import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {beginForm,endForm,formError} from './ui/forms.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],result=null,checked=null,epoch=0;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#ledger'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const base=()=>'/workspaces/'+tenant+'/ledger';
async function api(p){
  const r=await fetch('/api'+p,{headers:{'Accept-Language':lang}});
  const v=await r.json();
  if(!r.ok)throw Error(translateMessage(v.error,lang));
  return v;
}
const kind=k=>({changed:L('内容被改动','内容が変更されています','content was changed'),deleted:L('记录被删除','記録が削除されています','record was deleted'),missing:L('序号缺失（记录连同链接被删除）','番号が欠落（記録とリンクが削除されています）','number missing (record and link removed)')})[k]||k;
function resultHtml(){
  if(!result)return '';
  const issues=[
    ...result.problems.map(p=>`<li>#${esc(p.seq)}：${kind(p.kind)}</li>`),
    ...(result.problemCount>result.problems.length?[`<li>${L('另有','ほかに','and')} ${result.problemCount-result.problems.length} ${L('处','件','more')}</li>`]:[]),
    ...(result.unlinked?[`<li>${result.unlinked} ${L('条记录没有入链：它们不是由本服务写入的。重启服务后会被纳入并标记。','件の記録がリンクされていません。本サービスが書き込んだものではありません。再起動後に取り込まれ、印が付きます。','record(s) are not linked: they were not written by this service. They are linked and marked at the next start.')}</li>`]:[]),
  ];
  return `<p class="${result.ok?'metric':'form-error'}">${result.ok?L('校验通过','検証に合格','Verified'):L('发现问题','問題が見つかりました','Problems found')}</p>
  <p>${L('共','合計','Total')} ${esc(result.count)} ${L('条审计记录。','件の監査記録。','audit records.')}${result.takenOver?` ${L('其中','うち','Of these,')} ${esc(result.takenOver)} ${L('条是启用账本时已有的记录，按当时的内容纳入，之前是否被改动无从得知。','件は台帳の導入時点で既に存在した記録で、その時点の内容で取り込まれました。それ以前の変更は検出できません。','existed when the ledger was introduced and were taken over as they were; earlier changes cannot be detected.')}`:''}${result.linkedLater?` ${esc(result.linkedLater)} ${L('条不是由运行中的服务写入，是之后启动时补入的（例如用应急脚本恢复管理员），请确认它们的来历。','件は稼働中のサービスによる書き込みではなく、後の起動時に取り込まれました（管理者の緊急復旧スクリプトなど）。由来を確認してください。','were not written by the running service but linked at a later start (for example by the owner-recovery script); make sure you know where they came from.')}`:''}</p>
  ${issues.length?`<ul>${issues.join('')}</ul>`:''}`;
}
function render(){
  document.documentElement.lang=lang;
  root.innerHTML=`<header><strong>${L('审计账本','監査台帳','Audit ledger')}</strong><nav><a href="/">${L('工作台','管理画面','Workbench')}</a><a href="/approvals">${L('审批','承認','Approvals')}</a><select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <h1>${pageName('ledger',lang)}</h1>
  <p class="muted">${L('每条审计记录都带着上一条的校验值，连成一条链。事后改动或删除任何一条，链就会在那里断开。','各監査記録は直前の記録のチェック値を含み、鎖のようにつながっています。後から記録を変更・削除すると、その位置で鎖が切れます。','Each audit record carries the check value of the one before it, forming a chain. Changing or deleting any record later breaks the chain at that point.')}</p>
  <section class="panel"><h2>${L('校验结果','検証結果','Verification')}</h2>${resultHtml()}
   <form data-action="verify"><button class="secondary">${L('重新校验','再検証','Verify again')}</button></form></section>
  <section class="panel"><h2>${L('检查点','チェックポイント','Checkpoint')}</h2>
   <p>${L('能直接改数据库的人可以把整条链重算一遍，光靠链本身发现不了。办法是把最新的检查点保存到本系统之外（发给自己的邮件、打印存档都可以），以后拿它来核对。','データベースを直接書き換えられる人は鎖全体を再計算できるため、鎖だけでは検出できません。最新のチェックポイントを本システムの外（自分宛てのメールや印刷など）に保存し、後で照合してください。','Someone who can write to the database could recompute the whole chain, which the chain alone cannot reveal. Keep the newest checkpoint outside this system (an email to yourself, a printout) and compare against it later.')}</p>
   ${result?.head?`<p>${L('最新检查点','最新のチェックポイント','Newest checkpoint')}：<code data-head>#${esc(result.head.seq)} ${esc(result.head.hash)}</code></p>`:`<p class="muted">${L('还没有审计记录。','監査記録はまだありません。','No audit records yet.')}</p>`}
   <form data-action="checkpoint"><label>${L('以前保存的序号','保存しておいた番号','Saved number')}<input name="seq" inputmode="numeric" pattern="[1-9][0-9]{0,9}" required></label>
   <label>${L('以前保存的校验值（64 位）','保存しておいたチェック値（64文字）','Saved check value (64 characters)')}<input name="hash" pattern="[0-9a-f]{64}" maxlength="64" required autocomplete="off"></label>
   <button>${L('核对这个检查点','このチェックポイントを照合','Compare this checkpoint')}</button></form>
   ${checked?`<p class="${checked.matches?'metric':'form-error'}" data-checkpoint>${checked.matches?L('对得上：这个检查点仍在账本里，它之前的记录没有被整段替换。','一致しました。このチェックポイントは台帳に残っており、それ以前の記録は置き換えられていません。','It matches: this checkpoint is still in the ledger, and the records before it were not replaced.'):L('对不上：账本里这个位置的校验值和你保存的不同，或者这个位置已经不存在。记录可能被整段替换或截掉。','一致しません。台帳のこの位置のチェック値が保存したものと異なるか、この位置が存在しません。記録が置き換えられたか、切り取られた可能性があります。','It does not match: the ledger has a different value at this position, or the position no longer exists. Records may have been replaced or cut off.')} (#${esc(checked.seq)})</p>`:''}
   <p class="field-help">${L('服务停止时也可以在服务器上运行 node scripts/ledger-verify.mjs 校验所有企业。','サービス停止中は、サーバー上で node scripts/ledger-verify.mjs を実行すると全企業を検証できます。','With the service stopped, node scripts/ledger-verify.mjs on the server verifies every company.')}</p></section></main>`;
}
async function load(){const generation=++epoch,r=await api(base());if(generation!==epoch)return;result=r;render();}
root.addEventListener('change',async e=>{
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);checked=null;await load();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target;
  if(!beginForm(f))return;
  notice.textContent='';
  try{
    if(f.dataset.action==='verify'){checked=null;await load();notice.textContent=L('已重新校验','再検証しました','Verified again');}
    else{
      const form=new FormData(f),r=await api(base()+'?seq='+encodeURIComponent(String(form.get('seq')).trim())+'&hash='+encodeURIComponent(String(form.get('hash')).trim().toLowerCase()));
      result=r;checked=r.checkpoint;render();
    }
  }catch(error){formError(f,error);}
  finally{endForm(f);}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role==='owner');
  if(!spaces.length)throw Error(L('需要企业管理员权限','企業管理者の権限が必要です','Company administrator permission is required'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){root.textContent=error.message;}
