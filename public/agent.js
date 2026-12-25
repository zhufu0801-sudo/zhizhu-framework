import {shieldPauseText} from './ui/shield.js';
import { cardsBox } from './ui/cards.js';
import {translateMessage} from './i18n.js';
import { checkSummary, checkDetails } from './ui/number-check.js';
import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {beginForm,endForm,formError} from './ui/forms.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],assistants=[],aid='',view=null,tests=[],evaluation=null,releases=[],target='draft',runs=[],last=null,draftQuestion='',busy=false,epoch=0,poll=0;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#agent'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=value=>value?.[lang]||value?.['zh-CN']||'';
const tm=value=>translateMessage(value,lang);
const base=()=>'/workspaces/'+tenant+'/assistants/'+aid;
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json();
  if(!r.ok)throw Error(tm(v.error));
  return v;
}
const toolName=id=>{const tool=view?.tools.find(x=>x.id===id);return tool?text(tool.title):id;};
const blockedLabel=reason=>({
  cloud:L('当前使用云端模型，需先在插件页允许发送','クラウドモデル使用中。プラグイン画面で送信を許可してください','Cloud model in use: allow sending on the Plugins page first'),
  missing:L('当前不可用（插件已停用、授权已撤销或工具已移除）','現在利用できません（プラグイン無効・権限取消・ツール削除）','Unavailable now (plugin disabled, grant revoked or tool removed)'),
})[reason]||'';
function toolRow(tool){
  const marks=[tool.readOnly?L('只读','読み取り専用','Read-only'):L('写操作：模型只能提出申请，管理员批准后才执行','書き込み：モデルは申請のみ行い、管理者の承認後に実行されます','Write: the model can only file a request; it runs after an administrator approves'),...(tool.external?[L('会把参数发到企业外部','引数を社外へ送信します','Sends its arguments outside the company')]:[])].join(' · ');
  const reason=blockedLabel(tool.blocked);
  return `<label class="check"><input type="checkbox" name="tool" value="${esc(tool.id)}" ${tool.selected?'checked':''}><span>${esc(text(tool.title))} <span class="muted">${esc(tool.name)} · ${marks}</span></span></label>
  ${reason?`<p class="field-help"><strong>${reason}</strong></p>`:''}${tool.description?`<details class="tool-note"><summary>${L('写给 AI 的说明','AI への説明文','What the AI is told')}</summary><p>${esc(tool.description)}</p></details>`:''}`;
}
function settingsHtml(){
  const groups=new Map();
  for(const tool of view.tools){const key=tool.plugin||'';if(!groups.has(key))groups.set(key,{title:tool.plugin?text(tool.pluginTitle)||tool.plugin:L('内置','組み込み','Built-in'),tools:[]});groups.get(key).tools.push(tool);}
  const model=view.model.configured
    ?`${view.model.mode==='cloud'?L('云端模型','クラウドモデル','Cloud model'):L('内网模型','社内モデル','Local model')} ${esc(view.model.name)}`
    :L('尚未配置模型，无法试运行','モデルが未設定のため試行できません','No model configured: trial runs are not possible');
  return `<section class="panel"><h2>${L('设置','設定','Settings')}</h2>
  <p class="muted">${L('当前模型：','現在のモデル：','Current model: ')}${model}。${L('模型和接口需要支持工具调用（function calling）。','モデルとAPIがツール呼び出し（function calling）に対応している必要があります。','The model and API must support tool calling.')}</p>
  <form data-action="save">
   <label class="check"><input type="checkbox" name="enabled" ${view.config.enabled?'checked':''}>${L('为这个助手开启工具调用','このアシスタントでツール呼び出しを有効にする','Enable tool use for this assistant')}</label>
   ${[...groups.values()].map(g=>`<h3>${esc(g.title)}</h3>${g.tools.map(toolRow).join('')}`).join('')}
   ${view.missing.length?`<h3>${L('已选但当前不可用','選択済みだが現在利用不可','Selected but unavailable')}</h3>${view.missing.map(id=>`<label class="check"><input type="checkbox" name="tool" value="${esc(id)}" checked>${esc(id)}</label><p class="field-help">${blockedLabel('missing')}</p>`).join('')}`:''}
   <label>${L('最多调用工具的轮数（1–12）','ツール呼び出しの最大ラウンド数（1〜12）','Maximum tool rounds (1–12)')}<input name="maxSteps" type="number" min="1" max="12" required value="${esc(view.config.maxSteps)}"></label>
   <label>${L('单次任务用量上限（tokens；0 表示不限，否则不小于 5000）','1回のタスクの使用量上限（トークン。0 は無制限、それ以外は 5000 以上）','Usage ceiling per task (tokens; 0 for none, otherwise at least 5000)')}<input name="tokenLimit" type="number" min="0" max="10000000" required value="${esc(view.config.tokenLimit||0)}"></label>
   <p class="field-help">${L('一次任务的用量到达上限时会停下来，由提问的人确认是否继续，最多确认 3 次。估算按最坏情况算，偏保守。','タスクの使用量が上限に達すると停止し、質問者が続行するか確認します（最大3回）。見積もりは最悪の場合を想定した控えめな値です。','When a task reaches the ceiling it stops and the person asking confirms whether to go on, up to 3 times. The estimate assumes the worst case.')}</p>
   <p class="field-help">${L('模型只能调用这里勾选的工具。保存会改动助手草稿，发布前需要重新验收。','モデルが呼び出せるのは、ここで選択したツールだけです。保存するとアシスタントの下書きが変わり、公開前に再検証が必要です。','The model can only call the tools ticked here. Saving changes the assistant draft, which must be re-accepted before publishing.')}</p>
   <button>${L('保存','保存','Save')}</button></form></section>`;
}
function stepsHtml(steps){
  if(!steps.length)return `<p class="muted">${L('模型没有调用工具。','モデルはツールを呼び出しませんでした。','The model did not call any tool.')}</p>`;
  return `<ol>${steps.map(s=>`<li>${esc(s.tool?toolName(s.tool):s.name)} · ${s.suggested?L('只给建议：这个操作设为“只给建议”或 AI 写操作已暂停，没有提交申请','提案のみ：この操作は「提案のみ」か AI の書き込みが停止中のため、申請していません','Suggest only: this operation is set to suggest, or AI writes are paused; nothing was filed'):s.pending?(s.simulated?L('演练：正式使用时会提交审批，这里没有提交','リハーサル：本番では承認申請されますが、ここでは申請していません','Rehearsal: this would file an approval request; nothing was filed here'):L('已提交审批，尚未执行','承認申請済み・未実行','Filed for approval, not executed')):s.ok?L('成功','成功','OK'):L('未执行或失败','未実行または失敗','Refused or failed')} · ${esc(s.ms)} ms
  <details><summary>${L('参数与结果','引数と結果','Arguments and result')}</summary><pre>${esc(JSON.stringify(s.arguments??null,null,1))}</pre>${s.pending||s.suggested?'':`<pre>${esc(s.ok?s.result:tm(s.error))}</pre>`}</details></li>`).join('')}</ol>`;
}
function pauseHtml(r){
  if(r.pause.shield)return `<div class="message" data-paused><h3>${L('等待确认：隐私盾','確認待ち：プライバシーシールド','Waiting: privacy shield')}</h3><p>${esc(shieldPauseText(r.pause.shield,lang))}</p>
  ${r.steps.length?`<h3>${L('已经完成的步骤','完了したステップ','Steps so far')}</h3>${stepsHtml(r.steps)}`:''}
  <form data-action="resume" data-id="${esc(r.pause.id)}"><button name="decision" value="go">${L('确认发送','送信する','Send')}</button> <button class="secondary" name="decision" value="stop">${L('不发送','送信しない','Do not send')}</button></form></div>`;
  return `<div class="message" data-paused><h3>${L('已暂停：用量到达上限','一時停止：使用量が上限に達しました','Paused: usage ceiling reached')}</h3>
  <p>${L('这次任务已经用了','このタスクの使用量は','This task has used')} ${esc(r.pause.used)} tokens${L('，继续最多还需要约',' です。続行すると最大で約',', and going on needs up to about')} ${esc(r.pause.next)}${L('，超过了单次上限',' 必要で、上限の',', which exceeds the ceiling of')} ${esc(r.pause.limit)}${L('。',' を超えます。','.')} ${L('还可以确认','あと','You can confirm')} ${esc(r.pause.confirmationsLeft)} ${L('次，','回確認できます。',' more time(s);')}${esc(r.pause.minutes)} ${L('分钟内有效。','分間有効です。','minutes to decide.')}</p>
  ${r.steps.length?`<h3>${L('已经完成的步骤','完了したステップ','Steps so far')}</h3>${stepsHtml(r.steps)}`:''}
  <form data-action="resume" data-id="${esc(r.pause.id)}"><button name="decision" value="go">${L('继续','続行','Continue')}</button> <button class="secondary" name="decision" value="stop">${L('到此为止','ここで終了','Stop here')}</button></form></div>`;
}
function resultHtml(r){
  if(r.paused)return pauseHtml(r);
  return `<div class="message"><h3>${L('回答','回答','Answer')}</h3><pre>${esc(r.answer)}</pre>
${cardsBox(r.cards,lang,tenant)}  ${r.dataTime?`<p class="muted small">${esc(r.dataTime)}</p>`:''}  ${r.check?.checked?`<details class="number-check-box" ${r.check.missing?.length?'open':''}><summary>${r.check.missing?.length?'⚠ ':'✓ '}${esc(checkSummary(r.check,lang))}${r.check.retried?L('（模型重写过一次）','（モデルが一度書き直し）',' (rewritten once)'):''}</summary>${checkDetails(r.check,lang,n=>{const s=r.steps[n];return s?(s.tool?toolName(s.tool):s.name):'';})}</details>`:''}
  <h3>${L('调用过程','呼び出しの経過','Steps')}</h3>${stepsHtml(r.steps)}
  ${r.unavailableTools?.length?`<p class="form-error">${L('以下已选工具本次没有提供给模型：','次の選択済みツールは今回モデルに渡されませんでした：','These selected tools were not offered to the model: ')}${r.unavailableTools.map(x=>esc(toolName(x.id))+'（'+blockedLabel(x.reason)+'）').join('；')}</p>`:''}
  <p class="muted">${esc(r.tokens)} tokens · ${esc(r.elapsed)} ms${r.historyStored===false?' · '+L('未保存记录','履歴は保存されていません','Not stored'):''}</p></div>`;
}
function runHtml(){
  return `<section class="panel"><h2>${L('在草稿上试运行','下書きで試す','Try on the draft')}</h2>
  <p class="muted">${L('这里试的是草稿，只有管理员和编辑者能用。发布后，员工在员工入口选择“查数据（工具）”提问。工具返回的数据会原样交给模型，请只连接允许模型读取的数据。','ここで試すのは下書きで、管理者と編集者のみ利用できます。公開後、従業員はポータルで「データ照会（ツール）」を選んで質問します。ツールが返すデータはそのままモデルに渡されるため、モデルに読ませてよいデータだけを接続してください。','This tries the draft and is for admins and editors only. After publishing, employees ask in the portal by choosing “Look up data (tools)”. Tool results are passed to the model as returned, so connect only data the model may read.')}</p>
  <form data-action="run"><label>${L('问题','質問','Question')}<textarea name="question" rows="3" maxlength="2000" required>${esc(draftQuestion)}</textarea></label>
  <button ${view.config.enabled&&view.model.configured?'':'disabled'}>${L('运行','実行','Run')}</button></form>
  ${last?resultHtml(last):''}</section>`;
}
const stateLabel=state=>({
  running:L('正在验收','検証中','Running'),
  done:L('已完成','完了','Finished'),
  failed:L('未完成','未完了','Did not finish'),
  cancelled:L('已取消','キャンセル済み','Cancelled'),
  stale:L('已失效','無効','Stale'),
  interrupted:L('已中断（服务重启）','中断（サービス再起動）','Interrupted (service restarted)'),
})[state]||state;
// Only this part is redrawn while a run is in progress, so typing elsewhere on the page is not lost.
function evaluationHtml(){
  const running=evaluation?.state==='running';
  const canRun=tests.length&&view.model.configured&&(target!=='draft'||view.config.enabled);
  const controls=running
    ?`<p>${L('正在验收','検証中','Running')} ${esc(evaluation.completed)}/${esc(evaluation.total)} <button class="secondary" data-cancel-evaluation>${L('取消','キャンセル','Cancel')}</button></p>`
    :`<form data-action="evaluate"><button ${canRun?'':'disabled'}>${L('运行验收','検証を実行','Run tests')}</button> <span class="muted">${L('每道题都会实际调用模型和工具，在后台运行，可以离开本页。','各問題で実際にモデルとツールを呼び出します。バックグラウンドで実行されるため、このページを離れても構いません。','Every test really calls the model and the tools. It runs in the background; you may leave this page.')}</span></form>`;
  if(!evaluation)return controls;
  const verdict=evaluation.state==='done'
    ?(evaluation.current?'':`<p class="form-error" data-stale>${L('之后内容有变化，结果已过期，请重新运行验收。','その後に内容が変わったため、この結果は無効です。検証をやり直してください。','Out of date: content changed after this run. Run the tests again.')}</p>`)
    :evaluation.state==='running'?'':`<p class="form-error" data-stale>${stateLabel(evaluation.state)}${evaluation.error?'：'+esc(tm(evaluation.error)):''}${L('。这次运行不算数，请重新运行。','。この実行は無効です。やり直してください。','. This run does not count; run again.')}</p>`;
  return `${controls}<h3>${L('最近一次验收','直近の検証','Latest run')}：${esc(evaluation.passed)}/${esc(evaluation.total)} · ${stateLabel(evaluation.state)}</h3>${verdict}
   <ul>${evaluation.results.map(r=>`<li>${r.passed?L('通过','合格','Pass'):L('未通过','不合格','Fail')} · ${esc(r.question)}${r.reasons.length?`<br><span class="muted">${r.reasons.map(x=>esc(tm(x))).join('；')}</span>`:''}</li>`).join('')}</ul>`;
}
function testsHtml(){
  const selected=view.tools.filter(t=>t.selected);
  const picker=name=>selected.map(t=>`<label class="check"><input type="checkbox" name="${name}" value="${esc(t.id)}">${esc(text(t.title))}</label>`).join('');
  return `<section class="panel"><h2>${L('工具调用验收题','ツール呼び出しの検証問題','Tool-use acceptance tests')}</h2>
  <p class="muted">${L('每道题检查三件事：回答是否包含关键词、是否成功调用了必须的工具、是否避开了不应调用的工具。开启了工具调用的版本，发布前必须全部通过，结果 24 小时内有效；内容、工具、模型或题目变化后要重新运行。','各問題では、回答にキーワードが含まれるか、必須ツールの呼び出しに成功したか、呼び出してはいけないツールを避けたかを確認します。ツール呼び出しを有効にしたバージョンは、公開前にすべて合格する必要があり、結果は24時間有効です。内容、ツール、モデル、問題が変わった場合は再実行が必要です。','Each test checks three things: keywords in the answer, required tools called successfully, and forbidden tools avoided. A version with tool use must pass all of them before it can be published; a result is valid for 24 hours and must be rerun after content, tools, model or tests change.')}</p>
  ${tests.length?`<ul>${tests.map(t=>`<li>${esc(t.question)}<br><span class="muted">${L('关键词','キーワード','Keywords')}：${esc(t.expected||'—')} · ${L('必须调用','必須ツール','Must call')}：${esc(t.mustCall.map(toolName).join('、')||'—')} · ${L('不应调用','禁止ツール','Must not call')}：${esc(t.mustNotCall.map(toolName).join('、')||'—')}</span> <button class="secondary" data-delete-test="${esc(t.id)}">${L('删除','削除','Delete')}</button></li>`).join('')}</ul>`:`<p>${L('还没有验收题。','検証問題はまだありません。','No tests yet.')}</p>`}
  <label>${L('验收对象','検証対象','Run against')}<select id="eval-target"><option value="draft" ${target==='draft'?'selected':''}>${L('草稿（发布前）','下書き（公開前）','Draft (before publishing)')}</option>${releases.map(r=>`<option value="${esc(r.id)}" ${target===r.id?'selected':''}>${L('已发布版本','公開済みバージョン','Published version')} v${esc(r.version)}${L('（回滚前）','（ロールバック前）',' (before rolling back)')}</option>`).join('')}</select></label>
  <div id="evaluation-box">${evaluationHtml()}</div>
  <details><summary>${L('添加验收题','検証問題を追加','Add a test')}</summary><form data-action="add-test">
   <label>${L('问题','質問','Question')}<textarea name="question" rows="2" maxlength="2000" required></textarea></label>
   <label>${L('回答必须包含的关键词（多个用 | 分隔）','回答に必須のキーワード（複数は | で区切る）','Keywords the answer must contain (separate with |)')}<input name="expected" maxlength="1000"></label>
   ${selected.length?`<fieldset><legend>${L('必须成功调用的工具','必ず呼び出しに成功すべきツール','Tools that must be called successfully')}</legend>${picker('mustCall')}</fieldset><fieldset><legend>${L('不应调用的工具','呼び出してはいけないツール','Tools that must not be called')}</legend>${picker('mustNotCall')}</fieldset>`:''}
   <button>${L('添加','追加','Add')}</button></form></details></section>`;
}
function historyHtml(){
  if(!runs.length)return '';
  return `<section class="panel"><h2>${L('我最近的试运行','自分の最近の試行','My recent trial runs')}</h2>
  ${runs.map(r=>`<details><summary>${esc(new Date(r.created).toLocaleString(lang,{hour12:false}))} · ${esc(r.question.slice(0,60))}</summary>${resultHtml(r)}</details>`).join('')}
  <form data-action="clear-runs"><button class="secondary">${L('清除我的试运行记录','自分の試行履歴を削除','Clear my trial runs')}</button></form></section>`;
}
function render(){
  document.documentElement.lang=lang;
  root.innerHTML=`<header><strong>${L('工具调用','ツール呼び出し','Tool use')}</strong><nav><a href="/">${L('工作台','管理画面','Workbench')}</a><a href="/plugins">${L('插件','プラグイン','Plugins')}</a><a href="/approvals">${L('审批','承認','Approvals')}</a><a href="/skills">${L('经验','ノウハウ','Skills')}</a><select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <label>${L('助手','アシスタント','Assistant')}<select id="assistant">${assistants.map(a=>`<option value="${esc(a.id)}" ${a.id===aid?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label>
  <h1>${pageName('agent',lang)}</h1>
  <p class="muted">${L('开启后，模型可以分多步调用所选工具（查资料、查插件数据），再根据结果作答。每一步的工具、参数和结果都会记录。','有効にすると、モデルは選択したツール（資料検索、プラグインのデータ照会）を複数ステップで呼び出し、その結果をもとに回答します。各ステップのツール、引数、結果は記録されます。','When enabled, the model can call the selected tools over several steps (knowledge search, plugin data) and answer from the results. Each step, its arguments and result are recorded.')}</p>
  ${view?settingsHtml()+runHtml()+testsHtml()+historyHtml():`<p>${L('这个企业还没有助手。','この企業にはアシスタントがありません。','This company has no assistant yet.')}</p>`}</main>`;
}
const evaluationPath=()=>base()+'/agent/evaluation'+(target==='draft'?'':'?target='+encodeURIComponent(target));
// While a run is in progress, refresh its progress without redrawing the rest of the page.
function watch(){
  clearTimeout(poll);
  if(evaluation?.state!=='running')return;
  const generation=epoch;
  poll=setTimeout(async()=>{
    try{
      const latest=await api(evaluationPath());
      if(generation!==epoch)return;
      evaluation=latest;
      const box=document.querySelector('#evaluation-box');
      if(box)box.innerHTML=evaluationHtml();
    }catch(error){if(generation===epoch)notice.textContent=error.message;}
    if(generation===epoch)watch();
  },1500);
}
async function loadAssistant(){
  const generation=++epoch;
  clearTimeout(poll);
  if(!aid){view=null;tests=[];evaluation=null;runs=[];releases=[];last=null;render();return;}
  const [v,t,r,rel]=await Promise.all([api(base()+'/agent'),api(base()+'/agent/tests'),api(base()+'/agent/runs'),api(base()+'/releases')]);
  if(generation!==epoch)return;
  if(target!=='draft'&&!rel.some(x=>x.id===target))target='draft';
  const e=await api(evaluationPath());
  if(generation!==epoch)return;
  view=v;tests=t;evaluation=e;runs=r;releases=rel;render();watch();
}
async function loadTenant(){
  assistants=await api('/workspaces/'+tenant+'/assistants');
  aid=assistants.some(a=>a.id===aid)?aid:assistants[0]?.id||'';
  last=null;draftQuestion='';target='draft';await loadAssistant();
}
root.addEventListener('input',e=>{if(e.target.name==='question'&&e.target.form?.dataset.action==='run')draftQuestion=e.target.value;});
root.addEventListener('change',async e=>{
  if(busy)return;
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);aid='';await loadTenant();}
    if(e.target.id==='assistant'){aid=e.target.value;last=null;draftQuestion='';target='draft';await loadAssistant();}
    if(e.target.id==='eval-target'){target=e.target.value;await loadAssistant();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('click',async e=>{
  const id=e.target.dataset?.deleteTest,cancel='cancelEvaluation' in (e.target.dataset||{});
  if((!id&&!cancel)||busy)return;
  busy=true;notice.textContent='';
  try{
    if(cancel)await api(base()+'/agent/evaluation/cancel','POST',{});
    else await api(base()+'/agent/tests/'+id,'DELETE');
    await loadAssistant();
  }catch(error){notice.textContent=error.message;}
  finally{busy=false;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target;
  if(busy||!beginForm(f))return;
  busy=true;notice.textContent='';
  const button=f.querySelector('button'),label=button.textContent;
  try{
    const form=new FormData(f),action=f.dataset.action;
    if(action==='save'){
      await api(base(),'PUT',{revision:view.revision,agent:{enabled:form.has('enabled'),tools:form.getAll('tool'),maxSteps:Number(form.get('maxSteps')),tokenLimit:Number(form.get('tokenLimit'))}});
      await loadAssistant();notice.textContent=L('已保存','保存しました','Saved');
    }
    if(action==='run'){
      button.textContent=L('运行中…','実行中…','Running…');
      last=await api(base()+'/agent/run','POST',{question:form.get('question'),draft:true});
      runs=await api(base()+'/agent/runs');render();
    }
    if(action==='resume'){
      if(e.submitter?.value==='stop'){await api(base()+'/agent/run','POST',{stop:f.dataset.id,draft:true});last=null;render();}
      else{
        e.submitter.textContent=L('运行中…','実行中…','Running…');
        try{last=await api(base()+'/agent/run','POST',{resume:f.dataset.id,draft:true});}
        catch(error){last=null;render();throw error;}
        runs=await api(base()+'/agent/runs');render();
      }
      return;
    }
    if(action==='add-test'){
      await api(base()+'/agent/tests','POST',{question:form.get('question'),expected:form.get('expected'),mustCall:form.getAll('mustCall'),mustNotCall:form.getAll('mustNotCall')});
      await loadAssistant();
    }
    if(action==='evaluate'){
      evaluation=await api(base()+'/agent/evaluate','POST',target==='draft'?{}:{target});
      document.querySelector('#evaluation-box').innerHTML=evaluationHtml();watch();
    }
    if(action==='clear-runs'){await api(base()+'/agent/runs','DELETE');runs=[];last=null;render();}
  }catch(error){button.textContent=label;formError(f,error);}
  finally{busy=false;endForm(f);}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role==='owner'||x.role==='editor');
  if(!spaces.length)throw Error(L('需要管理员或编辑者权限','管理者または編集者の権限が必要です','Administrator or editor permission is required'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await loadTenant();
}catch(error){root.textContent=error.message;}
