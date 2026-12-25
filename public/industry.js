// Industry packs: one choice switches on and fills in what a company of that kind needs.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,result=null,busy=false;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#industry'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=value=>value?.[lang]||value?.['zh-CN']||'';
const tm=value=>translateMessage(value,lang);
const base=()=>'/workspaces/'+tenant+'/industry';
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Shanghai';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(tm(v.error||r.status));
  return v;
}
const PLUGIN={inventory:L('进销存','在庫・仕入・販売','Stock and orders'),finance:L('记账','記帳','Bookkeeping'),dashboard:L('经营看板与每日简报','ダッシュボードと日次サマリー','Dashboard and daily brief'),tables:L('数据表','データ表','Data tables')};
const pluginName=n=>PLUGIN[n]||text(data?.packs.find(p=>p.plugin===n)?.pluginTitle)||n;
const KIND=s=>({plugin:L('启用插件 ','プラグインを有効化 ','Enable plugin ')+pluginName(s.label.name),categories:L('设置记账分类','記帳の分類を設定','Set bookkeeping categories'),table:L('新建数据表 ','データ表を作成 ','Create table ')+s.label.name,assistant:L('创建助手 ','アシスタントを作成 ','Create assistant ')+s.label.name,brief:L('开启每日简报（08:30）','日次サマリーを有効化（08:30）','Turn on the daily brief (08:30)'),doc:L('加入资料 ','資料を追加 ','Add document ')+s.label.name,tests:L('加入资料验收题（'+s.label.count+' 道）','資料の確認問題を追加（'+s.label.count+' 問）','Add document acceptance questions ('+s.label.count+')'),agentTests:L('加入查数据验收题（'+s.label.count+' 道）','データ照会の確認問題を追加（'+s.label.count+' 問）','Add tool-use acceptance questions ('+s.label.count+')'),glossary:L('加入公司术语（'+s.label.count+' 条）','社内用語を追加（'+s.label.count+' 件）','Add glossary terms ('+s.label.count+')')})[s.label.kind];
const STATE={done:L('完成','完了','Done'),skipped:L('已存在，未改动','既存のため変更なし','Already there, left as is'),failed:L('没有完成','未完了','Not done')};
function packCard(p){
  const applied=data.applied.find(a=>a.pack===p.id);
  const own=p.source==='plugin';
  return `<article class="panel" data-pack-card="${esc(p.id)}"><h2>${esc(text(p.title))}${own?` <span class="badge">${L('公司模板','会社テンプレート','Company template')}</span>`:''}${applied?` <span class="badge ok">${L('已应用','適用済み','Applied')}</span>`:''}</h2>
  <p>${esc(text(p.description))}</p>
  ${own?`<p class="muted" data-pack-source>${L('由扩展“','拡張「','Comes with the add-on “')}${esc(text(p.pluginTitle)||p.plugin)} ${esc(p.pluginVersion)}${L('”提供','」が提供','”')}${p.hotPlug?L('。这个扩展卸下后，模板不再列在这里；已经建好的助手、资料、术语和定时任务是公司自己的内容，会留下。','。この拡張を取り外すとテンプレートはここに表示されなくなります。作成済みのアシスタント・資料・用語・定期タスクは会社のものとして残ります。','. Once the add-on is taken out the template is no longer listed here; the assistant, documents, terms and scheduled tasks already made are the company\'s own and stay.'):L('。','。','.')}</p>`:''}
  <ul class="steps-list">
   <li>${L('插件：','プラグイン：','Plugins: ')}${p.plugins.map(x=>esc(x===p.plugin?(text(p.pluginTitle)||x):(PLUGIN[x]||x))).join(L('、','・',', '))}</li>
   ${p.tables.length?`<li>${L('数据表：','データ表：','Tables: ')}${p.tables.map(x=>esc(text(x))).join(L('、','・',', '))}</li>`:''}
   <li>${L('助手：','アシスタント：','Assistant: ')}${esc(text(p.assistant))}${L('（开启工具调用）','（ツール呼び出し有効）',' (with tool use)')}</li>
   ${own?`<li>${L('助手被告知的公司情况和规矩：','アシスタントに伝える会社の概要とルール：','What the assistant is told about the company and its rules: ')}<details><summary>${L('查看全文','全文を見る','Read it')}</summary><p class="mission">${esc(text(p.mission))}</p></details></li>
   ${p.docs.length?`<li>${L('资料：','資料：','Documents: ')}${p.docs.map(x=>esc(text(x))).join(L('、','・',', '))}</li>`:''}
   ${p.tests+p.agentTests?`<li>${L('验收题：资料 ','確認問題：資料 ','Acceptance questions: documents ')}${p.tests}${L(' 道，查数据 ',' 問、データ照会 ',', tool use ')}${p.agentTests}${L(' 道',' 問','')}</li>`:''}
   ${p.glossary?`<li>${L('公司术语：','社内用語：','Glossary terms: ')}${p.glossary}${L(' 条',' 件','')}</li>`:''}`:''}
   <li>${L('建议的定时任务：','おすすめの定期タスク：','Suggested scheduled tasks: ')}${p.tasks.map(x=>esc(text(x.name))).join(L('、','・',', '))}</li>
  </ul>
  <form class="row" data-action="apply" data-pack="${esc(p.id)}"><label>${own?L('助手、资料和术语用','アシスタント・資料・用語の言語','Assistant, documents and terms in'):L('表名和字段用','表と項目の言語','Table and field names in')}<select name="lang">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></label><button class="primary">${applied?L('再应用一次（不会重复创建）','もう一度適用（重複作成しません）','Apply again (nothing is duplicated)'):own?L('用这个模板建好公司','このテンプレートで会社を設定','Set the company up from this template'):L('应用这个行业包','この業種パックを適用','Apply this pack')}</button></form>
  ${applied?(own?nextOwn(p,applied):nextSteps(p,applied)):''}</article>`;
}
function nextSteps(p,applied){
  if(!applied.assistant)return '';
  return `<h3>${L('接下来','次にやること','Next')}</h3><ol class="steps-list">
   <li>${L('打开“助手”页的“','「アシスタント」の「','Under Assistants, open “')}${esc(applied.assistantName)}${L('”，放入公司制度等资料，写几道验收题，验收通过后发布。','」に社内規定などの資料を入れ、確認問題を作り、合格したら公開します。','”, add company documents and a few acceptance questions, then publish once they pass.')} ${applied.published?`<span class="badge ok">${L('已发布','公開済み','Published')}</span>`:''}</li>
   <li>${L('在进销存里录入或导入商品，在记账里添加账户。','在庫で商品を登録・取り込み、記帳で口座を追加します。','Add or import products in Stock and orders, and add accounts in Bookkeeping.')}</li>
   <li>${L('在“聊天软件”里接入企业微信或钉钉，每日简报和提醒就会发到手机上。','「チャットアプリ」で WeCom か DingTalk をつなぐと、日次サマリーや通知がスマホに届きます。','Connect WeCom or DingTalk under “Chat apps” so the daily brief and reminders reach phones.')}</li>
  </ol>
  <h3>${L('建议的定时任务','おすすめの定期タスク','Suggested scheduled tasks')}</h3>
  ${p.tasks.map((task,i)=>`<form class="row" data-action="task" data-pack="${esc(p.id)}" data-index="${i}"><span>${esc(text(task.name))} · ${esc(task.time)}${task.days?L('（每周一）','（毎週月曜）',' (Mondays)'):''}</span><button class="secondary" ${applied.published?'':'disabled'}>${L('创建','作成','Create')}</button></form>`).join('')}
  ${applied.published?'':`<p class="field-help">${L('助手发布后才能创建定时任务。','アシスタントを公開すると定期タスクを作成できます。','Scheduled tasks can be created once the assistant is published.')}</p>`}`;
}
// After a plugin's template: the assistant still has to pass its questions and be published by a person.
function nextOwn(p,applied){
  if(!applied.assistant)return '';
  return `<h3>${L('接下来','次にやること','Next')}</h3><ol class="steps-list">
   <li>${L('打开“助手”页的“','「アシスタント」の「','Under Assistants, open “')}${esc(applied.assistantName)}${L('”，看一遍放进去的资料和验收题，验收通过后发布。发布前员工问不到。','」を開き、追加された資料と確認問題を確認して、合格したら公開します。公開するまで従業員は質問できません。','”, look through the documents and questions that were added, and publish once they pass. Employees cannot ask before that.')} ${applied.published?`<span class="badge ok">${L('已发布','公開済み','Published')}</span>`:''}</li>
   ${p.page?`<li><a href="${esc(p.page)}">${L('打开“','「','Under Assistants, open “')}${esc(text(p.pluginTitle)||p.plugin)}${L('”的页面','」のページを開く','”')}</a>${L('，放入或导入数据。','：データを入れる・取り込む。',' to load or import its data.')}</li>`:''}
   <li>${L('模型在云端时，到“插件”页决定是否允许把这个扩展的数据发给云端模型；不允许的话，助手用不了它的工具。','モデルがクラウドの場合は、「プラグイン」でこの拡張のデータをクラウドのモデルに送ってよいかを決めます。許可しないと、アシスタントはそのツールを使えません。','With a cloud model, decide on the plugins page whether this add-on\'s data may be sent to it; without that the assistant cannot use its tools.')}</li>
  </ol>
  ${p.tasks.length?`<h3>${L('建议的定时任务','おすすめの定期タスク','Suggested scheduled tasks')}</h3>
  ${p.tasks.map((task,i)=>`<form class="row" data-action="task" data-pack="${esc(p.id)}" data-index="${i}"><span>${esc(text(task.name))} · ${esc(task.time)}${task.days?L('（指定的星期）','（指定の曜日）',' (on set weekdays)'):''}</span><button class="secondary" ${applied.published?'':'disabled'}>${L('创建','作成','Create')}</button></form>`).join('')}
  ${applied.published?'':`<p class="field-help">${L('助手发布后才能创建定时任务。','アシスタントを公開すると定期タスクを作成できます。','Scheduled tasks can be created once the assistant is published.')}</p>`}`:''}`;
}
function render(){
  document.documentElement.lang=lang;
  const header=`<header><strong>${L('行业包','業種パック','Industry packs')}</strong><nav><a href="/">${L('工作台','管理画面','Workbench')}</a><a href="/plugins">${L('插件','プラグイン','Plugins')}</a><select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>`;
  if(!data){root.innerHTML=header;return;}
  root.innerHTML=`${header}<main class="content"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <h1>${pageName('industry',lang)}</h1>
  <p class="intro muted">${L('选一个最接近的行业，知筑会启用需要的插件、建好常用的表、创建一个会用这些工具的助手，并开启每日简报。之后都可以照常修改；再应用一次不会重复创建。','いちばん近い業種を選ぶと、必要なプラグインの有効化、よく使う表の作成、ツールを使えるアシスタントの作成、日次サマリーの有効化を行います。あとから自由に変更でき、もう一度適用しても重複しません。','Pick the closest industry: 知筑 switches on the plugins it needs, creates the usual tables, sets up an assistant that can use them and turns on the daily brief. Everything stays editable; applying again creates nothing twice.')}</p>
  ${result?`<section class="panel"><h2>${L('刚才做了这些','実行した内容','What was done')}</h2><ul class="steps-list">${result.steps.map(s=>`<li>${esc(KIND(s))} · <span class="badge ${s.state==='done'?'ok':''}">${STATE[s.state]}</span>${s.note?` <span class="muted">${esc(tm(s.note))}</span>`:''}</li>`).join('')}</ul></section>`:''}
  ${data.packs.map(packCard).join('')}</main>`;
}
async function load(){data=await api(base());render();}
root.addEventListener('change',async e=>{
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);result=null;await load();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target,form=new FormData(f);
  if(busy)return;busy=true;notice.textContent='';
  const button=f.querySelector('button');if(button)button.disabled=true;
  try{
    if(f.dataset.action==='apply'){result=await api(base()+'/apply','POST',{pack:f.dataset.pack,lang:form.get('lang')});await load();notice.textContent=L('已应用','適用しました','Applied');window.scrollTo({top:0});}
    if(f.dataset.action==='task'){
      const p=data.packs.find(x=>x.id===f.dataset.pack),task=p.tasks[Number(f.dataset.index)],applied=data.applied.find(a=>a.pack===p.id);
      await api('/workspaces/'+tenant+'/tasks','POST',{assistant:applied.assistant,name:text(task.name),question:text(task.question),kind:'daily',schedule:{time:task.time,days:task.days||[1,2,3,4,5,6,7],timeZone:zone},notify:{me:true,groups:[]}});
      notice.textContent=L('已创建，可以在“定时任务”里修改','作成しました。「定期タスク」で変更できます','Created; change it under Scheduled tasks');
    }
  }catch(error){notice.textContent=error.message;}
  finally{busy=false;if(button)button.disabled=false;}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role==='owner');
  if(!spaces.length)throw Error(L('需要企业管理员权限','企業管理者の権限が必要です','Company administrator access is needed'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){render();notice.textContent=error.message;}
