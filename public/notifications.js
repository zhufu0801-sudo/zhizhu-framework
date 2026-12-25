// Notifications: everything the bell holds, how each person wants to hear of it (email, push on this
// device), and for the company owner the mail server and the webhooks the notices go out through.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {signInFirst} from './ui/sign-in-first.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],list=null,mine=null,company=null,hooks=[],busy=false,openSettings=location.hash==='#settings';
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#notifications'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=value=>typeof value==='string'?value:value?.[lang]||value?.['zh-CN']||'';
const tm=value=>translateMessage(value,lang);
const base=()=>'/workspaces/'+tenant+'/notifications';
const when=value=>value?new Date(value).toLocaleString(lang,{hour12:false}):'—';
const say=m=>{notice.textContent=m||'';if(m)setTimeout(()=>{if(notice.textContent===m)notice.textContent='';},6000);};
const KIND={task:()=>L('定时任务的结果','定期タスクの結果','Scheduled task results'),approval:()=>L('审批（待我审批、我的申请有结果）','承認（承認待ち・自分の申請の結果）','Approvals (to decide, and my requests)'),alert:()=>L('系统提醒（预算、备份、导入失败等）','システムのお知らせ（予算・バックアップ・取り込み失敗など）','System alerts (budget, backup, failed imports)'),plugin:()=>L('插件的提醒（例如缺料、库存低于安全库存）','プラグインのお知らせ（部品不足、安全在庫割れなど）','Plugin notices (shortages, low stock …)')};
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(r.status===401){signInFirst();throw Error('');}
  if(!r.ok)throw Error(tm(v.error)||L('处理失败','処理に失敗しました','Request failed'));
  return v;
}
async function load(){
  [list,mine]=await Promise.all([api(base()),api(base()+'/settings')]);
  company=mine.owner?await api(base()+'/company'):null;
  hooks=company?company.webhooks.map(h=>({...h,urlShown:h.url,url:''})):[];
  render();
}
const pushSupported=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
const secure=()=>window.isSecureContext;
function kinds(name,chosen,disabled=false){return Object.keys(KIND).map(k=>`<label class="check"><input type="checkbox" name="${name}" value="${k}" ${chosen.includes(k)?'checked':''} ${disabled?'disabled':''}> ${esc(KIND[k]())}</label>`).join('<br>');}
function listHtml(){
  return `<section class="panel"><h2>${L('最近的通知','最近の通知','Recent notifications')}${list.unread?` <span class="badge">${list.unread}</span>`:''}</h2>
  ${list.items.length?`<ul class="plain" style="list-style:none;padding:0;margin:0">${list.items.map(n=>`<li style="padding:8px 0;border-bottom:1px solid var(--line-soft)"><a href="${esc(n.link||'#')}" data-read="${esc(n.id)}">${n.read?'':'● '}<b>${esc(text(n.title))}</b></a>${text(n.body)?`<div class="muted">${esc(text(n.body).slice(0,300))}</div>`:''}<small>${esc(when(n.created))}${n.count>1?' · '+L('已提醒 '+n.count+' 次',n.count+' 回目',n.count+' times'):''}</small></li>`).join('')}</ul>
  ${list.unread?`<button data-do="read-all">${L('全部标为已读','すべて既読にする','Mark all read')}</button>`:''}`:`<p class="muted">${L('还没有通知。','通知はまだありません。','No notifications yet.')}</p>`}</section>`;
}
function mineHtml(){
  const s=mine.settings,p=mine.push;
  const pushNote=!pushSupported()?L('这个浏览器不支持推送通知。iPhone 要先把知筑“添加到主屏幕”，再从主屏幕打开。','このブラウザーはプッシュ通知に対応していません。iPhone ではまず知筑を「ホーム画面に追加」し、ホーム画面から開いてください。','This browser does not support push. On an iPhone, add 知筑 to the home screen first and open it from there.')
    :!secure()?L('推送只能在 https 地址或本机（127.0.0.1）上开启。手机要等有了固定的 https 地址。','プッシュ通知は https のアドレスかこのパソコン（127.0.0.1）でのみ有効にできます。スマートフォンは固定の https アドレスが必要です。','Push works only on an https address or on this computer (127.0.0.1). Phones need a fixed https address.'):'';
  return `<section class="panel"><h2>${L('我怎么接收','受け取り方','How I hear of it')}</h2>
  <p class="muted">${L('所有通知都会出现在右上角的铃铛里。下面选哪些还要发邮件、发推送。','通知はすべて右上のベルに表示されます。メールやプッシュでも受け取るものを選んでください。','Every notice shows in the bell at the top right. Choose which also come by email or push.')}</p>
  <form data-form="mine">
   <h3>${L('邮件','メール','Email')} <small>${esc(mine.email.address)}</small></h3>
   ${mine.email.ready?'':`<p class="muted">${L('企业还没有设置邮箱服务器，暂时发不出邮件。','企業のメールサーバーが未設定のため、まだメールは送られません。','The company has not set up a mail server yet, so no email goes out.')}</p>`}
   ${kinds('email',s.email)}
   <h3>${L('推送（手机、电脑的系统通知）','プッシュ（スマートフォン・パソコンの通知）','Push (phone and desktop notices)')}</h3>
   ${kinds('push',s.push)}
   <h3>${L('邮件和推送用的语言','メールとプッシュの言語','Language of email and push')}</h3>
   <select name="lang">${[['zh-CN','简体中文'],['ja','日本語'],['en','English']].map(([v,n])=>`<option value="${v}" ${v===s.lang?'selected':''}>${n}</option>`).join('')}</select>
   <p><button class="primary">${L('保存','保存','Save')}</button></p>
  </form>
  <h3>${L('接收推送的设备','プッシュを受け取る端末','Devices that get push')}</h3>
  ${p.devices.length?`<ul class="plain" style="list-style:none;padding:0;margin:0">${p.devices.map(d=>`<li>${esc(d.label||L('设备','端末','Device'))} · ${esc(when(d.created))}${d.failures?` · <span class="badge">${L('发送失败','送信失敗','failing')} ${d.failures}</span>`:''} <button data-do="remove-device" data-id="${esc(d.id)}">${L('移除','削除','Remove')}</button></li>`).join('')}</ul>`:`<p class="muted">${L('还没有设备。','まだ端末がありません。','No devices yet.')}</p>`}
  ${pushNote?`<p class="muted">${esc(pushNote)}</p>`:`<p><button data-do="push-on">${L('在这台设备上开启推送','この端末でプッシュを有効にする','Turn on push on this device')}</button> ${p.devices.length?`<button data-do="push-test">${L('发一条测试推送','テスト通知を送る','Send a test push')}</button>`:''}</p>`}
  </section>`;
}
function companyHtml(){
  if(!company)return '';
  const m=company.mail;
  const hookRow=(h,i)=>`<fieldset style="border:1px solid var(--line-soft);border-radius:10px;padding:10px 14px;margin:10px 0" data-hook="${i}">
   <label>${L('名称','名前','Name')}<input name="name" maxlength="40" value="${esc(h.name||'')}"></label>
   <label>${L('地址（Webhook URL）','URL（Webhook）','Webhook URL')}<input name="url" type="url" maxlength="1000" placeholder="${esc(h.id?L('已设置：','設定済み：','Set: ')+h.urlShown+L('（留空不改）','（空欄なら変更なし）',' (leave empty to keep)'):'https://…')}"></label>
   <label>${L('格式','形式','Format')}<select name="format">${[['text',L('文字（Slack、Google Chat、Mattermost 等，{"text": …}）','テキスト（Slack・Google Chat・Mattermost など、{"text": …}）','Text (Slack, Google Chat, Mattermost …, {"text": …})')],['discord','Discord（{"content": …}）'],['json',L('JSON（给其他系统，可加签名）','JSON（他のシステム向け、署名可）','JSON (for other systems, can be signed)')]].map(([v,n])=>`<option value="${v}" ${h.format===v?'selected':''}>${esc(n)}</option>`).join('')}</select></label>
   <label>${L('签名密钥（JSON 格式时，可选）','署名キー（JSON 形式のとき、任意）','Signing secret (JSON format, optional)')}<input name="secret" type="password" autocomplete="new-password" placeholder="${h.secretSet?esc(L('已设置（留空不改）','設定済み（空欄なら変更なし）','Set (leave empty to keep)')):''}"></label>
   <label>${L('语言','言語','Language')}<select name="lang">${[['zh-CN','简体中文'],['ja','日本語'],['en','English']].map(([v,n])=>`<option value="${v}" ${(h.lang||'zh-CN')===v?'selected':''}>${n}</option>`).join('')}</select></label>
   <p>${kinds('kinds',h.kinds||[])}</p>
   <label class="check"><input type="checkbox" name="enabled" ${h.enabled!==false?'checked':''}> ${L('启用','有効','On')}</label>
   <p>${h.id?`<button type="button" data-do="test-hook" data-id="${esc(h.id)}">${L('发测试消息','テスト送信','Send a test')}</button> `:''}<button type="button" data-do="remove-hook" data-index="${i}">${L('删除','削除','Delete')}</button></p></fieldset>`;
  const d=company.digest||{enabled:true,time:'08:30',held:0};
  return `<section class="panel"><h2>${L('晨报','朝のまとめ','Morning digest')}</h2>
  <p class="muted">${L('数据表到期、插件提醒这类不紧急的通知，铃铛里马上就有；邮件、推送和群消息改成每天早上汇总发一次，免得一天响很多次。缺料、采购逾期这类紧急的仍然马上发。','データ表の期限やプラグインのお知らせなど急ぎでない通知は、ベルにはすぐ出ます。メール・プッシュ・グループへの送信は毎朝まとめて 1 回にします。欠品や発注遅れなど急ぎのものは今まで通りすぐ送ります。','Non-urgent notices such as table due dates and plugin reminders appear in the bell at once; email, push and group messages go out together once each morning. Urgent ones such as shortages and late purchase orders still go out at once.')}</p>
  <form data-form="digest"><label class="check"><input type="checkbox" name="enabled" ${d.enabled?'checked':''}> ${L('启用晨报','朝のまとめを使う','Use the morning digest')}</label>
   <label>${L('发送时间','送信時刻','Time')}<input type="time" name="time" value="${esc(d.time)}" required></label>
   ${d.held?`<p class="muted small">${L('等着下次晨报的提醒：','次のまとめを待つお知らせ：','Waiting for the next digest: ')}${d.held}</p>`:''}
   <p><button class="primary">${L('保存晨报设置','設定を保存','Save')}</button></p></form></section>
  <section class="panel"><h2>${L('企业邮箱服务器（SMTP）','企業のメールサーバー（SMTP）','Company mail server (SMTP)')}</h2>
  <p class="muted">${L('用公司自己的邮箱服务器发通知邮件。服务器、账号和密码请向管理邮箱的人要；密码保存时加密，之后不再显示。','会社のメールサーバーから通知メールを送ります。サーバー・アカウント・パスワードはメールの管理者に確認してください。パスワードは暗号化して保存し、以後表示しません。','Notices are sent through the company’s own mail server. Ask whoever runs your email for the server, account and password; the password is stored encrypted and never shown again.')}</p>
  <form data-form="mail">
   <label class="check"><input type="checkbox" name="enabled" ${m.enabled?'checked':''}> ${L('启用邮件通知','メール通知を有効にする','Send notices by email')}</label>
   <label>${L('服务器地址','サーバー','Server')}<input name="host" maxlength="200" value="${esc(m.host)}" placeholder="smtp.example.co.jp"></label>
   <label>${L('端口','ポート','Port')}<select name="port">${[[465,'465（TLS）'],[587,'587（STARTTLS）']].map(([v,n])=>`<option value="${v}" ${m.port===v?'selected':''}>${n}</option>`).join('')}${![465,587].includes(m.port)?`<option value="${m.port}" selected>${m.port}</option>`:''}</select></label>
   <label>${L('账号','アカウント','Account')}<input name="user" maxlength="200" autocomplete="off" value="${esc(m.user)}"></label>
   <label>${L('密码','パスワード','Password')}<input name="password" type="password" autocomplete="new-password" placeholder="${m.passwordSet?esc(L('已设置（留空不改）','設定済み（空欄なら変更なし）','Set (leave empty to keep)')):''}"></label>
   <label>${L('发件人','差出人','From')}<input name="from" maxlength="200" value="${esc(m.from)}" placeholder="知筑 <notice@example.co.jp>"></label>
   <p><button class="primary">${L('保存','保存','Save')}</button> ${m.ready?`<button type="button" data-do="test-mail">${L('给我发一封测试邮件','自分にテストメールを送る','Send me a test email')}</button>`:''}</p>
  </form></section>
  <section class="panel"><h2>${L('Webhook（发到群或其他系统）','Webhook（グループや他のシステムへ）','Webhooks (to a group or another system)')}</h2>
  <p class="muted">${L('聊天软件的群如果提供“传入 Webhook”（Slack、Google Chat、Teams 的工作流、Discord 等），把它的地址填在这里，选好要发的通知种类。地址里含有密钥，保存时加密。审批内容会让群里所有人看到，请谨慎选择。','チャットのグループに「受信 Webhook」（Slack、Google Chat、Teams のワークフロー、Discord など）があれば、その URL を入れて送る通知の種類を選んでください。URL には鍵が含まれるため暗号化して保存します。承認の内容はグループ全員に見えるので注意してください。','If a chat group offers an incoming webhook (Slack, Google Chat, Teams workflows, Discord …), enter its URL and choose which notices go there. The URL holds a key and is stored encrypted. Approval details become visible to the whole group: choose with care.')}</p>
  <form data-form="hooks">${hooks.map(hookRow).join('')}
   <p>${hooks.length<5?`<button type="button" data-do="add-hook">${L('添加 Webhook','Webhook を追加','Add a webhook')}</button> `:''}<button class="primary">${L('保存 Webhook','Webhook を保存','Save webhooks')}</button></p></form></section>
  <section class="panel"><h2>${L('最近的发送记录','最近の送信記録','Recent deliveries')}</h2>${company.deliveries.length?`<table><tbody>${company.deliveries.map(d=>`<tr><td><small>${esc(when(d.created))}</small></td><td>${esc({email:L('邮件','メール','Email'),push:L('推送','プッシュ','Push'),webhook:'Webhook'}[d.channel]||d.channel)}</td><td>${esc(d.target)}</td><td>${esc(d.kind)}</td><td>${d.state==='ok'?'✓':esc(d.state)}${d.error?` <small class="muted">${esc(d.error)}</small>`:''}</td></tr>`).join('')}</tbody></table>`:`<p class="muted">—</p>`}</section>`;
}
function render(){
  document.documentElement.lang=lang;
  document.title=L('通知','通知','Notifications')+' · 知筑';
  root.innerHTML=`<main class="content">${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
  <h1>${L('通知','通知','Notifications')}</h1>${listHtml()}
  <details class="settings" ${openSettings?'open':''}><summary><b>${L('通知设置','通知の設定','Notification settings')}</b><span class="muted">${L('要不要发邮件、推送到手机，什么时候汇总','メール・スマートフォンへの通知、まとめて送る時刻','Email, phone push, and when to send a digest')}</span></summary>${mineHtml()}${companyHtml()}</details></main>`;
}
function readHooks(form){
  return [...form.querySelectorAll('[data-hook]')].map(set=>{
    const i=Number(set.dataset.hook),v=name=>set.querySelector(`[name="${name}"]`);
    return {id:hooks[i]?.id,name:v('name').value,url:v('url').value,format:v('format').value,secret:v('secret').value,lang:v('lang').value,kinds:[...set.querySelectorAll('[name="kinds"]:checked')].map(x=>x.value),enabled:v('enabled').checked};
  });
}
async function work(job,ok){if(busy)return;busy=true;try{const r=await job();if(ok)say(ok);return r;}catch(e){say(e.message);}finally{busy=false;}}
async function pushOn(){
  const permission=await Notification.requestPermission();
  if(permission!=='granted')throw Error(L('没有允许通知。请在浏览器的网站设置里允许通知后再试。','通知が許可されていません。ブラウザーのサイト設定で通知を許可してからやり直してください。','Notifications are not allowed. Allow them in the browser’s site settings and try again.'));
  const reg=await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const key=Uint8Array.from(atob(mine.push.publicKey.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-mine.push.publicKey.length%4)%4)),c=>c.charCodeAt(0));
  const sub=await reg.pushManager.getSubscription()||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  const json=sub.toJSON();
  const label=(/iPhone|iPad/.test(navigator.userAgent)?'iPhone/iPad':/Android/.test(navigator.userAgent)?'Android':/Mac/.test(navigator.userAgent)?'Mac':/Windows/.test(navigator.userAgent)?'Windows':'')+' · '+(/Edg\//.test(navigator.userAgent)?'Edge':/Chrome\//.test(navigator.userAgent)?'Chrome':/Firefox\//.test(navigator.userAgent)?'Firefox':/Safari\//.test(navigator.userAgent)?'Safari':L('浏览器','ブラウザー','Browser'));
  await api(base()+'/push/subscribe','POST',{endpoint:json.endpoint,keys:json.keys,label});
}
root.addEventListener('toggle',e=>{if(e.target.matches?.('details.settings'))openSettings=e.target.open;},true);
root.addEventListener('click',async e=>{
  const b=e.target.closest('[data-do],[data-read]');if(!b)return;
  if(b.dataset.read){api(base()+'/read','POST',{ids:[b.dataset.read]}).catch(()=>{});return;}
  const d=b.dataset.do;
  if(d==='read-all')return work(async()=>{await api(base()+'/read','POST',{all:true});await load();});
  if(d==='push-on')return work(async()=>{await pushOn();await load();},L('已开启。','有効にしました。','Turned on.'));
  if(d==='push-test')return work(async()=>{const r=await api(base()+'/push/test','POST',{});say(r.sent?L('已发出，请看系统通知。','送信しました。通知を確認してください。','Sent; check your notices.'):L('没有发出，请看设备列表里的失败次数。','送れませんでした。端末一覧の失敗回数を確認してください。','Not sent; see the failures in the device list.'));await load();});
  if(d==='remove-device')return work(async()=>{await api(base()+'/push/unsubscribe','POST',{id:b.dataset.id});await load();});
  if(d==='test-mail')return work(async()=>{const r=await api(base()+'/company/test-mail','POST',{});say(L('已发到 ','送信しました：','Sent to ')+r.sent);company=await api(base()+'/company');hooks=company.webhooks.map(h=>({...h,urlShown:h.url,url:''}));render();});
  if(d==='add-hook'){hooks.push({name:'',format:'text',kinds:['plugin','alert'],enabled:true,lang});render();return;}
  if(d==='remove-hook'){hooks.splice(Number(b.dataset.index),1);render();return;}
  if(d==='test-hook')return work(async()=>{await api(base()+'/company/test-webhook','POST',{id:b.dataset.id});company=await api(base()+'/company');render();},L('测试消息已发出。','テストメッセージを送りました。','Test message sent.'));
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.target,f=new FormData(form),kind=form.dataset.form;
  if(kind==='mine')return work(async()=>{mine=await api(base()+'/settings','PUT',{email:f.getAll('email'),push:f.getAll('push'),lang:f.get('lang')});render();},L('已保存','保存しました','Saved'));
  if(kind==='mail')return work(async()=>{company=await api(base()+'/company','PUT',{revision:company.revision,mail:{enabled:f.get('enabled')==='on',host:f.get('host'),port:Number(f.get('port')),user:f.get('user'),password:f.get('password'),from:f.get('from')}});mine=await api(base()+'/settings');hooks=company.webhooks.map(h=>({...h,urlShown:h.url,url:''}));render();},L('已保存','保存しました','Saved'));
  if(kind==='digest')return work(async()=>{company=await api(base()+'/company/digest','PUT',{enabled:f.get('enabled')==='on',time:f.get('time')});render();},L('已保存','保存しました','Saved'));
  if(kind==='hooks')return work(async()=>{company=await api(base()+'/company','PUT',{revision:company.revision,webhooks:readHooks(form)});hooks=company.webhooks.map(h=>({...h,urlShown:h.url,url:''}));render();},L('已保存','保存しました','Saved'));
});
root.addEventListener('change',async e=>{if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);await load();}});
(async()=>{
  try{
    const me=await api('/me');
    spaces=me.workspaces.filter(w=>w.role!=='implementer');
    if(!spaces.length){root.innerHTML=`<main class="content"><p>${L('你还没有加入企业。','まだ企業に参加していません。','You have not joined a company.')}</p></main>`;return;}
    const saved=localStorage.getItem('zz_workspace');
    tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    await load();
  }catch(e){if(e.message)root.innerHTML=`<main class="content"><p>${esc(e.message)}</p></main>`;}
})();
