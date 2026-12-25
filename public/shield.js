// AI 隐私盾: whether cloud model requests go through the local privacy gateway, the company's dictionary
// and what the gateway has counted. Administrators only. Server messages come translated through i18n.js.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {confirmBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,records=null,busy=false;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#shield'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const tm=v=>translateMessage(String(v||''),lang);
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(tm(v.error||r.status));
  return v;
}
const W=()=>'/workspaces/'+tenant+'/shield';
function gatewayHtml(){
  if(!data.enabled)return `<p class="warn">${L('隐私盾没有开启：云端模型请求直接发给模型服务。要开启，在电脑上运行隐私盾的 tools\\run_zhizhu_shield.ps1，它会把地址和本机密钥写进知筑的 .env，然后重启知筑。','プライバシーシールドは無効です。クラウドのモデルへの要求はそのまま送られます。有効にするには、シールドの tools\\run_zhizhu_shield.ps1 を実行し（知筑の .env に設定されます）、知筑を再起動してください。','The privacy shield is off: cloud model requests go straight to the provider. To turn it on, run tools\\run_zhizhu_shield.ps1 of the shield (it writes the address and local key into .env) and restart 知筑.')}</p>`;
  // The company's own switch comes first: off means none of the rest applies to this company for now.
  if(data.settings.active===false)return `<p><b>${L('本企业已关闭隐私盾','この企業ではシールドをオフにしています','The shield is switched off for this company')}</b></p>
  <p class="warn">${L('现在本企业发给云端模型的内容不做遮盖，直接发给模型服务；提问时也不会再出现“确认发送”。词典和下面的设置都保留着，重新开启后照旧生效。','現在、この企業の内容は置き換えずにクラウドのモデルへ直接送られ、質問時の「送信する」の確認も出ません。辞書と下の設定は残っており、オンに戻すとそのまま有効になります。','This company’s content now goes to the cloud model as it is, straight to the model service, and no “Send” confirmation appears when asking. The dictionary and the settings below are kept and apply again once it is switched back on.')}</p>
  <p><button type="button" data-switch="1" ${busy?'disabled':''}>${L('重新开启隐私盾','シールドをオンに戻す','Switch the shield back on')}</button></p>`;
  const g=data.gateway||{};
  if(g.error)return `<p class="warn">${L('隐私盾已开启，但现在连不上（','シールドは有効ですが、接続できません（','The shield is on but cannot be reached (')}${esc(g.error)}${L('）。这期间云端模型请求不会发出，也不会绕过隐私盾。','）。この間、クラウドへの要求は送られず、シールドを迂回することもありません。','). Cloud model requests are not sent meanwhile, and never around the shield.')}</p>`;
  const n=g.ledger||{};
  return `<p><b>${g.stopped?L('已停止发送','送信停止中','Sending stopped'):L('已开启','有効','On')}</b> · ${L('模型服务：','モデル提供元：','Model service: ')}${esc(g.upstream||'')}</p>
  <p class="small">${L('今天经隐私盾发出 ','本日シールド経由で送信 ','Sent through the shield today: ')}${esc(g.today??0)} / ${esc(g.dailyLimit??'')} · ${L('外发账本：已发出并收到回答 ','送信記録：送信・応答あり ','Egress ledger: sent and answered ')}${esc(n.responded||0)}${L('，未发出 ','、未送信 ',', not sent ')}${esc(n.not_sent||0)}${L('（被拦下或等待确认）','（遮断または確認待ち）',' (blocked or waiting for confirmation)')}</p>
  ${g.stopped?`<p class="warn">${L('本企业的内容现在一律不发给云端模型。','この企業の内容は現在クラウドのモデルへ一切送られません。','Nothing of this company is sent to the cloud model now.')}</p>`:''}
  <p><button type="button" data-stop="${g.stopped?'0':'1'}" ${g.stopped?'':'class="secondary"'} ${busy?'disabled':''}>${g.stopped?L('恢复发送','送信を再開','Allow sending again'):L('紧急停止发送','送信を緊急停止','Stop all sending now')}</button>
  <button type="button" class="secondary" data-switch="0" ${busy?'disabled':''}>${L('本企业关闭隐私盾','この企業でシールドをオフにする','Switch the shield off for this company')}</button>
  <button type="button" class="secondary" data-records ${busy?'disabled':''}>${records?L('收起发送记录','送信記録を閉じる','Hide the records'):L('查看最近的发送记录','最近の送信記録を見る','Show recent records')}</button></p>${recordsHtml()}`;
}
const LEVELS={public:['普通','一般','ordinary'],internal:['内部','社内','internal'],confidential:['机密','機密','confidential'],core:['核心','核心','core']};
const DELIVERY={responded:['已发出','送信済み','sent'],possibly_sent:['已发出，没收到回答','送信、応答なし','sent, no answer'],not_sent:['未发出','未送信','not sent']};
function recordsHtml(){
  if(!records)return '';
  if(!records.length)return `<p class="muted">${L('还没有记录。','記録はまだありません。','No records yet.')}</p>`;
  return `<div class="table-wrap" style="overflow-x:auto"><table><thead><tr><th>${L('时间','日時','Time')}</th><th>${L('结果','結果','Result')}</th><th>${L('最高级别','最高レベル','Highest level')}</th><th>${L('人确认过','人が確認','Confirmed')}</th><th>${L('会话','セッション','Session')}</th></tr></thead><tbody>${records.map(r=>`<tr><td>${esc(new Date(r.time*1000).toLocaleString(lang))}</td><td>${esc(L(...(DELIVERY[r.delivery]||[r.delivery,r.delivery,r.delivery])))}</td><td>${esc(L(...(LEVELS[r.level]||[r.level,r.level,r.level])))}</td><td>${r.confirmed?L('是','はい','yes'):''}</td><td><code>${esc(r.session)}</code></td></tr>`).join('')}</tbody></table></div>
  <p class="muted small">${L('最近 100 条。记录里只有时间、级别和校验值，没有内容。','最新 100 件。記録は日時・レベル・照合値だけで、内容は含みません。','The latest 100. Records hold times, levels and checksums, never the content.')}</p>`;
}
const SOURCES={tables:['数据表','データ表','data tables'],inventory:['进销存','在庫','stock orders'],machinery:['制造业扩展','製造業拡張','machinery extension']};
const sourceName=x=>SOURCES[x]?L(...SOURCES[x]):x;
function namesHtml(){
  const n=data.names;if(!n||!data.settings.autoNames)return '';
  return `<div class="small">${L('已收集 ','収集済み ','Collected: ')}${n.count} ${L('个名称写法','件の表記','spellings')}${n.sources.length?`（${n.sources.map(x=>esc(sourceName(x.source))+' '+x.count).join('、')}）`:''}
  ${n.failed.length?`<p class="warn">${L('这些来源现在读不到，先用上次读到的名称：','読み取れない収集元（前回の名称を使用中）：','Cannot be read now, names from the last time are used: ')}${n.failed.map(x=>esc(sourceName(x))).join('、')}</p>`:''}
  ${n.missing?.length?`<p class="warn">${L('这些来源一直没有读到，在读到之前不会向云端模型发送：','読み取れていない収集元があり、読み取れるまでクラウドのモデルへは送信しません：','Never read yet, so nothing is sent to the cloud model until they are: ')}${n.missing.map(x=>esc(sourceName(x))).join('、')}</p>`:''}
  ${n.full?`<p class="warn">${L('名称太多，超出隐私盾能处理的数量，现在不向云端模型发送。可以关掉自动遮盖，把重要的名称写进词典。','名称が多すぎるため、クラウドのモデルへの送信を止めています。自動の置き換えを切り、重要な名称を辞書に書いてください。','Too many names for the shield, so nothing is sent to the cloud model. Switch this off and put the important names into the dictionary.')}</p>`:''}
  ${data.gateway?.dictionary?.skipped?`<p class="warn">${L('有 ','','')}${esc(data.gateway.dictionary.skipped)}${L(' 个名称隐私盾认不出来，没有遮盖（多半是乱码）。',' 件の名称は認識できず、置き換えていません（文字化けの可能性）。',' names could not be used and are not replaced (probably garbled text).')}</p>`:''}
  ${n.list.length?`<details><summary>${L('查看名称','名称を見る','Show names')}</summary><p>${n.list.map(esc).join('、')}${n.count>n.list.length?'…':''}</p></details>`:''}</div>`;
}
function render(){
  document.documentElement.lang=lang;
  if(!data){root.innerHTML=`<p class="muted">${L('读取中…','読み込み中…','Loading…')}</p>`;return;}
  const s=data.settings;
  root.innerHTML=`<main class="content"><h1>${L('AI 隐私盾','AI プライバシーシールド','AI privacy shield')}</h1>
  ${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(x=>`<option value="${esc(x.id)}" ${x.id===tenant?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label>`:''}
  <section class="panel"><h2>${L('状态','状態','Status')}</h2>${gatewayHtml()}
  <p class="muted small">${L('经隐私盾发送时：邮箱、电话、密钥、保密词典里的词，以及（可选）金额、单价、图号，在发出前换成代号；模型的回答在本机换回原值。“核心”级的词不会发出；“机密”级每次都要提问的人确认；助手查到的数据第一次发出前确认一次。嵌入和语音转文字不会发往云端。','シールド経由では、メール・電話・キー・機密辞書の語、（任意で）金額・単価・図番を送信前に記号へ置き換え、回答は社内で元に戻します。「核心」は送信されず、「機密」は毎回、照会したデータは最初の一回、質問者が確認します。埋め込みと音声認識はクラウドへ送りません。','Through the shield, e-mails, phones, keys, dictionary terms and (optionally) prices and drawing numbers become placeholders before sending; answers are restored here. Core terms never leave, confidential terms need a confirmation each time, and looked-up data once. Embeddings and speech are not sent to the cloud.')}</p></section>
  <section class="panel"><h2>${L('保密词典','機密辞書','Dictionary')}</h2>
  <form id="settings"><label>${L('每行一个词或一句话；行首写“机密:”每次都要确认，写“核心:”不允许发出。最多 100 条。','1 行に 1 語。行頭に「機密:」で毎回確認、「核心:」で送信禁止。最大 100 件。','One term per line; start with "机密:" to confirm every time, "核心:" to never send. Up to 100.')}
  <textarea name="terms" rows="10" spellcheck="false" placeholder="${esc(L('株式会社サンプル精機\n机密: 新机型开发代号\n核心: 喷嘴偏移系数表','株式会社サンプル精機\n機密: 新機種の開発コード\n核心: ノズルオフセット係数表','Sample Precision Co.\n机密: new model code name\n核心: nozzle offset table'))}">${esc(s.terms)}</textarea></label>
  <label class="check"><input type="checkbox" name="autoNames" ${s.autoNames?'checked':''}> ${L('客户和供应商的名称自动换成代号（从数据表、进销存订单和制造业扩展里收集，不用手填；误伤时在上面写一行“除外: 名称”）','顧客・仕入先の名称を自動で記号にする（データ表・在庫の注文・製造業拡張から収集。不要な名称は上の欄に「除外: 名称」）','Replace customer and supplier names by themselves (collected from data tables, stock orders and the machinery extension; to leave one out, add a line "除外: name" above)')}</label>
  ${namesHtml()}
  <label class="check"><input type="checkbox" name="maskPrices" ${s.maskPrices?'checked':''}> ${L('金额、单价、图号也换成代号（模型不能自己算价格；价格由知筑的工具在本机算好）','金額・単価・図番も記号にする（モデルは価格を計算できず、知筑のツールが社内で計算します）','Replace prices, amounts and drawing numbers too (the model cannot compute prices; 知筑’s tools do it here)')}</label>
  <label class="check"><input type="checkbox" name="unattendedAfterRedaction" ${s.unattendedAfterRedaction?'checked':''}> ${L('定时任务和流程可以发送遮盖后的数据（没有人确认；“机密”和“核心”仍然不发）','定期タスクとフローは置き換え後のデータを送信できる（確認なし。「機密」「核心」は送信しない）','Scheduled tasks and flows may send redacted data (nobody confirms; confidential and core terms still never go)')}</label>
  <p class="muted small">${s.count} ${L('条','件','terms')}${s.updated?' · '+L('更新于 ','更新 ','updated ')+esc(new Date(s.updated).toLocaleString(lang)):''}</p>
  <button class="primary" ${busy?'disabled':''}>${L('保存','保存','Save')}</button></form></section></main>`;
}
root.addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;busy=true;notice.textContent='';
  const f=new FormData(e.target);
  try{await api(W(),'PUT',{revision:data.settings.revision,terms:f.get('terms'),maskPrices:f.get('maskPrices')==='on',autoNames:f.get('autoNames')==='on',unattendedAfterRedaction:f.get('unattendedAfterRedaction')==='on'});notice.textContent=L('已保存。下一次发送时隐私盾会用新的词典。','保存しました。次の送信から新しい辞書を使います。','Saved. The shield uses the new dictionary from the next request.');await load();}
  catch(error){notice.textContent=error.message;}finally{busy=false;render();}
});
root.addEventListener('click',async e=>{
  const stop=e.target.closest('[data-stop]'),show=e.target.closest('[data-records]'),flip=e.target.closest('[data-switch]');if(busy||(!stop&&!show&&!flip))return;
  if(flip){
    const on=flip.dataset.switch==='1';
    if(!on&&!await confirmBox(L('关闭后，本企业发给云端模型的内容不再遮盖：客户和供应商名、金额、图号、词典里的词都会原样发给模型服务，也不再需要人确认。随时可以重新开启。确定关闭吗？','オフにすると、この企業の内容は置き換えずにクラウドのモデルへ送られます（顧客・仕入先名、金額、図番、辞書の語もそのまま。人による確認もなくなります）。いつでもオンに戻せます。オフにしますか？','Once off, this company’s content goes to the cloud model as it is: customer and supplier names, prices, drawing numbers and dictionary terms are sent unchanged, and nobody is asked to confirm. You can switch it back on at any time. Switch it off?')))return;
    busy=true;notice.textContent='';
    try{await api(W()+'/switch','POST',{active:on});notice.textContent=on?L('已重新开启：本企业的云端请求经隐私盾发出。','オンに戻しました。この企業のクラウドへの要求はシールドを通ります。','Switched on: this company’s cloud requests go through the shield.'):L('已关闭：本企业的云端请求直接发给模型服务。','オフにしました。この企業のクラウドへの要求はモデル提供元へ直接送られます。','Switched off: this company’s cloud requests go straight to the model service.');data=await api(W());}
    catch(error){notice.textContent=error.message;}finally{busy=false;render();}
    return;
  }
  if(stop&&stop.dataset.stop==='1'&&!await confirmBox(L('停止后，本企业用云端模型的提问都会失败，直到你恢复。已经发出去的请求收不回来。确定停止吗？','停止すると、再開するまでこの企業のクラウドモデルへの質問はすべて失敗します。送信済みの要求は取り消せません。停止しますか？','Questions that use the cloud model will fail until you allow sending again. Requests already on their way cannot be called back. Stop now?')))return;
  busy=true;notice.textContent='';
  try{if(stop){const r=await api(W()+'/stop','POST',{stopped:stop.dataset.stop==='1'});if(r.saved===false)notice.textContent=L('已经生效，但没能存盘（磁盘可能满了）：隐私盾重启后会回到原来的状态，请检查磁盘后再点一次。','反映しましたが保存できませんでした（ディスク不足の可能性）。シールドを再起動すると元に戻ります。ディスクを確認し、もう一度操作してください。','In force, but not saved (the disk may be full): it is undone when the shield restarts. Check the disk and press again.');data=await api(W());}else records=records?null:(await api(W()+'/ledger')).records;}
  catch(error){notice.textContent=error.message;}finally{busy=false;render();}
});
root.addEventListener('change',async e=>{if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);records=null;await load();}});
async function load(){data=null;render();data=await api(W());render();}
(async()=>{
  try{
    spaces=(await api('/me')).workspaces.filter(x=>x.role==='owner');
    if(!spaces.length)throw Error(L('需要企业管理员权限','企業管理者の権限が必要です','Company administrator access is needed'));
    tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
  }catch(error){root.innerHTML=`<p class="form-error">${esc(error.message)}</p>`;}
})();
