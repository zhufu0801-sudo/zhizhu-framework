import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {beginForm,endForm,formError} from './ui/forms.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,upgrade=null,incoming=null,outcome=null,busy=false,epoch=0;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#maintenance'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=value=>value?.[lang]||value?.['zh-CN']||'';
const tm=value=>translateMessage(value,lang);
const base=()=>'/workspaces/'+tenant+'/maintenance';
const isOwner=()=>spaces.find(s=>s.id===tenant)?.role==='owner';
const when=value=>value?new Date(value).toLocaleString(lang,{hour12:false}):L('无','なし','none');
const size=bytes=>bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':Math.ceil(bytes/1024)+' KB';
const colon=()=>L('：','：',': ');
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json();
  if(!r.ok)throw Error(tm(v.error));
  return v;
}
function download(name,value){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'})),a=document.createElement('a');
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
const statusLabel=s=>({
  loaded:L('已加载','読み込み済み','Loaded'),failed:L('加载失败','読み込み失敗','Failed to load'),invalid:L('清单无效','マニフェストが無効','Invalid manifest'),
  incompatible:L('版本不兼容','バージョン非互換','Incompatible version'),unapproved:L('待审核','未承認','Awaiting approval'),changed:L('审核后被修改','承認後に変更あり','Changed after approval'),
})[s]||s;
const slotProblem=s=>({missing:L('没有启用提供这类数据的插件','このデータを提供するプラグインが有効ではありません','no enabled plugin provides it'),ambiguous:L('有多个来源，需要指定用哪一个','提供元が複数あり、指定が必要です','several sources: one has to be chosen'),unavailable:L('指定的来源当前不可用','指定した提供元が現在利用できません','the chosen source is not available')})[s]||s;
// Things somebody should look at, worked out from the overview.
function attention(){
  const out=[],d=data;
  for(const p of d.plugins){
    const name=text(p.title)||p.name;
    if(p.status!=='loaded')out.push(`${L('插件','プラグイン','Plugin')} ${esc(name)}：${statusLabel(p.status)}${p.problem?' — '+esc(tm(p.problem)):''}`);
    if(p.unmet.length)out.push(`${L('插件','プラグイン','Plugin')} ${esc(name)}：${L('数据来源未就绪','データの提供元が未設定','data source not in place')}（${esc(p.unmet.join(', '))}）`);
    if(p.health&&!p.health.ok)out.push(`${L('插件','プラグイン','Plugin')} ${esc(name)}：${L('上次连接检查失败','前回の接続チェックに失敗','the last connection check failed')}`);
  }
  for(const s of d.slots)if(s.state!=='ready'&&s.consumers.length)out.push(`${L('数据类别','データ種別','Data category')} ${esc(s.slot)}：${slotProblem(s.state)}`);
  if(!d.backup.configured)out.push(L('没有配置自动备份。','自動バックアップが設定されていません。','Scheduled backup is not configured.'));
  else if(d.backup.lastFailure)out.push(L('最近一次自动备份失败：','直近の自動バックアップに失敗：','The latest scheduled backup failed: ')+esc(when(d.backup.lastFailure)));
  if(!d.model.configured)out.push(L('还没有配置模型连接（由企业管理员在工作台配置）。','モデル接続が未設定です（企業管理者が管理画面で設定します）。','No model connection yet (the company administrator sets it up in the workbench).'));
  else if(d.model.check?.state==='failed')out.push(L('模型连接检查未通过。','モデル接続のチェックに失敗しています。','The model connection check did not pass.'));
  if(d.approvals.unknown)out.push(`${d.approvals.unknown} ${L('条写操作结果未知，需要审批人到业务系统核对。','件の書き込み操作の結果が不明です。承認者が業務システムで確認する必要があります。','write operation(s) with unknown outcome: an approver has to check the business system.')}`);
  if(!d.ledger.ok)out.push(`${L('审计账本校验发现问题：','監査台帳の検証で問題が見つかりました：','The audit ledger check found problems: ')}${d.ledger.problems}`);
  for(const [kind,label] of [['imports',L('资料导入','資料の取り込み','Imports')],['wiki',L('Wiki 生成','Wiki 生成','Wiki generation')],['toolAcceptance',L('工具调用验收','ツール呼び出しの受け入れテスト','Tool-use acceptance')]])
    if(d.jobs[kind].failed)out.push(`${label}：${d.jobs[kind].failed} ${L('个失败的任务','件の失敗したタスク','failed job(s)')}`);
  return out;
}
function overviewHtml(){
  const d=data,rows=[
    [L('知筑版本','知筑のバージョン','Version'),esc(d.version)],
    [L('数据库结构版本','データベース構造のバージョン','Database schema version'),d.schemaVersion],
    ['Node.js',esc(d.node)+' · '+esc(d.platform)],
    [L('本次启动时间','今回の起動時刻','Started'),esc(when(d.started))],
    [L('部署方式','デプロイ方式','Deployment'),d.deployment==='local'?L('本机 / 内网直连','ローカル / 社内直結','Local / direct'):L('HTTPS 反向代理','HTTPS リバースプロキシ','HTTPS reverse proxy')],
    [L('邮件发送','メール送信','Mail'),d.mailConfigured?L('已配置','設定済み','Configured'):L('未配置','未設定','Not configured')],
    [L('数据库大小','データベースのサイズ','Database size'),size(d.database.bytes+d.database.walBytes)],
    [L('自动备份','自動バックアップ','Scheduled backup'),d.backup.configured?`${L('已配置','設定済み','Configured')} · ${L('上次成功','前回成功','last success')} ${esc(when(d.backup.lastSuccess))}`:L('未配置','未設定','Not configured')],
    [L('异地备份','遠隔地バックアップ','Off-site copy'),d.backup.offsite?.configured?`${esc(d.backup.offsite.target)} · ${L('保留 ','保持 ','keep ')}${d.backup.offsite.keep} · ${L('上次成功','前回成功','last success')} ${esc(when(d.backup.offsite.lastSuccess))}${d.backup.offsite.lastFailure?` · <span class="form-error">${L('上次失败：','前回失敗：','last failure: ')}${esc(d.backup.offsite.error)}</span>`:''}`:L('未配置（见 docs/OFFSITE-BACKUP.md）','未設定（docs/OFFSITE-BACKUP.md 参照）','Not configured (see docs/OFFSITE-BACKUP.md)')],
    [L('模型连接','モデル接続','Model connection'),d.model.configured?`${L('已配置','設定済み','Configured')} · ${d.model.mode==='cloud'?L('云端','クラウド','cloud'):L('内网','社内','internal')} · ${d.model.check?(d.model.check.state==='passed'?L('检查通过','チェック合格','check passed'):L('检查未通过','チェック不合格','check not passed')):L('未检查','未チェック','not checked')}`:L('未配置','未設定','Not configured')],
    [L('审计账本','監査台帳','Audit ledger'),`${d.ledger.ok?L('校验正常','検証 OK','verified'):L('发现问题','問題あり','problems found')} · ${d.ledger.count} ${L('条记录','件','records')}`],
    [L('等待处理的写操作申请','処理待ちの書き込み申請','Write requests waiting'),`${L('待审批','承認待ち','pending')} ${d.approvals.pending||0} · ${L('结果未知','結果不明','unknown outcome')} ${d.approvals.unknown||0}`],
    [L('定时任务','定期タスク','Scheduled tasks'),`${L('运行中','有効','active')} ${d.scheduledTasks.active||0} · ${L('已暂停','一時停止','paused')} ${d.scheduledTasks.paused||0}`],
    [L('近 7 天请求','直近7日間のリクエスト','Requests in the last 7 days'),`${d.requests.total} · ${L('失败','失敗','failed')} ${d.requests.failures.reduce((n,f)=>n+f.count,0)}`],
  ];
  const todo=attention();
  return `<section class="panel"><h2>${L('概况','概要','Overview')}</h2>
  <div><table data-fit-tables="off"><tbody>${rows.map(([k,v])=>`<tr><th>${k}</th><td style="overflow-wrap:anywhere">${v}</td></tr>`).join('')}</tbody></table></div>
  ${d.requests.failures.length?`<details><summary>${L('失败请求的分类','失敗したリクエストの内訳','Failed requests by kind')}</summary><div class="scroll"><table><thead><tr><th>${L('类型','種別','Kind')}</th><th>${L('状态码','ステータス','Status')}</th><th>${L('次数','回数','Count')}</th></tr></thead><tbody>${d.requests.failures.map(f=>`<tr><td>${esc(f.kind)}</td><td>${f.status}</td><td>${f.count}</td></tr>`).join('')}</tbody></table></div></details>`:''}
  <form data-action="refresh" class="inline"><button class="secondary">${L('刷新','更新','Refresh')}</button><button class="secondary" name="do" value="bundle">${L('下载诊断包','診断パッケージをダウンロード','Download diagnostics')}</button></form>
  <p class="field-help">${L('诊断包就是这一页的内容（JSON 文件）：只有版本、状态和数量，不含资料、提问、回答、工具参数、地址和密钥，可以发给平台维护者排查问题。','診断パッケージはこのページの内容（JSON ファイル）です。バージョン、状態、件数のみを含み、資料、質問、回答、ツールの引数、アドレス、キーは含みません。プラットフォーム保守担当に送って調査に使えます。','The diagnostics file is the content of this page (JSON): versions, states and counts only. No documents, questions, answers, tool arguments, addresses or secrets. It can be sent to the platform maintainer.')}</p></section>
  <section class="panel"><h2>${L('需要处理','対応が必要','Needs attention')} (${todo.length})</h2>${todo.length?`<ul>${todo.map(x=>`<li>${x}</li>`).join('')}</ul>`:`<p>${L('没有发现需要处理的问题。','対応が必要な問題は見つかりませんでした。','Nothing found that needs attention.')}</p>`}</section>
  <section class="panel"><h2>${L('插件','プラグイン','Plugins')}</h2>
  <div class="scroll"><table><thead><tr><th>${L('插件','プラグイン','Plugin')}</th><th>${L('版本','バージョン','Version')}</th><th>${L('状态','状態','State')}</th><th>${L('本企业','この企業','This company')}</th><th>${L('连接','接続','Connection')}</th></tr></thead><tbody>
  ${d.plugins.map(p=>`<tr><td>${esc(text(p.title)||p.name)}<br><span class="muted">${esc(p.name)} · ${p.bundled?L('内置','同梱','bundled'):L('第三方','サードパーティ','third-party')}</span></td><td>${esc(p.version)}<br><span class="muted">${esc(p.engine)}</span></td><td>${statusLabel(p.status)}</td><td>${p.enabled?L('已启用','有効','Enabled'):L('未启用','無効','Disabled')}</td><td>${p.health?(p.health.ok?L('正常','正常','OK'):L('失败','失敗','Failed'))+'<br><span class="muted">'+esc(when(p.health.checked))+'</span>':p.canTest&&p.enabled?L('未检查','未チェック','Not checked'):'—'}</td></tr>`).join('')}
  </tbody></table></div><p><a href="/plugins">${L('到插件管理页启用、设置、指定数据来源和检查连接','プラグイン管理画面で有効化、設定、提供元の指定、接続チェックを行う','Enable, configure, choose data sources and check connections on the plugin page')}</a></p></section>`;
}
function upgradeHtml(){
  const u=upgrade,bad=u?u.plugins.filter(p=>!p.compatible):[];
  return `<section class="panel"><h2>${L('升级前检查','アップグレード前のチェック','Check before upgrading')}</h2>
  <p class="muted">${L('升级在服务器上进行，不能在这个页面上完成。这里检查的是：换成目标版本以后，已安装的插件还能不能加载。','アップグレードはサーバー上で行います。この画面では実行できません。ここでは、目標バージョンに変更した後もインストール済みプラグインが読み込めるかを確認します。','Upgrading is done on the server, not from this page. This checks whether the installed plugins would still load on the target version.')}</p>
  <form data-action="upgrade"><label>${L('目标版本','目標バージョン','Target version')}<input name="version" required pattern="\\d+\\.\\d+\\.\\d+" placeholder="1.0.0" value="${esc(u?.target||'')}" autocomplete="off"></label><button class="secondary">${L('检查','チェック','Check')}</button></form>
  ${u?`<p>${L('当前版本','現在のバージョン','Current version')} ${esc(u.current)} → ${esc(u.target)}</p>
   ${u.direction==='older'?`<p class="form-error">${L('目标版本比当前版本旧。数据库不能用旧版本打开，不支持降级；需要退回时只能恢复升级前的备份。','目標バージョンは現在より古いバージョンです。データベースは古いバージョンでは開けないため、ダウングレードはできません。戻す場合はアップグレード前のバックアップを復元してください。','The target is older than the current version. The database cannot be opened by an older version: downgrading is not supported; going back means restoring the backup taken before the upgrade.')}</p>`:''}
   ${u.direction==='same'?`<p class="muted">${L('目标版本就是当前版本。','目標バージョンは現在のバージョンと同じです。','The target is the current version.')}</p>`:''}
   ${bad.length?`<p class="form-error">${L('这些插件在目标版本上不能加载，需要先升级插件：','次のプラグインは目標バージョンでは読み込めません。先にプラグインを更新してください：','These plugins would not load on the target version; upgrade them first: ')}${bad.map(p=>esc(text(p.title)||p.name)+' '+esc(p.version)+'（'+esc(p.engine)+'）').join(L('；','；','; '))}</p>`:`<p>${L('已安装的插件都声明支持目标版本。','インストール済みプラグインはすべて目標バージョンへの対応を宣言しています。','Every installed plugin declares support for the target version.')}</p>`}
   <p class="field-help">${L('内置插件随核心一起更换，以新版本自带的为准；这里按当前文件里的声明检查。插件声明支持不等于实际兼容，升级后请在本页确认状态。','同梱プラグインはコアと一緒に置き換わり、新バージョン付属のものが使われます。ここでは現在のファイルの宣言で確認しています。対応の宣言は実際の互換性を保証しません。アップグレード後にこの画面で状態を確認してください。','Bundled plugins are replaced together with the core; this check uses what the current files declare. A declaration is not proof of compatibility: confirm the state on this page after upgrading.')}</p>
   <h3>${L('升级步骤','アップグレード手順','Steps')}</h3><ol>
   <li>${L('备份整个 data 文件夹（数据库和主密钥）。','data フォルダー全体（データベースとマスターキー）をバックアップします。','Back up the whole data folder (database and master key).')} ${u.backup.configured?L('上次自动备份成功：','前回の自動バックアップ成功：','Last successful scheduled backup: ')+esc(when(u.backup.lastSuccess)):L('没有配置自动备份，请手动备份。','自動バックアップは未設定です。手動でバックアップしてください。','Scheduled backup is not configured: back up by hand.')}</li>
   <li>${L('停止服务。','サービスを停止します。','Stop the service.')}</li>
   <li>${L('更换程序文件，保留 data 文件夹、.env 和自己放进去的第三方插件。','プログラムファイルを置き換えます。data フォルダー、.env、追加したサードパーティプラグインは残します。','Replace the program files; keep the data folder, .env and the third-party plugins you added.')}</li>
   <li>${L('第三方插件有新版本时一并更换，并在服务器上重新审核：','サードパーティプラグインに新バージョンがある場合は合わせて置き換え、サーバー上で再承認します：','Replace third-party plugins that have a new version and approve them again on the server: ')}<code>node scripts/plugin-admin.mjs list</code></li>
   <li>${L('启动服务，回到本页查看"需要处理"。助手需要重新验收后才能再次发布。','サービスを起動し、この画面の「対応が必要」を確認します。アシスタントは再度受け入れテストを行ってから公開します。','Start the service and check “Needs attention” on this page. Assistants have to pass acceptance again before the next publish.')}</li></ol>
   <p class="form-error">${L('新版本启动后，数据库不能再用旧版本打开。','新バージョンを起動すると、データベースは古いバージョンでは開けなくなります。','Once the new version has started, the database cannot be opened by the old version any more.')}</p>`:''}</section>`;
}
const pluginName=name=>{const p=data.plugins.find(x=>x.name===name);return esc(p&&text(p.title)?text(p.title)+L('（','（',' (')+name+L('）','）',')'):name);};
function stepHtml(s){
  if(s.type==='slot')return `${L('数据来源','データの提供元','Data source')} ${esc(s.slot)} ← ${pluginName(s.plugin)}`;
  if(s.type==='extra')return `${pluginName(s.plugin)}${colon()}${s.afterEnable?L('启用后导入这个插件自带的配置','有効化後、このプラグイン固有の設定を取り込みます','after enabling, import this plugin\'s own configuration'):''}${[...s.changes,...s.notes].map(x=>esc(tm(x))).join(L('；','；','; '))}`;
  const parts=[];
  if(s.enabling)parts.push(L('启用','有効にする','enable'));
  if(Object.keys(s.config).length)parts.push(L('更新设置项 ','設定項目を更新：','update settings: ')+esc(Object.keys(s.config).join(', ')));
  if(s.allowCloud!==undefined)parts.push(s.allowCloud?L('允许把数据发送给云端模型','クラウドモデルへのデータ送信を許可','allow sending data to a cloud model'):L('禁止把数据发送给云端模型','クラウドモデルへのデータ送信を禁止','stop sending data to a cloud model'));
  return `${pluginName(s.plugin)}${colon()}${parts.join(L('，','、',', '))}`;
}
function noteHtml(n){
  const p=n.plugin?pluginName(n.plugin):'';
  return ({
    missing:()=>`${esc(n.plugin)}${colon()}${L('这里没有安装或没有加载这个插件，已跳过。','このプラグインはここにインストールされていないか読み込まれていないため、スキップします。','not installed or not loaded here: skipped.')}`,
    version:()=>`${p}${colon()}${L('文件来自版本 ','ファイルのバージョン ','the file comes from version ')}${esc(n.file)}${L('，这里是 ','、こちらは ',', here it is ')}${esc(n.here)}${L('。','。','.')}`,
    'unknown-setting':()=>`${p}${colon()}${L('这里的插件没有这些设置项，已跳过：','こちらのプラグインにない設定項目のためスキップ：','settings this plugin does not have here, skipped: ')}${esc(n.keys.join(', '))}`,
    'needs-credentials':()=>`${p}${colon()}${L('没有启用。配置文件不带密钥，请先在插件管理页填写：','有効化しません。設定ファイルにキーは含まれないため、先にプラグイン管理画面で入力してください：','not enabled. The file carries no secrets; fill these in on the plugin page first: ')}${esc(n.keys.join(', '))}`,
    'kept-enabled':()=>`${p}${colon()}${L('文件里是停用，这里已启用。导入不会停用插件，保持不变。','ファイルでは無効ですが、こちらでは有効です。取り込みでプラグインを無効にすることはないため、そのままにします。','disabled in the file, enabled here. Importing never disables a plugin: left as it is.')}`,
    'cloud-owner':()=>`${p}${colon()}${L('"发送给云端模型"的设置和文件不同。这一项只有企业管理员能改，未改动。','「クラウドモデルへの送信」設定がファイルと異なります。この項目は企業管理者のみ変更できるため、変更しません。','the cloud-model switch differs from the file. Only the company administrator can change it: left as it is.')}`,
    'extra-unsupported':()=>`${p}${colon()}${L('文件里有这个插件自带的配置，但这里的插件不支持导入，已跳过。','ファイルにこのプラグイン固有の設定がありますが、こちらのプラグインは取り込みに対応していないためスキップします。','the file has this plugin\'s own configuration, which the plugin here cannot import: skipped.')}`,
    'extra-skipped':()=>`${p}${colon()}${L('插件没有启用，它自带的配置没有导入。','プラグインが有効ではないため、固有の設定は取り込みません。','the plugin is not enabled, so its own configuration was not imported.')}`,
    'slot-unavailable':()=>`${L('数据来源','データの提供元','Data source')} ${esc(n.slot)} ← ${esc(n.plugin)}${colon()}${L('这个插件在这里没有启用或不提供这类数据，未指定。','このプラグインはここで有効ではないか、このデータを提供しないため、指定しません。','that plugin is not enabled here or does not provide this category: not set.')}`,
  })[n.kind]?.()||esc(n.kind);
}
function configHtml(){
  const plan=incoming?.preview;
  return `<section class="panel"><h2>${L('配置导出与导入','設定のエクスポートとインポート','Configuration export and import')}</h2>
  <p class="muted">${L('配置文件记录这家企业的技术设置：启用了哪些插件、插件的非密钥设置、每类数据来自哪个插件、MCP 连接的地址。它不含任何密钥，也不含助手、资料、成员、审批人和模型连接。用途：改动前留底、从测试环境搬到正式环境、给下一家企业做起点。','設定ファイルには、この企業の技術的な設定（有効なプラグイン、キー以外のプラグイン設定、各データの提供元、MCP 接続のアドレス）が記録されます。キーは一切含まれず、アシスタント、資料、メンバー、承認者、モデル接続も含まれません。用途：変更前の控え、検証環境から本番環境への移行、次の企業の出発点。','The file records this company\'s technical setup: which plugins are on, their non-secret settings, which plugin each data category comes from, and the addresses of MCP connections. It carries no secrets, and no assistants, documents, members, approvers or model connection. Uses: a copy before changes, moving from a test to a production environment, a starting point for the next company.')}</p>
  <form data-action="export"><button class="secondary">${L('导出配置文件','設定ファイルをエクスポート','Export configuration')}</button></form>
  <h3>${L('导入','インポート','Import')}</h3>
  <p class="field-help">${L('导入只会增加和调整：不会停用插件，不会带来密钥，已有的 MCP 连接不会被改动。先预览，确认后才写入。','インポートは追加と調整のみを行います。プラグインを無効にすることはなく、キーも持ち込まず、既存の MCP 接続は変更しません。まずプレビューし、確認後に書き込みます。','Importing only adds and adjusts: it never disables a plugin, brings no secrets and leaves existing MCP connections alone. Preview first; nothing is written until you confirm.')}</p>
  <form data-action="preview"><label>${L('配置文件（.json）','設定ファイル（.json）','Configuration file (.json)')}<input type="file" name="file" accept="application/json,.json" required></label><button class="secondary">${L('预览','プレビュー','Preview')}</button></form>
  ${plan?`<h3>${L('预览：','プレビュー：','Preview: ')}${esc(incoming.name)}${incoming.config.company?' · '+esc(incoming.config.company):''}${incoming.config.coreVersion?' · '+esc(incoming.config.coreVersion):''}</h3>
   ${plan.steps.length?`<p>${L('将要做的改动：','実行される変更：','Changes that will be made:')}</p><ol data-steps>${plan.steps.map(s=>`<li>${stepHtml(s)}</li>`).join('')}</ol>`:`<p data-steps>${L('没有需要改动的地方。','変更はありません。','Nothing to change.')}</p>`}
   ${plan.notes.length?`<p>${L('说明：','補足：','Notes:')}</p><ul data-notes>${plan.notes.map(n=>`<li>${noteHtml(n)}</li>`).join('')}</ul>`:''}
   ${plan.steps.length?`<form data-action="apply"><button>${L('确认导入','インポートを実行','Import')}</button></form>`:''}`:''}
  ${outcome?`<h3>${L('导入结果','インポート結果','Import result')}</h3><ol data-outcome>${outcome.steps.map((s,i)=>`<li>${outcome.done.includes(i)?L('完成','完了','Done'):outcome.failed?.index===i?L('失败','失敗','Failed'):L('未执行','未実行','Not run')}${colon()}${stepHtml(s)}${outcome.failed?.index===i?' — '+esc(tm(outcome.failed.error)):''}</li>`).join('')}</ol>
   ${outcome.failed?`<p class="form-error">${L('有一项失败，之后的没有执行。已完成的改动保留，处理原因后可以重新预览并导入。','1件が失敗したため、以降は実行していません。完了した変更は保持されます。原因を解消してから、再度プレビューしてインポートできます。','One step failed and the later ones were not run. Completed changes stay; fix the cause, then preview and import again.')}</p>`:''}`:''}
  </section>`;
}
function render(){
  document.documentElement.lang=lang;
  root.innerHTML=`<header><strong>${L('实施维护','導入・保守','Maintenance')}</strong><nav><a href="/plugins">${L('插件','プラグイン','Plugins')}</a>${isOwner()?`<a href="/">${L('工作台','管理画面','Workbench')}</a><a href="/operations">${L('运营设置','運用設定','Operations')}</a>`:`<a href="/account">${L('账号','アカウント','Account')}</a>`}<select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <h1>${pageName('maintenance',lang)}</h1>
  <p class="muted">${L('安装、接数据和排障用的页面。这里只有版本、状态和数量，看不到企业的资料、对话和业务数据。','導入、データ接続、障害対応のための画面です。バージョン、状態、件数のみを表示し、企業の資料、会話、業務データは表示しません。','For installing, connecting data and troubleshooting. Versions, states and counts only: none of the company\'s documents, conversations or business data.')}</p>
  ${data?overviewHtml()+upgradeHtml()+configHtml():''}</main>`;
}
async function load(){const generation=++epoch,result=await api(base());if(generation!==epoch)return;data=result;render();}
root.addEventListener('change',async e=>{
  if(busy)return;
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);upgrade=null;incoming=null;outcome=null;await load();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target;
  if(busy||!beginForm(f))return;
  busy=true;notice.textContent='';
  try{
    const form=new FormData(f),action=f.dataset.action,stamp=new Date().toLocaleDateString('sv-SE');
    if(action==='refresh'){
      await load();
      if(e.submitter?.value==='bundle')download('zhizhu-diagnostics-'+stamp+'.json',data);
      else notice.textContent=L('已刷新','更新しました','Refreshed');
    }
    if(action==='upgrade'){upgrade=await api(base()+'/upgrade?version='+encodeURIComponent(String(form.get('version')).trim()));render();}
    if(action==='export'){download('zhizhu-config-'+stamp+'.json',await api(base()+'/config'));notice.textContent=L('已导出','エクスポートしました','Exported');}
    if(action==='preview'){
      const file=form.get('file');
      if(!file||file.size>500000)throw Error(L('请选择 500 KB 以内的配置文件','500 KB 以内の設定ファイルを選択してください','Choose a configuration file of at most 500 KB'));
      let config;
      try{config=JSON.parse(await file.text());}catch{throw Error(L('文件不是有效的 JSON','ファイルは有効な JSON ではありません','The file is not valid JSON'));}
      const preview=await api(base()+'/config/preview','POST',{config});
      incoming={name:file.name,config,preview};outcome=null;render();
    }
    if(action==='apply'){
      outcome=await api(base()+'/config/apply','POST',{config:incoming.config,plan:incoming.preview.plan});
      incoming=null;await load();
      notice.textContent=outcome.failed?L('导入中断','インポートを中断しました','Import stopped'):L('导入完成','インポートが完了しました','Import finished');
    }
  }catch(error){formError(f,error);}
  finally{busy=false;endForm(f);}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role==='owner'||x.role==='implementer');
  if(!spaces.length)throw Error(L('需要企业管理员或实施维护权限','企業管理者または導入・保守担当の権限が必要です','Company administrator or maintenance permission is required'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){root.textContent=error.message;}
