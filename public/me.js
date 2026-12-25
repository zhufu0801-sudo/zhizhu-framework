// A3: 我的待办 (once 我的工作台) — what waits for me today, in one page, and C3 跟进 (follow-ups that run over days).
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {confirmBox,promptBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],day=null,follows=[],tables=null,picked=null,failed='',busy=false,openLog='';
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#me'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const tx=v=>typeof v==='string'?v:v?.[lang]||v?.['zh-CN']||'';
const tm=v=>translateMessage(String(v||''),lang);
const W=()=>'/workspaces/'+tenant;
const when=v=>v?new Date(v).toLocaleString(lang,{hour12:false,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(Error(tm(v.error||r.status)),{status:r.status});
  return v;
}
const OP={filled:L('填上了','入力された','is filled in'),equals:L('等于','次と等しい','equals'),changed:L('有变化','変わった','has changed')};
const STATE={waiting:L('等待中','待機中','Waiting'),overdue:L('已过期限','期限切れ','Overdue'),done:L('已完成','完了','Done'),cancelled:L('已取消','取消','Cancelled')};
const RESULT={start:L('开始','開始','Started'),waiting:L('还没有','まだ','Not yet'),met:L('满足了','満たされた','Met'),error:L('检查出错','確認エラー','Check failed'),done:L('手动完成','手動で完了','Marked done'),cancelled:L('取消','取消','Cancelled')};
const list=(items,row,empty)=>items.length?`<ul class="items">${items.map(row).join('')}</ul>`:`<p class="muted">${empty}</p>`;
function followHtml(f){
  const tgt=f.target;
  return `<li><div><b>${esc(f.title)}</b> <span class="pill ${f.state==='overdue'?'overdue':''}">${STATE[f.state]||esc(f.state)}</span><br><span class="muted small">${esc(tgt.tableName)} #${esc(tgt.no)} · ${esc(tgt.fieldName)} ${OP[tgt.op]}${tgt.op==='equals'?' “'+esc(tgt.value)+'”':''} · ${L('每','','every ')}${f.everyHours}${L(' 小时检查',' 時間ごとに確認',' h check')}${f.deadline?' · '+L('期限 ','期限 ','due ')+esc(f.deadline):''}</span>
   ${openLog===f.id?`<ol class="follow-log">${f.log.map(x=>`<li>${when(x.at)} · ${RESULT[x.result]||esc(x.result)}${x.value?' · '+esc(x.value):''}</li>`).join('')}</ol>`:''}</div>
   <div class="row">${['waiting','overdue'].includes(f.state)?`<button class="secondary small" data-check="${esc(f.id)}">${L('现在检查','今すぐ確認','Check now')}</button><button class="secondary small" data-done="${esc(f.id)}">${L('已办完','完了にする','Mark done')}</button><button class="danger small" data-cancel="${esc(f.id)}">${L('取消','取消','Cancel')}</button>`:''}<button class="link small" data-log="${esc(f.id)}" aria-expanded="${openLog===f.id}">${L('记录','記録','Log')}</button></div></li>`;
}
function newFollowHtml(){
  if(tables===null)return '';
  if(!tables.length)return `<p class="muted">${L('跟进要看数据表里的一条记录。数据表还没打开或没有你能看的表。','フォローはデータ表のレコードを見ます。データ表が無効か、見られる表がありません。','A follow-up watches a record in a data table; there is no table you can see.')}</p>`;
  const t=tables.find(x=>x.id===picked)||tables[0];
  return `<form class="follow" data-form="follow"><label>${L('跟进什么','何をフォローするか','What to follow up')}<input name="title" required maxlength="80" placeholder="${esc(L('催华纺面料回复交期','華紡に納期回答を催促','Chase the supplier for a delivery date'))}"></label>
   <label>${L('数据表','データ表','Table')}<select name="table" id="follow-table">${tables.map(x=>`<option value="${esc(x.id)}" ${x.id===t.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label>
   <label>${L('记录编号','レコード番号','Record no.')}<input name="row" required inputmode="numeric" placeholder="3"></label>
   <label>${L('看哪个字段','どの項目を見るか','Field to watch')}<select name="field">${t.fields.filter(f=>!['file','link'].includes(f.type)).map(f=>`<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}</select></label>
   <label>${L('直到它','次の状態まで','Until it')}<select name="op">${Object.entries(OP).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
   <label>${L('值（选“等于”时填）','値（「等しい」の時）','Value (for “equals”)')}<input name="value" maxlength="200"></label>
   <label>${L('每几小时检查','何時間ごとに確認','Check every (hours)')}<input name="everyHours" type="number" min="1" max="72" value="6"></label>
   <label>${L('每几小时提醒我','何時間ごとに通知','Remind me every (hours)')}<input name="remindHours" type="number" min="1" max="336" value="24"></label>
   <label>${L('期限（可空）','期限（空欄可）','Deadline (optional)')}<input name="deadline" type="date"></label>
   <button class="primary">${L('开始跟进','フォロー開始','Start')}</button></form>`;
}
const stateName=s=>({pending:L('等待审批','承認待ち','Waiting for approval'),executing:L('执行中','実行中','Running'),unknown:L('结果待确认','結果の確認待ち','Result to be confirmed')})[s]||s;
function render(){
  document.documentElement.lang=lang;document.title=pageName('me',lang)+' · 知筑';
  if(failed){root.innerHTML=`<main class="captures me"><p class="warn">${esc(failed)}</p></main>`;return;}
  if(!day){root.innerHTML=`<main class="captures me"><p class="muted">${L('正在读取…','読み込み中…','Loading…')}</p></main>`;return;}
  const c=day.counts;
  root.innerHTML=`<main class="captures me"><h1>${pageName('me',lang)}</h1><p class="lead">${esc(day.name)} · ${new Date().toLocaleDateString(lang,{month:'long',day:'numeric',weekday:'short'})}</p>
  ${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
  <div class="counts">
   <a href="/approvals" class="${c.toDecide?'hot':''}"><b>${c.toDecide}</b>${L('等我审批','承認待ち','To approve')}</a>
   <a href="/approvals"><b>${c.mine}</b>${L('我的申请在路上','申請中','My requests')}</a>
   <a href="/captures" class="${c.captures?'hot':''}"><b>${c.captures}</b>${L('拍的单据待确认','読み取り待ち確認','Captures to confirm')}</a>
   <a href="#follow"><b>${c.followups}</b>${L('跟进中','フォロー中','Following up')}</a>
   <a href="/notifications"><b>${c.unread}</b>${L('未读通知','未読通知','Unread')}</a></div>
  <section class="card"><h2>${L('等我审批','承認待ち','Waiting for me')}</h2>${list(day.toDecide,a=>`<li><a href="/approvals">${esc(tx(a.title))}</a><span class="muted small">${esc(a.requester)}${a.stage?' · '+L('稟議：','稟議：','Route: ')+esc(a.stage):''} · ${when(a.created)}</span></li>`,L('没有等你审批的申请。','承認待ちの申請はありません。','Nothing to approve.'))}</section>
  <section class="card"><h2>${L('我的申请','自分の申請','My requests')}</h2>${list(day.mine,a=>`<li><a href="/approvals">${esc(tx(a.title))}</a><span class="muted small">${esc(stateName(a.state))} · ${when(a.created)}</span></li>`,L('没有在路上的申请。','進行中の申請はありません。','No requests on their way.'))}</section>
  <section class="card" id="follow"><h2>${L('跟进（跨天的事）','フォロー（数日かかる件）','Follow-ups (over days)')}</h2>
   <p class="muted small">${L('盯住数据表里的一条记录，直到某个字段填上、等于某个值或有变化。按时检查、提醒你，过了期限告诉管理员。','データ表のレコードを、項目が入力される・ある値になる・変わるまで見張ります。定期的に確認して通知し、期限を過ぎたら管理者にも知らせます。','Watches a record until a field is filled, equals a value or changes; checks on schedule, reminds you, and tells administrators when overdue.')}</p>
   ${list(follows.filter(f=>['waiting','overdue'].includes(f.state)),followHtml,L('没有进行中的跟进。','進行中のフォローはありません。','No follow-ups running.'))}
   ${follows.some(f=>!['waiting','overdue'].includes(f.state))?`<details><summary>${L('已结束的','終了したもの','Finished')}</summary>${list(follows.filter(f=>!['waiting','overdue'].includes(f.state)).slice(0,10),followHtml,'')}</details>`:''}
   <h3>${L('新建跟进','新しいフォロー','New follow-up')}</h3>${newFollowHtml()}</section>
  <section class="card"><h2>${L('未读通知','未読通知','Unread notices')}</h2>${list(day.notices,n=>`<li><a href="${esc(n.link||'/notifications')}">${esc(tx(n.title))}</a><span class="muted small">${when(n.created)}${n.count>1?' · '+L('已提醒 '+n.count+' 次',n.count+' 回目',n.count+' times'):''}</span></li>`,L('没有未读通知。','未読通知はありません。','Nothing unread.'))}</section>
  <section class="card"><h2>${L('我的定时任务','自分の定期タスク','My scheduled tasks')}</h2>${list(day.tasks,x=>`<li><a href="/tasks">${esc(x.name)}</a><span class="muted small">${esc(x.state)}${x.nextRun?' · '+L('下次 ','次回 ','next ')+when(x.nextRun):''}</span></li>`,L('没有定时任务。','定期タスクはありません。','No scheduled tasks.'))}</section>
  <section class="card"><h2>${L('最近问过','最近の質問','Recently asked')}</h2>${list(day.questions,q=>`<li><span>${esc(q.question)}</span><span class="muted small">${when(q.created)}</span></li>`,L('还没有用助手查过数据。','まだアシスタントでデータを確認していません。','No questions yet.'))}</section></main>`;
}
async function load(){
  [day,follows]=await Promise.all([api(W()+'/my-day'),api(W()+'/followups').then(x=>x.items).catch(()=>[])]);
  tables=await api(W()+'/tables').then(x=>x.tables||[]).catch(()=>[]);
  render();
}
root.addEventListener('change',async e=>{
  if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);day=null;render();try{await load();}catch(err){notice.textContent=err.message;}}
  if(e.target.id==='follow-table'){picked=e.target.value;const keep=new FormData(e.target.form);render();const f=root.querySelector('form.follow');for(const k of ['title','row'])f.elements[k].value=keep.get(k)||'';}
});
root.addEventListener('click',async e=>{
  const b=e.target.closest('[data-check],[data-done],[data-cancel],[data-log]');if(!b||busy)return;
  if(b.dataset.log){openLog=openLog===b.dataset.log?'':b.dataset.log;render();return;}
  const id=b.dataset.check||b.dataset.done||b.dataset.cancel;
  let note='';
  if(b.dataset.done){note=await promptBox(L('写一句为什么已经办完：','完了にする理由を一言：','Why is it done?'))||'';if(!note.trim())return;}
  if(b.dataset.cancel&&!await confirmBox(L('取消这个跟进？','このフォローを取り消しますか？','Cancel this follow-up?')))return;
  busy=true;
  try{
    const r=b.dataset.check?await api(W()+'/followups/'+id+'/check','POST',{}):await api(W()+'/followups/'+id,'PUT',{action:b.dataset.done?'done':'cancel',note});
    notice.textContent=b.dataset.check?(r.state==='done'?L('条件满足，跟进完成','条件を満たし、完了しました','Met: follow-up done'):L('还没有，已记下','まだです（記録しました）','Not yet (logged)')):L('已保存','保存しました','Saved');
    await load();
  }catch(err){notice.textContent=err.message;}finally{busy=false;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;busy=true;const f=new FormData(e.target);
  try{
    await api(W()+'/followups','POST',{title:f.get('title'),table:f.get('table'),row:String(f.get('row')).trim(),field:f.get('field'),op:f.get('op'),value:f.get('value'),everyHours:Number(f.get('everyHours')),remindHours:Number(f.get('remindHours')),deadline:f.get('deadline')||''});
    notice.textContent=L('已开始跟进','フォローを開始しました','Follow-up started');await load();
  }catch(err){notice.textContent=err.message;}finally{busy=false;}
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
