// Page of the ERP connector. Same origin as the core: it calls the plugin's interface as the signed-in person.
// Everything that comes from data is escaped. What a person sees depends on the role: members see the factories
// they are allowed to, administrators also run the queue and the connections, the owner sets everything up.
import {esc} from '/ui/primitives.js';
import {logWords} from '/plugins/erp/log-words.js';
import {createWizard} from '/plugins/erp/wizard.js';
import {confirmBox} from '/ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN';
if(!LANGS.includes(lang))lang='zh-CN';
document.documentElement.lang=lang;
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const root=document.querySelector('#erp'),notice=document.querySelector('#notice');
let tenant='',spaces=[],data=null,tab='overview',editing='',adapterDraft='demo',shown=null;
let scanFilter={status:'',factory:''},stockFilter={q:'',factory:''};
let scans=[],items=[],barcodes=[],logs=[],members=[],access=[];

// The plugin answers in Chinese. Japanese and English for every message it can send; a test checks MESSAGES are all here.
const MESSAGES=[
  ['只有企业负责人可以修改 ERP 连接、工厂和设备','ERP 連携・工場・端末を変更できるのは企業の責任者だけです','Only the company owner can change ERP connections, factories and devices'],
  ['只有管理员和编辑者可以管理 ERP 连接器','ERP 連携を管理できるのは管理者と編集者だけです','Only administrators and editors can manage the ERP connector'],
  ['没有这个工厂或仓库','この工場または倉庫はありません','This factory or warehouse does not exist'],
  ['编码应为 1–40 个字母、数字、短横线、下划线或点','コードは英数字・ハイフン・下線・ピリオドで 1〜40 文字にしてください','A code needs 1–40 letters, digits, hyphens, underscores or dots'],
  ['名称应为 1–60 个字','名前は 1〜60 文字にしてください','A name needs 1–60 characters'],
  ['类型应为工厂或仓库；仓库要属于一个工厂','種類は工場か倉庫です。倉庫はいずれかの工場に属します','The kind is factory or warehouse; a warehouse belongs to a factory'],
  ['已有相同编码的工厂或仓库','同じコードの工場または倉庫があります','A factory or warehouse with this code exists'],
  ['这个工厂或仓库还有仓库、设备、连接或扫描记录，不能删除','この工場・倉庫には倉庫・端末・連携・読み取り記録があるため削除できません','This factory or warehouse still has warehouses, devices, connections or scans and cannot be deleted'],
  ['工厂和仓库数量已达上限','工場と倉庫の数が上限に達しました','The limit of factories and warehouses is reached'],
  ['连接名称应为 1–60 个字','連携の名前は 1〜60 文字にしてください','A connection name needs 1–60 characters'],
  ['连接方式无效','連携方式が無効です','Invalid way of connecting'],
  ['没有这个连接','この連携はありません','This connection does not exist'],
  ['连接数量已达上限','連携の数が上限に達しました','The limit of connections is reached'],
  ['连接设置无效','連携の設定が無効です','Invalid connection settings'],
  ['同步间隔应为 10–3600 秒','同期間隔は 10〜3600 秒にしてください','The sync interval must be 10–3600 seconds'],
  ['这个工厂已经有一个 ERP 连接','この工場にはすでに ERP 連携があります','This factory already has an ERP connection'],
  ['已经有一个服务全公司的 ERP 连接，其他连接要指定工厂','全社向けの ERP 連携がすでにあります。ほかの連携には工場を指定してください','There is already a company-wide ERP connection; other connections need a factory'],
  ['没有这个设备，或设备已停用','この端末はないか、停止されています','This device does not exist or has been disabled'],
  ['设备名称应为 1–60 个字','端末名は 1〜60 文字にしてください','A device name needs 1–60 characters'],
  ['设备要绑定一个工厂和它下面的一个仓库','端末には工場と、その工場の倉庫を 1 つ指定してください','A device needs a factory and one of its warehouses'],
  ['设备数量已达上限','端末の数が上限に達しました','The limit of devices is reached'],
  ['条码应为 1–80 个字','バーコードは 1〜80 文字にしてください','A barcode needs 1–80 characters'],
  ['物料编码应为 1–60 个字','品目コードは 1〜60 文字にしてください','An item code needs 1–60 characters'],
  ['这个条码已经有对应的物料','このバーコードにはすでに品目が対応付けられています','This barcode is already mapped to an item'],
  ['条码对照已达上限','バーコード対応表が上限に達しました','The limit of barcode mappings is reached'],
  ['没有这条条码对照','このバーコード対応はありません','This barcode mapping does not exist'],
  ['扫描内容无效','読み取り内容が無効です','Invalid scan'],
  ['数量须为大于 0 的数字','数量は 0 より大きい数値にしてください','The quantity must be a number above 0'],
  ['方向应为入库或出库','入庫か出庫を選んでください','Choose receipt or issue'],
  ['没有这条扫描记录','この読み取り記録はありません','This scan does not exist'],
  ['这条记录已经同步，不能重试','この記録は同期済みのため再試行できません','This scan is already synced and cannot be retried'],
  ['条码没有对应的物料，已记下，等管理员补上对照后自动同步','バーコードに対応する品目がありません。記録済みで、管理者が対応付けると自動で同期します','The barcode has no item yet. The scan is kept and syncs once an administrator maps it'],
  ['这个工厂还没有可用的 ERP 连接','この工場にはまだ使える ERP 連携がありません','This factory has no working ERP connection yet'],
  ['你没有这个工厂的权限','この工場の権限がありません','You have no access to this factory'],
  ['调拨要有物料、数量和两个不同的仓库','移動には品目・数量・異なる 2 つの倉庫が必要です','A transfer needs an item, a quantity and two different warehouses'],
  ['数据已变化，请刷新后重试','データが変更されています。再読み込みしてからやり直してください','The data has changed. Reload and try again'],
  ['没有这条差异','この差異はありません','This difference does not exist'],
  ['这个 ERP 连接只能读取：请导出扫描记录，在 ERP 里导入','この ERP 連携は読み取り専用です。読み取り記録を出力して ERP に取り込んでください','This ERP connection is read-only: export the scans and import them into the ERP'],
  ['ERP 的接口地址无效','ERP の API アドレスが無効です','Invalid ERP API address'],
  ['ERP 的接口地址须为 http(s)，且不含账号密码','ERP の API アドレスは http(s) で、アカウントやパスワードを含めないでください','The ERP API address must be http(s) without user name or password'],
  ['认证方式无效','認証方式が無効です','Invalid authentication'],
  ['取令牌的地址无效','トークン取得アドレスが無効です','Invalid token address'],
  ['要填写“读取物料”的接口路径','「品目の読み取り」の API パスを入力してください','Enter the API path for reading items'],
  ['调拨单的请求模板不是有效的 JSON','移動伝票のリクエストテンプレートが有効な JSON ではありません','The transfer order template is not valid JSON'],
  ['写入的请求模板不是有效的 JSON','書き込みリクエストのテンプレートが有効な JSON ではありません','The write request template is not valid JSON'],
  ['数据库类型无效','データベースの種類が無効です','Invalid database type'],
  ['要填写数据库地址','データベースのアドレスを入力してください','Enter the database address'],
  ['文字编码应为 utf-8、shift_jis 或 gbk','文字コードは utf-8・shift_jis・gbk のいずれかです','The encoding must be utf-8, shift_jis or gbk'],
  ['导入文件的列只能是 ','取込ファイルの列に使えるのは次だけです：','Import file columns can only be: '],
  ['这种连接方式没有 webhook','この連携方式には webhook がありません','This way of connecting has no webhook'],
  ['接口不存在','API がありません','No such API'],
  ['查询只能是一条 SELECT 语句','クエリは SELECT 文 1 つだけです','The query must be a single SELECT statement'],
  ['文件夹名应为 1–60 个字，不能含斜杠和 : * ? " < > | 等字符','フォルダー名は 1〜60 文字で、スラッシュや : * ? " < > | などを含めないでください','A folder name needs 1–60 characters without slashes or : * ? " < > |'],
  ['文件夹名无效','フォルダー名が無効です','Invalid folder name'],
  ['演示 ERP 设为“停机”','デモ ERP は「停止中」に設定されています','The demo ERP is set to "down"'],
  ['演示 ERP：库存不足，不能出库','デモ ERP：在庫不足のため出庫できません','Demo ERP: not enough stock to issue'],
  ['演示 ERP 里没有物料 ','デモ ERP に品目がありません：','The demo ERP has no item '],
  ['ERP 暂时不可用（HTTP ','ERP が一時的に利用できません（HTTP ','The ERP is temporarily unavailable (HTTP '],
  ['连不上 ERP：','ERP に接続できません：','Cannot reach the ERP: '],
  ['连不上 ERPNext：','ERPNext に接続できません：','Cannot reach ERPNext: '],
  ['ERPNext 拒绝了认证或权限（HTTP ','ERPNext が認証または権限を拒否しました（HTTP ','ERPNext refused the credentials or permissions (HTTP '],
  ['ERPNext 暂时不可用（HTTP ','ERPNext が一時的に利用できません（HTTP ','ERPNext is temporarily unavailable (HTTP '],
  ['ERPNext 拒绝了请求（HTTP ','ERPNext がリクエストを拒否しました（HTTP ','ERPNext refused the request (HTTP '],
  ['Dolibarr 的站点地址无效','Dolibarr のサイトのアドレスが無効です','The Dolibarr site address is not valid'],
  ['Dolibarr 的站点地址须为 http(s)，且不含账号密码','Dolibarr のサイトのアドレスは http(s) で、アカウントやパスワードを含めないでください','The Dolibarr site address must be http(s), without a user or password'],
  ['还没有填 Dolibarr 的 API 密钥','Dolibarr の API キーが未入力です','The Dolibarr API key is missing'],
  ['连不上 Dolibarr：','Dolibarr に接続できません：','Cannot reach Dolibarr: '],
  ['Dolibarr 返回的数据超过 5 MB','Dolibarr の応答が 5 MB を超えました','The Dolibarr answer exceeds 5 MB'],
  ['在这个地址上找不到 Dolibarr 的接口：请检查站点地址（装在子目录里时要写到那个目录）','このアドレスに Dolibarr の API が見つかりません。サイトのアドレスを確認してください（サブフォルダーに設置した場合はそのフォルダーまで）','No Dolibarr API at this address: check the site address (including the folder it is installed in)'],
  ['Dolibarr 拒绝了认证或权限（HTTP 401）：请检查 API 密钥和这个用户的权限','Dolibarr が認証を拒否しました（HTTP 401）。API キーを確認してください','Dolibarr refused the credentials (HTTP 401): check the API key'],
  ['Dolibarr 拒绝了认证或权限（HTTP 403）：请检查 API 密钥和这个用户的权限','Dolibarr が権限を拒否しました（HTTP 403）。ユーザーの権限を確認してください','Dolibarr refused the permissions (HTTP 403): check what this user may do'],
  ['Dolibarr 拒绝了这笔出入库：','Dolibarr がこの入出庫を拒否しました：','Dolibarr refused this movement: '],
  ['Dolibarr 暂时不可用（HTTP ','Dolibarr が一時的に利用できません（HTTP ','Dolibarr is temporarily unavailable (HTTP '],
  ['Dolibarr 拒绝了请求（HTTP ','Dolibarr がリクエストを拒否しました（HTTP ','Dolibarr refused the request (HTTP '],
  ['Dolibarr 返回的不是 JSON：请检查站点地址，并确认已启用“API/Web 服务（REST）”模块','Dolibarr の応答が JSON ではありません。アドレスと、「API/Web サービス（REST）」モジュールが有効かを確認してください','Dolibarr did not answer with JSON: check the address and that the module “API/Web services (REST)” is on'],
  ['Dolibarr 没有返回仓库列表','Dolibarr が倉庫一覧を返しませんでした','Dolibarr returned no list of warehouses'],
  ['Dolibarr 没有返回产品列表','Dolibarr が商品一覧を返しませんでした','Dolibarr returned no list of products'],
  ['Dolibarr 里没有这个物料：','Dolibarr にこの品目がありません：','Dolibarr has no such item: '],
  ['Dolibarr 里没有这个仓库：','Dolibarr にこの倉庫がありません：','Dolibarr has no such warehouse: '],
  ['连不上数据库：','データベースに接続できません：','Cannot reach the database: '],
  ['ERP 拒绝了认证（HTTP ','ERP が認証を拒否しました（HTTP ','The ERP refused the credentials (HTTP '],
  ['ERP 拒绝了请求（HTTP ','ERP がリクエストを拒否しました（HTTP ','The ERP refused the request (HTTP '],
  ['ERP 返回的不是 JSON','ERP の応答が JSON ではありません','The ERP did not answer with JSON'],
  ['ERP 返回的数据超过 5 MB，请分页或缩小范围','ERP の応答が 5 MB を超えました。ページ分けするか範囲を絞ってください','The ERP answer exceeds 5 MB; use paging or a narrower range'],
  ['在 ERP 返回里找不到物料列表（列表位置：','ERP の応答に品目一覧が見つかりません（一覧の位置：','No item list in the ERP answer (list position: '],
  ['数据库拒绝了登录，请检查只读账号','データベースがログインを拒否しました。読み取り専用アカウントを確認してください','The database refused the login; check the read-only account'],
  ['数据库连接只读：扫描记录不写进 ERP 的数据库，请从页面导出后在 ERP 里导入','データベース連携は読み取り専用です。読み取り記録はページから出力して ERP に取り込んでください','The database connection is read-only: export the scans from this page and import them into the ERP'],
  ['查询被拒绝：只能读取，且账号要有这些表的读取权限','クエリが拒否されました。読み取りのみで、アカウントにテーブルの読み取り権限が必要です','The query was refused: reading only, and the account needs read access to these tables'],
  ['查询语句有误：','クエリに誤りがあります：','The query has an error: '],
  ['认证服务没有返回 access_token','認証サービスが access_token を返しませんでした','The authentication service returned no access_token'],
  ['还没有填“读取物料”的接口路径','「品目の読み取り」の API パスが未入力です','The API path for reading items is missing'],
  ['这个连接没有配置写入接口，扫描记录只能导出','この連携には書き込み API がないため、読み取り記録は出力のみです','This connection has no write API; scans can only be exported'],
  ['读取失败','読み取りに失敗しました','Reading failed'],
  ['发送失败','送信に失敗しました','Sending failed'],
  ['查询失败','照会に失敗しました','Lookup failed'],
  ['端口无效','ポート番号が正しくありません','The port is not valid'],
  ['要填写只读账号','読み取り専用アカウントを入力してください','Enter the read-only account'],
  ['请选择一张表','表を選んでください','Choose a table'],
  ['要选物料编码所在的列','品目コードの列を選んでください','Choose the item code column'],
  ['要选库存数量所在的列','在庫数の列を選んでください','Choose the stock quantity column'],
  ['要选物料表里的编码列','品目マスタのコード列を選んでください','Choose the code column of the item table'],
  ['MySQL 8 默认的登录方式要求加密连接：请把“加密连接”改为“加密并校验证书”，服务器用自签证书时选“加密但不校验证书”','MySQL 8 の既定のログイン方式は暗号化接続が必要です。「暗号化接続」を「暗号化して証明書を検証」に、自己署名証明書なら「暗号化（証明書は検証しない）」にしてください','MySQL 8 logs in over an encrypted connection by default: set Encryption to “Encrypted and verified”, or “Encrypted, certificate not checked” for a self-signed certificate'],
  ['没有这个数据库：请核对“库名”','このデータベースはありません。「DB 名」を確認してください','No such database: check the database name'],
  ['连不上数据库：找不到“','データベースに接続できません：アドレスが見つかりません「','Cannot reach the database: no such host “'],
  ['连不上数据库：连接超时，请检查地址、端口和防火墙','データベースに接続できません：タイムアウトしました。アドレス・ポート・ファイアウォールを確認してください','Cannot reach the database: timed out; check the host, port and firewall']
];
function tr(message){
  const text=String(message??'');
  if(lang==='zh-CN')return text;
  const i=lang==='ja'?1:2;
  let best=null;
  for(const row of MESSAGES)if(text.startsWith(row[0])&&(!best||row[0].length>best[0].length))best=row;
  return best?best[i]+text.slice(best[0].length):text;
}
// The answer of “test connection”: worded here from what it found, so it is not a Chinese sentence on a Japanese page.
function tested(r){
  const f=r?.facts;
  if(!r||r.ok===false||!f||lang==='zh-CN')return tr(r?.message||L('连接成功','接続できました','Connected'));
  const n=Number(f.count).toLocaleString(lang);
  if(f.folder)return L('',`フォルダーの準備ができました：${f.folder}（in に表ファイル ${n} 件）。読み取り記録は out に書き出します`,`The folder is ready: ${f.folder} (${n} table files in “in”); scans are written to “out”`);
  return L('',`接続できました${f.system?`（${f.system}）`:''}。${f.warehouses?.length?`倉庫：${f.warehouses.join('、')}。`:''}${n} 件を読み取りました${f.example?`（例：${f.example}）`:''}`,`Connected${f.system?` (${f.system})`:''}. ${f.warehouses?.length?`Warehouses: ${f.warehouses.join(', ')}. `:''}Read ${n} lines${f.example?` (for example ${f.example})`:''}`);
}
let noticeTimer;
function say(text){notice.textContent=text;clearTimeout(noticeTimer);if(text)noticeTimer=setTimeout(()=>{notice.textContent='';},7000);}
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json();
  if(!r.ok)throw Object.assign(Error(tr(v.error)),{raw:v.error});
  return v;
}
const base=()=>'/workspaces/'+tenant+'/erp';
const when=s=>s?new Date(s).toLocaleString(lang,{hour12:false}):'—';
const num=v=>v===null||v===undefined?'—':Number(v).toLocaleString(lang);
const options=(list,selected)=>list.map(([v,label])=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(label)}</option>`).join('');
const allSites=()=>(data?.factories||[]).flatMap(f=>[f,...f.warehouses.map(w=>({...w,factory:f}))]);
const siteName=id=>{const s=allSites().find(x=>x.id===id);return s?s.code+' '+s.name:'';};
const adapterLabel=a=>({demo:L('演示 ERP（虚构数据）','デモ ERP（架空データ）','Demo ERP (fictional data)'),rest:L('REST 接口','REST API','REST API'),erpnext:'ERPNext',dolibarr:'Dolibarr',files:L('文件交换（CSV / Excel）','ファイル連携（CSV / Excel）','File exchange (CSV / Excel)'),database:L('只读数据库','読み取り専用データベース','Read-only database')})[a]||a;
const statusLabel=s=>({pending:L('等待发送','送信待ち','Waiting'),synced:L('已写入 ERP','ERP に反映済み','In the ERP'),failed:L('失败','失敗','Failed'),manual:L('需人工导入','手動取込が必要','Import by hand'),exported:L('已人工导入','手動取込済み','Imported by hand'),unmapped:L('等条码对照','バーコード対応待ち','Barcode not mapped')})[s]||s;
const dirLabel=d=>d==='out'?L('出库','出庫','Issue'):L('入库','入庫','Receipt');
const badge=s=>`<span class="badge s-${esc(s)}">${esc(statusLabel(s))}</span>`;

function tabs(){
  const list=[['overview',L('概览','概要','Overview')],['scans',L('扫描记录','読み取り記録','Scans')],['stock',L('库存','在庫','Stock')]];
  if(data.isOwner)list.splice(1,0,['wizard',L('连接向导','接続ガイド','Connection wizard')]);
  if(data.canManage)list.push(['connections',L('ERP 连接','ERP 連携','ERP connections')],['barcodes',L('条码对照','バーコード対応','Barcodes')]);
  if(data.isOwner)list.push(['sites',L('工厂与仓库','工場と倉庫','Factories and warehouses')],['devices',L('扫码设备','読み取り端末','Scanning devices')],['access',L('成员权限','メンバー権限','Member access')]);
  if(data.canManage)list.push(['logs',L('日志','ログ','Log')]);
  return `<nav class="tabs" aria-label="${L('分区','セクション','Sections')}">${list.map(([k,label])=>`<button data-tab="${k}" aria-pressed="${tab===k}">${esc(label)}</button>`).join('')}</nav>`;
}

function overview(){
  if(!data.factories.length&&!(data.connections||[]).length&&data.isOwner)return `<section class="panel empty"><h2>${L('还没有连接 ERP','ERP はまだ接続されていません','No ERP connected yet')}</h2><p class="muted">${L('跟着向导一步步来：选 ERP 的种类、它管哪个工厂、怎么连，最后试读一次。不知道是哪种也没关系，向导里有别的办法。','ガイドに沿って進めます：ERP の種類、対象の工場、接続方法を選び、最後に試しに読み取ります。種類がわからなくても、ほかの方法を案内します。','Follow the wizard: the kind of ERP, which factory it serves, how to reach it, then a first read. Not sure which kind? The wizard shows other ways too.')}</p><button class="primary" data-tab="wizard">${L('用向导连接 ERP','ガイドで ERP を接続','Connect an ERP with the wizard')}</button></section>`;
  if(!data.factories.length)return `<section class="panel empty"><h2>${L('还没有工厂','工場がまだありません','No factory yet')}</h2><p class="muted">${data.isOwner?L('先在“工厂与仓库”里建工厂和仓库，再建 ERP 连接、登记扫码设备。手边没有 ERP 时，可以先用“演示 ERP”把整个流程走一遍。','まず「工場と倉庫」で工場と倉庫を作り、ERP 連携と読み取り端末を登録します。ERP がない場合は「デモ ERP」で流れ全体を試せます。','Start with factories and warehouses, then add an ERP connection and register scanning devices. Without an ERP at hand, try the whole flow with the demo ERP.'):L('你还没有被分配任何工厂，请联系企业负责人。','まだ工場が割り当てられていません。企業の責任者に連絡してください。','No factory has been assigned to you yet. Ask the company owner.')}</p>${data.isOwner?`<button class="primary" data-tab="sites">${L('建工厂和仓库','工場と倉庫を作る','Add factories and warehouses')}</button>`:''}</section>`;
  const cards=data.factories.map(f=>{
    const c=f.connection,b=f.backlog;
    const state=!c?`<span class="state warn">${L('没有 ERP 连接','ERP 連携なし','No ERP connection')}</span>`:c.lastError?`<span class="state bad">${esc(tr(c.lastError))}</span>`:`<span class="state ok">${L('正常','正常','Working')}${c.lastOk?' · '+esc(when(c.lastOk)):''}</span>`;
    const chip=(n,status,label)=>`<button class="chip ${n?'has':''}" data-filter-status="${status}" data-filter-factory="${esc(f.id)}"><b>${n}</b> ${esc(label)}</button>`;
    return `<article class="factory"><div class="head"><h3>${esc(f.code)} <span>${esc(f.name)}</span></h3>${f.erpOrg?`<small>${L('ERP 组织','ERP 組織','ERP organisation')} ${esc(f.erpOrg)}</small>`:''}</div>
      <p class="conn">${c?`<span>${esc(c.name)} · ${esc(adapterLabel(c.adapter))}</span>`:''}${state}</p>
      <div class="chips">${chip(b.pending,'pending',statusLabel('pending'))}${chip(b.failed,'failed',statusLabel('failed'))}${chip(b.manual,'manual',statusLabel('manual'))}${chip(b.unmapped,'unmapped',statusLabel('unmapped'))}</div>
      <p class="muted small">${L('仓库','倉庫','Warehouses')}：${f.warehouses.map(w=>esc(w.code)).join('、')||'—'} · ${L('最近扫描','最新の読み取り','Last scan')} ${esc(when(f.lastScan))}</p></article>`;
  }).join('');
  const diffs=data.canManage&&data.diffs?.length?`<section class="panel"><h2>${L('库存差异','在庫差異','Stock differences')}</h2><p class="muted">${L('写入后 ERP 给出的库存和知筑算出的不一样，已经按 ERP 改正。请确认原因（ERP 里有别的操作、扫错、重复扫等）。','書き込み後の ERP の在庫が知筑の計算と異なったため、ERP に合わせました。原因（ERP 側の別操作、読み間違い、二重読み取りなど）を確認してください。','After a write the ERP reported different stock from what 知筑 worked out; the copy now follows the ERP. Check why (other activity in the ERP, a wrong or repeated scan).')}</p><div class="scroll"><table><thead><tr><th>${L('时间','時刻','Time')}</th><th>${L('物料','品目','Item')}</th><th>${L('仓库','倉庫','Warehouse')}</th><th>${L('知筑算出','知筑の計算','知筑 worked out')}</th><th>ERP</th><th></th></tr></thead><tbody>${data.diffs.map(d=>`<tr><td>${esc(when(d.at))}</td><td>${esc(d.code)}</td><td>${esc(d.warehouse)}</td><td>${num(d.expected)}</td><td>${num(d.actual)}</td><td><button class="small" data-action="resolve" data-id="${esc(d.id)}">${L('已确认','確認済み','Checked')}</button></td></tr>`).join('')}</tbody></table></div></section>`:'';
  return `<div class="row between"><p class="muted">${L('扫描先保存在知筑，再写进 ERP。ERP 连不上时会排队，恢复后自动补发；同一次扫描只会记一次账。','読み取りはまず知筑に保存してから ERP に書き込みます。ERP に接続できないときは待機し、復旧後に自動で送信します。同じ読み取りが二重に計上されることはありません。','Scans are saved in 知筑 first and then written to the ERP. While the ERP is unreachable they wait and are sent once it is back; a scan is never booked twice.')}</p>${data.canManage?`<button class="primary" data-action="sync">${L('立即同步','今すぐ同期','Sync now')}</button>`:''}</div><div class="factories">${cards}</div>${diffs}`;
}

function scanView(){
  const factories=[['',L('全部工厂','すべての工場','All factories')],...data.factories.map(f=>[f.id,f.code+' '+f.name])];
  const statuses=[['',L('全部状态','すべての状態','All states')],...['pending','synced','failed','manual','exported','unmapped'].map(s=>[s,statusLabel(s)])];
  const rows=scans.map(s=>`<tr><td>${esc(when(s.created))}</td><td>${esc(siteName(s.warehouse)||s.warehouseCode)}</td><td>${esc(s.barcode)}${s.code&&s.code!==s.barcode?`<br><small>→ ${esc(s.code)}</small>`:''}${s.name?`<br><small>${esc(s.name)}</small>`:''}${s.lot||s.expiry?`<br><small>${s.lot?L('批号 ','ロット ','Lot ')+esc(s.lot):''}${s.lot&&s.expiry?' · ':''}${s.expiry?L('有效期 ','期限 ','Expiry ')+esc(s.expiry):''}</small>`:''}</td><td>${esc(dirLabel(s.direction))}</td><td class="num">${num(s.qty)}</td><td>${esc(s.device||(s.source==='transfer'?L('调拨','移動','Transfer'):''))}${s.worker?`<br><small>${esc(s.worker)}</small>`:''}</td><td>${badge(s.status)}${s.lastError?`<br><small class="err">${esc(tr(s.lastError))}</small>`:''}${s.note?`<br><small>${esc(s.source==='transfer'?logWords(s.note,lang,tr):s.note)}</small>`:''}</td><td>${esc(s.erpRef)}</td><td>${data.canManage&&['failed','pending'].includes(s.status)?`<button class="small" data-action="retry-scan" data-id="${esc(s.id)}">${L('重试','再試行','Retry')}</button>`:''}</td></tr>`).join('');
  return `<form class="row filter" data-form="scan-filter"><select name="factory">${options(factories,scanFilter.factory)}</select><select name="status">${options(statuses,scanFilter.status)}</select><button>${L('查看','表示','Show')}</button>
    ${data.canManage?`<span class="spacer"></span><button type="button" data-action="retry-all">${L('重试全部失败','失敗をすべて再試行','Retry all failed')}</button><button type="button" data-action="export">${L('导出需人工导入的记录','手動取込の記録を出力','Export scans to import by hand')}</button>`:''}</form>
    ${shown?.kind==='export'?`<section class="panel callout"><p>${L('已下载 '+shown.count+' 条记录。在 ERP 里导入完成后，点下面的按钮把它们标为“已人工导入”。','記録 '+shown.count+' 件をダウンロードしました。ERP への取込が済んだら、下のボタンで「手動取込済み」にしてください。','Downloaded '+shown.count+' scans. Once they are imported into the ERP, mark them as imported by hand.')}</p><button class="primary" data-action="mark-exported">${L('已在 ERP 导入','ERP に取込済み','Imported into the ERP')}</button></section>`:''}
    <div class="scroll"><table class="data"><thead><tr><th>${L('时间','時刻','Time')}</th><th>${L('仓库','倉庫','Warehouse')}</th><th>${L('条码 / 物料','バーコード / 品目','Barcode / item')}</th><th>${L('方向','区分','Direction')}</th><th>${L('数量','数量','Qty')}</th><th>${L('设备 / 人','端末 / 担当','Device / person')}</th><th>${L('状态','状態','State')}</th><th>${L('ERP 单号','ERP 番号','ERP ref')}</th><th></th></tr></thead><tbody>${rows||`<tr><td colspan="9" class="muted">${L('没有记录','記録がありません','No scans')}</td></tr>`}</tbody></table></div>`;
}

function stockView(){
  const factories=[['',L('全部工厂','すべての工場','All factories')],...data.factories.map(f=>[f.id,f.code+' '+f.name])];
  const rows=items.map(i=>`<tr><td>${esc(i.code)}</td><td>${esc(i.name)}</td><td>${esc(i.warehouse)}</td><td>${esc(siteName(i.factory))}</td><td class="num">${num(i.qty)} ${esc(i.unit)}</td><td>${esc(when(i.updated))}</td><td>${esc(when(i.seen))}</td></tr>`).join('');
  return `<form class="row filter" data-form="stock-filter"><input name="q" value="${esc(stockFilter.q)}" placeholder="${L('物料编码或名称','品目コードまたは名称','Item code or name')}"><select name="factory">${options(factories,stockFilter.factory)}</select><button>${L('查找','検索','Search')}</button></form>
    <p class="muted small">${L('这里是从 ERP 同步来的副本，以 ERP 为准。“ERP 更新”是 ERP 里的修改时间，“同步时间”是知筑最近一次读到它的时间。','ERP から同期したコピーで、ERP が正です。「ERP 更新」は ERP 側の更新時刻、「同期時刻」は知筑が最後に読んだ時刻です。','A copy synced from the ERP; the ERP is the book of record. "ERP updated" is when the ERP changed it, "synced" is when 知筑 last read it.')}</p>
    <div class="scroll"><table class="data"><thead><tr><th>${L('编码','コード','Code')}</th><th>${L('名称','名称','Name')}</th><th>${L('仓库','倉庫','Warehouse')}</th><th>${L('工厂','工場','Factory')}</th><th>${L('库存','在庫','Stock')}</th><th>${L('ERP 更新','ERP 更新','ERP updated')}</th><th>${L('同步时间','同期時刻','Synced')}</th></tr></thead><tbody>${rows||`<tr><td colspan="7" class="muted">${L('还没有从 ERP 读到物料','まだ ERP から品目を読み込んでいません','No items read from the ERP yet')}</td></tr>`}</tbody></table></div>`;
}

// ---- connections ----
const REST_TEMPLATE={
  items:{path:'/api/items',listPath:'data',paging:'page',pageParam:'page',pageSize:100,pageSizeParam:'size',sinceParam:'updated_since',fields:{code:'item_code',name:'item_name',unit:'unit',warehouse:'warehouse_code',org:'org_code',qty:'on_hand',updated:'updated_at'}},
  push:{path:'/api/stock-movements',method:'POST',body:'{"external_id":"{{id}}","item_code":"{{code}}","warehouse_code":"{{warehouse}}","quantity":{{qtySigned}},"note":"知筑 {{device}} {{worker}}"}',idempotencyHeader:'Idempotency-Key',refPath:'id',stockPath:''},
  stock:{path:'/api/items/{{code}}/stock',qtyPath:'on_hand'},
  webhook:{listPath:'items'},
};
const wizard=createWizard({L,esc,options,api:(...a)=>api(...a),base:()=>base(),say:t=>say(t),tr:m=>tr(m),tested:r=>tested(r),data:()=>data,restTemplate:REST_TEMPLATE});
const FIELD_KEYS=[['code',L('物料编码','品目コード','Item code')],['name',L('名称','名称','Name')],['unit',L('单位','単位','Unit')],['warehouse',L('仓库编码','倉庫コード','Warehouse code')],['org',L('组织 / 工厂','組織 / 工場','Organisation')],['qty',L('库存数量','在庫数','Stock quantity')],['updated',L('更新时间','更新時刻','Updated at')]];
function connectionForm(conn){
  const a=conn?.adapter||adapterDraft,c=conn?.config||{},set=new Set(conn?.secretsSet||[]);
  const scope=[['',L('全公司（一个 ERP 管所有工厂）','全社（1 つの ERP ですべての工場）','Whole company (one ERP for all factories)')],...data.factories.map(f=>[f.id,L('只管 ','この工場のみ：','Only ')+f.code+' '+f.name])];
  const secret=(key,label)=>`<label>${label}<input name="secret.${key}" type="password" autocomplete="new-password" placeholder="${set.has(key)?L('已保存，留空不改','保存済み（空欄なら変更なし）','Saved — leave empty to keep'):''}"></label>`;
  const fields=(f={})=>`<fieldset><legend>${L('字段对照：ERP 里的列名或字段名','項目の対応：ERP 側の列名・項目名','Field mapping: column or field names in the ERP')}</legend><div class="grid3">${FIELD_KEYS.map(([k,label])=>`<label>${label}<input name="field.${k}" value="${esc(f[k]??'')}" placeholder="${k}"></label>`).join('')}</div></fieldset>`;
  let specific='';
  if(a==='demo')specific=`<p class="muted">${L('演示 ERP 用虚构的 5 个物料，数据只在这家企业里。可以“模拟停机”，看扫描怎样排队、恢复后怎样补发。','デモ ERP は架空の 5 品目で、この企業内だけのデータです。「停止を模擬」で、読み取りが待機し復旧後に送信される様子を確認できます。','The demo ERP has 5 fictional items, kept for this company only. "Simulate an outage" shows how scans wait and are sent later.')}</p>`;
  if(a==='files')specific=`<p class="muted">${L('ERP 只能导出 / 导入文件时用这种方式。服务器上有一个交换文件夹，这家企业用其中一个子文件夹：ERP 把库存表放进 in，知筑读完移到 done；扫描记录每天一个 CSV 写进 out，供 ERP 导入。','ERP がファイルの出力・取込しかできない場合の方式です。サーバー上の交換フォルダーのうち、この企業のサブフォルダーを使います。ERP が在庫表を in に置き、知筑が読み込んで done に移します。読み取り記録は日ごとの CSV として out に書き出され、ERP で取り込みます。','For ERPs that only export and import files. The company uses one sub-folder of the exchange folder on the server: the ERP drops its stock list into in, 知筑 reads it and moves it to done; scans go to one CSV a day in out for the ERP to import.')}</p>
    <div class="grid"><label>${L('子文件夹名','サブフォルダー名','Sub-folder name')}<input name="folder" required value="${esc(c.folder||'')}"></label><label>${L('文字编码（CSV）','文字コード（CSV）','Encoding (CSV)')}<select name="encoding">${options([['utf-8','UTF-8'],['shift_jis','Shift_JIS'],['gbk','GBK']],c.encoding||'utf-8')}</select></label><label>${L('导入文件名前缀','取込ファイル名の接頭辞','Import file prefix')}<input name="outPrefix" value="${esc(c.outPrefix||'')}" placeholder="zhizhu-scans"></label></div><label>${L('导入文件的列（按 ERP 的导入格式排，逗号分隔；qtySigned 是出库为负数的数量）','取込ファイルの列（ERP の取込形式の順にカンマ区切り。qtySigned は出庫をマイナスにした数量）','Columns of the import file (in the ERP import order, comma-separated; qtySigned is negative for issues)')}<input name="outColumns" value="${esc((c.outColumns||[]).join(','))}" placeholder="id,time,code,warehouse,direction,qty,barcode,device,worker"></label>${fields(c.fields)}`;
  if(a==='database')specific=`<p class="muted">${L('只读：知筑只执行你写的一条 SELECT，在只读事务里运行，不会改 ERP 的数据库。扫描记录不写回数据库，要从“扫描记录”导出后在 ERP 里导入。请让 ERP 管理员建一个只有读取权限的账号。','読み取り専用：知筑は入力された SELECT 文 1 つを読み取り専用トランザクションで実行し、ERP のデータベースは変更しません。読み取り記録はデータベースに書き戻さず、「読み取り記録」から出力して ERP に取り込みます。ERP 管理者に読み取り専用アカウントを用意してもらってください。','Read-only: 知筑 runs the one SELECT you write in a read-only transaction and never changes the ERP database. Scans are not written back; export them from "Scans" and import them into the ERP. Ask the ERP administrator for a read-only account.')}</p>
    <div class="grid"><label>${L('数据库','データベース','Database')}<select name="database">${options([['postgres','PostgreSQL'],['mysql','MySQL / MariaDB'],['sqlserver','SQL Server']],c.database||'postgres')}</select></label><label>${L('地址','アドレス','Host')}<input name="host" required value="${esc(c.host||'')}"></label><label>${L('端口','ポート','Port')}<input name="port" inputmode="numeric" value="${esc(c.port||'')}"></label><label>${L('库名','DB 名','Database name')}<input name="dbname" value="${esc(c.name||'')}"></label><label>${L('加密连接','暗号化接続','Encrypted connection')}<select name="ssl">${options([['',L('不加密（同一内网）','暗号化なし（社内ネットワーク）','Off (same internal network)')],['on',L('加密并校验证书','暗号化（証明書を検証）','On, verify certificate')],['insecure',L('加密但不校验证书','暗号化（証明書を検証しない）','On, do not verify certificate')]],c.ssl||'')}</select></label>${secret('username',L('只读账号','読み取り専用アカウント','Read-only account'))}${secret('password',L('密码','パスワード','Password'))}</div>
    <label>${L('读取物料的查询（可用 :since 表示上次读到的时间）','品目を読むクエリ（:since で前回読んだ時刻を指定可）','Query for items (:since is the time of the last read)')}<textarea name="itemsQuery" rows="4" spellcheck="false">${esc(c.itemsQuery||"SELECT item_code AS code, item_name AS name, unit, warehouse_code AS warehouse, on_hand AS qty, updated_at AS updated\nFROM v_stock\nWHERE updated_at > :since")}</textarea></label>
    <label>${L('实时查一个物料的库存（可选，:code 和 :warehouse）','1 品目の在庫を即時照会（任意、:code と :warehouse）','Live stock of one item (optional, :code and :warehouse)')}<textarea name="stockQuery" rows="2" spellcheck="false">${esc(c.stockQuery||'')}</textarea></label>${fields(c.fields)}`;
  if(a==='erpnext')specific=`<p class="muted">${L('ERPNext（含 Frappe Cloud 上的站点）。库存从 ERPNext 的库存表读；入库、出库、调拨写成已提交的“物料移动”（Stock Entry），备注里带知筑的编号，同一笔不会重复记账。API Key 和 API Secret 在 ERPNext 的“用户 → 设置 → API 访问”里生成；这个用户在 ERPNext 里能做什么，知筑就能做什么。仓库要用 ERPNext 里的完整名称（例如“Stores - ZZ”），填在仓库的“ERP 里的编码”。','ERPNext（Frappe Cloud のサイトを含む）。在庫は ERPNext の在庫表から読み、入庫・出庫・移動は提出済みの在庫エントリ（Stock Entry）として書き込みます。備考に知筑の番号が入るため、同じ読み取りが二重計上されることはありません。API Key と API Secret は ERPNext の「ユーザー → 設定 → API アクセス」で発行します。そのユーザーが ERPNext でできることが、知筑にできることです。倉庫は ERPNext 上の正式名称（例：「Stores - ZZ」）を、倉庫の「ERP 側のコード」に入力します。','ERPNext, including sites on Frappe Cloud. Stock is read from ERPNext; receipts, issues and transfers are written as submitted Stock Entries that carry the 知筑 id in their remarks, so nothing is booked twice. Create the API key and secret in ERPNext under User → Settings → API Access; 知筑 can do what that user can do. Use the full ERPNext warehouse name (for example "Stores - ZZ") as the warehouse\'s ERP code.')}</p>
    <div class="grid"><label>${L('站点地址','サイトのアドレス','Site address')}<input name="baseUrl" type="url" required value="${esc(c.baseUrl||'')}" placeholder="https://example.frappe.cloud"></label><label>${L('公司名（ERPNext 里有多家公司时填）','会社名（ERPNext に複数の会社がある場合）','Company (when ERPNext has several)')}<input name="company" value="${esc(c.company||'')}"></label>
    ${secret('clientId','API Key')}${secret('clientSecret','API Secret')}</div>`;
  if(a==='dolibarr')specific=`<p class="muted">${L('Dolibarr（自己部署或托管都可以）。按仓库读库存；入库、出库各写一笔库存移动，调拨写一出一入两笔，“库存移动代码”里带知筑的编号，同一笔不会重复记账。先在 Dolibarr 里启用“API/Web 服务（REST）”模块，再在一个用户的资料页生成 API 密钥；这个用户能做什么，知筑就能做什么。仓库的“ERP 里的编码”填 Dolibarr 的仓库编号（Ref）。','Dolibarr（自社設置・ホスティングのどちらでも可）。倉庫ごとの在庫を読み、入庫・出庫は在庫移動 1 件、倉庫間の移動は出と入の 2 件として書き込みます。「在庫移動コード」に知筑の番号が入るため、同じ読み取りが二重計上されることはありません。Dolibarr で「API/Web サービス（REST）」モジュールを有効にし、ユーザーの画面で API キーを発行してください。そのユーザーの権限が知筑の権限になります。倉庫の「ERP 側のコード」には Dolibarr の倉庫の参照（Ref）を入力します。','Dolibarr (self-hosted or hosted). Stock is read per warehouse; a receipt or an issue is one stock movement, a transfer one out and one in, each with 知筑’s number as its inventory code, so nothing is booked twice. In Dolibarr, switch on the module “API/Web services (REST)” and create an API key on a user’s card; what that user may do is what 知筑 may do. A warehouse’s “code in the ERP” is its Ref in Dolibarr.')}</p>
    <div class="grid"><label>${L('站点地址','サイトのアドレス','Site address')}<input name="baseUrl" type="url" required value="${esc(c.baseUrl||'')}" placeholder="https://erp.example.co.jp"></label>
    ${secret('token',L('API 密钥','API キー','API key'))}</div>`;
  if(a==='rest'){
    const detail={items:c.items||REST_TEMPLATE.items,push:c.push||REST_TEMPLATE.push,stock:c.stock||REST_TEMPLATE.stock,webhook:c.webhook||REST_TEMPLATE.webhook};
    specific=`<p class="muted">${L('ERP 有 HTTP 接口时用这种方式。读取物料按“更新时间”增量读；写入时每次扫描带一个唯一 ID（幂等键），ERP 据此不会重复记账。接口细节按 ERP 的文档填，详见《ERP 连接手册》。','ERP に HTTP API がある場合の方式です。品目は更新時刻で差分を読み、書き込みでは読み取りごとに一意の ID（冪等キー）を付けるので ERP 側で二重計上されません。API の詳細は ERP の資料に沿って入力します（「ERP 連携ハンドブック」参照）。','For ERPs with an HTTP API. Items are read incrementally by update time; each write carries a unique ID (idempotency key) so the ERP books it once. Fill in the API details from the ERP documentation; see the ERP handbook.')}</p>
    <div class="grid"><label>${L('接口地址','API アドレス','API base address')}<input name="baseUrl" type="url" required value="${esc(c.baseUrl||'')}" placeholder="https://erp.example.co.jp"></label><label>${L('认证方式','認証方式','Authentication')}<select name="auth">${options([['none',L('无','なし','None')],['header',L('API 密钥（请求头）','API キー（ヘッダー）','API key (header)')],['bearer','Bearer token'],['basic','Basic'],['oauth2','OAuth2 client credentials']],c.auth||'none')}</select></label><label>${L('密钥请求头名','キーのヘッダー名','Key header name')}<input name="headerName" value="${esc(c.headerName||'')}" placeholder="X-API-Key"></label><label>${L('取令牌地址（OAuth2）','トークン取得 URL（OAuth2）','Token URL (OAuth2)')}<input name="tokenUrl" type="url" value="${esc(c.tokenUrl||'')}"></label><label>Scope（OAuth2）<input name="scope" value="${esc(c.scope||'')}"></label>
    ${secret('token',L('API 密钥 / Token','API キー / トークン','API key / token'))}${secret('username',L('账号（Basic）','アカウント（Basic）','User (Basic)'))}${secret('password',L('密码（Basic）','パスワード（Basic）','Password (Basic)'))}${secret('clientId','Client ID')}${secret('clientSecret','Client secret')}</div>
    <label>${L('接口细节（JSON）','API の詳細（JSON）','API details (JSON)')}<textarea name="restDetail" rows="14" spellcheck="false" class="code">${esc(JSON.stringify(detail,null,2))}</textarea></label>`;
  }
  return `<form class="panel conn-form" data-form="connection" data-id="${esc(conn?.id||'')}" data-revision="${conn?.revision||0}">
    <h2>${conn?L('修改连接','連携を変更','Change connection'):L('新建 ERP 连接','ERP 連携を追加','New ERP connection')}</h2>
    <div class="grid"><label>${L('名称','名前','Name')}<input name="name" required maxlength="60" value="${esc(conn?.name||'')}"></label><label>${L('连接方式','連携方式','Way of connecting')}<select name="adapter" ${conn?'disabled':'data-change="adapter-draft"'}>${options(data.adapters.map(x=>[x,adapterLabel(x)]),a)}</select></label>
    <label>${L('服务范围','対象範囲','Serves')}<select name="factory">${options(scope,conn?.factory||'')}</select></label><label>${L('多久读一次 ERP（秒）','ERP を読む間隔（秒）','Read the ERP every (seconds)')}<input name="interval" type="number" min="10" max="3600" value="${conn?.intervalSeconds||(a==='files'?300:60)}"></label></div>
    <label class="check"><input type="checkbox" name="enabled" ${conn?.enabled===false?'':'checked'}> ${L('启用','有効','Enabled')}</label>
    ${specific}
    <div class="row"><button class="primary">${L('保存','保存','Save')}</button>${conn?`<button type="button" data-action="cancel-edit">${L('取消','キャンセル','Cancel')}</button>`:''}</div></form>`;
}
function connectionsView(){
  const cards=(data.connections||[]).map(c=>{
    if(editing===c.id)return connectionForm(c);
    const scope=c.factory?siteName(c.factory):L('全公司','全社','Whole company');
    const caps=[c.capabilities.push?L('可写入','書き込み可','writes'):L('只读','読み取り専用','read-only'),c.capabilities.webhook?L('可推送通知','通知受信可','push notifications'):'',c.capabilities.stockCheck?L('可实时查库存','在庫の即時照会可','live stock'):''].filter(Boolean);
    return `<article class="panel conn"><div class="row between"><h3>${esc(c.name)} <small>${esc(adapterLabel(c.adapter))}</small></h3><span class="state ${!c.enabled?'warn':c.lastError?'bad':c.lastOk?'ok':''}">${!c.enabled?L('已停用','停止中','Disabled'):c.lastError?esc(tr(c.lastError)):c.lastOk?L('正常','正常','Working')+' · '+esc(when(c.lastOk)):L('还没连过','未接続','Not tried yet')}</span></div>
      <p class="muted small">${L('服务','対象','Serves')}：${esc(scope)} · ${L('每','','every ')}${c.intervalSeconds}${L(' 秒读一次',' 秒ごとに読み取り',' s')} · ${caps.map(esc).join(' · ')} · ${L('最近读取','最新の読み取り','Last read')} ${esc(when(c.lastPull))}</p>
      ${c.webhook?`<p class="small">${L('ERP 推送地址','ERP からの通知先','Address for ERP notifications')}：<code>${esc((c.webhook.url.startsWith('/')?location.origin:'')+c.webhook.url)}</code> ${c.webhook.secretSet?L('（已设密钥）','（キー設定済み）','(key set)'):L('（还没有密钥）','（キー未設定）','(no key yet)')}</p>`:''}
      ${shown?.kind==='webhook'&&shown.id===c.id?`<div class="callout"><p>${L('请把这个密钥交给 ERP 一方：最好用它对每次推送的内容做 HMAC-SHA256 签名，放在 X-Zhizhu-Signature 请求头里；ERP 只能加固定请求头时，把密钥原样放在 X-Zhizhu-Key 里。密钥只显示这一次。','このキーを ERP 側に渡してください。通知の本文に HMAC-SHA256 で署名して X-Zhizhu-Signature ヘッダーに入れるのが望ましく、固定ヘッダーしか付けられない ERP ではキーをそのまま X-Zhizhu-Key に入れます。キーは今回だけ表示されます。','Give this key to the ERP side. Best: sign each notification body with HMAC-SHA256 into the X-Zhizhu-Signature header; an ERP that can only add a fixed header sends the key itself in X-Zhizhu-Key. The key is shown only this once.')}</p><code class="secret">${esc(shown.key)}</code></div>`:''}
      <div class="row">${['test','pull'].map(x=>`<button data-action="${x}" data-id="${esc(c.id)}">${x==='test'?L('测试连接','接続テスト','Test'):L('立即读取','今すぐ読み取り','Read now')}</button>`).join('')}
      ${c.adapter==='demo'&&data.isOwner?`<button data-action="demo-down" data-id="${esc(c.id)}" data-down="${!c.config.down}">${c.config.down?L('恢复演示 ERP','デモ ERP を復旧','Bring the demo ERP back'):L('模拟停机','停止を模擬','Simulate an outage')}</button>`:''}
      ${c.adapter==='erpnext'&&data.isOwner?`<button data-action="trial-data" data-id="${esc(c.id)}">${L('写入试用数据','試用データを書き込む','Write trial data')}</button>`:''}
      ${data.isOwner?`${c.webhook?`<button data-action="webhook-key" data-id="${esc(c.id)}">${L('生成推送密钥','通知キーを発行','New notification key')}</button>`:''}<button data-action="edit" data-id="${esc(c.id)}">${L('修改','変更','Change')}</button><button class="danger" data-action="delete-connection" data-id="${esc(c.id)}">${L('删除','削除','Delete')}</button>`:''}</div></article>`;
  }).join('');
  const intro=`<p class="muted">${L('一个 ERP 管全公司时建一个“全公司”的连接（ERP 里的组织 / 工厂编码在“工厂与仓库”里对照）；每个工厂各用一个 ERP 时，每个工厂建一个连接。两种可以混用：有自己 ERP 的工厂用自己的，其余用全公司的。','1 つの ERP で全社を管理する場合は「全社」の連携を 1 つ作ります（ERP 側の組織・工場コードは「工場と倉庫」で対応付け）。工場ごとに ERP が異なる場合は工場ごとに連携を作ります。混在も可能で、自前の ERP がある工場はそれを使い、ほかは全社の連携を使います。','With one ERP for the whole company, add one company-wide connection (map the ERP organisation codes under factories). With one ERP per factory, add one connection per factory. Both can be mixed: a factory with its own ERP uses it, the others use the company-wide one.')}</p>`;
  return intro+cards+(data.isOwner&&!editing?connectionForm(null):'');
}

function sitesView(){
  const factories=data.factories.map(f=>`<article class="panel site"><form class="row" data-form="site-edit" data-id="${esc(f.id)}"><strong>${esc(f.code)}</strong><input name="name" value="${esc(f.name)}" aria-label="${L('名称','名前','Name')}"><input name="erpOrg" value="${esc(f.erpOrg)}" placeholder="${L('ERP 组织 / 工厂编码','ERP 組織・工場コード','ERP organisation code')}" aria-label="${L('ERP 组织编码','ERP 組織コード','ERP organisation code')}"><button>${L('保存','保存','Save')}</button><button type="button" class="danger" data-action="delete-site" data-id="${esc(f.id)}">${L('删除','削除','Delete')}</button></form>
    <ul class="warehouses">${f.warehouses.map(w=>`<li><strong>${esc(w.code)}</strong> ${esc(w.name)}${w.erpCode!==w.code?` <small class="muted">ERP：${esc(w.erpCode)}</small>`:''} <button class="small danger" data-action="delete-site" data-id="${esc(w.id)}">${L('删除','削除','Delete')}</button></li>`).join('')||`<li class="muted">${L('还没有仓库','倉庫がまだありません','No warehouse yet')}</li>`}</ul></article>`).join('');
  return `<p class="muted">${L('仓库编码要和 ERP 里的仓库编码一致，扫描才能写到对的仓库。一个 ERP 管多个工厂时，填上每个工厂在 ERP 里的组织编码，ERP 来的数据就能分到各工厂。','倉庫コードは ERP 側の倉庫コードと同じにしてください。そうすれば読み取りが正しい倉庫に記帳されます。1 つの ERP で複数工場を管理する場合は、各工場の ERP 組織コードを入れると、ERP のデータが工場ごとに分かれます。','Warehouse codes must match the ERP warehouse codes so that scans land in the right warehouse. With one ERP for several factories, enter each factory\'s ERP organisation code so the ERP\'s data is split by factory.')}</p>${factories}
    <div class="grid"><form class="panel" data-form="site-add" data-kind="factory"><h2>${L('新建工厂','工場を追加','Add a factory')}</h2><label>${L('编码','コード','Code')}<input name="code" required maxlength="40"></label><label>${L('名称','名前','Name')}<input name="name" required maxlength="60"></label><label>${L('ERP 组织编码（可选）','ERP 組織コード（任意）','ERP organisation code (optional)')}<input name="erpOrg" maxlength="60"></label><button class="primary">${L('添加','追加','Add')}</button></form>
    <form class="panel" data-form="site-add" data-kind="warehouse"><h2>${L('新建仓库','倉庫を追加','Add a warehouse')}</h2><label>${L('所属工厂','所属工場','Factory')}<select name="parent" required>${options(data.factories.map(f=>[f.id,f.code+' '+f.name]),'')}</select></label><label>${L('编码（与 ERP 一致）','コード（ERP と同じ）','Code (as in the ERP)')}<input name="code" required maxlength="40"></label><label>${L('名称','名前','Name')}<input name="name" required maxlength="60"></label><label>${L('ERP 里的仓库编码（只在和上面的编码不同时填，例如两个工厂的 ERP 都叫“01”）','ERP 側の倉庫コード（上のコードと異なる場合のみ。例：2 つの工場の ERP がどちらも「01」）','Warehouse code in the ERP (only if it differs, e.g. both factory ERPs call it "01")')}<input name="erpCode" maxlength="60"></label><button class="primary" ${data.factories.length?'':'disabled'}>${L('添加','追加','Add')}</button></form></div>`;
}

function devicesView(){
  const link=shown?.kind==='device'?location.origin+'/plugins/erp/scan.html#t='+encodeURIComponent(tenant)+'&k='+encodeURIComponent(shown.token):'';
  const pairing=link?`<section class="panel callout"><h2>${L('在设备上打开这个链接完成配对','端末でこのリンクを開いてペアリング','Open this link on the device to pair it')}：${esc(shown.name)}</h2><p class="muted">${L('链接里含有设备密钥，只显示这一次。可以用企业聊天发给设备，或在设备浏览器里手动输入。打开后设备会记住密钥，之后直接打开扫码页即可。设备丢失时在下面停用它。','リンクには端末キーが含まれ、今回だけ表示されます。社内チャットで端末に送るか、端末のブラウザーに入力してください。一度開けば端末がキーを覚えるので、以後は読み取りページを開くだけです。端末を紛失したら下で停止してください。','The link holds the device key and is shown only this once. Send it to the device through the company chat or type it into the device browser. The device remembers the key; afterwards it just opens the scanning page. Disable a lost device below.')}</p><p><code class="secret">${esc(link)}</code></p><button data-action="copy" data-text="${esc(link)}">${L('复制链接','リンクをコピー','Copy link')}</button></section>`:'';
  const rows=(data.devices||[]).map(d=>`<tr class="${d.active?'':'off'}"><td>${esc(d.name)}</td><td>${esc(siteName(d.factory))}</td><td>${esc(siteName(d.warehouse))}</td><td>${esc(when(d.lastSeen))}</td><td>${d.active?L('使用中','使用中','Active'):L('已停用','停止中','Disabled')}</td><td><button class="small" data-action="repair" data-id="${esc(d.id)}">${L('重新配对','再ペアリング','Pair again')}</button>${d.active?` <button class="small danger" data-action="disable-device" data-id="${esc(d.id)}">${L('停用','停止','Disable')}</button>`:''}</td></tr>`).join('');
  const warehouses=data.factories.flatMap(f=>f.warehouses.map(w=>[f.id+'|'+w.id,f.code+' / '+w.code+' '+w.name]));
  return `${pairing}<p class="muted">${L('每台扫码设备（手机、PDA、接了扫码枪的平板）绑定一个工厂和仓库，工人扫码时不用选位置，也不能扫到别的工厂。扫码枪设为“键盘模式”（扫完自动回车）即可。','読み取り端末（スマートフォン、PDA、スキャナーをつないだタブレット）ごとに工場と倉庫を固定します。作業者は場所を選ぶ必要がなく、ほかの工場に記帳することもありません。スキャナーは「キーボードモード」（読み取り後に Enter）にしてください。','Each scanning device (phone, PDA, tablet with a scanner) is bound to one factory and warehouse: workers never choose a place and cannot book into another factory. Set scanners to keyboard mode (Enter after each scan).')}</p>
    <div class="scroll"><table><thead><tr><th>${L('设备','端末','Device')}</th><th>${L('工厂','工場','Factory')}</th><th>${L('仓库','倉庫','Warehouse')}</th><th>${L('最近使用','最終使用','Last used')}</th><th>${L('状态','状態','State')}</th><th></th></tr></thead><tbody>${rows||`<tr><td colspan="6" class="muted">${L('还没有设备','端末がまだありません','No devices yet')}</td></tr>`}</tbody></table></div>
    <form class="panel" data-form="device-add"><h2>${L('登记设备','端末を登録','Register a device')}</h2><div class="grid"><label>${L('设备名称（如 一厂收货 PDA-1）','端末名（例：第一工場 受入 PDA-1）','Device name (e.g. Plant 1 receiving PDA-1)')}<input name="name" required maxlength="60"></label><label>${L('工厂 / 仓库','工場 / 倉庫','Factory / warehouse')}<select name="place" required>${options(warehouses,'')}</select></label></div><button class="primary" ${warehouses.length?'':'disabled'}>${L('登记并生成配对链接','登録してペアリングリンクを作成','Register and create the pairing link')}</button></form>`;
}

function barcodesView(){
  const scope=[['',L('所有工厂通用','全工場共通','All factories')],...data.factories.map(f=>[f.id,f.code+' '+f.name])];
  const rows=barcodes.map(b=>`<tr><td>${esc(b.barcode)}</td><td>${esc(b.code)}</td><td>${esc(b.factory?siteName(b.factory):L('通用','共通','All'))}</td><td><button class="small danger" data-action="delete-barcode" data-id="${esc(b.id)}">${L('删除','削除','Delete')}</button></td></tr>`).join('');
  return `<p class="muted">${L('条码本身就是 ERP 物料编码时不用对照。商品条码（JAN / EAN）、供应商条码等和 ERP 编码不同时，在这里对照。没有对照的扫描会记下来，补上对照后自动发送。','バーコードが ERP の品目コードそのものなら対応付けは不要です。JAN / EAN や仕入先のバーコードなど ERP のコードと異なる場合はここで対応付けます。対応のない読み取りは記録され、対応付けると自動で送信されます。','Barcodes that are the ERP item code need no mapping. Map product barcodes (JAN / EAN), supplier labels and other codes here. Unmapped scans are kept and sent once mapped.')}</p>
    <form class="row panel" data-form="barcode-add"><input name="barcode" required maxlength="80" placeholder="${L('条码','バーコード','Barcode')}"><input name="code" required maxlength="60" placeholder="${L('ERP 物料编码','ERP 品目コード','ERP item code')}"><select name="factory">${options(scope,'')}</select><button class="primary">${L('添加对照','対応を追加','Add mapping')}</button></form>
    <div class="scroll"><table><thead><tr><th>${L('条码','バーコード','Barcode')}</th><th>${L('ERP 物料编码','ERP 品目コード','ERP item code')}</th><th>${L('适用','適用','Applies to')}</th><th></th></tr></thead><tbody>${rows||`<tr><td colspan="4" class="muted">${L('还没有对照','対応がまだありません','No mappings yet')}</td></tr>`}</tbody></table></div>`;
}

function accessView(){
  const people=members.filter(m=>m.role==='member');
  const rows=people.map(m=>{const mine=access.find(a=>a.user===m.id)?.factories||[];return `<form class="row panel" data-form="access" data-id="${esc(m.id)}"><strong>${esc(m.name)}</strong><small class="muted">${esc(m.email)}</small><span class="spacer"></span>${data.factories.map(f=>`<label class="check"><input type="checkbox" name="f" value="${esc(f.id)}" ${mine.includes(f.id)?'checked':''}> ${esc(f.code)}</label>`).join('')}<button>${L('保存','保存','Save')}</button></form>`;}).join('');
  return `<p class="muted">${L('企业负责人和编辑者能看所有工厂。普通成员只能看勾选的工厂：库存、扫描记录、助手的回答都按这里限制；跨工厂调拨要从自己能看的工厂发起，并经过审批。','企業の責任者と編集者はすべての工場を閲覧できます。一般メンバーはチェックした工場だけで、在庫・読み取り記録・アシスタントの回答もこれに従います。工場間の移動は自分が閲覧できる工場からのみ申請でき、承認が必要です。','The owner and editors see every factory. Members see the factories ticked here: stock, scans and the assistant\'s answers all follow it. A transfer between factories starts from a factory the member can see and needs approval.')}</p>${rows||`<p class="muted">${L('还没有普通成员','一般メンバーがいません','No members yet')}</p>`}`;
}

function logsView(){
  const kind=k=>({error:L('错误','エラー','Error'),pull:L('读取','読み取り','Read'),webhook:L('推送','通知','Notification'),diff:L('差异','差異','Difference'),config:L('设置','設定','Settings'),retry:L('重试','再試行','Retry'),export:L('导出','出力','Export'),transfer:L('调拨','移動','Transfer'),sync:L('数据同步','データ同期','Data sync')})[k]||k;
  return `<div class="scroll"><table><thead><tr><th>${L('时间','時刻','Time')}</th><th>${L('类型','種類','Kind')}</th><th>${L('内容','内容','What happened')}</th></tr></thead><tbody>${logs.map(l=>`<tr class="${l.kind==='error'?'bad':''}"><td>${esc(when(l.at))}</td><td>${esc(kind(l.kind))}</td><td>${esc(logWords(l.text,lang,tr))}</td></tr>`).join('')||`<tr><td colspan="3" class="muted">${L('还没有日志','ログがありません','No entries')}</td></tr>`}</tbody></table></div>`;
}

function render(){
  const body={overview,wizard:()=>wizard.view(),scans:scanView,stock:stockView,connections:connectionsView,sites:sitesView,devices:devicesView,barcodes:barcodesView,access:accessView,logs:logsView}[tab]||overview;
  root.innerHTML=`<main class="content erp"><div class="row between"><h1>${L('ERP 与扫码','ERP とバーコード','ERP and scanning')}</h1>${spaces.length>1?`<select id="tenant" aria-label="${L('企业','企業','Company')}">${options(spaces.map(s=>[s.id,s.name]),tenant)}</select>`:''}</div>${tabs()}<section class="body">${body()}</section></main>`;
}
async function load(){
  data=await api(base());
  if(tab==='scans')scans=(await api(base()+'/scans?'+new URLSearchParams({...scanFilter,limit:200}))).scans;
  if(tab==='stock')items=(await api(base()+'/items?'+new URLSearchParams(stockFilter))).items;
  if(tab==='barcodes')barcodes=(await api(base()+'/barcodes')).barcodes;
  if(tab==='logs')logs=(await api(base()+'/logs')).logs;
  if(tab==='access'){members=await api('/workspaces/'+tenant+'/members');access=(await api(base()+'/access')).access;}
  render();
}
const refresh=()=>load().catch(error=>say(error.message));

root.addEventListener('change',async e=>{
  const el=e.target;
  if(el.id==='tenant'){tenant=el.value;localStorage.setItem('zz_workspace',tenant);tab='overview';shown=null;editing='';wizard.reset();await refresh();}
  if(tab==='wizard'){wizard.readInputs(root);if(wizard.change(el))render();return;}
  if(el.dataset.change==='adapter-draft'){const name=el.form?.elements.name?.value||'';adapterDraft=el.value;render();const input=root.querySelector('form[data-form="connection"]:not([data-id=""]) [name="name"], form[data-form="connection"][data-id=""] [name="name"]');if(input)input.value=name;}
});
root.addEventListener('click',async e=>{
  const el=e.target.closest('button,[data-tab]');
  if(!el||el.closest('form')&&!el.dataset.action&&!el.dataset.tab)return;
  if(el.dataset.wiz){el.disabled=true;try{const changed=await wizard.click(el,root);if(changed){if(tab==='wizard')await load();else render();}}catch(error){say(error.message);render();}return;}
  if(el.dataset.tab){if(el.dataset.tab==='wizard'&&tab!=='wizard')wizard.reset();tab=el.dataset.tab;shown=null;editing='';await refresh();return;}
  if(el.dataset.filterStatus!==undefined){scanFilter={status:el.dataset.filterStatus,factory:el.dataset.filterFactory};tab='scans';await refresh();return;}
  const action=el.dataset.action,id=el.dataset.id;
  if(!action)return;
  e.preventDefault();
  el.disabled=true;
  try{
    if(action==='sync'){const r=await api(base()+'/sync','POST',{});const errors=Object.values(r.pulls).filter(x=>x.error).map(x=>tr(x.error));say(errors.length?errors.join('；'):L('已同步','同期しました','Synced'));}
    else if(action==='resolve')await api(base()+'/diffs/'+id+'/resolve','POST',{});
    else if(action==='retry-scan'){const s=await api(base()+'/scans/'+id+'/retry','POST',{});say(statusLabel(s.status)+(s.lastError?'：'+tr(s.lastError):''));}
    else if(action==='retry-all'){const r=await api(base()+'/scans/retry','POST',{});say(L('已重试 '+r.retried+' 条',r.retried+' 件を再試行しました','Retried '+r.retried));}
    else if(action==='export'){
      const r=await api(base()+'/scans/export');
      if(!r.ids.length){say(L('没有需要人工导入的记录','手動取込が必要な記録はありません','Nothing to import by hand'));}
      else{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['﻿'+r.csv],{type:'text/csv'}));a.download=r.filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);shown={kind:'export',ids:r.ids,count:r.ids.length};}
    }
    else if(action==='mark-exported'){const r=await api(base()+'/scans/exported','POST',{ids:shown.ids});shown=null;say(L('已标记 '+r.marked+' 条',r.marked+' 件を記録しました','Marked '+r.marked));}
    else if(action==='test'){const r=await api(base()+'/connections/'+id+'/test','POST',{});say(tested(r));}
    else if(action==='pull'){const r=await api(base()+'/connections/'+id+'/pull','POST',{});say(r.error?tr(r.error):r.skipped?L('正在读取中','読み取り中です','Already reading'):L('读到 '+r.items+' 个，更新 '+r.changed+' 个',r.items+' 件を読み取り、'+r.changed+' 件を更新','Read '+r.items+', updated '+r.changed));}
    else if(action==='trial-data'){if(!await confirmBox(L('向这个 ERPNext 站点写入 7 个虚构物料（编码以 ZZT 开头）和一笔期初入库？只有还没有库存的新站点才会写入。','この ERPNext サイトに架空の品目 7 件（コードは ZZT で始まる）と期首入庫 1 件を書き込みますか？在庫がまだない新しいサイトにだけ書き込みます。','Write 7 fictional items (codes starting with ZZT) and one opening receipt to this ERPNext site? Only a new site without stock accepts them.')))return;const r=await api(base()+'/connections/'+id+'/trial-data','POST',{});say(L('已写入：新建 ','書き込みました：新規 ','Written: ')+r.created+L(' 个物料，入库单 ',' 品目、入庫伝票 ',' new items, receipt ')+r.ref+L('；仓库：','；倉庫：','; warehouses: ')+r.warehouses.join(' / '));}
    else if(action==='demo-down')await api(base()+'/connections/'+id+'/demo-down','POST',{down:el.dataset.down==='true'});
    else if(action==='webhook-key'){const r=await api(base()+'/connections/'+id+'/webhook-key','POST',{});shown={kind:'webhook',id,key:r.key};}
    else if(action==='edit'){editing=id;}
    else if(action==='cancel-edit'){editing='';}
    else if(action==='delete-connection'){if(!await confirmBox(L('删除这个连接？从它读来的物料副本也会删掉，扫描记录保留。','この連携を削除しますか？読み込んだ品目のコピーも削除されます。読み取り記録は残ります。','Delete this connection? The items copied from it are removed too; scans are kept.'))){el.disabled=false;return;}await api(base()+'/connections/'+id,'DELETE');}
    else if(action==='delete-site')await api(base()+'/sites/'+id,'DELETE');
    else if(action==='repair'){const r=await api(base()+'/devices/'+id+'/token','POST',{});shown={kind:'device',...r};}
    else if(action==='disable-device')await api(base()+'/devices/'+id,'DELETE');
    else if(action==='delete-barcode')await api(base()+'/barcodes/'+encodeURIComponent(id),'DELETE');
    else if(action==='copy'){await navigator.clipboard.writeText(el.dataset.text);say(L('已复制','コピーしました','Copied'));el.disabled=false;return;}
    await load();
  }catch(error){say(error.message);if(el.isConnected)el.disabled=false;}
});

function readConnection(form){
  const v=n=>form.elements[n]?.value?.trim()??'';
  const adapter=form.dataset.id?(data.connections.find(c=>c.id===form.dataset.id).adapter):v('adapter');
  const fields={};for(const [k] of FIELD_KEYS){const x=v('field.'+k);if(x)fields[k]=x;}
  const secret={};for(const el of form.querySelectorAll('[name^="secret."]'))if(el.value)secret[el.name.slice(7)]=el.value;
  let config={};
  if(adapter==='files')config={folder:v('folder'),encoding:v('encoding'),...(v('outPrefix')?{outPrefix:v('outPrefix')}:{}),...(v('outColumns')?{outColumns:v('outColumns').split(/[,，\s]+/).filter(Boolean)}:{}),fields};
  if(adapter==='database')config={database:v('database'),host:v('host'),...(v('port')?{port:Number(v('port'))}:{}),...(v('dbname')?{name:v('dbname')}:{}),...(v('ssl')?{ssl:v('ssl')}:{}),itemsQuery:v('itemsQuery'),...(v('stockQuery')?{stockQuery:v('stockQuery')}:{}),fields};
  if(adapter==='erpnext')config={baseUrl:v('baseUrl'),...(v('company')?{company:v('company')}:{})};
  if(adapter==='dolibarr')config={baseUrl:v('baseUrl')};
  if(adapter==='rest'){
    let detail;try{detail=JSON.parse(form.elements.restDetail.value);}catch{throw Error(L('“接口细节”不是有效的 JSON','「API の詳細」が有効な JSON ではありません','"API details" is not valid JSON'));}
    config={baseUrl:v('baseUrl'),auth:v('auth'),...(v('headerName')?{headerName:v('headerName')}:{}),...(v('tokenUrl')?{tokenUrl:v('tokenUrl')}:{}),...(v('scope')?{scope:v('scope')}:{}),...detail};
  }
  // A new demo ERP names its items in the language of the page it is set up from.
  if(adapter==='demo')config=form.dataset.id?data.connections.find(c=>c.id===form.dataset.id).config:{lang};
  return {name:v('name'),adapter,factory:v('factory'),intervalSeconds:Number(v('interval')),enabled:form.elements.enabled.checked,config,...(Object.keys(secret).length?{secret}:{}),revision:Number(form.dataset.revision)||undefined};
}
root.addEventListener('submit',async e=>{
  const form=e.target;e.preventDefault();
  const submit=form.querySelector('button:not([type="button"])');
  if(form.dataset.pending)return;form.dataset.pending='1';if(submit)submit.disabled=true;
  const v=n=>form.elements[n]?.value?.trim()??'';
  try{
    const kind=form.dataset.form;
    if(kind==='scan-filter'){scanFilter={status:v('status'),factory:v('factory')};}
    else if(kind==='stock-filter'){stockFilter={q:v('q'),factory:v('factory')};}
    else if(kind==='connection'){const body=readConnection(form);if(form.dataset.id)await api(base()+'/connections/'+form.dataset.id,'PUT',body);else await api(base()+'/connections','POST',body);editing='';say(L('已保存，可以点“测试连接”','保存しました。「接続テスト」で確認できます','Saved. Use "Test" to check it'));}
    else if(kind==='site-add')await api(base()+'/sites','POST',{kind:form.dataset.kind,code:v('code'),name:v('name'),erpOrg:v('erpOrg'),erpCode:v('erpCode'),parent:v('parent')});
    else if(kind==='site-edit'){await api(base()+'/sites/'+form.dataset.id,'PUT',{name:v('name'),erpOrg:v('erpOrg')});say(L('已保存','保存しました','Saved'));}
    else if(kind==='device-add'){const [factory,warehouse]=v('place').split('|');const r=await api(base()+'/devices','POST',{name:v('name'),factory,warehouse});shown={kind:'device',...r};}
    else if(kind==='barcode-add'){await api(base()+'/barcodes','POST',{barcode:v('barcode'),code:v('code'),factory:v('factory')});say(L('已添加；等这个条码的扫描会自动发送','追加しました。このバーコードの待機中の読み取りは自動で送信されます','Added; scans waiting for this barcode are sent now'));}
    else if(kind==='access'){await api(base()+'/access/'+form.dataset.id,'PUT',{factories:[...form.querySelectorAll('input[name="f"]:checked')].map(x=>x.value)});say(L('已保存','保存しました','Saved'));}
    await load();
  }catch(error){say(error.message);}
  if(form.isConnected){delete form.dataset.pending;if(submit)submit.disabled=false;}
});

try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role!=='implementer');
  if(!spaces.length)throw Error(L('请先登录并加入企业','先にログインして企業に参加してください','Please sign in and join a company first'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;
  // Switched off for this company: say so and, for the owner, switch it on here instead of a bare error.
  try{await load();}catch(error){
    if(error.raw!=='插件未启用')throw error;
    const owner=spaces.find(s=>s.id===tenant)?.role==='owner';
    root.innerHTML=`<main class="content erp"><h1>${L('ERP 与扫码','ERP とバーコード','ERP and scanning')}</h1><section class="panel empty"><h2>${L('ERP 连接器还没打开','ERP 連携はまだ有効ではありません','The ERP connector is not switched on yet')}</h2><p class="muted">${L('打开后可以连接 ERP（数据库、接口或文件交换都行）、用手机或扫码枪扫码入库出库。','有効にすると、ERP（DB・API・ファイル連携）への接続や、スマートフォン・スキャナーでの入出庫ができます。','Once on, you can connect an ERP (database, API or file exchange) and scan receipts and issues with a phone or scanner.')}</p>${owner?`<button class="primary" id="switch-on">${L('打开并开始连接','有効にして接続を始める','Switch on and start connecting')}</button>`:`<p>${L('请企业管理员在“插件”页打开。','企業の管理者に「プラグイン」ページで有効にしてもらってください。','Ask the company administrator to switch it on under Plugins.')}</p>`}</section></main>`;
    root.querySelector('#switch-on')?.addEventListener('click',async e=>{e.target.disabled=true;try{const p=(await api('/workspaces/'+tenant+'/plugins')).plugins.find(x=>x.name==='erp');await api('/workspaces/'+tenant+'/plugins/erp','PUT',{enabled:true,revision:p.revision});await load();tab='wizard';render();}catch(err){say(err.message);e.target.disabled=false;}});
  }
  if(data?.isOwner&&(location.hash==='#wizard'||!(data.connections||[]).length&&!data.factories.length)){tab='wizard';render();}
}catch(error){root.innerHTML=`<main class="content"><p class="form-error" role="alert">${esc(error.message)}</p><p><a href="/">${L('返回首页','ホームへ戻る','Back to the start page')}</a></p></main>`;}
