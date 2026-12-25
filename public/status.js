// Setup status: everything that has to be right for 知筑 to work, on one page. Problems come first, each with
// the place to fix it (and a one-click fix where there is one); below, one tile per area.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {confirmBox} from './ui/dialog.js';
import {signInFirst} from './ui/sign-in-first.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,busy=false;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#status'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=v=>typeof v==='string'?v:v?.[lang]||v?.['zh-CN']||'';
const tm=v=>translateMessage(v,lang);
const list=a=>a.join(L('、','・',', '));
const say=m=>{notice.textContent=m||'';if(m)setTimeout(()=>{if(notice.textContent===m)notice.textContent='';},6000);};
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(r.status===401){signInFirst();throw Error('');}
  if(!r.ok)throw Error(tm(v.error)||L('处理失败','処理に失敗しました','Request failed'));
  return v;
}
// What each problem means and what to do, in words; the server only names it.
const ISSUE={
  model_missing:()=>[L('还没有连接模型','モデルが未接続です','No model connected'),L('不连接模型，助手只能检索原文，不能回答。','モデルがないと、アシスタントは原文検索しかできません。','Without a model the assistant can only search, not answer.'),L('三步开始','3ステップで開始','Start in 3 steps')],
  model_no_key:()=>[L('云端模型没有填密钥','クラウドモデルのキーがありません','The cloud model has no key'),L('填上服务商给的 API 密钥后才能用。','サービス提供元の API キーを入れると使えます。','Enter the API key from the provider.'),L('填密钥','キーを入力','Enter key')],
  model_failed:p=>p.reason==='model_missing'
    ?[L('模型服务里没有“','モデルサービスに「','The model service has no “')+esc(p.model)+L('”这个模型','」というモデルがありません','” model'),L('提问会直接出错。到第 1 步点“查找这台电脑上的模型”选一个，或换成云端模型。','質問するとエラーになります。手順 1 の「このパソコンのモデルを探す」で選ぶか、クラウドのモデルに切り替えてください。','Questions will fail. In step 1, use “Find models on this computer” to pick one, or switch to a cloud model.'),L('去改模型','モデルを変更','Change the model')]
    :p.reason==='no_tools'
    ?[L('这个模型不支持工具调用','このモデルはツール呼び出しに対応していません','This model cannot call tools'),L('助手查库存、查表都要用工具。本机请换成支持工具的模型（例如 qwen3），云端请换模型或接口。','在庫や表の確認にはツールが必要です。ローカルならツール対応のモデル（例：qwen3）、クラウドならモデルか API を変更してください。','The assistant needs tools to read stock and tables. Locally pick a model with tool calling (e.g. qwen3); in the cloud change the model or API.'),L('去改模型','モデルを変更','Change the model')]
    :[L('模型最近一次测试没通过','モデルの直近のテストが不合格です','The last model test failed'),L('检查密钥、余额和模型名称，再测一次。','キー・残高・モデル名を確認して再テストしてください。','Check the key, balance and model name, then test again.'),L('去模型设置','モデル設定へ','Model settings')],
  model_unchecked:()=>[L('模型还没测试过','モデルが未テストです','The model has not been tested'),L('在第 1 步点“保存并测试”，确认能正常回答。','手順 1 の「保存してテスト」で、正しく回答できるか確認します。','Use “Save and test” in step 1 to make sure it answers.'),L('去测试','テストへ','Test it')],
  cloud_blocked:p=>[L('有插件的数据不能发给云端模型','クラウドに送れないプラグインがあります','Some plugins may not send data to the cloud model'),L('助手用云端模型时查不了：','クラウドモデル使用時に参照できないもの：','With the cloud model the assistant cannot use: ')+esc(list(p.plugins.map(x=>text(x.title)||x.name))),L('全部允许','すべて許可','Allow all')],
  no_assistant:()=>[L('还没有助手','アシスタントがありません','No assistant yet'),L('选一个行业，或在“助手”页新建。','業種を選ぶか、「アシスタント」で新しく作成します。','Choose an industry or create one under Assistants.'),L('去建','作成へ','Create one')],
  no_published:()=>[L('助手还没发布','アシスタントが未公開です','No assistant is published'),L('发布后员工才能在员工入口提问。','公開すると従業員が質問できます。','Employees can ask once it is published.'),L('去发布','公開へ','Publish')],
  plugin_unmet:p=>[L('插件缺少数据来源：','データ元が足りないプラグイン：','Plugin missing a data source: ')+esc(text(p.title)),L('先打开它需要的插件。','必要なプラグインを有効にしてください。','Switch on the plugin it needs.'),L('去插件','プラグインへ','Plugins')],
  plugin_error:p=>[L('插件连接出错：','プラグインの接続エラー：','Plugin connection error: ')+esc(text(p.title)),L('检查插件设置，再点“测试连接”。','設定を確認して「接続テスト」を押してください。','Check its settings and test the connection.'),L('去插件','プラグインへ','Plugins')],
  erp_error:p=>[L('ERP 连接出错：','ERP 接続エラー：','ERP connection error: ')+esc(p.name),esc(tm(p.error)),L('去 ERP','ERP へ','Open ERP')],
  erp_none:()=>[L('ERP 还没有连接','ERP が未接続です','No ERP connected'),L('用向导一步步连上（数据库、接口或文件交换都可以）。','ウィザードで順に接続できます（DB・API・ファイル連携）。','The wizard walks you through it (database, API or file exchange).'),L('连接 ERP','ERP を接続','Connect ERP')],
  erp_failed:p=>[L('有 ','','')+p.count+L(' 笔扫码没送进 ERP',' 件のスキャンが ERP に送れていません',' scans did not reach the ERP'),L('打开 ERP 页查看原因并重试。','ERP ページで原因を確認し再送してください。','Open the ERP page to see why and retry.'),L('去 ERP','ERP へ','Open ERP')],
  accept_no_tests:p=>[L('“','「','“')+esc(p.name)+L('”还没有验收题','」にテスト問題がありません','” has no acceptance questions'),L('加几道员工常问的问题和应答出的关键词，用你们自己的模型跑一遍，才知道它答得对不对。放入示例数据会自动加两道。','社員がよく聞く質問と、回答に含まれるべき語を追加し、自社のモデルで実行すると、正しく答えるか分かります。サンプルデータを入れると 2 問が自動で追加されます。','Add a few questions employees ask and the words the answer must contain, then run them on your own model to see whether it answers right. The sample data adds two.'),L('去加验收题','テスト問題を追加','Add questions')],
  accept_not_run:p=>[L('“','「','“')+esc(p.name)+L('”还没用真实模型验收过','」は実際のモデルでまだテストしていません','” has not been checked with the real model'),L('有 ','',' ')+p.tests+L(' 道验收题。模型或资料改过之后，要重新跑一遍才知道还答得对不对；会用到模型额度。',' 問のテスト問題があります。モデルや資料を変えたら、もう一度実行して正しく答えるか確認します（モデルの利用枠を使います）。',' acceptance questions. After the model or content changes, run them again to see whether it still answers right; this uses model quota.'),L('用真实模型验收','実モデルでテスト','Run with the real model')],
  accept_running:p=>[L('正在用真实模型验收“','実モデルでテスト中：「','Checking “')+esc(p.name)+L('”','」','” with the real model'),L('已完成 ','完了 ','Done ')+p.done+' / '+p.total+L('，页面会自动刷新。','。ページは自動で更新されます。','; this page refreshes by itself.'),''],
  accept_failed:p=>[L('“','「','“')+esc(p.name)+L('”验收没全过：','」のテストで不合格があります：','” failed some acceptance questions: ')+p.passed+' / '+p.total,L('答错的题：','不合格の問題：','Failed: ')+esc(list(p.failed))+L('。可以换更强的模型，或补充资料后再验收。','。より強いモデルに替えるか、資料を補ってから再テストしてください。','. Try a stronger model, or add content and run again.'),L('再验收一次','もう一度テスト','Run again')],
  erp_tool_missing:p=>[L('助手还查不了 ERP 库存','アシスタントが ERP の在庫を見られません','The assistant cannot read ERP stock yet'),L('ERP 已经连上，但这些助手没有“查 ERP 库存”工具：','ERP は接続済みですが、次のアシスタントに「ERP 在庫照会」ツールがありません：','The ERP is connected, but these assistants lack the “ERP stock” tool: ')+esc(list(p.assistants.map(a=>a.name)))+L('。加上后重新发布才对员工生效。','。追加後、再公開すると社員にも反映されます。','. Publish again afterwards for employees.'),L('一键加上','まとめて追加','Add it')],
  erp_unmapped:p=>[L('有 ','','')+p.count+L(' 笔扫码的条码还没对照',' 件のスキャンのバーコードが未対応です',' scans have barcodes not yet mapped'),L('补上条码对照后会自动发送。','バーコード対応を追加すると自動送信されます。','They are sent once the barcodes are mapped.'),L('去对照','対応付けへ','Map them')],
  flows_failed:p=>[L('近 7 天有 ','直近 7 日で ','')+p.count+L(' 次流程运行失败',' 回フローが失敗しました',' flow runs failed in the last 7 days'),L('打开流程看是哪一步出错。','フローを開いてどの手順で失敗したか確認します。','Open the flow to see which step failed.'),L('去流程','フローへ','Flows')],
  sync_failed:p=>[p.count+L(' 条数据同步规则上次没有成功',' 件のデータ同期ルールが前回失敗しました',' data sync rules failed last time'),L('打开数据同步看原因，常见的是连不上 Teable 或表被删了。','データ同期を開いて原因を確認します。Teable に接続できない、表が削除された、などがよくある原因です。','Open Data sync to see why; often Teable cannot be reached or a table was deleted.'),L('去数据同步','データ同期へ','Data sync')],
  flows_waiting:p=>[p.count+L(' 个流程在等审批',' 件のフローが承認待ちです',' flows are waiting for approval'),'',L('去审批','承認へ','Approvals')],
  tasks_failing:p=>[p.count+L(' 个定时任务出过错',' 件の定期タスクでエラー',' scheduled tasks have failed'),L('打开定时任务看原因。','定期タスクで原因を確認します。','Open scheduled tasks to see why.'),L('去看看','確認する','Take a look')],
  members_alone:()=>[L('只有你一个人','メンバーがあなただけです','You are the only member'),L('邀请同事或导入员工名单。','同僚を招待するか、従業員名簿を取り込みます。','Invite colleagues or import an employee list.'),L('去邀请','招待へ','Invite')],
  notify_none:()=>[L('通知只在铃铛里','通知はベルだけです','Notices only show in the bell'),L('设置公司邮箱或 Webhook，提醒才能发到邮件或群里。','会社のメールや Webhook を設定すると、メールやグループにも届きます。','Set up company email or a webhook to get notices by mail or in a group chat.'),L('去设置','設定へ','Set up')],
  industry_tasks:p=>[L('建议的定时任务还没建','おすすめの定期タスクが未作成です','Suggested scheduled tasks are not set up'),L('“','「','“')+esc(p.pack)+L('”行业包建议每天自动检查：','」の業種パックは毎日の自動チェックを勧めています：','” suggests these daily checks: ')+esc(list(p.names))+L('。建好后结果会发到你的铃铛，以后可以在“定时任务”里改时间或删除。','。作成すると結果がベルに届きます。「定期タスク」で時刻の変更や削除ができます。','. Results arrive in your bell; change the time or delete them under Scheduled tasks.'),L('一键创建','まとめて作成','Create them')],
  renewal_due:p=>[(p.days<0?(p.refresh?L('该更新了：','更新時期を過ぎています：','Overdue for an update: '):L('已过期：','期限切れ：','Expired: ')):p.days===0?(p.refresh?L('今天该更新：','本日が更新時期：','Due for an update today: '):L('今天到期：','本日が期限：','Expires today: ')):L('还有 '+p.days+' 天'+(p.refresh?'该更新：':'到期：'),'あと '+p.days+' 日で'+(p.refresh?'更新時期：':'期限：'),p.days+(p.days===1?' day':' days')+(p.refresh?' until an update is due: ':' left: ')))+esc(text(p.name)),p.refresh?L('核对后在“到期与更新”里点“今天核对过了”。','確認したら「期限と更新」で「本日確認済み」を押します。','Once checked, press “Checked today” under Expiry and updates.'):L('续期后在“到期与更新”里填新的到期日。','更新したら「期限と更新」に新しい期限を入れます。','Once renewed, enter the new date under Expiry and updates.'),L('去处理','対応する','Open')],
  budget_near:p=>[L('今天的模型用量预算已用到 '+p.percent+'%','本日のモデル利用予算の '+p.percent+'% を使用','Today’s model budget is '+p.percent+'% used'),L('用完后助手当天不能再回答。可以在“运营设置”里调整每日预算。','使い切ると当日はアシスタントが答えられなくなります。「運用設定」で 1 日の予算を変更できます。','Once it is used up the assistant stops answering for the day. The daily budget is under Operations.'),L('去看看','確認する','Take a look')],
  balance_low:p=>[p.kind==='unavailable'?L('模型服务商的账户余额不足，已不能调用','モデル提供元の残高が不足し、呼び出せません','The model provider’s balance is too low to make calls'):L('模型服务商的账户余额低于提醒线：','モデル提供元の残高が通知ラインを下回りました：','The model provider’s balance is below your line: ')+esc(String(p.total))+' '+esc(p.currency||''),L('到服务商的网站充值；充值后回来点“现在检查”。','提供元のサイトでチャージし、その後「今すぐ確認」を押します。','Top up on the provider’s site, then press “Check now”.'),L('去看看','確認する','Take a look')],
  doc_folder_error:p=>[L('资料文件夹读不了：','資料フォルダを読めません：','A document folder cannot be read: ')+esc(p.label),L('助手“','アシスタント「','It feeds the assistant “')+esc(p.assistant)+L('”的这个同步文件夹不存在或读不了（共享盘可能没连上）。已有的资料不受影响，但文件的新改动进不来。','」のこの同期フォルダが存在しないか読めません（共有ドライブが未接続の可能性）。既存の資料は変わりませんが、ファイルの変更は取り込まれません。','”; it is missing or unreadable (a shared drive may be disconnected). Existing documents stay, but changes to the files do not come in.'),L('去看看','確認する','Look')],
  doc_folder_waiting:p=>[L('资料文件夹“','資料フォルダ「','Document folder “')+esc(p.label)+L('”有 '+p.count+' 个文件要你决定','」に確認が必要なファイルが '+p.count+' 件あります','”: '+p.count+(p.count===1?' file needs':' files need')+' a decision'),L('文件读不出来、文件和知筑里的修改冲突，或文件被移走了。','読み取れない、知筑での編集と食い違う、またはファイルがなくなった、のいずれかです。','A file could not be read, differs from an edit made in 知筑, or was taken away.'),L('去处理','対応する','Decide')],
  sample_present:()=>[L('示例数据还在','サンプルデータが残っています','Sample data is still in'),L('试完可以一键清除，不影响你自己建的内容。','試し終わったらまとめて削除できます。','Clear it in one click when done; your own work stays.'),L('去清除','削除へ','Clear')],
};
const LEVEL={bad:L('需要处理','要対応','Needs action'),warn:L('建议处理','対応推奨','Recommended'),info:L('可以做','できること','Optional')};
const PRESET={deepseek:'DeepSeek',ollama:'Ollama',openai:'OpenAI'};
function issueRow(i){
  const [title,detail,action]=(ISSUE[i.code]||(()=>[i.code,'','']))(i.params||{});
  const button=i.code==='cloud_blocked'&&data.role==='owner'?`<button class="primary" data-do="allow" data-names="${esc(i.params.plugins.map(p=>p.name).join(','))}">${action}</button>`
    :['accept_not_run','accept_failed'].includes(i.code)?`<button class="primary" data-do="accept" data-assistant="${esc(i.params.id)}">${action}</button>`
    :i.code==='accept_running'?''
    :i.code==='industry_tasks'?`<button class="primary" data-do="industry-tasks">${action}</button>`
    :i.code==='erp_tool_missing'?`<button class="primary" data-do="tools" data-tools="${esc(i.params.tools.join(','))}">${action}</button>`
    :`<a class="button" href="${esc(i.link)}">${action}</a>`;
  return `<li class="${i.level}"><div><b>${title}</b> <span class="muted small">· ${LEVEL[i.level]}</span>${detail?`<p>${detail}</p>`:''}</div>${button}</li>`;
}
function tile(label,value,detail,href,tone){
  const inner=`<span class="label">${label}</span><span class="value"><span class="dot ${tone||''}"></span>${value}</span>${detail?`<span class="detail">${detail}</span>`:''}`;
  return href?`<a class="area" href="${esc(href)}">${inner}</a>`:`<div class="area">${inner}</div>`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('配置状态','設定の状態','Setup status')+' · 知筑';
  if(!data){root.innerHTML='';return;}
  const m=data.model,bad=data.issues.filter(i=>i.level!=='info').length;
  const enabled=data.plugins.filter(p=>p.enabled);
  const erp=data.erp;
  const tiles=[
    tile(L('模型','モデル','Model'),m.configured?esc((PRESET[m.preset]||m.baseUrl)+' · '+m.model):L('未连接','未接続','Not connected'),m.configured?(m.mode==='cloud'?L('云端','クラウド','Cloud'):L('本机或内网','ローカル・社内','Local'))+(m.checked==='passed'?' · '+L('测试通过','テスト合格','tested'):m.checked==='failed'?' · '+L('测试未通过','テスト不合格','test failed'):''):'',m.configured?'/?page=model':'/start',m.configured?(m.checked==='failed'?'bad':m.checked==='passed'?'good':'warn'):'bad'),
    tile(L('检索方式','検索方式','Search'),data.embedding.enabled?L('向量 + 关键词','ベクトル + キーワード','Vectors + keywords'):L('关键词','キーワード','Keywords'),data.embedding.enabled?esc(data.embedding.model):L('够用；资料多了再开向量检索。','十分使えます。資料が増えたらベクトル検索を。','Fine for now; turn on vectors when documents pile up.'),'/?page=model',data.embedding.enabled?'good':''),
    tile(L('助手','アシスタント','Assistants'),data.assistants.total?data.assistants.published+' / '+data.assistants.total+L(' 已发布',' 公開',' published'):L('还没有','なし','None'),'','/?page=assistants',data.assistants.published?'good':'warn'),
    tile(L('插件','プラグイン','Plugins'),enabled.length+L(' 个已启用',' 個有効',' on'),m.mode==='cloud'&&enabled.some(p=>p.hasTools)?L('可发给云端：','クラウド送信可：','Cloud allowed: ')+esc(list(enabled.filter(p=>p.hasTools&&p.allowCloud).map(p=>text(p.title)))||'—'):esc(list(enabled.map(p=>text(p.title)))),'/plugins',enabled.some(p=>p.health==='error')?'bad':enabled.length?'good':''),
    ...(erp?[tile('ERP',erp.connections.length?erp.connections.length+L(' 个连接',' 件の接続',' connections'):L('未连接','未接続','Not connected'),erp.connections.map(c=>esc(c.name)+(c.lastError?' ✕':c.lastOk?' ✓':'')).join(L('、','・',', ')),'/plugins/erp/index.html',erp.connections.some(c=>c.lastError)||erp.failed?'bad':erp.connections.length?'good':'warn')]:[]),
    tile(L('流程','フロー','Flows'),data.flows.enabled+' / '+data.flows.total+L(' 在用',' 稼働',' on'),data.flows.failed?L('近 7 天失败 ','7 日間の失敗 ','Failed in 7 days: ')+data.flows.failed:data.flows.waiting?data.flows.waiting+L(' 个等审批',' 件承認待ち',' waiting'):'','/flows',data.flows.failed?'warn':data.flows.enabled?'good':''),
    tile(L('定时任务','定期タスク','Scheduled tasks'),data.tasks.active+' / '+data.tasks.total+L(' 在用',' 稼働',' on'),data.tasks.failing?L('出错 ','エラー ','Failing: ')+data.tasks.failing:'','/tasks',data.tasks.failing?'warn':data.tasks.active?'good':''),
    tile(L('通知','通知','Notices'),[L('铃铛','ベル','Bell'),...(data.notify.mail?[L('邮件','メール','Email')]:[]),...(data.notify.webhooks?['Webhook ×'+data.notify.webhooks]:[])].join(' + '),'','/notifications',data.notify.mail||data.notify.webhooks?'good':''),
    tile(L('成员','メンバー','Members'),data.members+L(' 人',' 人',' people'),'','/?page=members',data.members>1?'good':''),
  ];
  root.innerHTML=`<main class="content status">${spaces.length>1?`<label class="tenant">${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
    <div class="intro"><h1>${L('配置状态','設定の状態','Setup status')}</h1><p class="muted">${bad?L(`有 ${bad} 处需要看一下，按顺序处理就好。`,`確認が必要な項目が ${bad} 件あります。上から順に対応してください。`,`${bad} things need a look; work down the list.`):L('主要设置都正常。','主な設定はすべて正常です。','The main settings are all fine.')}</p></div>
    <ul class="issues">${data.issues.length?data.issues.map(issueRow).join(''):`<li class="ok-all"><div><b>${L('没有需要处理的事','対応が必要な項目はありません','Nothing needs attention')}</b></div></li>`}</ul>
    <h2 class="section">${L('各部分','各項目','Areas')}</h2><div class="areas">${tiles.join('')}</div>
    <div class="actions"><a class="button" href="/start">${L('三步开始','3ステップで開始','Start in 3 steps')}</a><a class="button" href="/insights">${L('效果看板','効果ダッシュボード','Results')}</a><button class="ghost" data-do="reload">${L('重新检查','再チェック','Check again')}</button></div>
  </main>`;
}
async function load(){data=await api('/workspaces/'+tenant+'/start');render();setTimeout(watch,0);}
async function work(job,ok){if(busy)return;busy=true;try{await job();if(ok)say(ok);}catch(e){say(e.message);}finally{busy=false;}}
root.addEventListener('click',async e=>{
  const b=e.target.closest('[data-do]');if(!b)return;
  if(b.dataset.do==='reload')return work(load);
  if(b.dataset.do==='allow'){
    const names=b.dataset.names.split(',').filter(Boolean);
    if(!await confirmBox(L('允许这些插件把数据发给云端模型？以后可在“插件”页逐个关掉。','これらのプラグインのデータをクラウドのモデルに送ることを許可しますか？あとで「プラグイン」ページで個別に戻せます。','Let these plugins send data to the cloud model? You can switch each off later on the Plugins page.')))return;
    return work(async()=>{await api('/workspaces/'+tenant+'/start/cloud','POST',{plugins:names,allow:true});await load();},L('已允许','許可しました','Allowed'));
  }
});
// Acceptance on the real model runs in the background: start it, then refresh while it runs.
let refresh;
root.addEventListener('click',e=>{
  const b=e.target.closest('[data-do="accept"]');if(!b)return;
  return work(async()=>{await api('/workspaces/'+tenant+'/assistants/'+b.dataset.assistant+'/agent/evaluate','POST',{});await load();},L('已开始验收','テストを開始しました','Started'));
});
function watch(){clearTimeout(refresh);if(data?.issues?.some(i=>i.code==='accept_running'))refresh=setTimeout(()=>work(load).then(watch),5000);}
root.addEventListener('click',e=>{
  const b=e.target.closest('[data-do="tools"]');if(!b)return;
  return work(async()=>{const r=await api('/workspaces/'+tenant+'/start/tools','POST',{tools:b.dataset.tools.split(',')});await load();say(L('已加到：','追加しました：','Added to: ')+r.changed.join(L('、','・',', ')));});
});
root.addEventListener('click',e=>{
  const b=e.target.closest('[data-do="industry-tasks"]');if(!b)return;
  return work(async()=>{const r=await api('/workspaces/'+tenant+'/start/industry-tasks','POST',{timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});await load();say(L('已创建：','作成しました：','Created: ')+r.created.join(L('、','・',', ')));});
});
root.addEventListener('change',e=>{if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);work(load);}});
(async()=>{
  try{
    const me=await api('/me');
    spaces=me.workspaces.filter(w=>w.role==='owner');
    if(!spaces.length){root.innerHTML=`<main class="content"><p>${L('只有企业管理员可以查看配置状态。','設定の状態は企業の管理者だけが見られます。','Only the company administrator can see the setup status.')}</p></main>`;return;}
    const saved=localStorage.getItem('zz_workspace');tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    await load();
  }catch(e){if(e.message)root.innerHTML=`<main class="content"><p>${esc(e.message)}</p></main>`;}
})();
