// D4 candidate knowledge from daily work, D9 recordings into documents, D5 the weekly Wiki check — for
// administrators and editors. Nothing reaches an assistant before a person accepts it.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {promptBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],role='',assistants=[],aid='',items=null,speech=null,weekly=[],tables=[],failed='',busy=false,editing='';
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#harvest'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const tm=v=>translateMessage(String(v||''),lang);
const W=()=>'/workspaces/'+tenant,A=()=>W()+'/assistants/'+aid;
const when=v=>v?new Date(v).toLocaleString(lang,{hour12:false,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(tm(v.error||r.status));
  return v;
}
const KIND={approvals:L('审批说明','承認コメント','Approval notes'),table:L('数据表记录','データ表のレコード','Table records'),text:L('粘贴的文字','貼り付けた文章','Pasted text')};
const STATE={pending:L('待审核','確認待ち','To review'),accepted:L('已采用','採用済み','Accepted'),rejected:L('不采用','不採用','Rejected')};
function candidate(c){
  const open=editing===c.id;
  return `<article class="card"><p class="muted small">${KIND[c.kind]||esc(c.kind)} · ${esc(c.source)} · ${when(c.created)} · <span class="pill">${STATE[c.state]||esc(c.state)}</span>${c.decidedBy?' · '+esc(c.decidedBy):''}</p>
   ${open?`<form data-form="accept" data-id="${esc(c.id)}"><label>${L('标题','タイトル','Title')}<input name="title" maxlength="80" value="${esc(c.title)}" required></label><label>${L('内容','内容','Text')}<textarea name="text" rows="6" required>${esc(c.text)}</textarea></label><label>${L('谁能看','閲覧範囲','Who may read')}<select name="access"><option value="all">${L('全员','全員','Everyone')}</option><option value="admin">${L('仅管理员','管理者のみ','Administrators')}</option></select></label><div class="row"><button class="primary">${L('采用为资料','資料として採用','Add as a document')}</button><button type="button" class="secondary" data-cancel-edit>${L('取消','キャンセル','Cancel')}</button></div></form>`
   :`<h3>${esc(c.title)}</h3><p>${esc(c.text)}</p>${c.state==='pending'?`<div class="row"><button class="primary" data-edit="${esc(c.id)}">${L('审核并采用…','確認して採用…','Review and accept…')}</button><button class="secondary" data-reject="${esc(c.id)}">${L('不采用','不採用','Reject')}</button></div>`:''}`}</article>`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('沉淀知识','ナレッジの蓄積','Grow the knowledge')+' · 知筑';
  if(failed){root.innerHTML=`<main class="captures me"><p class="warn">${esc(failed)}</p></main>`;return;}
  if(items===null){root.innerHTML=`<main class="captures me"><p class="muted">${L('正在读取…','読み込み中…','Loading…')}</p></main>`;return;}
  const pending=items.filter(c=>c.state==='pending'),done=items.filter(c=>c.state!=='pending');
  root.innerHTML=`<main class="captures me"><h1>${L('沉淀知识','ナレッジの蓄積','Grow the knowledge')}</h1>
  <p class="lead">${L('把日常工作里已经写下的东西（审批说明、维修记录、会议记录、会议录音）整理成候选知识，人审核后才进资料。','日々の仕事で書かれたもの（承認コメント、修理記録、議事録、会議の録音）を候補ナレッジにまとめ、人が確認してから資料に入れます。','Turn what daily work already wrote down (approval notes, repair logs, minutes, recordings) into candidate knowledge; it becomes a document only after a person accepts it.')}</p>
  <div class="row">${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
   <label>${L('放进哪个助手的资料','どのアシスタントの資料に入れるか','Into the documents of')}<select id="assistant">${assistants.map(a=>`<option value="${esc(a.id)}" ${a.id===aid?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label></div>
  <section class="card"><h2>${L('收集候选','候補を集める','Collect candidates')}</h2>
   <form data-form="collect" class="follow"><fieldset class="choices"><legend>${L('从哪里','どこから','From')}</legend>${Object.entries(KIND).map(([k,v])=>`<label class="check"><input type="checkbox" name="kinds" value="${k}" ${k==='approvals'?'checked':''}>${v}</label>`).join('')}</fieldset>
    <label>${L('最近几天','直近の日数','Last days')}<input name="days" type="number" min="1" max="90" value="30"></label>
    <label>${L('数据表（选“数据表记录”时）','データ表（「レコード」の時）','Table (for table records)')}<select name="table">${tables.map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')||`<option value="">${L('没有能看的表','見られる表がありません','No table')}</option>`}</select></label>
    <label>${L('粘贴的文字（会议记录等）','貼り付ける文章（議事録など）','Text to paste (minutes…)')}<textarea name="text" rows="3" maxlength="20000"></textarea></label>
    <label class="check"><input type="checkbox" name="allowCloud">${L('模型在云端时，同意把这些文字发过去','モデルがクラウドの場合、これらの文章の送信に同意する','If the model is in the cloud, I agree to send this text')}</label>
    <button class="primary">${L('收集（每次最多 20 条）','集める（1 回 20 件まで）','Collect (20 at most)')}</button></form></section>
  <section><h2>${L('待审核','確認待ち','To review')} (${pending.length})</h2>${pending.length?pending.map(candidate).join(''):`<p class="muted">${L('没有待审核的候选。上面选好来源，点“收集”。','確認待ちの候補はありません。上で出どころを選んで「集める」を押してください。','Nothing to review. Choose sources above and press Collect.')}</p>`}</section>
  ${done.length?`<details><summary>${L('处理过的','処理済み','Handled')} (${done.length})</summary>${done.slice(0,30).map(candidate).join('')}</details>`:''}
  <section class="card"><h2>${L('会议录音入库','会議録音の登録','Meeting recordings')}</h2>
   ${speech?`<p class="muted small">${L('转写服务：','文字起こし：','Speech to text: ')}${speech.mode==='local'?L('内网','社内','in-house'):L('云端','クラウド','cloud')} · ${esc(speech.model)}</p>
    <form data-form="recording" class="follow"><label>${L('录音文件（mp3、m4a、wav，最大 25MB）','録音ファイル（mp3・m4a・wav、最大 25MB）','Recording (mp3, m4a, wav; 25MB at most)')}<input type="file" name="file" accept="audio/*,video/mp4" required></label>
     <label>${L('分类','分類','Category')}<input name="category" value="${esc(L('会议记录','議事録','Minutes'))}" maxlength="40"></label>
     <label>${L('谁能看','閲覧範囲','Who may read')}<select name="access"><option value="all">${L('全员','全員','Everyone')}</option><option value="admin">${L('仅管理员','管理者のみ','Administrators')}</option></select></label>
     ${speech.mode==='cloud'?`<label class="check"><input type="checkbox" name="allowCloud" required>${L('同意把录音发送到云端转写服务','録音をクラウドの文字起こしに送ることに同意する','I agree to send the recording to the cloud service')}</label>`:''}
     <button class="primary">${L('转写并入库','文字起こしして登録','Transcribe and add')}</button></form>`
    :`<p class="muted">${L('还没有设置语音转文字服务。','文字起こしサービスが未設定です。','No speech-to-text service yet.')}</p>`}
   ${role==='owner'?`<details ${speech?'':'open'}><summary>${L('设置语音转文字服务','文字起こしサービスの設定','Speech-to-text service')}</summary><form data-form="speech" class="follow">
     <label>${L('位置','場所','Where')}<select name="mode"><option value="local" ${speech?.mode!=='cloud'?'selected':''}>${L('内网（推荐，录音不出公司）','社内（推奨・録音が社外に出ない）','In-house (recommended)')}</option><option value="cloud" ${speech?.mode==='cloud'?'selected':''}>${L('云端','クラウド','Cloud')}</option></select></label>
     <label>${L('地址（兼容 OpenAI 的 /audio/transcriptions）','アドレス（OpenAI 互換の /audio/transcriptions）','Address (OpenAI-compatible /audio/transcriptions)')}<input name="baseUrl" required value="${esc(speech?.baseUrl||'')}" placeholder="http://192.168.1.20:8080/v1"></label>
     <label>${L('模型','モデル','Model')}<input name="model" value="${esc(speech?.model||'whisper-1')}"></label>
     <label>${L('密钥（不改就留空）','キー（変更しない場合は空欄）','Key (leave empty to keep)')}<input name="key" type="password" autocomplete="off"></label>
     <button class="primary">${L('保存','保存','Save')}</button></form></details>`:''}</section>
  <section class="card"><h2>${L('Wiki 每周检查','Wiki の週次チェック','Weekly Wiki check')}</h2><p class="muted small">${L('每周一 8 点后自动检查一次（来源失效、引用编号、重名），有问题会通知管理员和编辑者。','毎週月曜 8 時以降に自動でチェックし（出典の失効・引用番号・重複タイトル）、問題があれば管理者と編集者に通知します。','Every Monday from 8:00 (stale sources, citations, duplicate titles); problems are sent to administrators and editors.')}</p>
   <button class="secondary" data-lint>${L('现在检查一次','今すぐチェック','Check now')}</button>
   ${weekly.length?`<ul class="items">${weekly.map(w=>`<li><span>${esc(w.week)} · ${esc(w.assistant)}</span><span class="${w.errors?'warn':'muted'} small">${w.pages}${L(' 页',' ページ',' pages')} · ${L('错误 ','エラー ','errors ')}${w.errors} · ${L('提醒 ','注意 ','warnings ')}${w.warnings}</span></li>`).join('')}</ul>`:`<p class="muted">${L('还没有检查记录（有 Wiki 页面后，下个周一开始）。','まだ記録はありません（Wiki ページがあれば次の月曜から）。','No runs yet (from the next Monday once there is a Wiki).')}</p>`}</section></main>`;
}
async function loadAssistant(){items=aid?(await api(A()+'/harvest')).items:[];}
async function load(){
  const me=await api('/me');role=me.workspaces.find(w=>w.id===tenant)?.role||'';
  assistants=(await api(W()+'/assistants')).filter?.(a=>!a.deleted)||[];
  if(!assistants.some(a=>a.id===aid))aid=assistants[0]?.id||'';
  [speech,weekly,tables]=await Promise.all([api(W()+'/speech').then(x=>x.settings).catch(()=>null),api(W()+'/wiki-weekly').then(x=>x.runs).catch(()=>[]),api(W()+'/tables').then(x=>x.tables||[]).catch(()=>[])]);
  await loadAssistant();render();
}
root.addEventListener('change',async e=>{
  try{
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);items=null;render();await load();}
    if(e.target.id==='assistant'){aid=e.target.value;items=null;render();await loadAssistant();render();}
  }catch(err){notice.textContent=err.message;}
});
root.addEventListener('click',async e=>{
  if(e.target.closest('[data-lint]')&&!busy){busy=true;try{const r=await api(W()+'/wiki-weekly','POST',{});weekly=(await api(W()+'/wiki-weekly')).runs;render();notice.textContent=L(`检查了 ${r.checked} 个助手的 Wiki，错误 ${r.errors} 个`,`${r.checked} 件のアシスタントの Wiki を確認、エラー ${r.errors} 件`,`Checked ${r.checked} Wikis; ${r.errors} errors`);}catch(err){notice.textContent=err.message;}finally{busy=false;}return;}
  const b=e.target.closest('[data-edit],[data-reject],[data-cancel-edit]');if(!b||busy)return;
  if(b.dataset.edit){editing=b.dataset.edit;render();return;}
  if(b.hasAttribute('data-cancel-edit')){editing='';render();return;}
  const note=await promptBox(L('不采用的原因（可空）：','不採用の理由（空欄可）：','Why not (optional):'));if(note===null)return;
  busy=true;try{await api(A()+'/harvest/'+b.dataset.reject+'/reject','POST',{note});await loadAssistant();render();notice.textContent=L('已标为不采用','不採用にしました','Rejected');}catch(err){notice.textContent=err.message;}finally{busy=false;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;const f=e.target,form=new FormData(f),kind=f.dataset.form;busy=true;
  try{
    if(kind==='collect'){
      notice.textContent=L('正在整理，请稍候…','整理しています…','Working…');
      const r=await api(A()+'/harvest/collect','POST',{kinds:form.getAll('kinds'),days:Number(form.get('days')),table:form.get('table'),text:form.get('text'),allowCloud:form.get('allowCloud')==='on'});
      await loadAssistant();render();notice.textContent=L(`看了 ${r.looked} 条，得到 ${r.made} 条候选`,`${r.looked} 件を見て、候補 ${r.made} 件`,`Looked at ${r.looked}; ${r.made} candidates`);
    }
    if(kind==='accept'){
      await api(A()+'/harvest/'+f.dataset.id+'/accept','POST',{title:form.get('title'),text:form.get('text'),access:form.get('access')});
      editing='';await loadAssistant();render();notice.textContent=L('已采用为资料。改了资料要重新验收才能发布。','資料として採用しました。公開には再検証が必要です。','Added. Re-run the acceptance test before publishing.');
    }
    if(kind==='speech'){
      speech=(await api(W()+'/speech','PUT',{mode:form.get('mode'),baseUrl:form.get('baseUrl'),model:form.get('model'),key:form.get('key')})).settings;render();notice.textContent=L('已保存','保存しました','Saved');
    }
    if(kind==='recording'){
      const file=form.get('file');if(!file?.size)throw Error(L('请选择录音文件','録音ファイルを選んでください','Choose a recording'));
      if(file.size>25*1024*1024)throw Error(L('录音不能超过 25MB，请分段上传','録音は 25MB までです。分けて登録してください','25MB at most: split it'));
      notice.textContent=L('正在转写，长录音要几分钟…','文字起こし中です（長い録音は数分かかります）…','Transcribing (long recordings take minutes)…');
      const base64=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result).split(',')[1]);r.onerror=rej;r.readAsDataURL(file);});
      const r=await api(A()+'/recordings','POST',{name:file.name,type:file.type,base64,category:form.get('category'),access:form.get('access'),allowCloud:form.get('allowCloud')==='on'});
      notice.textContent=L(`已入库（${r.chars} 字）。转写可能有误，请到资料页核对。`,`登録しました（${r.chars} 字）。誤りがあり得るので資料画面で確認してください。`,`Added (${r.chars} characters). Check it on the documents page.`);f.reset();
    }
  }catch(err){notice.textContent=err.message;}finally{busy=false;}
});
(async()=>{
  try{
    render();
    const me=await api('/me');spaces=me.workspaces.filter(w=>['owner','editor'].includes(w.role));
    if(!spaces.length)throw Error(L('只有管理员和编辑者可以沉淀知识。','ナレッジの蓄積は管理者と編集者だけが使えます。','Only administrators and editors can do this.'));
    const saved=localStorage.getItem('zz_workspace');tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    await load();
  }catch(e){failed=e.message;render();}
})();
