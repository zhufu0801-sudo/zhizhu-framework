import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {beginForm,endForm,formError} from './ui/forms.js';
import {confirmBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,results=[],busy=false,epoch=0,poll=null;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#tasks'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=value=>value?.[lang]||value?.['zh-CN']||'';
const tm=value=>translateMessage(value,lang);
const base=()=>'/workspaces/'+tenant+'/tasks';
const role=()=>spaces.find(s=>s.id===tenant)?.role;
const when=value=>value?new Date(value).toLocaleString(lang,{hour12:false}):L('无','なし','none');
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
const DAYS=[[1,L=>L('周一','月','Mon')],[2,L=>L('周二','火','Tue')],[3,L=>L('周三','水','Wed')],[4,L=>L('周四','木','Thu')],[5,L=>L('周五','金','Fri')],[6,L=>L('周六','土','Sat')],[7,L=>L('周日','日','Sun')]];
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json();
  if(!r.ok)throw Error(tm(v.error));
  return v;
}
const stateLabel=s=>({running:L('执行中','実行中','Running'),done:L('完成','完了','Done'),failed:L('失败','失敗','Failed'),stopped:L('已停止','停止','Stopped'),interrupted:L('被中断','中断','Interrupted')})[s]||s;
const causeLabel=c=>({schedule:L('按时间','スケジュール','scheduled'),event:L('由事件触发','イベント','event'),manual:L('手动运行','手動実行','run by hand')})[c]||c;
const eventTitle=id=>{const e=data.events.find(x=>x.id===id);return e?esc(text(e.pluginTitle)+' · '+text(e.title)):esc(id)+L('（当前不可用）','（現在利用不可）',' (not available now)');};
function scheduleText(task){
  const s=task.schedule;
  if(task.kind==='daily')return `${L('每天','毎日','Daily at')} ${esc(s.time)}${s.days.length===7?'':L('（','（',' (')+s.days.map(d=>DAYS[d-1][1](L)).join(L('、','・',', '))+L('）','）',')')} · ${esc(s.timeZone)}`;
  if(task.kind==='interval')return L('每 ','','Every ')+s.hours+L(' 小时',' 時間ごと',' hour(s)');
  return `${L('事件：','イベント：','Event: ')}${eventTitle(s.event)} · ${L('两次之间至少隔 ','最短間隔 ','at least ')}${s.minGapMinutes}${L(' 分钟',' 分',' min apart')}`;
}
// The fields of a task, for creating one and for editing one.
function fields(task){
  const kind=task?.kind||'daily',s=task?.schedule||{};
  return `<label>${L('名称','名称','Name')}<input name="name" required maxlength="60" value="${esc(task?.name||'')}"></label>
  <label>${L('助手','アシスタント','Assistant')}<select name="assistant" required>${data.assistants.map(a=>`<option value="${esc(a.id)}" ${a.id===task?.assistant.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label>
  <label>${L('每次要问的问题','毎回の質問','The question to ask each time')}<textarea name="question" required maxlength="2000" rows="3">${esc(task?.question||'')}</textarea></label>
  <label>${L('什么时候运行','実行するタイミング','When to run')}<select name="kind"><option value="daily" ${kind==='daily'?'selected':''}>${L('每天固定时间','毎日決まった時刻','Every day at a set time')}</option><option value="interval" ${kind==='interval'?'selected':''}>${L('每隔几小时','数時間ごと','Every few hours')}</option>${data.events.length||kind==='event'?`<option value="event" ${kind==='event'?'selected':''}>${L('插件报告事件时','プラグインのイベント発生時','When a plugin reports an event')}</option>`:''}</select></label>
  <div data-kind="daily" ${kind==='daily'?'':'hidden'}><label>${L('时间','時刻','Time')}<input name="time" type="time" value="${esc(s.time||'08:00')}"></label>
   <p>${DAYS.map(([d,label])=>`<label class="check"><input type="checkbox" name="day" value="${d}" ${!s.days||s.days.includes(d)?'checked':''}>${label(L)}</label>`).join(' ')}</p>
   <p class="field-help">${L('时区：','タイムゾーン：','Time zone: ')}${esc(s.timeZone||zone)}</p></div>
  <div data-kind="interval" ${kind==='interval'?'':'hidden'}><label>${L('间隔（小时，1–168）','間隔（時間、1〜168）','Interval (hours, 1–168)')}<input name="hours" type="number" min="1" max="168" value="${esc(s.hours||24)}"></label></div>
  <div data-kind="event" ${kind==='event'?'':'hidden'}><label>${L('事件','イベント','Event')}<select name="event">${data.events.map(e=>`<option value="${esc(e.id)}" ${e.id===s.event?'selected':''}>${esc(text(e.pluginTitle))} · ${esc(text(e.title))}</option>`).join('')}</select></label>
   <label>${L('两次运行之间至少隔多少分钟（10–1440）','実行の最短間隔（分、10〜1440）','Minimum minutes between two runs (10–1440)')}<input name="gap" type="number" min="10" max="1440" value="${esc(s.minGapMinutes||60)}"></label>
   <p class="field-help">${L('事件只是一个信号，不带数据；任务照常问上面的问题，由助手自己去查。','イベントは合図のみでデータを含みません。タスクは上の質問をそのまま行い、アシスタントが自分で調べます。','An event is only a signal and carries no data; the task asks the question above and the assistant looks things up itself.')}</p></div>
  <div data-grant>${grantFields(task,task?.assistant.id||data.assistants[0]?.id)}</div>
  ${notifyFields(task)}`;
}
// A5: what the task may use. Nothing ticked = every read tool; write requests only when allowed (and still approved).
function grantFields(task,aid){
  const a=data.assistants.find(x=>x.id===aid),tools=a?.tools||[],g=task?.assistant.id===aid?task.grant:null,chosen=g?.tools;
  if(!tools.length)return '';
  return `<fieldset class="grant"><legend>${L('这个任务能用哪些工具','このタスクが使えるツール','Tools this task may use')}</legend>
   <p class="field-help">${L('任务没人在旁边看着，只给它需要的。都不勾 = 这个助手的全部只读工具。','タスクは誰も見ていない間に動くので、必要なものだけを渡します。何も選ばない場合はこのアシスタントの読み取り専用ツールすべて。','A task runs with nobody watching: give it only what it needs. None ticked = all read tools of this assistant.')}</p>
   ${tools.map(t=>`<label class="check"><input type="checkbox" name="grantTool" value="${esc(t.id)}" ${chosen?.includes(t.id)?'checked':''}>${esc(text(t.title)||t.id)}${t.readOnly?'':` <span class="muted">· ${L('写操作','書き込み','write')}</span>`}</label>`).join('')}
   ${tools.some(t=>!t.readOnly)?`<label class="check"><input type="checkbox" name="grantWrites" ${g?.writes?'checked':''}>${L('允许提交写操作申请（照样要审批，或按“AI 能做到哪一步”的设定）','書き込みの申請を許可（承認や「AI の自律度」の設定は同じ）','Allow write requests (approval and AI autonomy settings still apply)')}</label>`:''}
  </fieldset>`;
}
// Where a result is also sent. Only the company administrator may post to a group.
const CHANNEL_NAMES={wecom:['企业微信','WeCom','WeCom'],dingtalk:['钉钉','DingTalk','DingTalk'],'wechat-mp':['微信公众号','WeChat 公式アカウント','WeChat Official Account']};
const channelName=c=>{const n=CHANNEL_NAMES[c];return n?L(n[0],n[1],n[2]):c;};
function notifyFields(task){
  const n=task?.notify||{me:false,groups:[]},channels=data.channels||[];
  if(!channels.length)return `<p class="field-help">${L('在“插件”里启用公司用的聊天软件（Slack、Teams、LINE WORKS、Chatwork、Google Chat 等）后，结果还可以推送到聊天软件。','「プラグイン」で会社のチャットアプリ（Slack・Teams・LINE WORKS・Chatwork・Google Chat など）を有効にすると、結果をチャットアプリにも送れます。','Enable your company’s chat app under Plugins (Slack, Teams, LINE WORKS, Chatwork, Google Chat …) to also send results there.')}</p>`;
  return `<fieldset class="notify"><legend>${L('结果还发到','結果の送信先','Also send the result to')}</legend>
   <label class="check"><input type="checkbox" name="notifyMe" ${n.me?'checked':''}>${L('我绑定的聊天软件（','連携したチャットアプリ（','My linked chat apps (')}${channels.map(channelName).join(L('、','・',', '))}${L('）','）',')')}</label>
   ${role()==='owner'?channels.filter(c=>c!=='wechat-mp').map(c=>`<label class="check"><input type="checkbox" name="notifyGroup" value="${esc(c)}" ${n.groups?.includes(c)?'checked':''}>${channelName(c)}${L(' 的公司群（群里所有人都能看到）',' の会社グループ（全員が見られます）',' company group (everyone in it can read it)')}</label>`).join(''):''}
   <p class="field-help">${L('还没绑定？到','まだ連携していない場合は','Not linked yet? Go to ')}<a href="/channels">${L('聊天软件','チャットアプリ','Chat apps')}</a>${L(' 页面生成绑定码。',' で連携コードを作ってください。',' to create a link code.')}</p></fieldset>`;
}
function readFields(form,task){
  const kind=form.get('kind');
  const schedule=kind==='daily'?{time:form.get('time'),days:form.getAll('day').map(Number),timeZone:task?.kind==='daily'?task.schedule.timeZone:zone}:kind==='interval'?{hours:Number(form.get('hours'))}:{event:form.get('event'),minGapMinutes:Number(form.get('gap'))};
  const grantTools=form.getAll('grantTool');
  return {name:form.get('name'),assistant:form.get('assistant'),question:form.get('question'),kind,schedule,notify:{me:form.has('notifyMe'),groups:form.getAll('notifyGroup')},tools:grantTools.length?grantTools:null,writes:form.has('grantWrites')};
}
function taskHtml(task){
  const active=task.state==='active';
  return `<article class="message" data-task="${esc(task.id)}"><h3>${esc(task.name)} · ${active?L('运行中','有効','Active'):L('已暂停','一時停止','Paused')}</h3>
  <p class="muted">${esc(task.assistant.name)} · ${scheduleText(task)} · ${task.grant?.tools?L(`可用 ${task.grant.tools.length} 个工具`,`ツール ${task.grant.tools.length} 個`,`${task.grant.tools.length} tools`):L('全部只读工具','読み取り専用ツールすべて','all read tools')}${task.grant?.writes?L('，可提交申请','、申請可',', may file requests'):L('，不能提交申请','、申請不可',', no write requests')}</p>
  <p>${esc(task.question)}</p>
  <p class="muted">${active&&task.kind!=='event'?L('下次运行：','次回の実行：','Next run: ')+esc(when(task.nextRun))+' · ':''}${L('上次运行：','前回の実行：','Last run: ')}${esc(when(task.lastRun))}</p>
  ${task.reason?`<p class="form-error">${esc(tm(task.reason))}</p>`:''}
  <form class="inline" data-action="task" data-id="${esc(task.id)}">${active?`<button class="secondary" name="do" value="run">${L('立即运行一次','今すぐ1回実行','Run once now')}</button><button class="secondary" name="do" value="pause">${L('暂停','一時停止','Pause')}</button>`:`<button class="secondary" name="do" value="resume">${L('恢复','再開','Resume')}</button>`}<button class="secondary" name="do" value="delete">${L('删除','削除','Delete')}</button></form>
  ${data.canCreate?`<details><summary>${L('修改','編集','Edit')}</summary><form data-action="edit" data-id="${esc(task.id)}">${fields(task)}<button>${L('保存','保存','Save')}</button></form></details>`:''}</article>`;
}
function resultHtml(r){
  return `<article class="message" data-result="${esc(r.id)}"><h3>${r.seen?'':`<span class="badge">${L('新','新着','New')}</span> `}${esc(r.name)} · ${stateLabel(r.state)}</h3>
  <p class="muted">${esc(when(r.created))} · ${causeLabel(r.cause)}</p>
  ${r.answer!==undefined?`<div class="answer" style="white-space:pre-wrap">${esc(r.hidden?tm(r.answer):r.answer)}</div>`:''}
  ${r.cleared?`<p class="muted">${L('这次的回答已不在记录里（被清除或超过保留期）。','この回答は記録に残っていません（削除済みまたは保存期間超過）。','The answer of this run is no longer kept (cleared or past retention).')}</p>`:''}
  ${r.error?`<p class="${r.state==='done'?'muted':'form-error'}">${esc(tm(r.error))}</p>`:''}
  ${r.steps?.length?`<p class="muted">${L('用到的工具：','使用したツール：','Tools used: ')}${r.steps.map(s=>esc(text(s.title)||s.tool)+(s.ok?'':L('（未成功）','（失敗）',' (failed)'))).join(L('、','、',', '))}</p>`:''}
  ${r.approvals?`<p class="form-error">${L('这次任务提交了 ','このタスクで ','This run filed ')}${r.approvals}${L(' 个需要审批的操作，批准前不会执行。',' 件の操作を承認申請しました。承認されるまで実行されません。',' operation(s) for approval; nothing runs until approved.')} <a href="/approvals">${L('查看我的申请','自分の申請を確認','See my requests')}</a></p>`:''}</article>`;
}
function render(){
  document.documentElement.lang=lang;
  const d=data,mine=d.tasks;
  root.innerHTML=`<header><strong>${L('定时任务','定期タスク','Scheduled tasks')}</strong><nav><a href="/portal">${L('员工入口','従業員ポータル','Employee portal')}</a><a href="/approvals">${L('审批','承認','Approvals')}</a>${role()==='member'?'':`<a href="/">${L('工作台','管理画面','Workbench')}</a>`}<select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <h1>${L('定时任务','定期タスク','Scheduled tasks')}</h1>
  <p class="muted">${L('让助手在固定时间或有事件时自动问一个问题，结果留在这里等你来看。任务以你的身份运行，只用你有权限的资料和工具，结果只有你能看到；会改动业务数据的操作仍然只是提交审批。','決まった時刻やイベント発生時に、アシスタントへ自動で質問します。結果はここに残ります。タスクはあなたの権限で実行され、あなたが利用できる資料とツールだけを使い、結果はあなただけが見られます。業務データを変更する操作は、これまでどおり承認申請になるだけです。','Have an assistant ask a question by itself at a set time or on an event; the result waits here for you. A task runs as you, with only the documents and tools you may use, and only you see the result; operations that change business data are still only filed for approval.')}</p>
  <section class="panel"><h2>${L('任务结果','タスクの結果','Results')} (${results.length})</h2>
   ${results.some(r=>!r.seen)?`<form data-action="seen"><button class="secondary">${L('全部标为已读','すべて既読にする','Mark all as read')}</button></form>`:''}
   ${results.length?results.map(resultHtml).join(''):`<p>${L('还没有结果。','結果はまだありません。','No results yet.')}</p>`}</section>
  <section class="panel"><h2>${L('我的任务','自分のタスク','My tasks')} (${mine.length} / ${d.limits.perPerson})</h2>
   <p class="muted">${L('连续 ','','A task that fails ')}${d.limits.failures}${L(' 次没有成功的任务会自动暂停。服务停机期间错过的时间，恢复后只补跑一次。',' 回連続で成功しなかったタスクは自動的に一時停止します。サービス停止中に逃した実行は、復旧後に1回だけ実行します。',' times in a row pauses itself. Times missed while the service was down are caught up once.')}</p>
   ${mine.length?mine.map(taskHtml).join(''):`<p>${L('你还没有定时任务。','定期タスクはまだありません。','You have no scheduled tasks yet.')}</p>`}</section>
  <section class="panel"><h2>${L('新建任务','タスクを作成','New task')}</h2>
   ${!d.canCreate?`<p>${L('企业目前只允许管理员和编辑者使用定时任务。需要的话请联系企业管理员。','現在、定期タスクを利用できるのは管理者と編集者のみです。必要な場合は企業管理者に連絡してください。','The company currently lets only administrators and editors use scheduled tasks. Ask the company administrator if you need them.')}</p>`
    :!d.assistants.length?`<p>${L('还没有可以用于定时任务的助手：需要一个已发布、并且已发布版本开启了工具调用的助手。','定期タスクに使えるアシスタントがありません。公開済みで、公開バージョンのツール呼び出しが有効なアシスタントが必要です。','No assistant can be used yet: it has to be published with tool use switched on in the published version.')}</p>`
    :`<form data-action="create">${fields()}<button>${L('创建','作成','Create')}</button></form>`}</section>
  ${d.all?`<section class="panel"><h2>${L('全企业的任务与设置','企業全体のタスクと設定','All tasks and settings')}</h2>
   <form data-action="settings"><label class="check"><input type="checkbox" name="memberTasks" ${d.settings.memberTasks?'checked':''}>${L('允许普通成员创建定时任务','一般メンバーによる定期タスクの作成を許可','Let ordinary members create scheduled tasks')}</label><p class="field-help">${L('定时任务没有人盯着也会消耗模型用量。默认只有管理员和编辑者可以创建。','定期タスクは誰も見ていなくてもモデルの使用量を消費します。既定では管理者と編集者のみ作成できます。','Scheduled tasks use model quota with nobody watching. By default only administrators and editors can create them.')}</p><button class="secondary">${L('保存设置','設定を保存','Save setting')}</button></form>
   ${d.all.length?`<div class="scroll"><table><thead><tr><th>${L('任务','タスク','Task')}</th><th>${L('所有人','所有者','Owner')}</th><th>${L('状态','状態','State')}</th><th>${L('下次运行','次回の実行','Next run')}</th><th></th></tr></thead><tbody>${d.all.map(task=>`<tr data-all="${esc(task.id)}"><td>${esc(task.name)}<br><span class="muted">${esc(task.assistant.name)} · ${scheduleText(task)}</span></td><td>${esc(task.owner.name)}</td><td>${task.state==='active'?L('运行中','有効','Active'):L('已暂停','一時停止','Paused')}</td><td>${esc(task.state==='active'&&task.kind!=='event'?when(task.nextRun):'—')}</td><td><form class="inline" data-action="task" data-id="${esc(task.id)}">${task.state==='active'?`<button class="secondary" name="do" value="pause">${L('暂停','一時停止','Pause')}</button>`:''}<button class="secondary" name="do" value="delete">${L('删除','削除','Delete')}</button></form></td></tr>`).join('')}</tbody></table></div><p class="field-help">${L('管理员可以暂停和删除任何人的任务，但看不到别人任务的结果。','管理者は誰のタスクでも一時停止・削除できますが、他の人のタスクの結果は見られません。','An administrator can pause and delete anybody\'s task but cannot see the results of other people\'s tasks.')}</p>`:`<p>${L('企业里还没有定时任务。','この企業に定期タスクはまだありません。','The company has no scheduled tasks yet.')}</p>`}</section>`:''}</main>`;
}
async function load(){
  const generation=++epoch,[d,r]=await Promise.all([api(base()),api(base()+'/results')]);
  if(generation!==epoch)return;
  data=d;results=r;render();
  // A run in progress: look again shortly, without disturbing a form somebody is filling in.
  clearTimeout(poll);
  if(results.some(x=>x.state==='running'))poll=setTimeout(()=>{if(!busy&&!root.querySelector('details[open]')&&!root.querySelector('form[data-action="create"] :focus'))load().catch(()=>{});else poll=setTimeout(()=>load().catch(()=>{}),4000);},2000);
}
root.addEventListener('change',async e=>{
  if(e.target.name==='kind'){for(const box of e.target.form.querySelectorAll('[data-kind]'))box.hidden=box.dataset.kind!==e.target.value;return;}
  if(e.target.name==='assistant'&&e.target.form?.querySelector('[data-grant]')){e.target.form.querySelector('[data-grant]').innerHTML=grantFields(null,e.target.value);return;}
  if(busy)return;
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);await load();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target;
  if(busy||!beginForm(f))return;
  busy=true;notice.textContent='';
  try{
    const form=new FormData(f),action=f.dataset.action,at=base()+'/'+f.dataset.id;
    if(action==='create'){await api(base(),'POST',readFields(form));await load();notice.textContent=L('已创建','作成しました','Created');}
    if(action==='edit'){const task=data.tasks.find(x=>x.id===f.dataset.id);await api(at,'PUT',{revision:task.revision,...readFields(form,task)});await load();notice.textContent=L('已保存','保存しました','Saved');}
    if(action==='seen'){await api(base()+'/results/seen','POST',{});await load();}
    if(action==='settings'){await api(base()+'/settings','PUT',{memberTasks:form.has('memberTasks')});await load();notice.textContent=L('已保存','保存しました','Saved');}
    if(action==='task'){
      const what=e.submitter?.value;
      if(what==='delete'){if(await confirmBox(L('删除这个任务？已有的结果会保留。','このタスクを削除しますか？既存の結果は残ります。','Delete this task? Existing results are kept.')))await api(at,'DELETE',{});}
      else await api(at+'/'+what,'POST',{});
      await load();
      if(what==='run')notice.textContent=L('已开始，结果稍后出现在上面','開始しました。結果はまもなく上に表示されます','Started; the result will appear above shortly');
    }
  }catch(error){formError(f,error);}
  finally{busy=false;endForm(f);}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role!=='implementer');
  if(!spaces.length)throw Error(L('请先登录并加入企业','先にログインして企業に参加してください','Please sign in and join a company first'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){root.textContent=error.message;}
