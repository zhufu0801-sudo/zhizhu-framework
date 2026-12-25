import {translateMessage} from '/i18n.js';
import {esc} from '/ui/primitives.js';
import {beginForm,endForm,formError} from '/ui/forms.js';
import {noAccessHtml} from '/ui/no-access.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],connections=[],discovered={},opened=new Set(),busy=false,epoch=0;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#mcp'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const base=()=>'/workspaces/'+tenant+'/mcp/connections';
// Maintenance staff set up connections; granting tools stays with the company administrator.
const isOwner=()=>spaces.find(s=>s.id===tenant)?.role==='owner';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json();
  if(!r.ok)throw Object.assign(Error(translateMessage(v.error,lang)),{status:r.status});
  return v;
}
const accessLabel=a=>a==='all'?L('全部成员','全メンバー','All members'):L('仅管理员和编辑者','管理者・編集者のみ','Admins and editors only');
function connectionHtml(c){
  const found=discovered[c.id]||[];
  return `<details ${opened.has(c.id)?'open':''} data-connection="${esc(c.id)}"><summary>${esc(c.name)} · ${esc(c.key)} · ${c.enabled?L('已启用','有効','Enabled'):L('未启用','無効','Disabled')} · ${L('已授权工具','許可済みツール','Granted tools')} ${c.grants.length}</summary>
  <form data-action="save" data-id="${esc(c.id)}">
   <label>${L('名称','名称','Name')}<input name="name" required maxlength="60" value="${esc(c.name)}"></label>
   <label class="check"><input type="checkbox" name="enabled" ${c.enabled?'checked':''}>${L('启用连接','接続を有効にする','Enable this connection')}</label>
   <label>${L('网络范围','ネットワーク範囲','Network range')}<select name="mode"><option value="local" ${c.mode==='local'?'selected':''}>${L('内网','イントラネット','Internal network')}</option><option value="cloud" ${c.mode==='cloud'?'selected':''}>${L('公网 HTTPS','パブリック HTTPS','Public HTTPS')}</option></select></label>
   <label>${L('MCP 地址','MCP URL','MCP URL')}<input name="baseUrl" type="url" maxlength="2000" value="${esc(c.baseUrl||'')}"></label>
   <label>${L('新密钥（留空保留）','新しいキー（空欄で維持）','New key (leave empty to keep)')}<input name="apiKey" type="password" maxlength="2000" autocomplete="new-password" placeholder="${c.hasKey?L('已保存','保存済み','Saved'):''}"></label>
   ${c.hasKey?`<label class="check"><input type="checkbox" name="clearKey">${L('清除已存密钥','保存済みキーを削除','Remove the saved key')}</label>`:''}
   <p class="field-help">${L('保存会撤销这个连接的所有工具授权，需要重新发现并授权。公网连接的工具会被当作“对外工具”：助手读过内部数据后不能再调用它们。','保存すると、この接続のツール許可はすべて解除され、再検出と再許可が必要です。パブリック接続のツールは「外部向けツール」として扱われ、社内データを読み取った後は呼び出せません。','Saving revokes every tool grant of this connection; discover and grant again afterwards. Tools on a public connection count as external: an assistant cannot call them after reading internal data.')}</p>
   <button>${L('保存连接','接続を保存','Save connection')}</button></form>
  <h3>${L('已授权工具','許可済みツール','Granted tools')}</h3>
  ${c.grants.length?`<ul>${c.grants.map(g=>`<li>${esc(c.key)}.${esc(g.name)} <span class="muted">${accessLabel(g.access)}</span>${isOwner()?` <button class="secondary" data-revoke="${esc(g.name)}" data-id="${esc(c.id)}">${L('撤销','取消','Revoke')}</button>`:''}</li>`).join('')}</ul>`:`<p class="muted">${L('还没有授权工具。','許可済みツールはありません。','No tools granted yet.')}</p>`}
  <form data-action="discover" data-id="${esc(c.id)}"><button class="secondary" ${c.enabled?'':'disabled'}>${L('发现工具','ツールを検出','Discover tools')}</button></form>
  ${found.map((d,i)=>`<details><summary>${esc(d.name)}</summary><p>${esc(d.description)}</p><pre>${esc(JSON.stringify(d.inputSchema,null,2))}</pre>
   <p class="field-help">${L('仅在核对接口确实只读后授权；声明并不保证服务器行为。','インターフェースが読取り専用であると確認してから許可してください。宣言はサーバーの動作を保証しません。','Grant only after checking that the interface really is read-only; the declaration does not guarantee what the server does.')}</p>
   ${isOwner()?`<button class="secondary" data-grant="${i}" data-access="admin" data-id="${esc(c.id)}">${L('确认只读，仅管理员使用','読取り専用を確認・管理者のみ許可','Confirmed read-only: admins only')}</button> <button class="secondary" data-grant="${i}" data-access="all" data-id="${esc(c.id)}">${L('确认只读，允许全部成员','読取り専用を確認・全メンバーを許可','Confirmed read-only: all members')}</button>`:`<p class="muted">${L('把工具授权给谁使用，由企业管理员在这个页面决定。','ツールを誰に許可するかは、企業管理者がこの画面で決定します。','Who may use a tool is decided by the company administrator on this page.')}</p>`}</details>`).join('')}
  <form data-action="remove" data-id="${esc(c.id)}"><h3>${L('删除这个连接','この接続を削除','Delete this connection')}</h3><label>${L('输入连接标识确认','確認のため接続キーを入力','Type the connection key to confirm')}<input name="confirm" required autocomplete="off"></label><button class="secondary">${L('删除连接','接続を削除','Delete connection')}</button></form>
  </details>`;
}
function render(){
  document.documentElement.lang=lang;
  root.innerHTML=`<header><strong>${L('MCP 连接','MCP 接続','MCP connections')}</strong><nav><a href="/plugins">${L('插件','プラグイン','Plugins')}</a><a href="/maintenance">${L('实施维护','導入・保守','Maintenance')}</a>${isOwner()?`<a href="/agent">${L('工具调用','ツール呼び出し','Tool use')}</a><a href="/operations">${L('运营设置','運用設定','Operations')}</a>`:''}<select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <section class="panel"><h1>${L('只读 MCP 连接','読み取り専用 MCP 接続','Read-only MCP connections')}</h1>
  <p class="muted">${L('每个连接对应一个 MCP 服务，最多 10 个。支持 MCP 2025-11-25 的 HTTP JSON / SSE 响应，使用企业专属的只读凭据；不支持 OAuth 和个人级业务授权。工具以“标识.工具名”的形式出现在助手的工具表和员工的业务查询里。','接続1つがMCPサービス1つに対応します（最大10件）。MCP 2025-11-25 の HTTP JSON / SSE 応答に対応し、企業専用の読取り専用認証情報を使用します。OAuth と個人別の業務権限には未対応です。ツールは「キー.ツール名」の形でアシスタントのツール一覧と従業員の業務照会に表示されます。','One connection per MCP service, up to 10. MCP 2025-11-25 HTTP JSON / SSE responses with a company-wide read-only credential; OAuth and per-person authorization are not supported. Tools appear as “key.tool” in the assistant tool table and in the employee lookup form.')}</p>
  ${connections.length?connections.map(connectionHtml).join(''):`<p>${L('还没有连接。','接続はまだありません。','No connections yet.')}</p>`}</section>
  <section class="panel"><h2>${L('新增连接','接続を追加','Add a connection')}</h2><form data-action="create">
   <label>${L('标识（小写字母开头，可含数字和连字符，最多 20 位；创建后不能修改）','キー（英小文字で始まり、数字とハイフンを使用可、最大20文字。作成後は変更不可）','Key (starts with a lowercase letter; digits and hyphens allowed; up to 20 characters; cannot be changed later)')}<input name="key" required maxlength="20" pattern="[a-z][a-z0-9\\-]{0,19}" autocomplete="off"></label>
   <label>${L('名称','名称','Name')}<input name="name" required maxlength="60"></label>
   <button>${L('新增','追加','Add')}</button></form></section></main>`;
}
async function load(){const generation=++epoch,result=await api(base());if(generation!==epoch)return;connections=result;render();}
const replace=c=>{connections=connections.map(x=>x.id===c.id?c:x);};
root.addEventListener('toggle',e=>{const id=e.target.dataset?.connection;if(id)e.target.open?opened.add(id):opened.delete(id);},true);
root.addEventListener('change',async e=>{
  if(busy)return;
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);opened=new Set();discovered={};await load();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('click',async e=>{
  const b=e.target.closest('button');
  if(!b||busy||(!('grant' in b.dataset)&&!('revoke' in b.dataset)))return;
  busy=true;notice.textContent='';
  try{
    const c=connections.find(x=>x.id===b.dataset.id);
    if('grant' in b.dataset){
      const d=discovered[c.id][Number(b.dataset.grant)];
      replace(await api(base()+'/'+c.id+'/grant','POST',{revision:c.revision,name:d.name,fingerprint:d.fingerprint,access:b.dataset.access,confirmReadOnly:true}));
      notice.textContent=L('已授权','許可しました','Granted');
    }else{
      replace(await api(base()+'/'+c.id+'/revoke','POST',{revision:c.revision,name:b.dataset.revoke}));
      notice.textContent=L('已撤销','取り消しました','Revoked');
    }
    render();
  }catch(error){notice.textContent=error.message;}
  finally{busy=false;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target;
  if(busy||!beginForm(f))return;
  busy=true;notice.textContent='';
  try{
    const form=new FormData(f),action=f.dataset.action,c=connections.find(x=>x.id===f.dataset.id);
    if(action==='create'){
      const created=await api(base(),'POST',{key:form.get('key'),name:form.get('name')});
      opened.add(created.id);await load();
    }
    if(action==='save'){
      replace(await api(base()+'/'+c.id,'PUT',{revision:c.revision,name:form.get('name'),enabled:form.has('enabled'),mode:form.get('mode'),baseUrl:form.get('baseUrl'),apiKey:form.get('apiKey'),clearKey:form.has('clearKey')}));
      delete discovered[c.id];render();notice.textContent=L('已保存','保存しました','Saved');
    }
    if(action==='discover'){discovered[c.id]=await api(base()+'/'+c.id+'/discover','POST',{});render();}
    if(action==='remove'){
      if(form.get('confirm')!==c.key)throw Error(L('输入的标识不一致','入力したキーが一致しません','The key does not match'));
      await api(base()+'/'+c.id,'DELETE',{revision:c.revision});
      opened.delete(c.id);delete discovered[c.id];await load();notice.textContent=L('已删除','削除しました','Deleted');
    }
  }catch(error){formError(f,error);}
  finally{busy=false;endForm(f);}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role==='owner'||x.role==='implementer');
  if(!spaces.length)throw Object.assign(Error(''),{status:403});
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){document.documentElement.lang=lang;if(error.status===403)root.innerHTML=noAccessHtml(lang,'owner');else root.textContent=error.message;}
