import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {beginForm,endForm,formError} from './ui/forms.js';
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',sessions=[],busy=false;
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?(e??translateMessage(z,'en')):z,root=document.querySelector('#account');
const params=new URLSearchParams(location.hash.slice(1));let reset=params.get('reset'),verify=params.get('verify');
history.replaceState(null,'',location.pathname);
async function api(path,body){const r=await fetch('/api/account/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const v=await r.json();if(!r.ok)throw Error(translateMessage(v.error,lang));return v;}
const status=await api('status');
if(status.authenticated)sessions=await api('sessions');
const date=n=>new Date(n).toLocaleString(lang);
// The length is the server's setting: 30 minutes unless the operator chose another.
function idleText(minutes){
  const n=Number(minutes)||30,days=n%1440===0,hours=!days&&n%60===0,v=days?n/1440:hours?n/60:n,unit=days?['天','日','day']:hours?['小时','時間','hour']:['分钟','分','minute'];
  return lang==='ja'?`${v}${unit[1]}間操作がない場合、自動的にログアウトします。`.replace('時間間','時間'):lang==='en'?`Signs out by itself after ${v} ${unit[2]}${v===1?'':'s'} without use.`:`连续 ${v} ${unit[0]}没有操作会自动退出。`;
}
function render(){document.documentElement.lang=lang;root.innerHTML=`<h1>${L('账号安全','アカウントの安全')}</h1><select id="language" aria-label="Language"><option value="zh-CN" ${lang==='zh-CN'?'selected':''}>简体中文</option><option value="ja" ${lang==='ja'?'selected':''}>日本語</option><option value="en" ${lang==='en'?'selected':''}>English</option></select>${status.authenticated?'':`<p><a href="/portal">${L('返回登录','ログインに戻る')}</a></p>`}<p>${status.configured?L('邮箱服务已配置。','メールサービスは設定済みです。'):L('未配置邮箱时，员工可联系企业管理员获取一次性密码恢复链接。','メール未設定の場合、従業員は企業管理者から使い捨てパスワード復旧リンクを取得できます。')}</p>
${status.authenticated&&!reset&&!verify?`<form data-action="change-password"><h2>${L('修改密码','パスワード変更')}</h2><label>${L('当前密码','現在のパスワード')}<input name="currentPassword" type="password" required maxlength="128" autocomplete="current-password"></label><label>${L('新密码（10–128字符）','新しいパスワード（10〜128文字）')}<input name="password" type="password" required minlength="10" maxlength="128" autocomplete="new-password"></label><p>${L('修改后所有会话退出，需要重新登录。无需邮箱服务。','変更すると全セッションが終了します。再ログインしてください。メールサービスは不要です。')}</p><button>${L('修改密码','変更する')}</button></form>
<section><h2>${L('登录会话','ログインセッション')}</h2><p>${esc(idleText(status.idleMinutes))}</p>${sessions.map(s=>`<form data-action="revoke-session"><input type="hidden" name="id" value="${esc(s.id)}"><p>${s.current?L('当前会话','現在のセッション'):L('其他会话','他のセッション')} · ${L('最近活动','最終操作')} ${esc(date(s.last_seen))}</p><button>${L('退出此会话','このセッションを終了')}</button></form>`).join('')}<form data-action="logout-all"><button>${L('退出所有会话','全セッションを終了')}</button></form></section>`:''}
${reset?`<form data-action="reset"><label>${L('新密码（10–128字符）','新しいパスワード（10〜128文字）')}<input name="password" type="password" minlength="10" maxlength="128" required autocomplete="new-password"></label><button>${L('重置密码并退出旧会话','パスワードを変更し既存セッションを終了')}</button></form>`:verify?`<form data-action="verify"><button>${L('确认验证邮箱','メールを確認する')}</button></form>`:`<form data-action="request-reset"><label>Email<input name="email" type="email" required maxlength="200" autocomplete="email"></label><button ${status.configured?'':'disabled'}>${L('申请重置链接','再設定リンクを申請')}</button></form>${status.authenticated?`<form data-action="request-verification"><p>${status.verified?L('当前邮箱已验证','現在のメールは確認済み'):L('验证当前登录账号的邮箱','ログイン中のメールを確認')}</p><button ${status.configured?'':'disabled'}>${L('发送邮箱验证链接','確認リンクを送信')}</button></form>`:''}`}`;}
root.addEventListener('change',e=>{if(!busy&&e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();}});
root.addEventListener('submit',async e=>{e.preventDefault();const f=e.target;if(busy||!beginForm(f))return;busy=true;root.querySelector('#language').disabled=true;try{
 const action=f.dataset.action,b={...Object.fromEntries(new FormData(f)),token:reset||verify};await api(action,b);
 const ending=['reset','verify','change-password','logout-all'].includes(action)||(action==='revoke-session'&&sessions.find(s=>s.id===b.id)?.current);
 document.querySelector('#notice').textContent=ending?L('操作完成，请重新登录。','完了しました。再ログインしてください。'):action==='revoke-session'?L('已退出所选会话。','選択したセッションを終了しました。'):L('如账号存在且邮件可投递，将收到15分钟有效的链接。','アカウントが存在し配信可能なら、15分有効なリンクが届きます。');
 if(ending){status.authenticated=false;reset=null;verify=null;f.reset();render();}else if(action==='revoke-session'){sessions=await api('sessions');render();}
 }catch(err){formError(f,err);}finally{busy=false;endForm(f);root.querySelector('#language').disabled=false;}});render();
