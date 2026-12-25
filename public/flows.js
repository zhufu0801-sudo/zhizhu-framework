// Flows: "when this happens, do these steps", without writing code. Administrators and editors build them here;
// each flow lists its runs and what every step did. A test run goes through the steps with a record and changes nothing.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {confirmBox} from './ui/dialog.js';
import {signInFirst} from './ui/sign-in-first.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,draft=null,detail=null,records=[],busy=false;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#flows'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=v=>typeof v==='string'?v:v?.[lang]||v?.['zh-CN']||'';
const tm=v=>translateMessage(v,lang);
const base=()=>'/workspaces/'+tenant+'/flows';
const when=v=>v?new Date(v).toLocaleString(lang,{hour12:false}):'—';
const say=m=>{notice.textContent=m||'';if(m)setTimeout(()=>{if(notice.textContent===m)notice.textContent='';},6000);};
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(r.status===401){signInFirst();throw Error('');}
  if(!r.ok)throw Error(tm(v.error)||L('处理失败','処理に失敗しました','Request failed'));
  return v;
}
const STEP={condition:()=>L('条件','条件','Condition'),update:()=>L('改数据表','データ表を変更','Change a table'),approval:()=>L('请人审批','承認を依頼','Ask for approval'),notify:()=>L('发通知','通知する','Notify'),ask:()=>L('问助手','アシスタントに聞く','Ask the assistant')};
const OP={eq:()=>L('等于','と等しい','is'),ne:()=>L('不等于','と等しくない','is not'),contains:()=>L('包含','を含む','contains'),gt:()=>L('大于','より大きい','greater than'),gte:()=>L('大于等于','以上','at least'),lt:()=>L('小于','より小さい','less than'),lte:()=>L('小于等于','以下','at most'),empty:()=>L('为空','が空','is empty'),notempty:()=>L('不为空','が空でない','is not empty'),changed:()=>L('这次改了','今回変わった','changed now')};
const STATE={running:()=>L('运行中','実行中','Running'),waiting:()=>L('等待审批','承認待ち','Waiting for approval'),done:()=>L('完成','完了','Done'),stopped:()=>L('停在条件或审批','条件・承認で停止','Stopped'),failed:()=>L('失败','失敗','Failed'),ok:()=>'✓',test:()=>L('试运行','テスト','Test')};
const TO={owner:()=>L('我（流程的建立人）','自分（フローの作成者）','Me (who made the flow)'),admins:()=>L('管理员和编辑者','管理者と編集者','Administrators and editors'),members:()=>L('全体成员','全メンバー','Everyone'),trigger:()=>L('新增或修改这条记录的人','このレコードを追加・変更した人','Who added or changed the record')};
const DAYS=[L('一','月','Mon'),L('二','火','Tue'),L('三','水','Wed'),L('四','木','Thu'),L('五','金','Fri'),L('六','土','Sat'),L('日','日','Sun')];
const tableOf=id=>data.tables.find(t=>t.id===id);
// Tables a plugin keeps outside 知筑 (Teable): a flow can start on their records and read them, not write them.
const own=()=>data.tables.filter(t=>!t.outside);
// Tables a flow may write: 知筑's own, and a plugin's when the plugin writes for flows.
const canWrite=t=>!!t&&(!t.outside||t.writable);
const alsoDeleted=()=>draft?.trigger.type==='record'&&draft.trigger.on.includes('delete');
// When the triggering record can no longer be written (a read-only table, or the flow also runs for deleted records), steps that wrote it are turned into what is still possible.
function unwritable(){if(!draft||(canWrite(triggerTable())&&!alsoDeleted()))return;for(const s of draft.steps){if(s.type==='update'&&(s.target||'trigger')==='trigger'){s.target='new';s.table='';s.values={};}if(s.type==='ask')s.saveTo='';}}
const triggerTable=()=>draft?.trigger.type==='record'?tableOf(draft.trigger.table):null;
const opts=(list,selected)=>list.map(([v,label])=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(label)}</option>`).join('');

function triggerText(tr){
  if(tr.type==='record')return L('数据表“','データ表「','Table “')+esc(tableOf(tr.table)?.name||'?')+L('”','」','”')+' · '+tr.on.map(o=>o==='create'?L('新增记录','レコード追加','record added'):o==='delete'?L('删除记录','レコード削除','record deleted'):L('修改记录','レコード変更','record changed')).join(' / ')+(tr.when.length?' · '+L('条件 ','条件 ','conditions ')+tr.when.length:'');
  if(tr.type==='event'){const e=data.events.find(x=>x.id===tr.event);return L('插件事件：','プラグインのイベント：','Plugin event: ')+esc(e?text(e.pluginTitle)+' · '+text(e.title):tr.event);}
  if(tr.type==='schedule')return L('每','毎週','Every ')+tr.days.map(d=>DAYS[d-1]).join(L('、','・',', '))+' '+esc(tr.time)+' ('+esc(tr.timeZone)+')';
  return L('手动运行','手動で実行','Run by hand');
}
function listHtml(){
  return `<section class="panel"><div class="row"><h2>${L('流程','フロー','Flows')} (${data.flows.length}/${data.limits.flows})</h2><span class="spacer"></span><button class="primary" data-do="new">${L('新建流程','フローを作成','New flow')}</button></div>
  <p class="muted">${L('选一个模板开始，或者新建。流程以建立（或最后保存）它的人的身份运行。','テンプレートから始めるか、新しく作成します。フローは作成（または最後に保存）した人として実行されます。','Start from a template or from scratch. A flow runs as the person who made (or last saved) it.')}</p>
  <div class="templates">${data.templates.map(t=>`<button class="template" data-do="template" data-id="${esc(t.id)}"><b>${esc(text(t.name))}</b><span class="muted">${esc(text(t.description))}</span></button>`).join('')}</div>
  ${data.flows.length?`<ul class="flow-list">${data.flows.map(f=>`<li><div><b>${esc(f.name)}</b> ${f.enabled?'':`<span class="badge">${L('已停用','停止中','off')}</span>`}<div class="muted small">${triggerText(f.trigger)} · ${f.steps.length} ${L('步','ステップ','steps')}${f.lastRun?' · '+L('最近：','最近：','last: ')+STATE[f.lastRun.state]()+' '+esc(when(f.lastRun.created)):''}</div></div><span class="spacer"></span><button data-do="open" data-id="${esc(f.id)}">${L('打开','開く','Open')}</button></li>`).join('')}</ul>`:`<p class="muted">${L('还没有流程。点上面一个模板开始，或者','フローはまだありません。上のテンプレートから始めるか、','No flows yet. Start from a template above, or ')}<a href="/start#try">${L('用一句话描述','一文で伝える','describe it in a sentence')}</a>${L('让 AI 起草。','と AI が下書きします。',' and let the AI draft it.')}${data.tables.length?'':` ${L('“数据表记录”触发要先有表：','「データ表のレコード」で動かすには表が必要です：','Record triggers need a table first: ')}<a href="/plugins/tables/index.html">${L('去建表','表を作る','create one')}</a>${L(' 或 ','、または ',' or ')}<a href="/start#sample">${L('放入示例数据','サンプルを入れる','add sample data')}</a>${L('。','。','.')}`}</p>`}</section>`;
}
function conditionRows(list,prefix,fields){
  return list.map((c,i)=>`<div class="row cond"><select data-bind="${prefix}.${i}.field">${opts(fields.map(f=>[f.name,f.name]),c.field)}</select><select data-bind="${prefix}.${i}.op">${opts(data.ops.map(o=>[o,OP[o]()]),c.op)}</select>${['empty','notempty','changed'].includes(c.op)?'':`<input data-bind="${prefix}.${i}.value" value="${esc(c.value)}" placeholder="${L('值，可写 {字段名}','値（{項目名} も可）','Value, {field} allowed')}">`}<button type="button" class="small" data-do="del-cond" data-path="${prefix}" data-i="${i}">×</button></div>`).join('')+(fields.length?`<button type="button" class="small" data-do="add-cond" data-path="${prefix}">${L('添加条件','条件を追加','Add a condition')}</button>`:`<p class="muted small">${L('先选触发的数据表。','先に対象のデータ表を選んでください。','Choose the table first.')}</p>`);
}
// E7: what the AI step must deliver; checked after it answers. Empty = no requirement (as before).
function contractHtml(s,i){
  const c=s.contract||{},join=v=>Array.isArray(v)?v.join('、'):(v||'');
  return `<details class="contract" ${s.contract?'open':''}><summary>${L('交付要求（可选）：格式、验收、预算、不合格时','納品条件（任意）：形式・検収・予算・不合格時','Requirements (optional): format, acceptance, budget, on failure')}</summary>
  <label>${L('交付格式','形式','Format')}<select data-bind="steps.${i}.contract.format">${opts([['text',L('一段文字','文章','Text')],['number',L('一个数字','数値','A number')],['choice',L('给定选项之一','選択肢のいずれか','One of the options')]],c.format||'text')}</select></label>
  <label>${L('选项（用、分开，选“给定选项之一”时填）','選択肢（、区切り）','Options (comma-separated)')}<input data-bind="steps.${i}.contract.options" value="${esc(join(c.options))}"></label>
  <label>${L('回答里必须有的词（用、分开）','回答に必須の語（、区切り）','Words the answer must contain')}<input data-bind="steps.${i}.contract.words" value="${esc(join(c.words))}"></label>
  <label>${L('必须调用的工具（工具编号，用、分开）','必ず呼ぶツール（ID、、区切り）','Tools it must call (ids)')}<input data-bind="steps.${i}.contract.mustCall" value="${esc(join(c.mustCall))}"></label>
  <label>${L('最多调用几次工具（预算，可空）','ツール呼び出しの上限（予算・任意）','At most this many tool calls (budget)')}<input data-bind="steps.${i}.contract.maxTools" inputmode="numeric" value="${esc(c.maxTools||'')}"></label>
  <label>${L('不合格时','不合格のとき','When not met')}<select data-bind="steps.${i}.contract.onFail">${opts([['stop',L('流程停下','フローを停止','Stop the flow')],['human',L('停下并通知人来处理','停止して担当者に通知','Stop and ask a person')]],c.onFail||'stop')}</select></label>
  <p class="muted small">${L('另外，回答里有没能核实的数字也算不合格。','また、確認できない数値がある回答も不合格です。','An answer with unverified numbers also fails.')}</p></details>`;
}
function stepHtml(s,i){
  const tt=triggerTable(),fields=tt?.fields||[],head=`<div class="row step-head"><b>${i+1}. ${STEP[s.type]()}</b><span class="spacer"></span><button type="button" class="small" data-do="up" data-i="${i}" ${i?'':'disabled'}>↑</button><button type="button" class="small" data-do="down" data-i="${i}" ${i<draft.steps.length-1?'':'disabled'}>↓</button><button type="button" class="small" data-do="del-step" data-i="${i}">×</button></div>`;
  let body='';
  if(s.type==='condition')body=`<label>${L('满足','満たす','Match')}<select data-bind="steps.${i}.match">${opts([['all',L('全部条件','すべての条件','all conditions')],['any',L('任一条件','いずれかの条件','any condition')]],s.match)}</select></label>${conditionRows(s.conditions,'steps.'+i+'.conditions',fields)}<p class="muted small">${L('不满足就停在这一步。','満たさなければここで止まります。','Stops here unless it holds.')}</p>`;
  if(s.type==='update'){
    const canTrigger=canWrite(tt)&&!alsoDeleted(),target=canTrigger?(s.target||'trigger'):'new',table=target==='trigger'?tt:tableOf(s.table);
    body=`<label>${L('改哪条','どのレコード','Which record')}<select data-bind="steps.${i}.target">${opts([...(canTrigger?[['trigger',L('触发的这条记录','トリガーになったレコード','The record that triggered it')]]:[]),['new',L('新增一条记录','レコードを追加','Add a new record')]],target)}</select></label>
    ${target==='new'?`<label>${L('数据表','データ表','Table')}<select data-bind="steps.${i}.table"><option value=""></option>${opts(data.tables.filter(canWrite).map(t=>[t.id,t.name]),s.table)}</select></label>`:''}
    ${table?`<div class="grid">${table.fields.filter(f=>!['formula','link','file'].includes(f.type)).map(f=>`<label>${esc(f.name)}${f.type==='select'?`<select data-bind="steps.${i}.values.${f.id}"><option value=""></option>${opts(f.options.map(o=>[o,o]),s.values?.[f.id]||'')}</select>`:`<input data-bind="steps.${i}.values.${f.id}" value="${esc(s.values?.[f.id]||'')}" placeholder="${f.type==='date'?'{today}':''}">`}</label>`).join('')}</div><p class="muted small">${L('空着的字段不改。','空欄の項目は変えません。','Empty fields are left as they are.')}</p>`:''}`;
  }
  if(s.type==='approval')body=`<label>${L('审批的标题','承認のタイトル','Title of the request')}<input data-bind="steps.${i}.title" value="${esc(s.title||'')}" maxlength="80"></label><p class="muted small">${L('申请进入“审批”页，由企业管理员处理；批准后继续，驳回或 7 天没人处理就停止。','申請は「承認」ページに入り、企業管理者が判断します。承認されると続き、却下か 7 日経過で止まります。','The request goes to the Approvals page for an administrator; approved, the flow goes on; rejected or left 7 days, it stops.')}</p>`;
  if(s.type==='notify')body=`<label>${L('通知谁','通知先','Who')}<select data-bind="steps.${i}.to">${opts(Object.keys(TO).map(k=>[k,TO[k]()]),s.to||'admins')}</select></label><label>${L('标题','タイトル','Title')}<input data-bind="steps.${i}.title" value="${esc(s.title||'')}" maxlength="120"></label><label>${L('内容（可不填）','内容（任意）','Text (optional)')}<textarea data-bind="steps.${i}.body" rows="2">${esc(s.body||'')}</textarea></label>`;
  if(s.type==='ask')body=`<label>${L('助手','アシスタント','Assistant')}<select data-bind="steps.${i}.assistant"><option value=""></option>${opts(data.assistants.map(a=>[a.id,a.name]),s.assistant)}</select></label>${data.assistants.length?'':`<p class="muted small">${L('没有可用的助手：要已发布并开启工具调用。','使えるアシスタントがありません（公開済みでツール呼び出しが有効なもの）。','No assistant available: it must be published with tool use on.')}</p>`}<label>${L('问题','質問','Question')}<textarea data-bind="steps.${i}.question" rows="2">${esc(s.question||'')}</textarea></label>${canWrite(tt)&&!alsoDeleted()?`<label>${L('把回答写进字段（可不选）','回答を書き込む項目（任意）','Write the answer into (optional)')}<select data-bind="steps.${i}.saveTo"><option value=""></option>${opts(fields.filter(f=>f.type==='text').map(f=>[f.id,f.name]),s.saveTo||'')}</select></label>`:''}<label class="check"><input type="checkbox" data-bind-check="steps.${i}.writes" ${s.writes?'checked':''}>${L('允许助手提交写操作申请（仍要按审批规则处理）','アシスタントが書き込みの申請を出せるようにする（承認ルールは同じ）','Let the assistant file write requests (approval rules still apply)')}</label><p class="muted small">${L('不勾时只能用只读工具查数据。回答可以在后面的步骤里用 {answer}。','チェックしない場合は読み取り専用のツールだけを使います。回答は後のステップで {answer} として使えます。','Unticked, it can only look things up with read tools. Later steps can use the answer as {answer}.')}</p>`;
  if(s.type==='ask')body+=contractHtml(s,i);
  return `<div class="step">${head}${body}</div>`;
}
function editorHtml(){
  const d=draft,tr=d.trigger,tt=triggerTable();
  const fieldsHelp=tt?`<p class="muted small">${L('文字里可以用：','文字に使えるもの：','Texts can use: ')}${[...tt.fields.map(f=>'{'+f.name+'}'),'{no}','{table}','{today}','{answer}'].map(x=>`<code>${esc(x)}</code>`).join(' ')}</p>`:`<p class="muted small">${L('文字里可以用：','文字に使えるもの：','Texts can use: ')}<code>{today}</code> <code>{answer}</code></p>`;
  let trig='';
  if(tr.type==='record')trig=`<label>${L('数据表','データ表','Table')}<select data-bind="trigger.table"><option value=""></option>${opts(data.tables.map(t=>[t.id,t.name]),tr.table)}</select></label><p>${[['create',L('新增记录时','レコード追加時','When a record is added')],['update',L('修改记录时','レコード変更時','When a record changes')],['delete',L('删除记录时','レコード削除時','When a record is deleted')]].map(([v,l])=>`<label class="check inline"><input type="checkbox" data-on="${v}" ${tr.on.includes(v)?'checked':''}>${l}</label>`).join(' ')}</p><h4>${L('只在这些条件都满足时运行（可不填）','次の条件をすべて満たすときだけ実行（任意）','Only when all of these hold (optional)')}</h4>${conditionRows(tr.when,'trigger.when',tt?.fields||[])}${tt?.outside?`<p class="muted small">${L('这张表不在知筑里：知筑隔一段时间去看一遍，发现新增、修改或删除的记录才启动流程，会晚一点。','この表は知筑の外にあります。知筑が一定間隔で確認し、追加・変更・削除されたレコードがあるとフローを開始します（少し遅れます）。','This table lives outside 知筑: it is looked at every so often, and a flow starts on records found added, changed or deleted, a little late.')}${tt.writable?L('流程写进去的内容不会再启动流程。','フローが書き込んだ内容では再びフローは動きません。',' What a flow writes there does not start flows again.'):L('流程只读它，不改它。','フローは読むだけで、変更しません。',' Flows read it and never change it.')}</p>`:''}${alsoDeleted()?`<p class="muted small">${L('删除时运行：文字里的 {字段名} 是这条记录删除前的值；这样的流程不能再改触发的记录。','削除時の実行：{項目名} は削除前の値です。このフローはトリガーのレコードを変更できません。','On delete, {field} is what the record held before; such a flow cannot change the triggering record.')}</p>`:''}<p class="muted small">${L('流程自己写的改动不会再次触发流程。','フロー自身による変更では再びフローは動きません。','Changes made by a flow do not trigger flows again.')}</p>`;
  if(tr.type==='event')trig=data.events.length?`<label>${L('插件事件','プラグインのイベント','Plugin event')}<select data-bind="trigger.event"><option value=""></option>${opts(data.events.map(e=>[e.id,text(e.pluginTitle)+' · '+text(e.title)]),tr.event)}</select></label><p class="muted small">${L('同一个流程每分钟最多由事件启动一次。','同じフローがイベントで動くのは 1 分に 1 回までです。','An event starts a flow at most once a minute.')}</p>`:`<p class="muted">${L('启用的插件没有可用的事件。','有効なプラグインにイベントがありません。','No enabled plugin has events.')}</p>`;
  if(tr.type==='schedule')trig=`<label>${L('时间','時刻','Time')}<input type="time" data-bind="trigger.time" value="${esc(tr.time||'08:00')}"></label><p>${DAYS.map((n,i)=>`<label class="check inline"><input type="checkbox" data-day="${i+1}" ${tr.days?.includes(i+1)?'checked':''}>${n}</label>`).join(' ')}</p><p class="muted small">${L('时区：','タイムゾーン：','Time zone: ')}${esc(tr.timeZone)}</p>`;
  const runs=detail?.runs||[];
  return `<section class="panel editor"><div class="row"><h2>${d.id?L('编辑流程','フローを編集','Edit flow'):L('新建流程','フローを作成','New flow')}</h2><span class="spacer"></span><button type="button" data-do="close">×</button></div>
  <label>${L('名称','名前','Name')}<input data-bind="name" value="${esc(d.name)}" maxlength="60"></label><label class="check"><input type="checkbox" data-bind-check="enabled" ${d.enabled?'checked':''}>${L('启用','有効','On')}</label>
  <h3>${L('什么时候运行','いつ実行するか','When it runs')}</h3><label>${L('触发方式','きっかけ','Trigger')}<select data-bind="trigger.type">${opts([['record',L('数据表的记录','データ表のレコード','A data-table record')],['event',L('插件事件','プラグインのイベント','A plugin event')],['schedule',L('定时','定時','At a time')],['manual',L('手动','手動','By hand')]],tr.type)}</select></label>${trig}
  <h3>${L('步骤（从上到下）','ステップ（上から順に）','Steps (top to bottom)')}</h3>${fieldsHelp}${d.steps.map(stepHtml).join('')}
  <div class="row"><select id="new-step">${opts(Object.keys(STEP).map(k=>[k,STEP[k]()]),'notify')}</select><button type="button" data-do="add-step">${L('添加步骤','ステップを追加','Add a step')}</button></div>
  <div class="row"><button class="primary" data-do="save">${L('保存','保存','Save')}</button>${d.id?`<button data-do="delete">${L('删除流程','フローを削除','Delete flow')}</button>`:''}</div>
  ${d.id?`<h3>${L('试运行和运行','テストと実行','Test and run')}</h3><p class="muted small">${L('试运行按顺序走一遍，每一步说明会做什么，不写数据、不发通知、不问助手、不提交审批。','テストは順に進み、各ステップで何をするかを示します。データの書き込み・通知・アシスタントへの質問・承認申請は行いません。','A test goes through the steps and says what each would do; nothing is written, sent, asked or filed.')}</p>
  <div class="row">${detail?.trigger.type==='record'?`<select id="test-record">${records.length?opts(records.map(r=>[r.id,'#'+r.no+' '+r.label]),records[0].id):`<option value="">${L('这张表还没有记录','この表にはレコードがありません','No records yet')}</option>`}</select>`:''}<button data-do="test">${L('试运行','テスト','Test')}</button><button data-do="run">${L('现在运行一次','今すぐ 1 回実行','Run once now')}</button></div>
  <h3>${L('最近的运行','最近の実行','Recent runs')}</h3>${runs.length?runs.map(r=>`<details class="run" ${r===runs[0]?'open':''}><summary>${esc(when(r.created))} · ${STATE[r.state]?.()||esc(r.state)}${r.test?'':' · '+esc({record_create:L('新增记录','レコード追加','record added'),record_update:L('修改记录','レコード変更','record changed'),record_delete:L('删除记录','レコード削除','record deleted'),event:L('事件','イベント','event'),schedule:L('定时','定時','schedule'),manual:L('手动','手動','by hand'),test:L('试运行','テスト','test')}[r.cause]||r.cause)}${r.test?' · '+L('试运行','テスト','test'):''}</summary><ul class="log">${r.log.map(x=>`<li class="${esc(x.state)}"><span class="badge">${STATE[x.state]?.()||esc(x.state)}</span> ${x.step+1}. ${esc(x.message)}</li>`).join('')}</ul></details>`).join(''):`<p class="muted">—</p>`}`:''}
  </section>`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('流程','フロー','Flows')+' · 知筑';
  root.innerHTML=`<main class="content flows">${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}<h1>${L('流程','フロー','Flows')}</h1><p class="intro muted">${L('“当……时，依次做……”：数据表有新记录、插件报告事件、到了时间时，自动判断条件、改数据、请人审批、发通知、问助手。不用写代码。','「〜したら、順に〜する」：データ表にレコードが増えた、プラグインがイベントを知らせた、決まった時刻になった、といったときに、条件の判断・データの変更・承認依頼・通知・アシスタントへの質問を自動で行います。コードは不要です。','“When this happens, do these steps”: when a record is added, a plugin reports an event or a time comes, check conditions, change data, ask for approval, notify, ask the assistant — without code.')}</p>
  ${draft?editorHtml():''}${data?listHtml():''}</main>`;
}
const blank=type=>({condition:{type,match:'all',conditions:[]},update:{type,target:canWrite(triggerTable())&&!alsoDeleted()?'trigger':'new',table:'',values:{}},approval:{type,title:''},notify:{type,to:'admins',title:'',body:''},ask:{type,assistant:data.assistants[0]?.id||'',question:'',saveTo:''}})[type];
function setPath(obj,path,value){const keys=path.split('.');let o=obj;for(const k of keys.slice(0,-1)){if(o[k]===undefined)o[k]={};o=o[k];}o[keys.at(-1)]=value;}
function getPath(obj,path){return path.split('.').reduce((o,k)=>o?.[k],obj);}
async function loadRecords(){records=detail?.trigger.type==='record'?(await api(base()+'/records?table='+encodeURIComponent(detail.trigger.table))).records:[];}
async function openFlow(id){detail=await api(base()+'/'+id);draft=structuredClone({id:detail.id,revision:detail.revision,name:detail.name,enabled:detail.enabled,trigger:detail.trigger,steps:detail.steps});await loadRecords();render();window.scrollTo(0,0);}
function newDraft(template){
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Tokyo';
  const t=template?structuredClone(template):{name:{},trigger:{type:'record',on:['create'],when:[]},steps:[]};
  draft={name:text(t.name)||'',enabled:true,trigger:{...t.trigger,...(t.trigger.type==='record'?{table:own()[0]?.id||''}:{}),...(t.trigger.type==='schedule'?{timeZone:zone}:{})},steps:t.steps.map(s=>({...blank(s.type),...Object.fromEntries(Object.entries(s).map(([k,v])=>[k,v?.['zh-CN']?text(v):v]))}))};
  if(draft.trigger.type==='schedule'&&!draft.trigger.days)draft.trigger.days=[1,2,3,4,5];
  detail=null;records=[];render();window.scrollTo(0,0);
}
function payload(){
  const d=structuredClone(draft);
  for(const s of d.steps)if(s.type==='update')s.values=Object.fromEntries(Object.entries(s.values||{}).filter(([,v])=>String(v).trim()));
  return d;
}
async function work(job,ok){if(busy)return;busy=true;try{await job();if(ok)say(ok);}catch(e){say(e.message);}finally{busy=false;}}
root.addEventListener('input',e=>{const el=e.target;if(draft&&el.dataset.bind&&el.tagName!=='SELECT')setPath(draft,el.dataset.bind,el.value);});
root.addEventListener('change',async e=>{
  const el=e.target;
  if(el.id==='tenant'){tenant=el.value;localStorage.setItem('zz_workspace',tenant);draft=null;detail=null;return work(load);}
  if(!draft)return;
  if(el.dataset.bindCheck)setPath(draft,el.dataset.bindCheck,el.checked);
  else if(el.dataset.on){const on=new Set(draft.trigger.on);el.checked?on.add(el.dataset.on):on.delete(el.dataset.on);draft.trigger.on=[...on];unwritable();render();}
  else if(el.dataset.day){const days=new Set(draft.trigger.days||[]);el.checked?days.add(Number(el.dataset.day)):days.delete(Number(el.dataset.day));draft.trigger.days=[...days].sort();}
  else if(el.dataset.bind){
    setPath(draft,el.dataset.bind,el.value);
    if(el.dataset.bind==='trigger.type'){const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Tokyo';draft.trigger={type:el.value,...{record:{table:data.tables[0]?.id||'',on:['create'],when:[]},event:{event:''},schedule:{time:'08:00',days:[1,2,3,4,5],timeZone:zone},manual:{}}[el.value]};}
    if(el.dataset.bind==='trigger.table'){draft.trigger.when=[];for(const s of draft.steps){if(s.type==='update'&&s.target==='trigger')s.values={};if(s.type==='condition')s.conditions=[];}unwritable();}
    if(/^steps\.\d+\.(target|table)$/.test(el.dataset.bind))getPath(draft,el.dataset.bind.replace(/\.(target|table)$/,'')).values={};
    if(/\.op$/.test(el.dataset.bind)||el.tagName==='SELECT')render();
  }
});
root.addEventListener('click',async e=>{
  const b=e.target.closest('[data-do]');if(!b)return;
  const d=b.dataset.do;
  if(d==='new')return newDraft(null);
  if(d==='template')return newDraft(data.templates.find(t=>t.id===b.dataset.id));
  if(d==='open')return work(()=>openFlow(b.dataset.id));
  if(d==='close'){draft=null;detail=null;render();return;}
  if(d==='add-step'){draft.steps.push(blank(document.querySelector('#new-step').value));render();return;}
  if(d==='del-step'){draft.steps.splice(Number(b.dataset.i),1);render();return;}
  if(d==='up'||d==='down'){const i=Number(b.dataset.i),j=d==='up'?i-1:i+1;[draft.steps[i],draft.steps[j]]=[draft.steps[j],draft.steps[i]];render();return;}
  if(d==='add-cond'){const list=getPath(draft,b.dataset.path),fields=triggerTable()?.fields||[];list.push({field:fields[0]?.name||'',op:'eq',value:''});render();return;}
  if(d==='del-cond'){getPath(draft,b.dataset.path).splice(Number(b.dataset.i),1);render();return;}
  if(d==='save')return work(async()=>{const saved=draft.id?await api(base()+'/'+draft.id,'PUT',payload()):await api(base(),'POST',payload());await load();await openFlow(saved.id);},L('已保存','保存しました','Saved'));
  if(d==='delete'){if(!await confirmBox(L('删除这个流程和它的运行记录？','このフローと実行記録を削除しますか？','Delete this flow and its runs?')))return;return work(async()=>{await api(base()+'/'+draft.id,'DELETE',{});draft=null;detail=null;await load();});}
  if(d==='test'||d==='run')return work(async()=>{const rec=document.querySelector('#test-record')?.value;const r=await api(base()+'/'+draft.id+'/'+d,'POST',rec?{record:rec}:{});await openFlow(draft.id);say(STATE[r.state]?.()||r.state);});
});
async function load(){data=await api(base());render();}
(async()=>{
  try{
    const me=await api('/me');
    spaces=me.workspaces.filter(w=>['owner','editor'].includes(w.role));
    if(!spaces.length){root.innerHTML=`<main class="content"><p>${L('只有管理员和编辑者可以管理流程。','フローを管理できるのは管理者と編集者だけです。','Only administrators and editors manage flows.')}</p></main>`;return;}
    const saved=localStorage.getItem('zz_workspace');tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    await load();
  }catch(e){if(e.message)root.innerHTML=`<main class="content"><p>${esc(e.message)}</p></main>`;}
})();
