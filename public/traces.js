// C4 AI 调用追踪: each answer that looked data up, step by step, for administrators and editors. G5: an answer that
// got something done can be kept as a flow draft (off until someone checks and switches it on).
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {confirmBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,open=null,filter={days:7,assistant:'',only:''},busy=false;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#traces'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const tx=v=>typeof v==='string'?v:v?.[lang]||v?.['zh-CN']||'';
const tm=v=>translateMessage(String(v||''),lang);
const W=()=>'/workspaces/'+tenant;
const when=v=>new Date(v).toLocaleString(lang,{hour12:false,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(tm(v.error||r.status));
  return v;
}
const PROBLEM={tool_failed:L('工具失败','ツール失敗','Tool failed'),unchecked:L('数字未核实','数値未確認','Unchecked numbers'),marked:L('被标有问题','問題の指摘','Marked wrong')};
function detailHtml(r){
  if(!r)return '';
  if(r.hidden)return `<p class="warn">${L('这条回答用到的资料你现在没有权限看，内容已隐藏。','この回答が使った資料を現在見る権限がないため、内容を隠しています。','You may no longer read the documents this answer used, so it is hidden.')}</p>`;
  const steps=r.steps||[];
  return `<div class="trace-detail"><p><strong>${L('问题','質問','Question')}</strong>：${esc(r.question)}</p><p><strong>${L('回答','回答','Answer')}</strong>：${esc(r.answer)}</p>
   <div class="scroll"><table class="list"><thead><tr><th>#</th><th>${L('工具','ツール','Tool')}</th><th>${L('参数','引数','Arguments')}</th><th>${L('结果','結果','Result')}</th><th class="num">ms</th></tr></thead><tbody>
   ${steps.map((s,i)=>`<tr class="${s.ok?'':'short'}"><td>${i+1}</td><td>${esc(tx(s.title)||s.tool||s.name)}${s.suggested?` <span class="pill">${L('只给建议','提案のみ','suggested')}</span>`:''}${s.pending?` <span class="pill">${L('已提交审批','承認申請済み','filed')}</span>`:''}</td><td><code>${esc(JSON.stringify(s.arguments||{})).slice(0,200)}</code></td><td>${s.ok?esc(String(s.result||'').slice(0,300)):`<span class="bad">${esc(s.error||L('失败','失敗','failed'))}</span>`}</td><td class="num">${s.ms||0}</td></tr>`).join('')||`<tr><td colspan="5" class="muted">${L('没有调用工具','ツール呼び出しなし','No tool calls')}</td></tr>`}</tbody></table></div>
   ${r.check?.checked?`<p class="muted small">${L('数字核对：','数値チェック：','Number check: ')}${r.check.checked}${L(' 个，未核实 ',' 件、未確認 ',' checked, unverified ')}${r.check.missing?.length||0}${r.check.missing?.length?'（'+r.check.missing.map(esc).join('、')+'）':''}</p>`:''}
   ${r.approvals?.length?`<p class="muted small">${L('提交的申请：','提出した申請：','Requests filed: ')}${r.approvals.map(a=>esc(tx(a.title))+' · '+esc(a.state)).join('；')} <a href="/approvals">${L('去审批页','承認へ','Approvals')}</a></p>`:''}
   <p class="muted small">${L('助手','アシスタント','Assistant')} ${esc(r.assistantName)} · ${L('提问人','質問者','Asked by')} ${esc(r.asker)} · ${r.tokens} tokens · ${(r.elapsed/1000).toFixed(1)} s</p>
   ${steps.some(s=>s.ok&&s.tool)?`<button class="secondary" data-flow="${esc(r.id)}">${L('存成流程（草稿）','フロー（下書き）として保存','Keep as a flow (draft)')}</button>`:''}</div>`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('调用追踪','呼び出し履歴','Traces')+' · 知筑';
  if(!data){root.innerHTML='';return;}
  const s=data.summary;
  root.innerHTML=`<main class="captures objects"><h1>${L('AI 调用追踪','AI 呼び出し履歴','AI call traces')}</h1><p class="lead">${L('每一次查数据的回答调用了哪些工具、花了多久、哪里出了问题。','データ照会の回答ごとに、どのツールを呼び、どれだけかかり、どこで問題が起きたか。','For each answer that looked data up: which tools, how long, and what went wrong.')}</p>
   <div class="ask"><select id="days">${[1,7,30].map(d=>`<option value="${d}" ${filter.days===d?'selected':''}>${L('最近 ','直近 ','Last ')}${d}${L(' 天',' 日',' days')}</option>`).join('')}</select><select id="assistant"><option value="">${L('全部助手','すべてのアシスタント','All assistants')}</option>${data.assistants.map(a=>`<option value="${esc(a.id)}" ${filter.assistant===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select><label class="check"><input type="checkbox" id="only" ${filter.only?'checked':''}>${L('只看有问题的','問題ありのみ','Problems only')}</label></div>
   <div class="tiles">${[[L('回答','回答','Answers'),s.runs],[L('有问题','問題あり','With problems'),s.withProblems],[L('工具调用','ツール呼び出し','Tool calls'),s.toolCalls],[L('失败的调用','失敗','Failed calls'),s.failedCalls],['tokens',s.tokens]].map(([k,v])=>`<div><b>${Number(v).toLocaleString(lang)}</b><span>${k}</span></div>`).join('')}</div>
   ${data.items.length?data.items.map(x=>`<article class="card"><h2><button class="link" data-open="${esc(x.id)}" aria-expanded="${open?.id===x.id}">${esc(x.question)}</button></h2>
     <p class="meta">${when(x.created)} · ${esc(x.assistantName)}${x.version==='draft'?' · '+L('草稿试问','下書きで試行','draft'):''} · ${esc(x.asker)} · ${x.tools.length} ${L('次调用','回','calls')} · ${(x.elapsed/1000).toFixed(1)} s${x.problems.map(p=>` <span class="pill wait">${PROBLEM[p]}</span>`).join('')}</p>
     ${open?.id===x.id?detailHtml(open):''}</article>`).join(''):`<p class="empty">${filter.only?L('这段时间没有出问题的调用。','この期間に問題のある呼び出しはありません。','No problems in this period.'):L('这段时间还没有查数据的回答。','この期間のデータ照会はまだありません。','No data look-ups in this period yet.')}</p>`}</main>`;
}
async function load(){data=await api(W()+'/ai-traces?'+new URLSearchParams({days:filter.days,assistant:filter.assistant,only:filter.only?'problems':''}));render();}
root.addEventListener('change',e=>{if(e.target.id==='days')filter.days=Number(e.target.value);if(e.target.id==='assistant')filter.assistant=e.target.value;if(e.target.id==='only')filter.only=e.target.checked;open=null;load().catch(err=>notice.textContent=err.message);});
root.addEventListener('click',async e=>{
  const o=e.target.closest('[data-open]');
  if(o){const id=o.dataset.open;if(open?.id===id){open=null;render();return;}try{open=await api(W()+'/ai-traces/'+id);render();}catch(err){notice.textContent=err.message;}return;}
  const f=e.target.closest('[data-flow]');
  if(f&&!busy){if(!await confirmBox(L('把这次回答存成流程草稿？存好后是关闭的，要检查后再打开。','この回答をフローの下書きとして保存しますか？保存後は無効のままです。確認してから有効にしてください。','Keep this answer as a flow draft? It is saved switched off; check it before switching it on.')))return;
    busy=true;try{const flow=await api(W()+'/flows/from-run','POST',{run:f.dataset.flow});notice.innerHTML=esc(L('已存成流程草稿：','フローの下書きを保存しました：','Saved as a flow draft: '))+`<a href="/flows">${esc(flow.name)}</a>`;}catch(err){notice.textContent=err.message;}finally{busy=false;}}
});
(async()=>{
  try{
    const me=await api('/me');spaces=me.workspaces.filter(w=>['owner','editor'].includes(w.role));
    if(!spaces.length)throw Error(L('只有管理员和编辑者可以查看调用追踪。','呼び出し履歴を見られるのは管理者と編集者だけです。','Only administrators and editors can see traces.'));
    const saved=localStorage.getItem('zz_workspace');tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    await load();
  }catch(e){root.textContent=e.message;}
})();
