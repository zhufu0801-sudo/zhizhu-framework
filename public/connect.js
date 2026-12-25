// A4: connecting one's own AI tool to 知筑 over MCP. Administrators switch the company's MCP endpoint on; each
// person makes their own tokens (shown once, behind an eye button) and can stop them.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {confirmBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,fresh=null,busy=false,failed='';
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#connect'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const tm=v=>translateMessage(String(v||''),lang);
const W=()=>'/workspaces/'+tenant+'/mcp-server';
const day=v=>v?new Date(v).toLocaleDateString(lang):'—';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(tm(v.error||r.status));
  return v;
}
function render(){
  document.documentElement.lang=lang;document.title=L('连接外部 AI','外部 AI との接続','Connect your AI')+' · 知筑';
  if(failed){root.innerHTML=`<main class="captures"><p class="warn">${esc(failed)}</p></main>`;return;}
  if(!data){root.innerHTML=`<main class="captures"><p class="muted">${L('正在读取…','読み込み中…','Loading…')}</p></main>`;return;}
  const url=location.origin+data.endpoint;
  root.innerHTML=`<main class="captures"><h1>${L('连接外部 AI（MCP）','外部 AI との接続（MCP）','Connect your AI (MCP)')}</h1>
  <p class="lead">${L('用你自己的 AI 工具（例如 Claude Desktop、编辑器里的 AI）连上知筑：它能按你的权限查资料、问助手、查业务数据；要改数据时只会提交审批。','自分の AI ツール（Claude Desktop、エディタの AI など）を知筑につなげます。あなたの権限で資料を調べ、アシスタントに質問し、業務データを確認できます。データの変更は承認の申請になります。','Connect your own AI tool (Claude Desktop, an editor’s AI…) to 知筑: it searches documents, asks assistants and looks data up with your permissions; changes are only filed for approval.')}</p>
  ${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
  <section class="card"><h2>${L('企业设置','企業の設定','Company setting')}</h2>
   <p>${data.enabled?`<b>${L('已打开','有効','On')}</b> · ${L('员工可以用个人令牌连入。','従業員は個人トークンで接続できます。','Employees can connect with personal tokens.')}`:`<b>${L('已关闭','無効','Off')}</b> · ${L('所有令牌暂停使用。','すべてのトークンは使えません。','Every token is paused.')}`}</p>
   ${data.canManage?`<button class="${data.enabled?'danger':'primary'}" data-switch="${data.enabled?'off':'on'}">${data.enabled?L('关闭对外 MCP','外部 MCP を無効にする','Turn MCP off'):L('打开对外 MCP','外部 MCP を有効にする','Turn MCP on')}</button>
   <p class="muted small">${L('只开放“允许发送到云端模型”的插件的工具（插件页里设置）：外部 AI 工具和云端模型一样，数据会离开知筑。','「クラウドモデルへの送信を許可」したプラグインのツールだけを公開します（プラグイン画面で設定）。外部 AI ツールもクラウドモデルと同じく、データが知筑の外に出ます。','Only tools of plugins allowed to send data to cloud models are offered (set on the plugins page): like a cloud model, an outside AI tool takes the data out of 知筑.')}</p>`:''}</section>
  <section class="card"><h2>${L('我的令牌','自分のトークン','My tokens')}</h2>
   ${fresh?`<div class="filled-note"><p><b>${L('新令牌只显示这一次，请现在复制到你的 AI 工具里。','新しいトークンは今回だけ表示されます。今すぐ AI ツールにコピーしてください。','The new token is shown only this once: copy it into your AI tool now.')}</b></p><label>${L('令牌','トークン','Token')}<input type="password" readonly value="${esc(fresh)}" autocomplete="off" id="fresh"></label><button class="secondary" data-copy>${L('复制','コピー','Copy')}</button></div>`:''}
   ${data.tokens.length?`<div class="scroll"><table class="list"><thead><tr><th>${L('名称','名前','Name')}</th><th>${L('到期','期限','Expires')}</th><th>${L('最近使用','最終利用','Last used')}</th><th></th></tr></thead><tbody>${data.tokens.map(x=>`<tr><td>${esc(x.name)}</td><td>${day(x.expires)}</td><td>${day(x.lastUsed)}</td><td>${x.active?`<button class="danger small" data-revoke="${esc(x.id)}">${L('停用','停止','Stop')}</button>`:`<span class="muted">${L('已失效','無効','Inactive')}</span>`}</td></tr>`).join('')}</tbody></table></div>`:`<p class="muted">${L('还没有令牌。','トークンはまだありません。','No tokens yet.')}</p>`}
   ${data.enabled?`<form data-form="token" class="ask"><label>${L('用在哪里（名称）','用途（名前）','Where it is used (name)')}<input name="name" required maxlength="40" placeholder="${esc(L('我的 Claude Desktop','自分の Claude Desktop','My Claude Desktop'))}"></label><label>${L('有效天数','有効日数','Days valid')}<input name="days" type="number" min="1" max="90" value="30" inputmode="numeric"></label><button class="primary">${L('新建令牌','トークンを作成','Make a token')}</button></form>`:''}</section>
  <section class="card"><h2>${L('怎么连','接続方法','How to connect')}</h2>
   <p>${L('在 AI 工具里添加一个“远程 MCP 服务器”（HTTP）：','AI ツールで「リモート MCP サーバー」（HTTP）を追加します：','Add a remote MCP server (HTTP) in your AI tool:')}</p>
   <pre>${esc(JSON.stringify({mcpServers:{zhizhu:{type:'http',url,headers:{Authorization:'Bearer <'+L('你的令牌','あなたのトークン','your token')+'>'}}}},null,2))}</pre>
   <p class="muted small">${L('能用的：列出助手、向助手提问（资料回答 / 查看原文 / 查数据，查数据时带卡片）、你有权限的插件工具。写操作只会提交审批。每次调用都记在操作日志里。','使えるもの：アシスタントの一覧、アシスタントへの質問（資料回答／原文表示／データ確認、データ確認はカード付き）、権限のあるプラグインのツール。書き込みは承認の申請になります。呼び出しはすべて操作ログに残ります。','Available: list assistants, ask one (documents / original text / data, with cards), the plugin tools you may use. Writes are filed for approval. Every call is in the audit log.')}</p></section></main>`;
}
async function load(){data=await api(W());render();}
root.addEventListener('change',async e=>{if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);fresh=null;data=null;render();try{await load();}catch(err){notice.textContent=err.message;}}});
root.addEventListener('click',async e=>{
  const s=e.target.closest('[data-switch]'),r=e.target.closest('[data-revoke]'),c=e.target.closest('[data-copy]');
  if(c){try{await navigator.clipboard.writeText(fresh);notice.textContent=L('已复制','コピーしました','Copied');}catch{notice.textContent=L('请手动复制','手動でコピーしてください','Please copy it by hand');}return;}
  if(busy||(!s&&!r))return;
  if(s&&s.dataset.switch==='on'&&!await confirmBox(L('打开后，员工可以用自己的令牌让外部 AI 工具读取他们有权限的资料和数据。确定打开？','有効にすると、従業員は自分のトークンで外部 AI ツールに、権限のある資料やデータを読ませられます。有効にしますか？','Employees will be able to let outside AI tools read what they may see. Turn it on?')))return;
  if(s&&s.dataset.switch==='off'&&!await confirmBox(L('关闭后所有令牌立即停止工作。确定关闭？','無効にすると、すべてのトークンがすぐ使えなくなります。無効にしますか？','Every token stops working at once. Turn it off?')))return;
  if(r&&!await confirmBox(L('停用这个令牌？用它连着的 AI 工具会立刻断开。','このトークンを停止しますか？これで接続している AI ツールはすぐ切断されます。','Stop this token? The AI tool using it is cut off at once.')))return;
  busy=true;
  try{
    if(s){data=await api(W(),'PUT',{enabled:s.dataset.switch==='on'});notice.textContent=L('已保存','保存しました','Saved');}
    if(r){await api(W()+'/tokens/'+r.dataset.revoke,'DELETE');await load();notice.textContent=L('已停用','停止しました','Stopped');}
    render();
  }catch(err){notice.textContent=err.message;}finally{busy=false;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;busy=true;const f=new FormData(e.target);
  try{const r=await api(W()+'/tokens','POST',{name:String(f.get('name')),days:Number(f.get('days'))});fresh=r.token;await load();notice.textContent=L('已新建，请复制令牌','作成しました。トークンをコピーしてください','Made: copy the token');}
  catch(err){notice.textContent=err.message;}finally{busy=false;}
});
(async()=>{
  try{
    render();
    const me=await api('/me');spaces=me.workspaces.filter(w=>w.role!=='implementer');
    if(!spaces.length)throw Error(L('请先加入企业。','先に企業に参加してください。','Join a company first.'));
    const saved=localStorage.getItem('zz_workspace');tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    await load();
  }catch(e){failed=e.message;render();}
})();
