// Chat apps: link your own account with a one-time code; the administrator chooses which
// assistant answers in each app, whether it answers in group chats, and sees who is linked.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {beginForm,endForm,formError} from './ui/forms.js';
import {confirmBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,code=null,busy=false,epoch=0;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#channels'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=value=>value?.[lang]||value?.['zh-CN']||'';
const tm=value=>translateMessage(value,lang);
const base=()=>'/workspaces/'+tenant+'/channels';
const role=()=>spaces.find(s=>s.id===tenant)?.role;
const when=value=>value?new Date(value).toLocaleString(lang,{hour12:false}):'';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json();
  if(!r.ok)throw Error(tm(v.error));
  return v;
}
// Where to find the chat with the assistant in each app.
const WHERE={
  wecom:L('在企业微信里搜索公司的智能机器人，打开单聊','WeCom でスマートロボットを検索して個別チャットを開く','In WeCom, search for the company’s smart robot and open a direct chat'),
  dingtalk:L('在钉钉里搜索公司的机器人，打开单聊','DingTalk でロボットを検索して個別チャットを開く','In DingTalk, search for the company’s robot and open a direct chat'),
  'wechat-mp':L('在微信里关注公司的公众号，进入对话','WeChat で会社の公式アカウントをフォローしてトークを開く','In WeChat, follow the company’s Official Account and open the chat'),
  'line-works':L('在 LINE WORKS 里找到公司的机器人，打开对话','LINE WORKS で会社のボットを探してトークを開く','In LINE WORKS, find the company’s bot and open a chat'),
  chatwork:L('在 Chatwork 里把公司的机器人账号加为联系人，打开和它的私聊；每条消息都用 TO 指定它','Chatwork で会社のボット用アカウントをコンタクトに追加してダイレクトチャットを開き、毎回 TO でそのアカウントを指定する','In Chatwork, add the company’s bot account as a contact and open a direct chat; address it with TO in every message'),
  slack:L('在 Slack 的“应用”里找到公司的助手应用，打开私信','Slack の「アプリ」から会社のアシスタントのアプリを探して DM を開く','In Slack, find the company’s assistant app under Apps and open a direct message'),
  teams:L('在 Teams 的“应用”里找到公司的助手机器人，打开聊天','Teams の「アプリ」から会社のアシスタントのボットを探してチャットを開く','In Teams, find the company’s assistant bot under Apps and open a chat'),
  'google-chat':L('在 Google Chat 里点“新对话”，搜索公司的助手应用，打开私信','Google Chat で「新しいチャット」からアシスタントのアプリを検索して DM を開く','In Google Chat, start a new chat, search for the company’s assistant app and open a direct message'),
};
function channelHtml(c){
  const owner=role()==='owner';
  return `<article class="panel" data-channel="${esc(c.name)}">
  <h2>${esc(text(c.title))} <span class="badge ${c.connected?'ok':''}">${c.connected?L('已连接','接続中','Connected'):L('未连接','未接続','Not connected')}</span></h2>
  ${c.message?`<p class="muted">${esc(tm(c.message))}</p>`:''}
  <h3>${L('我的账号','自分のアカウント','My account')}</h3>
  ${c.linked
    ?`<p>${L('已绑定','連携済み','Linked')}${c.linked.label?'（'+esc(c.linked.label)+'）':''} · ${esc(when(c.linked.created))}</p>
      <form class="row" data-action="mine" data-channel="${esc(c.name)}"><button class="secondary" name="do" value="test">${L('给我发一条测试消息','自分にテストメッセージを送る','Send me a test message')}</button><button class="secondary" name="do" value="unlink">${L('解除绑定','連携を解除','Unlink')}</button></form>`
    :`<ol class="steps-list"><li>${esc(WHERE[c.name]||'')}</li><li>${L('点下面的按钮生成绑定码','下のボタンで連携コードを作る','Create a code with the button below')}</li><li>${L('把“绑定 绑定码”发给它','「連携 コード」と送る','Send it “bind CODE”')}</li></ol>`}
  ${owner?`<h3>${L('企业设置','企業の設定','Company settings')}</h3>
  <form data-action="config" data-channel="${esc(c.name)}">
   <label>${L('由哪个助手回答','回答するアシスタント','Assistant that answers')}<select name="assistant"><option value="">${L('不回答（只推送）','回答しない（送信のみ）','Do not answer (send only)')}</option>${data.assistants.map(a=>`<option value="${esc(a.id)}" ${a.id===c.assistant?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label>
   ${c.canGroupChat?`<label class="check"><input type="checkbox" name="groupChat" ${c.groupChat?'checked':''}>${L('在群聊里也回答（回答对全群可见，用的是提问人自己的权限）','グループでも回答する（回答は全員に見え、質問者本人の権限で回答します）','Also answer in group chats (everyone in the group sees the answer; it uses the asker’s own access)')}</label>`:''}
   <div class="row"><button class="primary">${L('保存','保存','Save')}</button>${c.hasGroup?`<button type="button" class="secondary" data-test-group="${esc(c.name)}">${L('发测试消息到群','グループにテスト送信','Send a test message to the group')}</button>`:''}</div>
  </form>`:''}
  </article>`;
}
function render(){
  document.documentElement.lang=lang;
  const d=data,owner=role()==='owner';
  root.innerHTML=`<header><strong>${L('聊天软件','チャットアプリ','Chat apps')}</strong><nav><a href="/portal">${L('员工入口','従業員ポータル','Employee portal')}</a><a href="/tasks">${L('定时任务','定期タスク','Scheduled tasks')}</a>${role()==='member'?'':`<a href="/">${L('工作台','管理画面','Workbench')}</a>`}<select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <h1>${pageName('channels',lang)}</h1>
  <p class="intro muted">${L('绑定以后，可以直接在公司用的聊天软件里提问，回答和网页上一样只用你有权限的资料；定时任务的结果、审批和提醒也会发到这里。','連携すると、会社で使っているチャットアプリから直接質問できます。回答は Web と同じく、あなたが見られる資料だけを使います。定期タスクの結果・承認・通知もここに届きます。','Once linked, ask directly in the chat app your company uses. Answers use only what you may see, as on the web; scheduled-task results, approvals and reminders arrive there too.')}</p>
  ${!d.channels.length?`<section class="panel"><p>${owner?L('还没有启用聊天软件。到 <a href="/plugins">插件</a> 页面启用公司用的聊天软件（Slack、Teams、LINE WORKS、Chatwork、Google Chat、企业微信、钉钉等），填好凭据后回到这里。','チャットアプリが有効になっていません。<a href="/plugins">プラグイン</a>で会社のチャットアプリ（Slack・Teams・LINE WORKS・Chatwork・Google Chat など）を有効にし、資格情報を入れてから戻ってください。','No chat app is enabled. Enable the chat app your company uses (Slack, Teams, LINE WORKS, Chatwork, Google Chat, WeCom, DingTalk …) on the <a href="/plugins">Plugins</a> page, fill in the credentials, then come back.'):L('企业还没有接入聊天软件。','企業はまだチャットアプリを接続していません。','Your company has not connected a chat app yet.')}</p></section>`:`
  <section class="panel"><h2>${L('绑定码','連携コード','Link code')}</h2>
   ${code?`<p class="metric code">${esc(code.code)}</p><p class="muted">${L(`${code.minutes} 分钟内有效，只能用一次。在聊天软件里发送：`,`${code.minutes} 分間有効、1 回のみ使えます。チャットアプリで送信：`,`Valid for ${code.minutes} minutes, once. Send in the chat app:`)} <strong>${L('绑定','連携','bind')} ${esc(code.code)}</strong></p>`:`<p class="muted">${L('绑定码只用来证明聊天账号是你本人的。不要发给别人。','連携コードは、チャットのアカウントが本人のものだと示すためだけに使います。他人に教えないでください。','The code only proves the chat account is yours. Do not share it.')}</p>`}
   <form data-action="code"><button class="primary">${code?L('重新生成','作り直す','Create a new one'):L('生成绑定码','連携コードを作る','Create a link code')}</button></form></section>
  ${d.channels.map(channelHtml).join('')}
  ${owner&&d.links?.length?`<section class="panel"><h2>${L('已绑定的人','連携済みのメンバー','Linked people')} (${d.links.length})</h2><div class="scroll"><table><thead><tr><th>${L('聊天软件','アプリ','App')}</th><th>${L('成员','メンバー','Member')}</th><th>${L('绑定时间','連携日時','Linked')}</th><th></th></tr></thead><tbody>${d.links.map(l=>`<tr><td>${esc(text(d.channels.find(c=>c.name===l.channel)?.title)||l.channel)}</td><td>${esc(l.name)}<br><span class="muted">${esc(l.email)}</span></td><td>${esc(when(l.created))}</td><td><form data-action="unlink-other" data-channel="${esc(l.channel)}" data-user="${esc(l.user)}"><button class="secondary">${L('解除','解除','Remove')}</button></form></td></tr>`).join('')}</tbody></table></div></section>`:''}`}
  </main>`;
}
async function load(){
  const generation=++epoch,d=await api(base());
  if(generation!==epoch)return;
  data=d;render();
}
root.addEventListener('change',async e=>{
  if(busy)return;
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);code=null;await load();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('click',async e=>{
  const button=e.target.closest('[data-test-group]');
  if(!button||busy)return;
  busy=true;notice.textContent='';
  try{await api(base()+'/test/'+button.dataset.testGroup,'POST',{target:'group'});notice.textContent=L('已发送','送信しました','Sent');}
  catch(error){notice.textContent=error.message;}
  finally{busy=false;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target;
  if(busy||!beginForm(f))return;
  busy=true;notice.textContent='';
  try{
    const form=new FormData(f),action=f.dataset.action,channel=f.dataset.channel;
    if(action==='code'){code=await api(base()+'/code','POST',{});render();}
    if(action==='config'){data=await api(base()+'/config/'+channel,'PUT',{assistant:form.get('assistant')||'',groupChat:form.has('groupChat')});render();notice.textContent=L('已保存','保存しました','Saved');}
    if(action==='mine'){
      if(e.submitter?.value==='test'){await api(base()+'/test/'+channel,'POST',{target:'me'});notice.textContent=L('已发送，请到聊天软件里查看','送信しました。チャットアプリを確認してください','Sent; check the chat app');}
      else if(await confirmBox(L('解除绑定后，这个聊天账号不能再提问，也收不到提醒。','連携を解除すると、このチャットアカウントから質問できず、通知も届かなくなります。','After unlinking, this chat account can no longer ask or receive reminders.'))){await api(base()+'/links/'+channel,'DELETE',{});await load();}
    }
    if(action==='unlink-other'&&await confirmBox(L('解除这个人的绑定？','このメンバーの連携を解除しますか？','Remove this person’s link?'))){await api(base()+'/links/'+channel+'/'+f.dataset.user,'DELETE',{});await load();}
  }catch(error){formError(f,error);}
  finally{busy=false;endForm(f);}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role!=='implementer');
  if(!spaces.length)throw Error(L('请先登录并加入企业','先にログインして企業に参加してください','Please sign in and join a company first'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){root.textContent=error.message;}
