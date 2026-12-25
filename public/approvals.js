import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {checkSummary,checkDetails} from './ui/number-check.js';
import {beginForm,endForm,formError} from './ui/forms.js';
import {confirmBox} from './ui/dialog.js';
import {argumentName,argumentValueHtml} from './ui/argument-value.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',me=null,routes=null,openRoute='',tenant='',spaces=[],role='none',inbox=null,done=null,mine=[],rules=null,autonomy=null,busy=false,epoch=0,openSettings=false;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#approvals'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=value=>value?.[lang]||value?.['zh-CN']||'';
const tm=value=>translateMessage(value,lang);
const base=()=>'/workspaces/'+tenant+'/approvals';
const isOwner=()=>role==='owner';
const when=value=>value?new Date(value).toLocaleString(lang,{hour12:false}):'';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json();
  if(!r.ok)throw Error(tm(v.error));
  return v;
}
const stateLabel=state=>({
  pending:L('待审批','承認待ち','Waiting for approval'),
  executing:L('执行中','実行中','Executing'),
  executed:L('已执行','実行済み','Executed'),
  failed:L('执行失败','実行失敗','Failed'),
  unknown:L('结果未知，需要核对','結果不明・確認が必要','Outcome unknown: needs checking'),
  rejected:L('已驳回','却下','Rejected'),
  withdrawn:L('已撤回','取り下げ','Withdrawn'),
  expired:L('已过期','期限切れ','Expired'),
})[state]||state;
function argumentsHtml(a){
  const names=Object.keys(a.arguments);
  if(!names.length)return `<p class="muted">${L('没有参数。','引数はありません。','No arguments.')}</p>`;
  return `<div class="scroll"><table><tbody>${names.map(name=>`<tr><th>${esc(argumentName(name,a.schema.properties?.[name],lang,tm))}</th><td>${argumentValueHtml(a.arguments[name],a.schema.properties?.[name],lang,tm)}</td></tr>`).join('')}</tbody></table></div>`;
}
function card(a,place){
  const own=a.requester?.id===me.id,role=place==='inbox'?(a.canDecide?'approver':'viewer'):place;
  const origin=a.source==='agent'
    ?`${L('由助手代为提出','アシスタントが代理で申請','Filed by the assistant')}${a.assistant?.name?'（'+esc(a.assistant.name)+'）':''}`
    :L('在页面上提出','画面から申請','Filed from a page');
  let actions='';
  if(role==='approver'&&a.state==='pending')actions=`<form data-action="decide" data-id="${esc(a.id)}">
    ${own?`<p class="field-help">${L('这是你自己提交的申请，批准会记录为本人审批。','これは自分で提出した申請です。承認すると本人承認として記録されます。','This is your own request; approving it is recorded as self-approval.')}</p>`:''}
    <label>${L('备注（驳回时请写明原因）','コメント（却下の場合は理由を記入）','Note (give the reason when rejecting)')}<input name="note" maxlength="500"></label>
    <button class="primary" name="decision" value="approve">${a.route&&a.route.stages.filter(s=>s.state==='waiting').length?L('盖章，转下一阶段','押印して次へ回す','Stamp and pass on'):L('批准并执行','承認して実行','Approve and execute')}</button> <button class="secondary" name="decision" value="reject">${L('驳回','却下','Reject')}</button></form>`;
  if(role==='approver'&&a.state==='unknown')actions=`<form data-action="resolve" data-id="${esc(a.id)}">
    <p class="field-help">${L('系统不会重试。请到业务系统里核对这次操作有没有生效，然后在这里记录结果。','システムは再実行しません。業務システムでこの操作が反映されたか確認し、結果をここに記録してください。','The system will not retry. Check in the business system whether this operation took effect, then record the result here.')}</p>
    <label>${L('核对情况','確認内容','What you found')}<input name="note" maxlength="500" required></label>
    <button name="decision" value="done">${L('已生效','反映済み','It took effect')}</button> <button class="secondary" name="decision" value="not-done">${L('没有生效','未反映','It did not take effect')}</button></form>`;
  if(role==='requester'&&a.state==='pending')actions=`<form data-action="withdraw" data-id="${esc(a.id)}"><button class="secondary">${L('撤回','取り下げ','Withdraw')}</button></form>`;
  // A named approver sees their own request in the inbox but cannot decide it.
  if(place==='inbox'&&!a.canDecide&&own&&a.state==='pending')actions=`<p class="field-help">${L('这是你自己提交的申请，需要由其他审批人或企业管理员处理。','これは自分で提出した申請です。他の承認者または企業管理者が処理する必要があります。','This is your own request; another approver or a company administrator has to handle it.')}</p>`;
  const deciders=[L('企业管理员','企業管理者','Company administrators'),...(a.approvers||[]).map(x=>esc(x.name))].join(L('、','、',', '));
  return `<article class="message" data-approval="${esc(a.id)}"><h3>${esc(text(a.toolTitle)||a.tool)} · ${stateLabel(a.state)}</h3>
  <p class="muted">${esc(text(a.pluginTitle)||a.plugin)} · ${L('申请人','申請者','Requested by')} ${esc(a.requester?.name||'')} · ${esc(when(a.created))} · ${origin}</p>
  ${a.question?`<p>${L('当时的问题：','当時の質問：','Question asked: ')}${esc(a.question)}</p>`:''}
  ${argumentsHtml(a)}
  ${routeProgress(a)}
  ${evidenceHtml(a)}
  ${a.decidedBy?.auto?`<p class="muted">${L('AI 自动执行：这个操作设为“自动执行”，没有经过人工审批','AI が自動実行：この操作は「自動実行」に設定されており、人の承認を経ていません','Run by the AI: this operation is set to run automatically, with no human approval')} · ${esc(when(a.decided))}</p>`:''}
  ${a.decidedBy&&!a.decidedBy.auto?`<p class="muted">${a.state==='rejected'?L('驳回人','却下者','Rejected by'):L('批准人','承認者','Approved by')} ${esc(a.decidedBy.name)} · ${esc(when(a.decided))}${a.selfApproved?' · '+L('本人审批','本人承認','self-approved'):''}${a.note?' · '+esc(a.note):''}</p>`:''}
  ${a.state==='pending'?`<p class="muted">${L('可以审批的人：','承認できる人：','Can be approved by: ')}${deciders} · ${L('有效期至','有効期限','Valid until')} ${esc(when(a.expires))}</p>`:''}
  ${a.error?`<p class="form-error">${esc(tm(a.error))}</p>`:''}
  ${a.state==='executed'&&a.result!==null?`<details><summary>${L('执行结果','実行結果','Result')}</summary><pre>${esc(JSON.stringify(a.result,null,1))}</pre></details>`:''}
  ${actions}</article>`;
}
// G2: why the assistant asked: its answer, the number check, what it looked up and read. Only the requester and
// the company owner get the results and document text; a named approver sees which lookups were made.
function evidenceHtml(a){
  const e=a.evidence;if(!e)return '';
  const stepName=n=>{const s=(e.steps||[])[n];return s?text(s.title)||s.tool:'';};
  const steps=(e.steps||[]).map(s=>`<li>${esc(text(s.title)||s.tool)}${s.arguments&&Object.keys(s.arguments).length?` <span class="muted">${esc(Object.entries(s.arguments).map(([k,v])=>k+'：'+(typeof v==='object'?JSON.stringify(v):v)).join('，'))}</span>`:''}${s.result?`<details><summary>${L('查到的数据','照会結果','What it returned')}</summary><pre>${esc(s.result)}</pre></details>`:''}</li>`).join('');
  const sources=(e.sources||[]).map(s=>`<li><b>${esc(s.name||'')}</b>${s.text?`<br><span class="muted">${esc(s.text)}</span>`:''}</li>`).join('');
  return `<details class="evidence" open><summary>${L('AI 的依据','AI の根拠','Why the assistant asked')}${e.check?.checked?' · '+(e.check.missing?.length?'⚠ ':'✓ ')+esc(checkSummary(e.check,lang)):''}</summary>
  ${e.answer?`<p class="evidence-answer">${esc(e.answer)}</p>`:''}
  ${e.check?.checked?checkDetails(e.check,lang,stepName):''}
  ${steps?`<h4>${L('查过的数据','照会したデータ','What it looked up')}</h4><ol>${steps}</ol>`:''}
  ${sources?`<h4>${L('引用的资料','参照した資料','Documents it used')}</h4><ul>${sources}</ul>`:''}
  ${e.limited?`<p class="muted small">${L('查询结果和资料原文只有申请人和企业管理员能看到；这里只列出查了什么。','照会結果と資料の本文は申請者と企業管理者だけが見られます。ここでは何を照会したかだけを表示します。','Results and document text are shown only to the requester and company administrators; here you see what was looked up.')}</p>`:''}
  </details>`;
}
const roleLabel=r=>r==='editor'?L('编辑者','編集者','Editor'):L('普通成员','一般メンバー','Member');
// 10: 稟議 — where a routed request stands: each stage with its stamps (代理 when an administrator stamped for it).
const STAGE=k=>({done:L('已通过','承認済み','Done'),current:L('审批中','承認待ち','Waiting'),waiting:L('未到','未着','Not yet'),skipped:L('金额未达，跳过','金額未満のため省略','Skipped (below the amount)'),stopped:L('已停止','停止','Stopped')})[k];
const money=n=>Number(n).toLocaleString(lang==='en'?'en-US':'ja-JP');
function routeProgress(a){
  if(!a.route)return '';
  return `<div class="ringi"><p class="muted small">${L('稟議路线','稟議ルート','Approval route')}${a.route.amount!==null&&a.route.amount!==undefined?' · '+L('金额 ','金額 ','Amount ')+money(a.route.amount):''}</p><ol>${a.route.stages.map(s=>`<li class="stage ${s.state}"><b>${esc(s.name)}</b> <span class="muted small">${s.mode==='all'?L('全员批准','全員承認','All must approve'):L('一人批准即可','いずれか一人','Any one')}${s.min?' · '+money(s.min)+L(' 以上',' 以上',' and above'):''}</span><br><span class="small">${STAGE(s.state)}</span> ${s.decisions.map(d=>`<span class="stamp">${esc(d.by?.name||'')}${d.proxy?L('（代理）','（代理）',' (proxy)'):''} · ${esc(when(d.at))}${d.note?' · '+esc(d.note):''}</span>`).join(' ')}${s.state==='current'||s.state==='waiting'?`<span class="muted small"> ${s.approvers.map(x=>esc(x.name)).join(L('、','、',', '))}</span>`:''}</li>`).join('')}</ol></div>`;
}
function routeEditor(x){
  const r=x.route,rows=[...(r?.stages||[]),...Array(Math.max(1,3-(r?.stages?.length||0))).fill(null)].slice(0,6);
  const numeric=x.args.filter(a=>['number','string'].includes(a.type));
  return `<details class="ringi-edit" ${openRoute===x.plugin+'.'+x.tool?'open':''}><summary><b>${esc(text(x.title)||x.tool)}</b> · ${r?r.stages.map(s=>esc(s.name)).join(' → '):L('没有稟議路线（按“谁可以审批”处理）','稟議ルートなし（「誰が承認できるか」に従う）','No route (handled as below)')}</summary>
  <form data-action="route-save" data-plugin="${esc(x.plugin)}" data-tool="${esc(x.tool)}">
  <label>${L('用哪个参数算金额（按金额跳过阶段时需要）','金額に使う引数（金額で段階を省く場合に必要）','Argument giving the amount (needed to skip stages by amount)')}<select name="amountArg"><option value=""></option>${numeric.map(a=>`<option value="${esc(a.name)}" ${r?.amountArg===a.name?'selected':''}>${esc(a.name)}${a.description?' — '+esc(tm(a.description)):''}</option>`).join('')}</select></label>
  ${rows.map((st,i)=>`<fieldset class="stage-row"><legend>${L('第 '+(i+1)+' 阶段','第 '+(i+1)+' 段階','Stage '+(i+1))}</legend>
   <label>${L('名称（不填就不用这一阶段）','名前（空欄なら使わない）','Name (leave empty to skip)')}<input name="name${i}" maxlength="20" value="${esc(st?.name||'')}" placeholder="${i===0?L('课长','課長','Manager'):i===1?L('部长','部長','Director'):L('总经理','社長','President')}"></label>
   <label>${L('方式','方式','How')}<select name="mode${i}"><option value="any" ${st?.mode!=='all'?'selected':''}>${L('一人批准即可','いずれか一人','Any one')}</option><option value="all" ${st?.mode==='all'?'selected':''}>${L('全员批准（会签）','全員承認（合議）','All must approve')}</option></select></label>
   <label>${L('金额达到多少才需要（可空）','この金額以上で必要（空欄可）','Needed from this amount (optional)')}<input name="min${i}" type="number" min="0" step="1" inputmode="numeric" value="${st?.min??''}"></label>
   <p class="small">${L('审批人：','承認者：','Approvers: ')}${routes.people.map(p=>`<label class="check inline"><input type="checkbox" name="who${i}" value="${esc(p.id)}" ${st?.approvers.some(a=>a.id===p.id)?'checked':''}>${esc(p.name||p.email)}</label>`).join(' ')||L('（企业里还没有编辑者或普通成员）','（編集者・一般メンバーがいません）','(no editors or members yet)')}</p></fieldset>`).join('')}
  <button>${L('保存路线','ルートを保存','Save route')}</button>${r?` <button type="button" class="danger" data-route-clear>${L('取消路线','ルートを解除','Remove route')}</button>`:''}
  ${r?`<p class="muted small">${L('最后修改：','最終更新：','Last changed: ')}${esc(r.by?.name||'')} · ${esc(when(r.updated))}</p>`:''}</form></details>`;
}
function routesHtml(){
  if(!routes)return '';
  return `<section class="panel"><h2>${L('稟議路线（多人依次审批）','稟議ルート（複数人の順次承認）','Approval routes (several people in order)')}</h2>
  <p class="muted">${L('为某个操作设定依次经过的阶段，例如“课长 → 部长（10 万日元以上）”。每一阶段可以一人批准即可，或全员批准。申请人不能审批自己的申请，同一个人在一份申请上只能盖一次章；企业管理员可以代理盖章（记录为代理）。修改路线只影响之后的申请。','操作ごとに順番に回す段階を決めます（例：課長 → 部長（10 万円以上））。各段階は一人の承認で足りるか、全員の承認が必要かを選べます。申請者は自分の申請を承認できず、同じ人は一つの申請に一度しか押印できません。企業管理者は代理で押印できます（代理と記録）。ルートの変更はその後の申請にだけ反映されます。','Set the stages an operation passes in order, e.g. Manager → Director (from 100,000). Each stage needs any one or all of its people. Nobody approves their own request or stamps one twice; company administrators may stamp in place of a stage (recorded as proxy). Changes apply to later requests.')}</p>
  ${routes.tools.length?routes.tools.map(routeEditor).join(''):`<p>${L('已启用的插件里没有需要审批的操作。','有効なプラグインに承認が必要な操作はありません。','No operation needs approval in the enabled plugins.')}</p>`}</section>`;
}
function ruleHtml(x,available){
  const chosen=new Set(x.approvers.map(a=>a.id)),candidates=rules.people.filter(p=>!chosen.has(p.id));
  return `<article class="message" data-rule="${esc(x.plugin+'.'+x.tool)}"><h3>${esc(text(x.toolTitle)||x.tool)}${available?'':' · '+L('当前不可用','現在利用不可','Not available now')}</h3>
  <p class="muted">${esc(text(x.pluginTitle)||x.plugin)} · ${esc(x.plugin)}.${esc(x.tool)}</p>
  <p>${L('可以审批的人：','承認できる人：','Can be approved by: ')}${L('企业管理员','企業管理者','Company administrators')}${x.approvers.length?'':L('（没有另外指定）','（追加の指定なし）',' (nobody else named)')}</p>
  ${x.approvers.map(a=>`<form class="inline" data-action="rule-remove" data-plugin="${esc(x.plugin)}" data-tool="${esc(x.tool)}" data-user="${esc(a.id)}"><span>${esc(a.name)}</span> <button class="secondary">${L('取消','解除','Remove')}</button></form>`).join('')}
  ${available&&candidates.length?`<form data-action="rule-add" data-plugin="${esc(x.plugin)}" data-tool="${esc(x.tool)}"><label>${L('增加审批人','承認者を追加','Add an approver')}<select name="user" required><option value="">${L('请选择','選択してください','Choose')}</option>${candidates.map(p=>`<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.email)} · ${roleLabel(p.role)}</option>`).join('')}</select></label><button class="secondary">${L('增加','追加','Add')}</button></form>`:''}
  ${available&&!candidates.length&&!x.approvers.length?`<p class="muted">${L('企业里还没有编辑者或普通成员可以指定。','指定できる編集者・一般メンバーがまだいません。','There are no editors or members to name yet.')}</p>`:''}</article>`;
}
function rulesHtml(){
  if(!rules)return '';
  return `<section class="panel"><h2>${L('谁可以审批','誰が承認できるか','Who can approve')}</h2>
  <p class="muted">${L('企业管理员可以审批所有申请。你可以为某个操作另外指定审批人（编辑者或普通成员）：他们只能处理这个操作的申请，而且不能审批自己提交的申请。成员离开企业后自动失去审批资格。','企業管理者はすべての申請を承認できます。操作ごとに承認者（編集者または一般メンバー）を追加で指定できます。指定された人はその操作の申請だけを処理でき、自分が提出した申請は承認できません。企業を離れたメンバーは自動的に承認資格を失います。','Company administrators can approve every request. For a single operation you can name further approvers (editors or members): they handle requests for that operation only, and never their own. Leaving the company ends being an approver.')}</p>
  ${rules.tools.length||rules.unavailable.length?rules.tools.map(x=>ruleHtml(x,true)).join('')+rules.unavailable.map(x=>ruleHtml(x,false)).join(''):`<p>${L('已启用的插件里没有需要审批的操作。','有効なプラグインに承認が必要な操作はありません。','The enabled plugins have no operations that need approval.')}</p>`}</section>`;
}
// F4/G3: how far the assistant may go with each write operation, and the switch that stops every AI write.
const LEVEL=k=>({suggest:L('只给建议','提案のみ','Suggest only'),approve:L('提交审批','承認に回す','File for approval'),auto:L('自动执行','自動実行','Run automatically')})[k];
function autonomyHtml(){
  if(!autonomy)return '';
  return `<section class="panel autonomy"><h2>${L('AI 能做到哪一步','AI にどこまで任せるか','How far the assistant may go')}</h2>
  <p class="muted">${L('“只给建议”：助手只说该怎么做，不提交申请；“提交审批”：提交申请，由人批准后执行（默认）；“自动执行”：以提问人的权限直接执行并留下记录。被驳回或执行失败的比例过高、或工具调用验收没通过时，系统会自动降一档并通知你；升档只能由你来改。','「提案のみ」：申請は出さず、やり方だけを示す。「承認に回す」：申請し、人が承認してから実行（既定）。「自動実行」：質問者の権限でそのまま実行し、記録を残す。却下や失敗が多い場合や、ツール呼び出しの検収に不合格の場合は自動で一段下げて通知します。上げるのは管理者だけです。','Suggest only: the assistant says what to do and files nothing. File for approval: a person approves before it runs (default). Run automatically: it runs under the asker\'s permissions and is recorded. Too many rejections or failures, or a failed tool-use acceptance, lowers it one step automatically and tells you; only you can raise it.')}</p>
  <div class="pause ${autonomy.paused?'on':''}">${autonomy.paused
    ?`<p><b>${L('AI 的写操作已全部暂停','AI の書き込み操作をすべて停止中','Every AI write is paused')}</b> · ${esc(autonomy.pausedBy?.name||'')} · ${esc(when(autonomy.pausedAt))}</p><p class="muted small">${L('暂停期间助手只能给建议，不会提交申请或执行。已经在等待审批的申请不受影响。','停止中、アシスタントは提案のみで、申請や実行はしません。承認待ちの申請はそのままです。','While paused the assistant only suggests: nothing is filed or run. Requests already waiting are not affected.')}</p><form data-action="pause" data-value="off"><button>${L('恢复 AI 写操作','AI の書き込みを再開','Resume AI writes')}</button></form>`
    :`<form data-action="pause" data-value="on"><button class="danger">${L('一键暂停全部 AI 写操作','AI の書き込みをすべて停止','Pause every AI write')}</button></form><p class="muted small">${L('出了问题时先停下来：所有助手、定时任务、流程都只能给建议。','問題が起きたらまず止める：すべてのアシスタント、定期タスク、フローが提案のみになります。','When something goes wrong, stop first: every assistant, task and flow can then only suggest.')}</p>`}</div>
  ${autonomy.tools.length?autonomy.tools.map(x=>`<form class="level-row" data-action="level" data-plugin="${esc(x.plugin)}" data-tool="${esc(x.tool)}"><span>${esc(text(x.title)||x.tool)}<br><span class="muted small">${esc(text(x.pluginTitle)||x.plugin)}</span></span>
    <select name="level" ${autonomy.paused?'disabled':''}>${['suggest','approve','auto'].map(k=>`<option value="${k}" ${x.level===k?'selected':''}>${LEVEL(k)}</option>`).join('')}</select>
    ${x.automatic&&x.reason?`<span class="form-error small">${L('系统已自动下调：','自動で下げました：','Lowered automatically: ')}${esc(tm(x.reason))}</span>`:''}</form>`).join('')
    :`<p>${L('已启用的插件里没有写操作。','有効なプラグインに書き込み操作はありません。','No write operation in the enabled plugins.')}</p>`}
  </section>`;
}
// Set once and then rarely touched, so it stays folded below the requests; while every AI write is paused it is open,
// because that explains why nothing arrives any more.
function settingsHtml(){
  return `<details class="settings" ${openSettings||autonomy?.paused?'open':''}><summary><b>${L('审批设置','承認の設定','Approval settings')}</b><span class="muted">${L('AI 能做到哪一步、谁可以审批、要经过几个人','AI にどこまで任せるか・承認者・承認ルート','How far the AI may go, who approves, and in what order')}</span></summary>${autonomyHtml()}${rulesHtml()}${routesHtml()}</details>`;
}
function render(){
  document.documentElement.lang=lang;
  const owner=isOwner(),decides=role!=='none';
  root.innerHTML=`<header><strong>${L('审批','承認','Approvals')}</strong><nav><a href="/">${L('工作台','管理画面','Workbench')}</a><a href="/portal">${L('员工入口','従業員ポータル','Employee portal')}</a><a href="/agent">${L('工具调用','ツール呼び出し','Tool use')}</a><select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <h1>${pageName('approvals',lang)}</h1>
  <p class="muted">${L('会改动业务数据的操作不会直接执行：先成为一条申请，企业管理员或指定的审批人批准后才执行一次，并以申请人的身份执行。','業務データを変更する操作は直接実行されません。まず申請として登録され、企業管理者または指定された承認者が承認した後に、申請者の権限で一度だけ実行されます。','Operations that change business data are not executed directly: each becomes a request, and runs once, as the requester, only after a company administrator or a named approver approves it.')}</p>
  ${decides&&inbox?`<section class="panel"><h2>${L('待处理','未処理','To handle')} (${inbox.items.length})</h2>
   ${owner?'':`<p class="muted">${L('你是指定的审批人：这里只列出你负责的操作。','あなたは指定された承認者です。担当する操作の申請だけが表示されます。','You are a named approver: only the operations assigned to you are listed here.')}</p>`}
   ${inbox.items.length?inbox.items.map(a=>card(a,'inbox')).join(''):`<p>${L('没有待处理的申请。','未処理の申請はありません。','Nothing to handle.')}</p>`}</section>
  <section class="panel"><h2>${L('已处理','処理済み','Handled')}</h2>
   ${done?(done.items.length?done.items.map(a=>card(a,'viewer')).join(''):`<p>${L('还没有处理过的申请。','処理済みの申請はありません。','Nothing handled yet.')}</p>`):`<form data-action="load-done"><button class="secondary">${L('显示最近 100 条','直近100件を表示','Show the latest 100')}</button></form>`}</section>`:''}
  <section class="panel"><h2>${L('我提交的申请','自分の申請','My requests')}</h2>
   ${mine.length?mine.map(a=>card(a,'requester')).join(''):`<p>${L('你还没有提交过申请。','申請はまだありません。','You have not filed any request.')}</p>`}</section>
  ${owner?settingsHtml():''}</main>`;
}
async function load(){
  const generation=++epoch,r=(await api(base()+'/role')).role,decides=r!=='none';
  const [i,m,d,x,y,z]=await Promise.all([decides?api(base()):null,api(base()+'/mine'),decides&&done?api(base()+'?state=done'):null,r==='owner'?api(base()+'/rules'):null,r==='owner'?api(base()+'/autonomy'):null,r==='owner'?api(base()+'/routes'):null]);
  if(generation!==epoch)return;
  role=r;inbox=i;mine=m;done=d;rules=x;autonomy=y;routes=z;render();
}
root.addEventListener('change',async e=>{
  if(busy)return;
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);done=null;await load();}
    if(e.target.name==='level'){
      const f=e.target.form,level=e.target.value;
      // Running by itself is a step up: said plainly before it takes effect.
      if(level==='auto'&&!await confirmBox(L('设为“自动执行”后，助手提交的这个操作会以提问人的权限直接执行，不再等人批准。确定吗？','「自動実行」にすると、この操作は承認を待たずに質問者の権限で実行されます。よろしいですか？','With "Run automatically", this operation runs under the asker\'s permissions without waiting for approval. Continue?'))){render();return;}
      busy=true;autonomy=await api(base()+'/autonomy','PUT',{plugin:f.dataset.plugin,tool:f.dataset.tool,level});busy=false;render();notice.textContent=L('已保存','保存しました','Saved');
    }
  }catch(error){busy=false;notice.textContent=tm(error.message);}
});
root.addEventListener('toggle',e=>{if(e.target.matches('details.settings'))openSettings=e.target.open;},true);
root.addEventListener('click',async e=>{
  const b=e.target.closest('[data-route-clear]');if(!b||busy)return;
  const f=b.closest('form');
  if(!await confirmBox(L('取消这个操作的稟議路线？已经在路上的申请会按原路线走完。','この操作の稟議ルートを解除しますか？進行中の申請は元のルートのまま進みます。','Remove the route? Requests already on their way keep their route.')))return;
  busy=true;
  try{routes=await api(base()+'/routes','PUT',{plugin:f.dataset.plugin,tool:f.dataset.tool,route:null});render();notice.textContent=L('已取消路线','ルートを解除しました','Route removed');}
  catch(error){notice.textContent=tm(error.message);}finally{busy=false;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target;
  if(busy||!beginForm(f))return;
  busy=true;notice.textContent='';
  const buttons=[...f.querySelectorAll('button')];
  buttons.forEach(b=>b.disabled=true);
  try{
    const form=new FormData(f),action=f.dataset.action,decision=e.submitter?.value,at=base()+'/'+f.dataset.id;
    if(action==='load-done'){done=await api(base()+'?state=done');render();return;}
    if(action==='pause'){
      const on=f.dataset.value==='on';
      if(on&&!await confirmBox(L('暂停后，所有助手、定时任务和流程都只能给建议，不会提交申请或执行写操作。确定暂停吗？','停止すると、すべてのアシスタント・定期タスク・フローは提案のみになり、申請も実行もしません。停止しますか？','Once paused, every assistant, task and flow can only suggest: nothing is filed or run. Pause now?')))return;
      autonomy=await api(base()+'/autonomy','PUT',{paused:on});render();notice.textContent=on?L('已暂停 AI 写操作','AI の書き込みを停止しました','AI writes paused'):L('已恢复 AI 写操作','AI の書き込みを再開しました','AI writes resumed');return;
    }
    if(action==='decide'){
      if(decision==='reject'&&!String(form.get('note')).trim())throw Object.assign(Error(L('驳回时请写明原因','却下の理由を入力してください','Please give a reason for rejecting')),{client:true});
      const result=await api(at+'/'+(decision==='reject'?'reject':'approve'),'POST',{note:form.get('note')});
      if(!done)done=await api(base()+'?state=done');
      await load();
      notice.textContent=stateLabel(result.state);
    }
    if(action==='rule-add'||action==='rule-remove'){
      const {plugin,tool}=f.dataset,now=(rules.tools.find(x=>x.plugin===plugin&&x.tool===tool)||rules.unavailable.find(x=>x.plugin===plugin&&x.tool===tool)).approvers.map(a=>a.id);
      const approvers=action==='rule-add'?[...now,form.get('user')]:now.filter(x=>x!==f.dataset.user);
      rules=await api(base()+'/rules','PUT',{plugin,tool,approvers});
      render();notice.textContent=L('已保存','保存しました','Saved');
    }
    if(action==='route-save'){
      const stages=[];
      for(let i=0;i<6;i++){const name=String(form.get('name'+i)??'').trim();if(!name)continue;const min=String(form.get('min'+i)??'').trim();stages.push({name,mode:form.get('mode'+i),approvers:form.getAll('who'+i),...(min?{min:Number(min)}:{})});}
      if(!stages.length)throw Object.assign(Error(L('至少写一个阶段的名称','少なくとも一つの段階に名前を入れてください','Name at least one stage')),{client:true});
      openRoute=f.dataset.plugin+'.'+f.dataset.tool;
      routes=await api(base()+'/routes','PUT',{plugin:f.dataset.plugin,tool:f.dataset.tool,route:{amountArg:form.get('amountArg')||'',stages}});
      render();notice.textContent=L('路线已保存，之后的申请按新路线走','ルートを保存しました（以後の申請に適用）','Route saved; later requests follow it');
    }
    if(action==='resolve'){await api(at+'/resolve','POST',{done:decision==='done',note:form.get('note')});if(!done)done=await api(base()+'?state=done');await load();}
    if(action==='withdraw'){await api(at+'/withdraw','POST',{});await load();}
  }catch(error){
    // A refusal from the server usually means the list is out of date: show why and refresh it.
    if(error.client)formError(f,error);
    else{await load().catch(()=>{});notice.textContent=tm(error.message);}
  }
  finally{busy=false;endForm(f);buttons.forEach(b=>b.disabled=false);}
});
try{
  const who=await api('/me');
  me=who.user;spaces=who.workspaces.filter(x=>x.role!=='implementer');
  if(!spaces.length)throw Error(who.workspaces.length?L('实施维护账号不使用审批功能','導入・保守担当のアカウントでは承認機能を使用しません','Maintenance accounts do not use approvals'):L('请先登录并加入企业','先にログインして企業に参加してください','Please sign in and join a company first'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){root.textContent=error.message;}
