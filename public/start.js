// Start in three steps: connect a model (a common service and its key), choose the kind of company (the plugins,
// tables and assistant it needs, and in one place whether their data may go to a cloud model), then try it with
// sample data or one sentence. Every step can be skipped and changed later; the full settings stay on their pages.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {confirmBox} from './ui/dialog.js';
import {signInFirst} from './ui/sign-in-first.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,busy=false;
let open=0,choice='',localModels=null,modelResult=null,quota=null,pack='',allowCloud=true,applied=null,sampleResult=null,draft=null,draftText='',created=null;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#start'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=v=>typeof v==='string'?v:v?.[lang]||v?.['zh-CN']||'';
const tm=v=>translateMessage(v,lang);
const base=()=>'/workspaces/'+tenant;
const skipped=()=>{try{return JSON.parse(localStorage.getItem('zz_start_skipped:'+tenant)||'{}');}catch{return {};}};
const skip=(step)=>{try{localStorage.setItem('zz_start_skipped:'+tenant,JSON.stringify({...skipped(),[step]:true}));}catch{}};
const say=m=>{notice.textContent=m||'';if(m)setTimeout(()=>{if(notice.textContent===m)notice.textContent='';},6000);};
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(r.status===401){signInFirst();throw Error('');}
  if(!r.ok)throw Error(tm(v.error)||L('处理失败','処理に失敗しました','Request failed'));
  return v;
}
const PRESET_LABEL={deepseek:L('DeepSeek（云端）','DeepSeek（クラウド）','DeepSeek (cloud)'),ollama:L('本机 Ollama','この PC の Ollama','Ollama on this computer'),openai:L('OpenAI（云端）','OpenAI（クラウド）','OpenAI (cloud)')};
const PLUGIN_TITLE=p=>text(p.title)||p.name;

// ---- which steps are done ----
const done=()=>{
  const s=skipped();
  return [
    !!data?.model.configured&&(data.model.mode!=='cloud'||data.model.hasKey)&&data.model.checked!=='failed',
    !!(data?.industry.applied.length)||!!s.industry,
    !!data?.sample.present||!!s.sample||!!created,
  ];
};
function stepShell(i,title,summary,body){
  const d=done()[i],current=open===i;
  return `<section class="step-card ${current?'open':''} ${d?'done':''}" id="step-${i+1}" aria-labelledby="step-${i+1}-title">
    <div class="step-head">
      <span class="step-mark" aria-hidden="true">${d&&!current?'✓':i+1}</span>
      <div class="step-title"><h2 id="step-${i+1}-title">${title}</h2>${!current&&summary?`<p class="muted">${summary}</p>`:''}</div>
      ${!current?`<button class="ghost" data-do="open" data-i="${i}">${d?L('修改','変更','Change'):L('打开','開く','Open')}</button>`:''}
    </div>
    ${current?`<div class="step-body">${body}</div>`:''}
  </section>`;
}

// ---- step 1: the model ----
function modelSummary(){
  const m=data.model;
  if(!m.configured)return L('还没有连接模型','モデルは未接続です','No model connected yet');
  return esc((m.preset?PRESET_LABEL[m.preset]:m.baseUrl)+' · '+m.model)+(m.checked==='passed'?' · '+L('已通过测试','テスト合格','tested'):m.checked==='failed'?' · '+L('测试没通过，点“修改”处理','テスト不合格。「変更」から直してください','test failed; open it to fix'):'');
}
// Right after the model is connected, when its provider can be asked for the balance: when to be told that it is
// running out. Skipping keeps the default (a notice once 80% of the balance is used).
function balanceLineStep(){
  const at=quota.balanceLine,s=quota.settings,money=n=>new Intl.NumberFormat(lang,{maximumFractionDigits:2}).format(n)+' '+esc(at.currency);
  const share=s.balanceWarnPercent||80,fallback=Math.round(at.total*(100-share))/100;
  return `<p class="note good">${L('连上了，模型可以用。','接続できました。モデルを使えます。','Connected; the model is ready.')}</p>
  <form data-do="save-line"><h3>${L('余额快用完时提醒','残高が少なくなったら通知','A notice before the balance runs out')}</h3>
    <p>${L('服务商账户里现在有 ','提供元アカウントの残高は現在 ','The provider account now holds ')}<b>${money(at.total)}</b>${L('。余额用完模型就不能回答了，知筑会提前通知管理员。','です。残高がなくなるとモデルは答えられなくなるため、知筑が事前に管理者へ通知します。','. When it runs out the model stops answering, so 知筑 tells the administrators beforehand.')}</p>
    <label>${L('余额低于多少时提醒','残高がいくらを下回ったら通知するか','Notice when the balance is below')}（${esc(at.currency)}）<input name="balanceWarn" type="number" min="0" step="any" inputmode="decimal" value="${s.balanceWarn??''}" placeholder="${fallback}"></label>
    <div class="actions"><button class="primary">${L('保存提醒线','通知ラインを保存','Save the line')}</button><button type="button" class="ghost" data-do="skip-line">${L('跳过，用默认','スキップして既定を使う','Skip and use the default')}</button></div>
    <p class="muted small">${L('默认：余额用掉 ','既定：残高の ','Default: a notice once ')}${share}${L('% 时提醒，也就是剩 ','% を使ったら通知します（残り ','% of the balance is used, that is at ')}${money(fallback)}${L(' 的时候；充值后从新的余额重新算。以后可以在“到期与更新”里改。','）。チャージ後は新しい残高から計算し直します。あとで「期限と更新」で変更できます。',' left; after a top-up it is counted again from the new balance. It can be changed later under Expiry and updates.')}</p>
  </form>`;
}
function modelStep(){
  if(quota)return balanceLineStep();
  const m=data.model,current=choice||m.preset||'deepseek',preset=data.presets.find(p=>p.id===current);
  const card=p=>`<label class="choice ${current===p.id?'on':''}"><input type="radio" name="preset" value="${esc(p.id)}" ${current===p.id?'checked':''}><b>${esc(PRESET_LABEL[p.id]||p.label)}${p.recommended?` <span class="tag">${L('推荐','おすすめ','Recommended')}</span>`:''}</b><span class="muted">${esc(text(p.note))}</span></label>`;
  const keyKept=m.hasKey&&m.preset===current;
  let fields='';
  if(preset?.needsKey)fields+=`<label>${L('API 密钥','API キー','API key')}<input name="apiKey" type="password" autocomplete="off" maxlength="1000" placeholder="${keyKept?L('已保存；留空就沿用','保存済み。空欄なら今のキーを使います','Saved; leave empty to keep it'):'sk-…'}"></label>`;
  if(preset?.local){
    fields+=`<div class="row"><button type="button" data-do="find-models">${L('查找这台电脑上的模型','この PC のモデルを探す','Find models on this computer')}</button></div>`;
    if(localModels?.error)fields+=`<p class="note bad">${esc(localModels.error)}</p>`;
    else if(localModels)fields+=localModels.length?`<div class="chips">${localModels.map(n=>`<button type="button" class="chip" data-do="pick-model" data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div>`:`<p class="note">${L('Ollama 在运行，但还没有下载模型。在命令行运行：ollama pull qwen3:8b','Ollama は動いていますが、モデルがありません。コマンドで ollama pull qwen3:8b を実行してください','Ollama is running but has no models. Run: ollama pull qwen3:8b')}</p>`;
  }
  if(preset?.local||preset?.needsModel)fields+=`<label>${L('模型名称','モデル名','Model name')}<input name="model" maxlength="200" value="${esc(m.preset===current?m.model:'')}" placeholder="${preset.local?'qwen3:8b':'gpt-…'}"></label>`;
  const result=modelResult?(modelResult.ok
    ?`<p class="note good">${L('连上了，模型可以用。','接続できました。モデルを使えます。','Connected; the model is ready.')}</p>`
    :`<p class="note bad">${esc(tm(modelResult.message)||(modelResult.models?.length?L('连上了，但服务里没有这个模型名。可用的有：','接続できましたが、このモデル名がありません。使えるもの：','Connected, but this model name is not offered. Available: ')+modelResult.models.slice(0,8).join('、'):L('没有连上。','接続できませんでした。','Could not connect.')))}</p><p class="muted small">${L('设置已经保存。可以改好再试，或到','設定は保存済みです。直してもう一度試すか、','The settings are saved. Fix and try again, or open ')}<a href="/?page=model">${L('模型连接页','モデル接続ページ','the model page')}</a>${L('看全部设置。','ですべての設定を確認できます。',' for all settings.')}</p>`):'';
  return `<form data-do="save-model"><div class="choices">${data.presets.map(card).join('')}</div>${fields}${result}
    <div class="actions"><button class="primary">${L('保存并测试','保存してテスト','Save and test')}</button><button type="button" class="ghost" data-do="next" data-i="0">${m.configured?L('下一步','次へ','Next'):L('以后再说','あとで設定','Later')}</button><a class="muted small" href="/?page=model">${L('全部设置（地址、上下文、嵌入模型）','すべての設定（アドレス・コンテキスト・埋め込み）','All settings (address, context, embeddings)')}</a></div></form>`;
}

// ---- step 2: the kind of company ----
function industrySummary(){
  const a=data.industry.applied;
  return a.length?esc(a.map(x=>text(data.industry.packs.find(p=>p.id===x.pack)?.title)).join(L('、','・',', '))):L('还没有选','未選択','Not chosen yet');
}
function cloudPlugins(names){
  return data.plugins.filter(p=>names.includes(p.name)&&p.hasTools&&!p.allowCloud);
}
function industryStep(){
  const packs=data.industry.packs,current=pack||data.industry.applied[0]?.pack||'';
  const chosen=packs.find(p=>p.id===current);
  const card=p=>`<label class="choice ${current===p.id?'on':''}"><input type="radio" name="pack" value="${esc(p.id)}" ${current===p.id?'checked':''}><b>${esc(text(p.title))}${p.source==='plugin'?` <span class="tag">${L('来自扩展','拡張から','From an add-on')}</span>`:''}${data.industry.applied.some(a=>a.pack===p.id)?` <span class="tag good">${L('已应用','適用済み','Applied')}</span>`:''}</b><span class="muted">${esc(text(p.description))}</span></label>`;
  const cloud=data.model.mode==='cloud'&&chosen?cloudPlugins(chosen.plugins.concat(data.plugins.filter(p=>p.enabled).map(p=>p.name))):[];
  const cloudNote=data.model.mode==='cloud'&&chosen?`<label class="check consent"><input type="checkbox" name="allowCloud" ${allowCloud?'checked':''}><span><b>${L('允许助手把这些数据发给云端模型','これらのデータをクラウドのモデルに送ることを許可','Let the assistant send this data to the cloud model')}</b><br><span class="muted small">${L('用云端模型（','クラウドのモデル（','With a cloud model (')+esc(PRESET_LABEL[data.model.preset]||data.model.baseUrl)+L('）回答库存、订单、表格的问题时需要。不允许的话，这些数据只留在公司里，助手就答不了这类问题。涉及：','）で在庫・注文・表の質問に答えるときに必要です。許可しない場合、これらのデータは社内に留まり、こうした質問には答えられません。対象：',') to answer questions about stock, orders and tables. Without it the data stays in the company and the assistant cannot answer them. Covers: ')}${esc((cloud.length?cloud:chosen.plugins.map(n=>({name:n,title:''}))).map(p=>PLUGIN_TITLE(p)).join(L('、','・',', ')))}${L('。以后可在“插件”页逐个改。','。あとで「プラグイン」ページで個別に変更できます。','. You can change each one later on the Plugins page.')}</span></span></label>`:'';
  const result=applied?`<ul class="result">${applied.steps.map(s=>`<li class="${s.state}">${s.state==='done'?'✓':s.state==='skipped'?'–':'!'} ${esc(stepLabel(s))}${s.note?`<br><span class="muted small">${esc(tm(s.note))}</span>`:''}</li>`).join('')}</ul>`:'';
  return `<form data-do="apply-pack"><p class="muted">${L('选最接近的一种：会打开要用的插件、建好常用的数据表和一个助手。以后还能再加别的。','最も近いものを選びます。必要なプラグインを有効にし、よく使うデータ表とアシスタントを作ります。あとから追加もできます。','Pick the closest one: it switches on the plugins you need and creates the usual tables and an assistant. You can add more later.')}</p>
    <div class="choices">${packs.map(card).join('')}</div>${cloudNote}${result}
    <div class="actions"><button class="primary" ${chosen?'':'disabled'}>${chosen&&data.industry.applied.some(a=>a.pack===chosen.id)?L('再应用一次','もう一度適用','Apply again'):L('应用','適用','Apply')}</button><button type="button" class="ghost" data-do="next" data-i="1">${data.industry.applied.length?L('下一步','次へ','Next'):L('跳过','スキップ','Skip')}</button><a class="muted small" href="/industry">${L('行业包详情','業種パックの詳細','Industry pack details')}</a></div></form>`;
}
const PLUGIN_NAME=n=>text(data.plugins.find(p=>p.name===n)?.title)||n;
function stepLabel(s){
  const l=s.label||{};
  return ({plugin:L('启用插件 ','プラグインを有効化 ','Enable plugin ')+PLUGIN_NAME(l.name),categories:L('设置记账分类','記帳の分類を設定','Set bookkeeping categories'),table:L('新建数据表 ','データ表を作成 ','Create table ')+(l.name||''),assistant:L('创建助手 ','アシスタントを作成 ','Create assistant ')+(l.name||''),brief:L('开启每日简报','日次サマリーを有効化','Turn on the daily brief'),cloud:L('允许发给云端模型：','クラウドへの送信を許可：','Allowed for the cloud model: ')+(l.name||''),doc:L('加入资料 ','資料を追加 ','Add document ')+(l.name||''),tests:L('加入资料验收题 ','資料の確認問題を追加 ','Add document acceptance questions: ')+(l.count||''),agentTests:L('加入查数据验收题 ','データ照会の確認問題を追加 ','Add tool-use acceptance questions: ')+(l.count||''),glossary:L('加入公司术语 ','社内用語を追加 ','Add glossary terms: ')+(l.count||'')})[l.kind]||'';
}

// ---- step 3: try it ----
const SAMPLE_LINK={table:'/plugins/tables/index.html',flow:'/flows',erp:'/plugins/erp/index.html'};
const KIND={table:L('数据表','データ表','Table'),flow:L('流程','フロー','Flow'),erp:'ERP','erp-site':'ERP','erp-connection':'ERP','erp-barcode':L('条码','バーコード','Barcode')};
function tryStep(){
  const present=data.sample.present;
  const items=present?data.sample.items.filter(i=>['table','flow','erp-connection'].includes(i.kind)):[];
  const sample=present
    ?`<div class="box"><h3>${L('示例数据已经放好','サンプルデータを入れました','The sample data is in')}</h3><ul class="links">${items.map(i=>`<li><span class="kind">${esc(KIND[i.kind]||i.kind)}</span><a href="${SAMPLE_LINK[i.kind==='erp-connection'?'erp':i.kind]}">${esc(i.label)}</a></li>`).join('')}</ul>
      <p class="muted small">${L('可以随便改、随便删。试完点“清除示例数据”，会把这些一起删掉，不影响你自己建的内容。','自由に変更・削除できます。「サンプルを削除」でこれらをまとめて消します。自分で作ったものには影響しません。','Change or delete anything. “Clear the sample data” removes all of these at once and leaves your own work alone.')}</p>
      <div class="actions"><button data-do="clear-sample">${L('清除示例数据','サンプルを削除','Clear the sample data')}</button></div></div>`
    :`<div class="box"><h3>${L('先用示例数据看看','まずサンプルデータで試す','Try it with sample data first')}</h3><p class="muted">${L('放入几张虚构的表（客户、产品、订单、设备保养），带关联、公式、看板、日历和到期提醒；再加三个流程（新订单审批、发货提醒开票、登记报修）','架空の表（顧客・製品・受注・設備保守）を入れます。リンク・数式・ボード・カレンダー・期限通知付きで、フローも 3 つ（受注の承認、出荷後の請求通知、修理の登録）','Adds a few invented tables (customers, products, orders, equipment care) with links, formulas, board and calendar views and due-date reminders, plus three flows (approve new orders, invoice after shipping, log a repair)')}${data.plugins.some(p=>p.name==='erp'&&p.enabled)?L('，以及一个演示 ERP','、デモ ERP も',', and a demo ERP'):''}${L('。一键就能清除。','。ワンクリックで削除できます。','. One click removes it all.')}</p>
      <div class="actions"><button class="primary" data-do="put-sample">${L('放入示例数据','サンプルを入れる','Add sample data')}</button></div></div>`;
  const draftBox=`<div class="box"><h3>${L('或者用一句话说你要什么','または一文で伝える','Or say what you need in one sentence')}</h3>
    <form data-do="draft"><textarea name="text" rows="2" maxlength="600" placeholder="${L('例如：建一张订单表，有客户、金额、交期，交期前 3 天提醒我；新订单要我审批','例：受注表を作って、顧客・金額・納期を入れ、納期の 3 日前に通知。新しい受注は私が承認','e.g. An orders table with customer, amount and due date; remind me 3 days before the due date; I approve new orders')}">${esc(draftText)}</textarea>
    <div class="actions"><button class="primary" ${data.model.configured?'':'disabled'}>${L('起草','下書きを作る','Draft it')}</button>${data.model.configured?`<span class="muted small">${L('AI 只起草，你确认后才会创建。','AI は下書きだけ作ります。確認してから作成します。','The AI only drafts; nothing is created until you confirm.')}</span>`:`<span class="muted small">${L('先在第 1 步连接模型。','先に手順 1 でモデルを接続してください。','Connect a model in step 1 first.')}</span>`}</div></form>
    ${draft?draftPreview():''}${created?`<p class="note good">${L('已创建：','作成しました：','Created: ')}${created.map(c=>`<a href="${SAMPLE_LINK[c.kind]}">${esc(c.label)}</a>`).join(L('、','・',', '))}</p>`:''}</div>`;
  return sample+draftBox+`<div class="actions finish"><a class="button primary" href="/ask">${L('去提问','質問する','Ask a question')}</a><a class="button" href="/status">${L('查看配置状态','設定の状態を見る','See the setup status')}</a><a class="button ghost" href="/">${L('回工作台','管理画面へ','Back to the workbench')}</a></div>`;
}
const TYPE={text:L('文字','テキスト','Text'),number:L('数字','数値','Number'),date:L('日期','日付','Date'),select:L('单选','単一選択','Single choice'),multi:L('多选','複数選択','Multiple choice'),checkbox:L('勾选','チェック','Checkbox'),link:L('关联','リンク','Link'),file:L('附件','添付','Files'),formula:L('公式','数式','Formula')};
function triggerText(tr){
  if(tr.type==='record')return L('“','「','“')+esc(tr.table)+L('”有','」に',' ')+tr.on.map(o=>o==='create'?L('新记录','レコード追加','new record'):L('记录修改','レコード変更','changed record')).join(L('或','または',' or '))+L('时','とき',' →');
  if(tr.type==='schedule')return L('每周','毎週','Weekly')+' '+tr.days.join(',')+' '+esc(tr.time);
  return L('手动运行','手動で実行','Run by hand');
}
function stepText(s){
  if(s.type==='condition')return L('条件：','条件：','If: ')+s.conditions.map(c=>esc(c.field)+' '+esc(c.op)+' '+esc(c.value)).join(L('，且 ','、かつ ',' and '));
  if(s.type==='approval')return L('请人审批：','承認を依頼：','Approval: ')+esc(s.title);
  if(s.type==='notify')return L('发通知：','通知：','Notify: ')+esc(s.title);
  return L('修改记录：','レコードを変更：','Update: ')+Object.entries(s.values).map(([k,v])=>esc(k)+' = '+esc(v)).join(L('，','、',', '));
}
function draftPreview(){
  return `<div class="draft"><h4>${L('草稿','下書き','Draft')}</h4>${draft.summary?`<p>${esc(draft.summary)}</p>`:''}
    ${draft.tables.map(t=>`<div class="draft-item"><b>${L('数据表','データ表','Table')} · ${esc(t.name)}</b><p class="muted small">${t.fields.map(f=>esc(f.name)+'（'+TYPE[f.type]+(f.type==='link'?' → '+esc(f.table):f.type==='formula'?'：'+esc(f.expr):'')+'）').join(L('、','・',', '))}</p>${t.views.length?`<p class="muted small">${L('视图：','ビュー：','Views: ')}${t.views.map(v=>esc(v.name)).join(L('、','・',', '))}</p>`:''}${t.reminders.length?`<p class="muted small">${L('提醒：','通知：','Reminders: ')}${t.reminders.map(r=>esc(r.field)+' '+L('前 ','の ','')+r.days+L(' 天',' 日前',' days before')).join(L('、','・',', '))}</p>`:''}</div>`).join('')}
    ${draft.flows.map(f=>`<div class="draft-item"><b>${L('流程','フロー','Flow')} · ${esc(f.name)}</b><p class="muted small">${triggerText(f.trigger)}</p><ol class="small">${f.steps.map(s=>`<li>${stepText(s)}</li>`).join('')}</ol></div>`).join('')}
    ${draft.skipped?.length?`<p class="muted small">${L('有 ','','')}${draft.skipped.length}${L(' 处模型写得不合规，已经去掉或改成普通文字。',' か所はそのまま使えないため、削除するか通常のテキストにしました。',' parts could not be used as written and were dropped or turned into plain text.')}</p>`:''}
    <div class="actions"><button class="primary" data-do="apply-draft">${L('创建','作成する','Create')}</button><button data-do="drop-draft">${L('放弃','破棄','Discard')}</button></div></div>`;
}

function render(){
  document.documentElement.lang=lang;document.title=L('三步开始','3ステップで開始','Start in 3 steps')+' · 知筑';
  if(!data){root.innerHTML='';return;}
  const d=done(),count=d.filter(Boolean).length;
  root.innerHTML=`<main class="content start">${spaces.length>1?`<label class="tenant">${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
    <div class="intro"><h1>${count===3?L('都准备好了','準備ができました','You are all set'):L('三步开始用知筑','3ステップで知筑を始める','Start using 知筑 in three steps')}</h1>
    <p class="muted">${L('每一步都可以跳过，以后随时回来改。详细设置仍在各自的页面里。','どの手順もスキップでき、あとから変更できます。詳しい設定は各ページにあります。','Every step can be skipped and changed later. The detailed settings stay on their own pages.')}</p>
    <div class="progress" aria-label="${L('进度','進捗','Progress')}">${[L('连接模型','モデル接続','Model'),L('选行业','業種を選ぶ','Industry'),L('试一试','試してみる','Try it')].map((x,i)=>`<span class="${d[i]?'done':''} ${open===i?'now':''}">${x}</span>`).join('')}</div></div>
    ${stepShell(0,L('连接模型','モデルを接続','Connect a model'),modelSummary(),modelStep())}
    ${stepShell(1,L('选择你的行业','業種を選ぶ','Choose your industry'),industrySummary(),industryStep())}
    ${stepShell(2,L('试一试','試してみる','Try it'),data.sample.present?L('示例数据已放入','サンプルデータあり','Sample data is in'):'',tryStep())}
  </main>`;
}
async function load(){
  data=await api(base()+'/start');
  render();
}
async function work(job,ok){if(busy)return;busy=true;root.querySelectorAll('button').forEach(b=>b.disabled=true);try{await job();if(ok)say(ok);}catch(e){say(e.message);}finally{busy=false;render();}}
root.addEventListener('change',e=>{
  const el=e.target;
  if(el.name==='preset'){choice=el.value;modelResult=null;localModels=null;quota=null;render();}
  if(el.name==='pack'){pack=el.value;applied=null;render();}
  if(el.name==='allowCloud')allowCloud=el.checked;
  if(el.id==='tenant'){tenant=el.value;localStorage.setItem('zz_workspace',tenant);work(load);}
});
root.addEventListener('input',e=>{if(e.target.name==='text'&&e.target.closest('form[data-do="draft"]'))draftText=e.target.value;});
root.addEventListener('click',async e=>{
  const b=e.target.closest('[data-do]');if(!b||b.tagName==='FORM')return;
  const act=b.dataset.do;
  if(act==='skip-line'){quota=null;open=1;render();return;}
  if(act==='open'){open=Number(b.dataset.i);quota=null;render();document.querySelector('#step-'+(open+1))?.scrollIntoView({block:'start',behavior:'smooth'});return;}
  if(act==='next'){const i=Number(b.dataset.i);if(i===1&&!data.industry.applied.length)skip('industry');open=Math.min(2,i+1);render();return;}
  if(act==='pick-model'){const input=root.querySelector('input[name="model"]');if(input)input.value=b.dataset.name;return;}
  if(act==='find-models')return work(async()=>{try{localModels=(await api(base()+'/setup/local-models','POST',{})).models.filter(n=>!/embed/i.test(n));}catch(error){localModels={error:error.message};}});
  if(act==='put-sample')return work(async()=>{sampleResult=await api(base()+'/start/sample','POST',{lang});await load();},L('示例数据已放入','サンプルデータを入れました','Sample data added'));
  if(act==='clear-sample'){if(!await confirmBox(L('清除全部示例数据？你自己建的不受影响。','サンプルデータをすべて削除しますか？自分で作ったものは残ります。','Clear all sample data? Your own work is not affected.')))return;return work(async()=>{const r=await api(base()+'/start/sample','DELETE');skip('sample');await load();if(r.kept.length)say(L('这些已被使用，保留了：','使用中のため残しました：','Kept because they are in use: ')+r.kept.join('、'));},L('示例数据已清除','サンプルデータを削除しました','Sample data cleared'));}
  if(act==='apply-draft')return work(async()=>{created=(await api(base()+'/start/draft/apply','POST',{draft,lang})).created;draft=null;draftText='';await load();},L('已创建','作成しました','Created'));
  if(act==='drop-draft'){draft=null;render();}
});
root.addEventListener('submit',e=>{
  e.preventDefault();
  const f=e.target,b=Object.fromEntries(new FormData(f)),act=f.dataset.do;
  if(act==='save-model')return work(async()=>{
    notice.textContent=(L('正在保存并测试，本机模型第一次加载可能要几十秒…','保存してテストしています。ローカルモデルは初回の読み込みに数十秒かかることがあります…','Saving and testing; a local model can take tens of seconds to load the first time…'));
    try{modelResult=await api(base()+'/start/model','POST',{preset:choice||data.model.preset||'deepseek',apiKey:b.apiKey||'',model:b.model||''});}finally{notice.textContent='';}
    await load();
    if(!modelResult.ok)return;
    // A provider that can be asked for the balance: stay on this step for the notice line. Any other: go on.
    let seen=null;
    try{seen=await api(base()+'/renewals/check','POST',{});}catch{}
    if(seen?.balance?.state==='ok'&&seen.balance.available&&seen.balanceLine?.currency&&seen.balanceLine.total>0)quota=seen;else open=1;
  });
  if(act==='save-line')return work(async()=>{
    const w=String(b.balanceWarn||'').trim();
    if(w!=='')await api(base()+'/renewals/settings','PUT',{revision:quota.settings.revision,budgetWarnPercent:quota.settings.budgetWarnPercent,balanceWarn:Number(w),balanceCurrency:quota.balanceLine.currency,balanceWarnPercent:quota.settings.balanceWarnPercent});
    quota=null;open=1;
  },L('已保存','保存しました','Saved'));
  if(act==='apply-pack')return work(async()=>{
    const chosen=data.industry.packs.find(p=>p.id===(pack||data.industry.applied[0]?.pack));
    applied=await api(base()+'/industry/apply','POST',{pack:chosen.id,lang});
    // Whether data may go to the cloud is asked here once, for the plugins the pack switched on.
    if(data.model.mode==='cloud'&&allowCloud){
      await load();
      const names=cloudPlugins(chosen.plugins.concat(data.plugins.filter(p=>p.enabled).map(p=>p.name))).map(p=>p.name);
      if(names.length){await api(base()+'/start/cloud','POST',{plugins:names,allow:true});applied.steps.push({label:{kind:'cloud',name:names.map(PLUGIN_NAME).join(L('、','・',', '))},state:'done',note:''});}
    }
    await load();
  });
  if(act==='draft')return work(async()=>{draftText=b.text||'';created=null;draft=(await api(base()+'/start/draft','POST',{text:draftText,lang})).draft;});
});
(async()=>{
  try{
    const me=await api('/me');
    spaces=me.workspaces.filter(w=>w.role==='owner');
    if(!spaces.length){root.innerHTML=`<main class="content"><p>${L('只有企业管理员可以做初始设置。','初期設定は企業の管理者だけが行えます。','Only the company administrator can do the initial setup.')}</p></main>`;return;}
    const saved=localStorage.getItem('zz_workspace');tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    await load();
    const d=done();
    open=location.hash==='#sample'||location.hash==='#try'?2:location.hash==='#industry'?1:location.hash==='#model'?0:Math.max(0,d.findIndex(x=>!x));
    if(d.every(Boolean)&&!location.hash)open=2;
    render();
  }catch(e){if(e.message)root.innerHTML=`<main class="content"><p>${esc(e.message)}</p></main>`;}
})();
// A link to another step on this same page (e.g. from a note) changes only the hash: open that step too.
window.addEventListener('hashchange',()=>{const i={'#model':0,'#industry':1,'#sample':2,'#try':2}[location.hash];if(i!==undefined&&data){open=i;render();}});
