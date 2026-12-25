import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {beginForm,endForm,formError} from './ui/forms.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',aid='',spaces=[],assistants=[],data=null,runs=[],busy=false,epoch=0;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#skills'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const tm=value=>translateMessage(value,lang);
const base=()=>'/workspaces/'+tenant+'/assistants/'+aid;
const when=value=>value?new Date(value).toLocaleString(lang,{hour12:false}):'';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json();
  if(!r.ok)throw Error(tm(v.error));
  return v;
}
const stateLabel=s=>({proposed:L('待审核','審査待ち','Waiting for review'),approved:L('已生效','有効','In effect'),rejected:L('已驳回','却下','Rejected'),revoked:L('已撤回','取り消し済み','Revoked')})[s]||s;
const fields=s=>`<label>${L('标题','タイトル','Title')}<input name="title" required maxlength="${data.limits.title}" value="${esc(s?.title||'')}"></label>
 <label>${L('做法（什么情况下适用、按什么顺序查什么、怎么算、回答时要说明什么）','方法（どんな場合に使うか、何をどの順に調べるか、計算方法、回答で説明すること）','Method (when it applies, what to look up in which order, how to calculate, what to state in the answer)')}<textarea name="body" required maxlength="${data.limits.body}" rows="6">${esc(s?.body||'')}</textarea></label>`;
function skillHtml(s){
  const live=data.published.includes(s.id);
  let actions='';
  if(s.state==='proposed')actions=(data.canApprove?`<form class="inline" data-action="decide" data-id="${esc(s.id)}"><input name="note" maxlength="300" placeholder="${L('驳回原因（驳回时填写）','却下理由（却下する場合）','Reason (when rejecting)')}"><button name="do" value="approve">${L('审核通过','承認','Approve')}</button><button class="secondary" name="do" value="reject">${L('驳回','却下','Reject')}</button></form>`:`<p class="field-help">${L('等待企业管理员审核。','企業管理者の審査待ちです。','Waiting for the company administrator to review.')}</p>`);
  if(s.state==='approved')actions=`<form class="inline" data-action="decide" data-id="${esc(s.id)}"><input name="note" maxlength="300" placeholder="${L('撤回原因（可不填）','取り消しの理由（任意）','Reason (optional)')}"><button class="secondary" name="do" value="revoke">${L('撤回（立即失效）','取り消す（即時無効）','Revoke (at once)')}</button></form>`;
  return `<article class="message" data-skill="${esc(s.id)}"><h3>${esc(s.title)} · ${stateLabel(s.state)}</h3>
  <p class="muted">${s.origin==='run'?L('由模型根据一次运行起草','実行結果からモデルが起草','Drafted by the model from a run'):L('手工编写','手動で作成','Written by hand')} · ${esc(s.proposedBy)} · ${esc(when(s.updated))}${s.decidedBy?' · '+(s.state==='approved'?L('审核人 ','承認者 ','approved by '):s.state==='revoked'?L('撤回人 ','取り消した人 ','revoked by '):L('驳回人 ','却下者 ','rejected by '))+esc(s.decidedBy):''}${s.note?' · '+esc(s.note):''}</p>
  ${s.sourceQuestion?`<p class="muted">${L('来自这个问题的运行：','この質問の実行から：','From the run of: ')}${esc(s.sourceQuestion)}</p>`:''}
  <div style="white-space:pre-wrap">${esc(s.body)}</div>
  ${s.state==='approved'?`<p class="${live?'muted':'form-error'}">${live?L('已随当前发布版本提供给员工。','現在の公開バージョンで従業員に提供されています。','Reaches employees with the current published version.'):L('已在草稿中生效，员工还用不到：需要重新验收并发布。','下書きでは有効ですが、従業員にはまだ届いていません。受け入れテストと公開が必要です。','In effect in the draft; employees do not have it yet: accept and publish again.')}</p>`:''}
  ${actions}
  ${s.state!=='approved'?`<details><summary>${L('修改','編集','Edit')}</summary><form data-action="edit" data-id="${esc(s.id)}">${fields(s)}<button>${L('保存（重新进入待审核）','保存（審査待ちに戻る）','Save (back to review)')}</button></form></details><form class="inline" data-action="remove" data-id="${esc(s.id)}"><button class="secondary">${L('删除','削除','Delete')}</button></form>`:''}</article>`;
}
function render(){
  document.documentElement.lang=lang;
  const groups=[['proposed',L('待审核','審査待ち','Waiting for review')],['approved',L('已生效','有効','In effect')],['other',L('已撤回或已驳回','取り消し・却下済み','Revoked or rejected')]];
  const list=key=>data.skills.filter(s=>key==='other'?['revoked','rejected'].includes(s.state):s.state===key);
  root.innerHTML=`<header><strong>${L('经验','ノウハウ','Skills')}</strong><nav><a href="/">${L('工作台','管理画面','Workbench')}</a><a href="/agent">${L('工具调用','ツール呼び出し','Tool use')}</a><a href="/tasks">${L('定时任务','定期タスク','Scheduled tasks')}</a><select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content"><div class="grid"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <label>${L('助手','アシスタント','Assistant')}<select id="assistant">${assistants.map(a=>`<option value="${esc(a.id)}" ${a.id===aid?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label></div>
  <h1>${pageName('skills',lang)}</h1>
  <p class="muted">${L('经验是一段写给助手的做法说明，例如"算可生产数量时先查用料表，再查库存，说明哪种物料最先用完"。它只在工具调用里起作用。任何经验都要企业管理员审核通过才生效；生效后先进入草稿，重新验收并发布后员工才用得到。撤回立即失效，包括已经发布的版本。','ノウハウは、アシスタントに渡す進め方の説明です（例：「生産可能数を計算するときは、まず部品表、次に在庫を調べ、最初に不足する資材を説明する」）。ツール呼び出しでのみ使われます。企業管理者が承認するまで有効になりません。承認後はまず下書きに入り、受け入れテストと公開を経て従業員に届きます。取り消しは公開済みバージョンを含めて即時に無効になります。','A skill is a short description, written for the assistant, of how to do something (for example “to work out how many can be built, look up the bill of materials first, then the stock, and say which material runs out first”). It is used in tool use only. Nothing takes effect until the company administrator approves it; after that it is part of the draft, and reaches employees once the assistant is accepted and published again. Revoking takes effect at once, published versions included.')}</p>
  ${!data?'':groups.map(([key,label])=>`<section class="panel"><h2>${label} (${list(key).length}${key==='approved'?' / '+data.limits.active:''})</h2>${list(key).length?list(key).map(skillHtml).join(''):`<p>${L('没有。','ありません。','None.')}</p>`}</section>`).join('')+`
  <section class="panel"><h2>${L('从一次试运行沉淀','試行結果から作成','Learn from a trial run')}</h2>
   <p class="muted">${L('在"工具调用"页面试运行之后，可以让模型把那一次的做法整理成一条待审核的经验。模型写的只是草稿，要人看过、改过、审核通过才生效。使用云端模型时，只把问题和工具的顺序发给模型，不发回答和参数值。','「ツール呼び出し」画面で試行した後、その進め方をモデルに審査待ちのノウハウとしてまとめさせることができます。モデルが書くのは下書きであり、人が確認・修正・承認して初めて有効になります。クラウドモデル使用時は、質問とツールの順序だけを送信し、回答と引数の値は送信しません。','After a trial run on the tool-use page, the model can write up how that run was done as a skill waiting for review. What the model writes is a draft: a person reads, edits and approves it before it counts. With a cloud model only the question and the order of tools are sent, not the answer or argument values.')}</p>
   ${runs.length?runs.map(r=>`<form class="inline" data-action="propose" data-run="${esc(r.id)}"><span>${esc(when(r.created))} · ${esc(r.question)}</span><button class="secondary" ${r.hidden?'disabled':''}>${L('让模型起草','モデルに起草させる','Have the model draft it')}</button></form>`).join(''):`<p>${L('这个助手还没有保存的试运行。','このアシスタントには保存された試行がありません。','This assistant has no stored trial runs.')}</p>`}</section>
  <section class="panel"><h2>${L('手工新建','手動で作成','Write one by hand')}</h2><form data-action="create">${fields()}<button>${L('提交审核','審査に提出','Submit for review')}</button></form></section>`}</main>`;
}
async function load(){
  const generation=++epoch;
  if(!aid){data=null;render();return;}
  const [d,r]=await Promise.all([api(base()+'/skills'),api(base()+'/agent/runs').catch(()=>[])]);
  if(generation!==epoch)return;
  data=d;runs=r.slice(0,10);render();
}
async function loadTenant(){
  assistants=(await api('/workspaces/'+tenant+'/assistants')).map(a=>({id:a.id,name:a.name}));
  aid=assistants[0]?.id||'';await load();
}
root.addEventListener('change',async e=>{
  if(busy)return;
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);await loadTenant();}
    if(e.target.id==='assistant'){aid=e.target.value;await load();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target;
  if(busy||!beginForm(f))return;
  busy=true;notice.textContent='';
  try{
    const form=new FormData(f),action=f.dataset.action,skill=data.skills.find(s=>s.id===f.dataset.id),at=base()+'/skills/'+f.dataset.id;
    if(action==='create'){await api(base()+'/skills','POST',{title:form.get('title'),body:form.get('body')});await load();notice.textContent=L('已提交审核','審査に提出しました','Submitted for review');}
    if(action==='edit'){await api(at,'PUT',{revision:skill.revision,title:form.get('title'),body:form.get('body')});await load();notice.textContent=L('已保存','保存しました','Saved');}
    if(action==='remove'){await api(at,'DELETE',{});await load();}
    if(action==='propose'){await api(base()+'/skills/propose','POST',{run:f.dataset.run});await load();notice.textContent=L('已起草，在"待审核"里','起草しました。「審査待ち」にあります','Drafted: see “Waiting for review”');}
    if(action==='decide'){
      const what=e.submitter?.value,note=String(form.get('note')||'');
      if(what==='reject'&&!note.trim())throw Error(L('驳回时请写明原因','却下の理由を入力してください','Please give a reason for rejecting'));
      await api(at+'/'+what,'POST',{revision:skill.revision,note});
      await load();notice.textContent=stateLabel(what==='approve'?'approved':what==='reject'?'rejected':'revoked');
    }
  }catch(error){formError(f,error);}
  finally{busy=false;endForm(f);}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role==='owner'||x.role==='editor');
  if(!spaces.length)throw Error(L('需要企业管理员或编辑者权限','企業管理者または編集者の権限が必要です','Company administrator or editor permission is required'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await loadTenant();
}catch(error){root.textContent=error.message;}
