import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {beginForm,endForm,formError} from './ui/forms.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],state={coreVersion:'',plugins:[],slots:[]},packs={available:false,packs:[],issues:[]},opened=new Set(),busy=false,epoch=0;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#plugins'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
// Plugin-provided text: fall back to Chinese when a language is missing.
const text=value=>value?.[lang]||value?.['zh-CN']||'';
const base=()=>'/workspaces/'+tenant+'/plugins';
// Maintenance staff manage plugins too; a few decisions stay with the company administrator.
const isOwner=()=>spaces.find(s=>s.id===tenant)?.role==='owner';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json();
  if(!r.ok)throw Error(translateMessage(v.error,lang));
  return v;
}
const statusLabel=s=>({
  loaded:L('已加载','読み込み済み','Loaded'),
  failed:L('加载失败','読み込み失敗','Failed to load'),
  invalid:L('清单无效','マニフェストが無効','Invalid manifest'),
  incompatible:L('版本不兼容','バージョン非互換','Incompatible version'),
  unapproved:L('待审核','未承認','Awaiting approval'),
  changed:L('审核后被修改','承認後に変更あり','Changed after approval'),
})[s]||s;
const slotProblem=s=>({missing:L('没有启用提供这类数据的插件','このデータを提供するプラグインが有効ではありません','no enabled plugin provides it'),ambiguous:L('有多个来源，需要指定用哪一个','提供元が複数あり、指定が必要です','several sources: one has to be chosen'),unavailable:L('指定的来源当前不可用','指定した提供元が現在利用できません','the chosen source is not available')})[s]||s;
const pluginTitle=name=>{const p=state.plugins.find(x=>x.name===name);return esc(p&&text(p.title)?text(p.title):name||'');};
const pluginTitleText=name=>{const p=state.plugins.find(x=>x.name===name);return p&&text(p.title)?text(p.title):name;};
const when=value=>value?new Date(value).toLocaleString(lang,{hour12:false}):'';
const healthLabel=h=>h.ok?L('连接正常','接続正常','connection OK'):L('连接失败','接続失敗','connection failed');
const typeLabel=t=>({datasource:L('数据源','データソース','Data source'),feature:L('功能','機能','Feature'),channel:L('渠道','チャネル','Channel')})[t]||t;
function credentialField(p,c){
  const label=esc(text(c.label))+(c.required?' *':''),help=c.help?`<span class="field-help">${esc(text(c.help))}</span>`:'';
  if(c.type!=='secret')return `<label>${label}<input name="config:${esc(c.key)}" type="${c.type==='url'?'url':'text'}" maxlength="2000" autocomplete="off" data-1p-ignore data-lpignore="true" value="${esc(p.config[c.key]||'')}">${help}</label>`;
  const saved=p.hasSecret[c.key];
  return `<label>${label}<input name="secret:${esc(c.key)}" type="password" maxlength="4000" autocomplete="new-password" data-1p-ignore data-lpignore="true" placeholder="${saved?L('已保存，留空则不修改','保存済み。空欄なら変更しません','Saved. Leave empty to keep it'):''}">${help}</label>`+
    (saved?`<label class="check"><input type="checkbox" name="clear:${esc(c.key)}">${L('清除已保存的值','保存済みの値を削除','Remove the saved value')}</label>`:'');
}
function pluginHtml(p){
  if(!p.version)return `<details ${opened.has(p.name)?'open':''} data-plugin="${esc(p.name)}"><summary>${esc(p.name)} · ${statusLabel(p.status)}</summary><p class="form-error">${esc(p.problem)}</p></details>`;
  const usable=p.status==='loaded';
  return `<details ${opened.has(p.name)?'open':''} data-plugin="${esc(p.name)}"><summary>${esc(text(p.title))} · ${esc(p.version)} · ${statusLabel(p.status)} · ${p.enabled?L('已启用','有効','Enabled'):L('未启用','無効','Disabled')}${p.enabled&&p.health?' · '+healthLabel(p.health):''}${p.enabled&&p.unmet.length?' · '+L('缺数据来源','データ提供元なし','data source missing'):''}</summary>
  <p>${esc(text(p.description))}</p>
  <p class="muted">${esc(p.name)} · ${typeLabel(p.type)} · ${p.bundled?L('内置','同梱','Bundled'):L('第三方','サードパーティ','Third-party')}${p.license?' · '+esc(p.license):''} · ${L('支持核心版本','対応コアバージョン','Core versions')} ${esc(p.engine)}</p>
  ${p.problem?`<p class="form-error">${esc(p.problem)}</p>`:''}
  ${p.sources.map(s=>`<p class="${s.state==='ready'?'muted':'form-error'}" data-source="${esc(s.slot)}">${L('需要数据 ','必要なデータ ','Needs data ')}${esc(s.slot)}：${s.state==='ready'?L('来自 ','提供元 ','source: ')+pluginTitle(s.provider):slotProblem(s.state)+L('。数据来源就绪之前，这个插件的工具不可用。','。提供元が整うまで、このプラグインのツールは利用できません。','. Until a source is in place this plugin\'s tools are unavailable.')}</p>`).join('')}
  ${p.provides.length?`<p class="muted">${L('提供数据：','提供データ：','Provides: ')}${esc(p.provides.join(', '))}</p>`:''}
  ${p.health?`<p class="${p.health.ok?'muted':'form-error'}" data-health>${L('上次连接检查：','前回の接続チェック：','Last connection check: ')}${healthLabel(p.health)} · ${esc(when(p.health.checked))}${p.health.message?' · '+esc(translateMessage(p.health.message,lang)):''}</p>`:''}
  ${p.enabled&&p.pages.length?`<p>${p.pages.map(page=>`<a href="${esc(page.href)}">${esc(text(page.title))}</a>`).join(' · ')}</p>`:''}
  ${p.tools.length?`<h3>${L('工具','ツール','Tools')}</h3><ul>${p.tools.map(t=>`<li>${esc(text(t.title))} <span class="muted">${esc(t.name)} · ${t.readOnly?L('只读','読み取り専用','Read-only'):L('写操作（需审批）','書き込み（承認が必要）','Write (needs approval)')} · ${t.access==='all'?L('全员可用','全員','All members'):L('仅管理员和编辑者','管理者・編集者のみ','Admins and editors')}</span></li>`).join('')}</ul>`:''}
  <form data-action="save" data-name="${esc(p.name)}"><h3>${L('设置','設定','Settings')}</h3>
   <label class="check"><input type="checkbox" name="enabled" ${p.enabled?'checked':''} ${usable?'':'disabled'}>${L('为本企业启用','この企業で有効にする','Enable for this company')}</label>
   ${p.credentials.map(c=>credentialField(p,c)).join('')}
   ${p.hasTools||p.provides.length?`<label class="check"><input type="checkbox" name="allowCloud" ${p.allowCloud?'checked':''} ${isOwner()?'':'disabled'}>${L('允许把本插件的数据发送给云端模型','このプラグインのデータをクラウドモデルへ送信することを許可','Allow this plugin\'s data to be sent to a cloud model')}</label><p class="field-help">${L('包括本插件工具返回的数据，以及其他插件通过它读取的数据。只在企业使用云端模型时有影响：不勾选时，助手使用云端模型就不能调用用到这些数据的工具。使用内网模型不受此项限制。','このプラグインのツール結果と、他のプラグインがこのプラグイン経由で読み取るデータが対象です。クラウドモデルを使用する場合のみ影響します。オフの場合、クラウドモデル使用時にこれらのデータを使うツールは呼び出せません。社内モデルには影響しません。','Covers the results of this plugin\'s tools and the data other plugins read through it. Only matters when the company uses a cloud model: while off, assistants on a cloud model cannot call tools that use this data. Local models are not affected.')}${isOwner()?'':' '+L('这一项由企业管理员决定。','この項目は企業管理者が決定します。','This is decided by the company administrator.')}</p>`:''}
   ${p.credentials.length?`<p class="field-help">${L('请使用专用的最小权限账号。密钥加密保存，不会显示，也不会发送给模型。','専用の最小権限アカウントを使用してください。キーは暗号化して保存され、表示もモデルへの送信もされません。','Use a dedicated least-privilege account. Secrets are stored encrypted, never shown again, and never sent to the model.')}</p>`:''}
   <button ${usable||p.enabled?'':'disabled'}>${L('保存','保存','Save')}</button></form>
  ${p.enabled&&p.canTest?`<form data-action="test" data-name="${esc(p.name)}"><button class="secondary">${L('测试连接','接続テスト','Test connection')}</button><span data-result class="muted"></span></form>`:''}
  ${isOwner()&&!p.enabled&&p.canPurge?`<form data-action="purge" data-name="${esc(p.name)}"><h3>${L('清除本企业在此插件中的数据','この企業のプラグインデータを削除','Remove this company\'s data in the plugin')}</h3><label>${L('输入插件名称确认','確認のためプラグイン名を入力','Type the plugin name to confirm')}<input name="confirm" required autocomplete="off"></label><button class="secondary">${L('清除数据','データを削除','Remove data')}</button></form>`:''}
  </details>`;
}
// Grouped by what they are for; enabled ones first. Chat apps used in China come after the others.
const LATER=['wecom','dingtalk','wechat-mp'];
function pluginGroups(){
  const groups=[['feature',L('业务功能','業務機能','Features')],['datasource',L('数据来源','データ連携','Data sources')],['channel',L('聊天软件','チャットアプリ','Chat apps')]];
  const rank=p=>(p.enabled?0:2)+(LATER.includes(p.name)?1:0);
  const seen=new Set();
  const html=groups.map(([type,title])=>{
    const list=state.plugins.filter(p=>(p.type||'feature')===type).sort((a,b)=>rank(a)-rank(b));
    list.forEach(p=>seen.add(p.name));
    return list.length?`<h2 class="plugin-group">${title}</h2>${list.map(pluginHtml).join('')}`:'';
  }).join('');
  const rest=state.plugins.filter(p=>!seen.has(p.name));
  return html+(rest.length?`<h2 class="plugin-group">${L('其他','その他','Other')}</h2>${rest.map(pluginHtml).join('')}`:'');
}
const SLOT_NAME={data_tables:L('数据表里的数据','データ表のデータ','Data table records')};
function slotHtml(s){
  const options=[...s.candidates];
  // A chosen source that is disabled now is still shown, so that the choice is visible.
  if(s.bound&&!options.some(c=>c.name===s.bound))options.push({name:s.bound,missing:true});
  const status=s.state==='ready'?`${L('来自 ','提供元 ','From ')}${pluginTitle(s.provider)}${s.bound?L('（已指定）','（指定済み）',' (chosen)'):L('（自动：唯一的来源）','（自動：唯一の提供元）',' (automatic: the only source)')}`:slotProblem(s.state);
  return `<article class="message" data-slot="${esc(s.slot)}"><h3>${esc(SLOT_NAME[s.slot]||s.slot)}</h3>
  <p class="${s.state==='ready'||!s.consumers.length?'muted':'form-error'}" data-status>${status}</p>
  <p class="muted">${L('使用这类数据的插件：','このデータを使うプラグイン：','Plugins using this data: ')}${s.consumers.length?s.consumers.map(pluginTitle).join(L('、','、',', ')):L('无','なし','none')}</p>
  ${options.length?`<form data-action="bind" data-slot="${esc(s.slot)}"><label>${L('来源','提供元','Source')}<select name="plugin"><option value="">${L('自动（只有一个来源时使用它）','自動（提供元が1つの場合に使用）','Automatic (use the only source)')}</option>${options.map(c=>`<option value="${esc(c.name)}" ${c.name===s.bound?'selected':''} ${c.missing?'disabled':''}>${pluginTitle(c.name)}${c.missing?L('（未启用）','（無効）',' (not enabled)'):''}</option>`).join('')}</select></label><button class="secondary">${L('保存','保存','Save')}</button></form>`:''}</article>`;
}
// Hot-plug packs: plugged in and taken out while the server runs (docs/HOT-PLUG.md).
const packStatus=p=>({
  loaded:L('已装入','装着済み','Plugged in'),
  unapproved:L('未装入','未装着','Not plugged in'),
  changed:L('文件有变化，需重新确认','ファイル変更あり・再確認が必要','Files changed: confirm again'),
  failed:L('装入失败','装着に失敗','Failed to load'),
  invalid:L('清单无效','マニフェストが無効','Invalid manifest'),
  incompatible:L('版本不兼容','バージョン非互換','Incompatible version'),
  stopping:L('正在卸下','取り外し中','Being taken out'),
})[p.status]||p.status;
const short=d=>esc(String(d||'').slice(0,12));
function packHtml(p){
  const d=p.declares,loaded=p.status==='loaded',canPlug=packs.admin&&!p.missing&&(loaded?!!p.onDisk&&!p.onDisk.problem&&p.onDisk.status!=='incompatible':!!d&&p.status!=='incompatible'&&p.status!=='stopping');
  const target=loaded?p.onDisk:p,hasData=p.tables>0||p.companies>0;
  return `<details ${opened.has('pack:'+p.name)?'open':''} data-plugin="pack:${esc(p.name)}" data-pack="${esc(p.name)}"><summary>${esc(text(p.title)||p.name)}${p.version?' · '+esc(p.version):''} · <span data-pack-status>${packStatus(p)}</span>${loaded&&p.onDisk?' · '+L('文件夹里有新文件','フォルダーに新しいファイルあり','newer files in the folder'):''}</summary>
  ${p.description?`<p>${esc(text(p.description))}</p>`:''}
  ${p.problem&&!loaded?`<p class="${p.status==='unapproved'?'muted':'form-error'}">${esc(translateMessage(p.problem,lang))}</p>`:''}
  <p class="muted">${esc(p.name)}${p.digest?' · '+L('文件指纹 ','ファイルの指紋 ','file digest ')+`<code title="${esc(p.digest)}">${short(p.digest)}</code>`:''} · ${L('启用的企业 ','有効にしている企業 ','companies using it: ')}${p.companies} · ${L('数据表 ','データテーブル ','tables: ')}${p.tables}</p>
  ${d?`<p class="muted">${L('它声明要用到：','宣言している内容：','It declares: ')}${[d.resources.length?L('接口 ','API ','API ')+esc(d.resources.join(', ')):'',d.pages?L('页面 ','ページ ','pages ')+d.pages:'',d.tools.length?L('工具 ','ツール ','tools ')+d.tools.length+L('（','（',' (')+(d.tools.every(t=>t.readOnly)?L('全部只读','すべて読み取り専用','all read-only'):L('含写操作，需审批','書き込みあり・承認が必要','some write, with approval'))+L('）','）',')'):'',d.requires.length?L('读取数据 ','読み取るデータ ','reads ')+esc(d.requires.join(', ')):'',d.events?L('事件 ','イベント ','events ')+d.events:''].filter(Boolean).join(L('；','；','; '))||L('无','なし','nothing')}。${L('扩展包拿不到数据库、密钥和登录信息，只能用自己的数据表。','拡張パックはデータベース・鍵・ログイン情報に触れられず、自分のテーブルだけを使います。','A pack cannot reach the database, keys or sign-in data; it only has its own tables.')}</p>`:''}
  ${p.missing?`<p class="form-error">${L('服务器上的文件夹已经不在了。它还在按装入时的那份运行；卸下之后就没有了。','サーバー上のフォルダーがなくなっています。装着時のコピーで動作中で、取り外すと消えます。','Its folder is gone from the server. It still runs from the copy taken when it was plugged in; once taken out it is gone.')}</p>`:''}
  ${loaded&&p.onDisk?`<p class="form-error" data-pack-ondisk>${L('文件夹里的文件和正在运行的不一样了','フォルダー内のファイルが実行中のものと異なります','The files in the folder differ from what is running')}${p.onDisk.version?L('（文件夹里是 ','（フォルダー内は ',' (the folder has ')+esc(p.onDisk.version)+L('，指纹 ','、指紋 ',', digest ')+`<code>${short(p.onDisk.digest)}</code>`+L('）','）',')'):''}。${L('正在运行的仍是确认过的那份，不受影响。','実行中は確認済みのコピーのままで、影響はありません。','What runs is still the confirmed copy.')}${p.onDisk.problem?' '+esc(translateMessage(p.onDisk.problem,lang)):''}</p>`:''}
  ${canPlug?`<form data-action="pack-plug" data-name="${esc(p.name)}" data-digest="${esc(target.digest)}"><label class="check"><input type="checkbox" name="sure" required>${L('我确认装入这份文件：','このファイルを装着します：','I confirm plugging in these files: ')}${esc(p.name)} ${esc(target.version||'')}${L('，指纹 ','、指紋 ',', digest ')}<code>${short(target.digest)}</code></label><p class="field-help">${L('装入后不用重启就能用。它对这台服务器上的所有企业可见，但每家企业要自己在上面的插件列表里启用。','再起動なしで使えるようになります。このサーバーの全企業に表示されますが、各企業が上のプラグイン一覧で有効にする必要があります。','It works without a restart. Every company on this server can see it; each switches it on for itself in the list above.')}</p><button>${loaded?L('更新到文件夹里的这份','フォルダー内のファイルに更新','Update to the files in the folder'):L('装入','装着する','Plug in')}</button></form>`:''}
  ${packs.admin&&(loaded||hasData)?`<form data-action="pack-unplug" data-name="${esc(p.name)}" data-loaded="${loaded?1:0}"><h3>${loaded?L('卸下','取り外す','Take out'):L('删除它留下的数据','残っているデータを削除','Remove the data it left')}</h3>
   <p class="field-help">${loaded?L('卸下后它的页面、接口和工具马上不能用，不用重启。数据默认留着，再装入时各企业和原来一样。','取り外すとページ・API・ツールがすぐ使えなくなります（再起動不要）。データは既定で残り、再装着すれば元どおりです。','Its pages, API and tools stop at once, without a restart. Its data stays by default, so plugging it in again restores every company.'):L('这个扩展包没有装入，但它的数据还在。','この拡張パックは装着されていませんが、データは残っています。','This pack is not plugged in, but its data is still here.')}</p>
   ${loaded?`<label class="check"><input type="checkbox" name="purge">${L('同时删除它的全部数据（'+p.tables+' 张表和各企业的设置），不能恢复','データもすべて削除する（テーブル '+p.tables+' 個と各企業の設定）。元に戻せません','Also remove all its data ('+p.tables+' tables and every company\'s settings). This cannot be undone')}</label>`:''}
   <label>${L('输入扩展包名称确认','確認のため拡張パック名を入力','Type the pack name to confirm')}<input name="confirm" required autocomplete="off" placeholder="${esc(p.name)}"></label><button class="secondary">${loaded?L('卸下','取り外す','Take out'):L('删除数据','データを削除','Remove data')}</button></form>`:''}
  ${packs.admin&&!loaded&&!p.missing&&p.status!=='stopping'?`<form data-action="pack-remove" data-name="${esc(p.name)}"><h3>${L('删除服务器上的文件','サーバー上のファイルを削除','Delete the files on the server')}</h3>
   <p class="field-help">${L('把这个扩展包的文件夹从服务器上删掉，列表里就没有它了。以后要用，重新上传或放进文件夹即可。','この拡張パックのフォルダーをサーバーから削除し、一覧からも消えます。また使うときは、もう一度アップロードするかフォルダーに置いてください。','Deletes this pack\'s folder from the server, and it leaves this list. To use it again, upload it or place the folder again.')}${hasData?L('它的数据默认留着，重新装入后还在。','データは既定で残り、再装着すると元どおりです。',' Its data stays by default and is back when it is plugged in again.'):''}</p>
   ${hasData?`<label class="check"><input type="checkbox" name="purge">${L('同时删除它留下的全部数据（'+p.tables+' 张表和各企业的设置），不能恢复','残っているデータもすべて削除する（テーブル '+p.tables+' 個と各企業の設定）。元に戻せません','Also remove all the data it left ('+p.tables+' tables and every company\'s settings). This cannot be undone')}</label>`:''}
   <label>${L('输入扩展包名称确认','確認のため拡張パック名を入力','Type the pack name to confirm')}<input name="confirm" required autocomplete="off" placeholder="${esc(p.name)}"></label><button class="secondary">${L('删除文件','ファイルを削除','Delete files')}</button></form>`:''}
  </details>`;
}
function packsHtml(){
  if(!packs.available)return '';
  return `<section class="panel" id="packs"><h2>${L('扩展包（热插拔）','拡張パック（ホットプラグ）','Packs (hot-plug)')}</h2>
  <p class="muted">${L('放在服务器 ','サーバーの ','Folders placed in ')}<code>${esc(packs.folder)}/</code>${L(' 文件夹里的扩展包，可以在运行中装入和卸下，不用重启。装入前请核对名称、版本和文件指纹；装入后文件再有变化，运行的仍是确认过的那一份。',' フォルダーに置いた拡張パックは、稼働中に装着・取り外しができます（再起動不要）。装着前に名称・バージョン・ファイルの指紋を確認してください。装着後にファイルが変わっても、動くのは確認済みのコピーです。',' on the server can be plugged in and taken out while it runs. Check the name, version and file digest first; if the files change later, what runs is still the confirmed copy.')}</p>
  ${packs.admin?'':`<p class="muted" data-pack-readonly>${L('装入和卸下影响这台服务器上的所有企业，只有安装时建立的第一家企业的管理员可以操作。','装着と取り外しはこのサーバーの全企業に影響するため、導入時に作成した最初の企業の管理者だけが操作できます。','Plugging in and taking out affects every company on this server, so only an administrator of the first company set up here may do it.')}</p>`}
  ${packs.packs.length?packs.packs.map(packHtml).join(''):`<p data-pack-empty>${packs.admin&&packs.upload?L('这台服务器上还没有扩展包。在下面上传扩展包的压缩包，或把扩展包的文件夹放进服务器后点“重新扫描”。','このサーバーにはまだ拡張パックがありません。下から拡張パックの zip をアップロードするか、フォルダーをサーバーに置いて「再スキャン」を押してください。','No packs on this server yet. Upload a pack archive below, or place a pack folder on the server and press “Scan again”.'):L('文件夹里还没有扩展包。把扩展包的文件夹放进去，再点“重新扫描”。','フォルダーに拡張パックがありません。拡張パックのフォルダーを置いてから「再スキャン」を押してください。','No packs in the folder yet. Put a pack folder there, then press “Scan again”.')}</p>`}
  ${packs.issues.map(i=>`<p class="form-error">${esc(i.name)}：${esc(translateMessage(i.problem,lang))}</p>`).join('')}
  <form data-action="pack-scan"><button class="secondary">${L('重新扫描','再スキャン','Scan again')}</button><span data-result class="muted"></span></form>
  ${packs.admin?(packs.upload?`<form data-action="pack-upload"><h3>${L('上传扩展包','拡張パックをアップロード','Upload a pack')}</h3>
   <p class="field-help">${L('选扩展包那一个文件夹的压缩包（.zip，最大 8 MB）。上传只是把文件放到服务器，不会运行里面的代码；上传后先核对名称、版本和文件指纹，再点“装入”。同名的扩展包会被新文件替换，正在运行的那份不受影响。','拡張パックのフォルダーを圧縮した zip（最大 8 MB）を選びます。アップロードはファイルをサーバーに置くだけで、中のコードは実行されません。名称・バージョン・ファイルの指紋を確認してから「装着する」を押してください。同名の拡張パックは新しいファイルに置き換わりますが、実行中のものには影響しません。','Choose the .zip of the pack\'s folder (up to 8 MB). Uploading only places the files on the server and runs none of their code; check the name, version and file digest, then press “Plug in”. A pack of the same name is replaced by the new files; what is running is not affected.')}</p>
   <label>${L('压缩包','zip ファイル','Archive')}<input type="file" name="file" accept=".zip,application/zip" required></label>
   <label>${L('当前登录密码','現在のログインパスワード','Your current password')}<input type="password" name="currentPassword" required maxlength="200" autocomplete="current-password"></label>
   <p class="field-help">${L('上传是把代码放到服务器上的一步，所以要再输一次密码。','アップロードはコードをサーバーに置く操作のため、パスワードをもう一度入力します。','Uploading puts code on the server, so the password is asked once more.')}</p>
   <button>${L('上传','アップロード','Upload')}</button></form>`:`<p class="muted" data-pack-noupload>${packs.uploadBlocked?L('服务器上的扩展包文件夹现在不能写入，所以页面上传用不了。请让管理服务器的人把这个文件夹设成知筑可写（做法见 docs/HOT-PLUG.md），之后刷新本页。','サーバーの拡張パックのフォルダーに書き込めないため、ページからのアップロードは使えません。サーバーの管理者に、このフォルダーを知筑が書き込めるように設定してもらい（手順は docs/HOT-PLUG.md）、このページを再読み込みしてください。','The pack folder on the server cannot be written to, so uploading from this page does not work. Ask whoever runs the server to make the folder writable for zhizhu (see docs/HOT-PLUG.md), then reload this page.'):L('这台服务器关闭了页面上传：扩展包只能由能登录服务器的人放进文件夹。','このサーバーではページからのアップロードが無効です。拡張パックはサーバーにログインできる人がフォルダーに置きます。','Uploading from this page is switched off on this server: a pack is placed in the folder by someone who can sign in to the server.')}</p>`):''}
  </section>`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('插件','プラグイン','Plugins')+' · 知筑';
  root.innerHTML=`<header><strong>${L('插件','プラグイン','Plugins')}</strong><nav><a href="/maintenance">${L('实施维护','導入・保守','Maintenance')}</a>${isOwner()?`<a href="/">${L('工作台','管理画面','Workbench')}</a><a href="/agent">${L('工具调用','ツール呼び出し','Tool use')}</a><a href="/operations">${L('运营设置','運用設定','Operations')}</a>`:`<a href="/account">${L('账号','アカウント','Account')}</a>`}<select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <section class="panel"><h1>${pageName('plugins',lang)}</h1>
  <p class="muted">${L('核心版本','コアバージョン','Core version')} ${esc(state.coreVersion)}。${L('第三方插件需由实施维护人员在服务器上审核后才会加载；审核后文件有任何变化都要重新审核。','サードパーティのプラグインは、導入担当者がサーバー上で承認した後にのみ読み込まれます。承認後にファイルが変わると再承認が必要です。','Third-party plugins load only after an operator approves them on the server; any later file change requires a new approval.')}</p>
  ${state.plugins.length?pluginGroups():`<p>${L('没有发现插件。','プラグインが見つかりません。','No plugins found.')}</p>`}
  ${state.plugins.some(p=>p.enabled&&p.canTest)?`<form data-action="check-all"><button class="secondary">${L('检查全部连接','すべての接続をチェック','Check all connections')}</button><span data-result class="muted"></span></form>`:''}</section>
  ${packsHtml()}
  <section class="panel"><h2>${L('数据来源','データの提供元','Data sources')}</h2>
  <p class="muted">${L('功能插件只声明需要哪一类数据，不关心数据从哪个系统来；数据源插件声明提供哪一类数据。这里决定每类数据用哪个插件作来源。一类数据只有一个来源时自动使用它；有多个时需要指定。指定的来源被停用后不会自动换成别的。','機能プラグインは必要なデータの種別だけを宣言し、どのシステムから来るかは関知しません。データソースプラグインは提供するデータの種別を宣言します。ここで、種別ごとにどのプラグインを提供元にするかを決めます。提供元が1つだけなら自動で使用し、複数ある場合は指定が必要です。指定した提供元が無効になっても、自動で別の提供元には切り替わりません。','A feature plugin only declares which category of data it needs, not which system it comes from; a data-source plugin declares which category it provides. This decides which plugin is the source of each category. A single source is used automatically; with several, one has to be chosen. A chosen source that gets disabled is not replaced automatically.')}</p>
  ${state.slots.length?state.slots.map(slotHtml).join(''):`<p>${L('已启用的插件没有声明数据类别。','有効なプラグインはデータ種別を宣言していません。','The enabled plugins declare no data categories.')}</p>`}</section></main>`;
}
async function load(){const generation=++epoch,[result,packed]=await Promise.all([api(base()),api(base()+'/packs').catch(()=>({available:false,packs:[],issues:[]}))]);if(generation!==epoch)return;state=result;packs=packed;render();}
root.addEventListener('toggle',e=>{const name=e.target.dataset?.plugin;if(name)e.target.open?opened.add(name):opened.delete(name);},true);
root.addEventListener('change',async e=>{
  if(busy)return;
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);opened=new Set();await load();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target;
  if(busy||!beginForm(f))return;
  busy=true;notice.textContent='';
  try{
    const form=new FormData(f),action=f.dataset.action,p=state.plugins.find(x=>x.name===f.dataset.name);
    if(action==='save'){
      const config={},secrets={},clear=[];
      for(const [key,value] of form){
        if(key.startsWith('config:'))config[key.slice(7)]=value;
        if(key.startsWith('secret:')&&value)secrets[key.slice(7)]=value;
        if(key.startsWith('clear:'))clear.push(key.slice(6));
      }
      await api(base()+'/'+p.name,'PUT',{revision:p.revision,enabled:form.has('enabled'),...((p.hasTools||p.provides.length)&&isOwner()?{allowCloud:form.has('allowCloud')}:{}),config,secrets,clear:clear.filter(key=>!secrets[key])});
      await load();notice.textContent=L('已保存','保存しました','Saved');
    }
    if(action==='test'){
      const result=await api(base()+'/'+p.name+'/test','POST',{});
      f.querySelector('[data-result]').textContent=' '+(result.message||L('连接正常','接続できました','Connection OK'));
    }
    if(action==='bind'){
      await api(base()+'/slots/'+f.dataset.slot,'PUT',{plugin:form.get('plugin')||null});
      await load();notice.textContent=L('已保存','保存しました','Saved');
    }
    if(action==='check-all'){
      const {results}=await api(base()+'/check','POST',{});
      await load();
      notice.textContent=results.length?results.map(r=>pluginTitleText(r.plugin)+'：'+healthLabel(r)).join(L('；','；','; ')):L('没有可以检查的连接','チェックできる接続がありません','No connections to check');
    }
    if(action==='pack-scan'){
      await api(base()+'/packs/scan','POST',{});
      await load();notice.textContent=L('已重新扫描','再スキャンしました','Scanned again');
    }
    if(action==='pack-plug'){
      const result=await api(base()+'/packs/'+encodeURIComponent(f.dataset.name)+'/plug','POST',{digest:f.dataset.digest});
      opened.add('pack:'+f.dataset.name);
      await load();
      notice.textContent=result.plugged?L('已装入，不用重启。原来启用着的企业照旧启用；第一次装入时，在上面的插件列表里为本企业启用。','装着しました（再起動不要）。有効にしていた企業はそのまま有効です。初めて装着したときは、上のプラグイン一覧でこの企業に有効化してください。','Plugged in, no restart needed. Companies that had it switched on still do; the first time, switch it on for this company in the list above.'):L('没有装入：','装着できませんでした：','Not plugged in: ')+translateMessage(result.problem,lang);
    }
    if(action==='pack-unplug'){
      const loaded=f.dataset.loaded==='1',result=await api(base()+'/packs/'+encodeURIComponent(f.dataset.name)+'/unplug','POST',{confirm:String(form.get('confirm')||'').trim(),purge:loaded?form.has('purge'):true});
      await load();
      notice.textContent=result.purged?L('已卸下，数据已删除（'+result.tables+' 张表）','取り外し、データを削除しました（テーブル '+result.tables+' 個）','Taken out and its data removed ('+result.tables+' tables)'):L('已卸下，数据保留','取り外しました（データは保持）','Taken out; its data was kept');
    }
    if(action==='pack-upload'){
      const file=form.get('file');
      if(!(file instanceof File)||!file.size)throw Error(L('请选择扩展包的压缩包（.zip）','拡張パックの zip を選んでください','Choose the pack archive (.zip)'));
      if(file.size>8*1024*1024)throw Error(L('压缩包超过 8 MB','zip が 8 MB を超えています','The archive is larger than 8 MB'));
      const bytes=new Uint8Array(await file.arrayBuffer());
      let binary='';
      for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
      const {uploaded}=await api(base()+'/packs/upload','POST',{file:btoa(binary),currentPassword:String(form.get('currentPassword')||'')});
      opened.add('pack:'+uploaded.name);
      await load();
      notice.textContent=L('已上传 ','アップロードしました：','Uploaded ')+uploaded.name+' '+uploaded.version+L('（'+uploaded.files+' 个文件，指纹 ','（ファイル '+uploaded.files+' 個、指紋 ',' ('+uploaded.files+' files, digest ')+uploaded.digest.slice(0,12)+L('）。','）。','). ')+(uploaded.running?L('正在运行的还是原来那份；核对新指纹后点“更新到文件夹里的这份”。','実行中は元のコピーのままです。新しい指紋を確認して「フォルダー内のファイルに更新」を押してください。','What is running is still the earlier copy; check the new digest, then press “Update to the files in the folder”.'):L('还没有装入：核对指纹后点“装入”。','まだ装着されていません。指紋を確認して「装着する」を押してください。','It is not plugged in yet: check the digest, then press “Plug in”.'));
      document.querySelector('[data-pack="'+CSS.escape(uploaded.name)+'"]')?.scrollIntoView({block:'nearest'});
    }
    if(action==='pack-remove'){
      const result=await api(base()+'/packs/'+encodeURIComponent(f.dataset.name)+'/remove','POST',{confirm:String(form.get('confirm')||'').trim(),purge:form.has('purge')});
      await load();
      notice.textContent=result.purged?L('文件已删除，数据也已删除（'+result.tables+' 张表）','ファイルとデータを削除しました（テーブル '+result.tables+' 個）','Files deleted and its data removed ('+result.tables+' tables)'):L('文件已从服务器删除','ファイルをサーバーから削除しました','Files deleted from the server');
    }
    if(action==='purge'){
      await api(base()+'/'+p.name+'/data','DELETE',{confirm:form.get('confirm')});
      await load();notice.textContent=L('数据已清除','データを削除しました','Data removed');
    }
  }catch(error){formError(f,error);}
  finally{busy=false;endForm(f);}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role==='owner'||x.role==='implementer');
  if(!spaces.length)throw Error(L('需要企业管理员或实施维护权限','企業管理者または導入・保守担当の権限が必要です','Company administrator or maintenance permission is required'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){root.textContent=error.message;}
