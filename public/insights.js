// What the assistants bring, for the administrator and to show a customer: how much they are used, how good the
// answers are, what they cost and how risky actions are held back. Read from /start/insights; nothing is stored here.
import {esc} from './ui/primitives.js';
import {translateMessage} from './i18n.js';
import {confirmBox,promptBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,days=30,effect=null,busy=false;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#insights'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const num=n=>n==null?'—':Number(n).toLocaleString(lang);
async function api(p,method='GET',body){const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});const v=await r.json().catch(()=>({}));if(!r.ok)throw Error(v.error||r.status);return v;}
function tile(label,value,detail,tone){return `<div class="area"><span class="label">${label}</span><span class="value"><span class="dot ${tone||''}"></span>${value}</span>${detail?`<span class="detail">${detail}</span>`:''}</div>`;}
// Questions per day: employees' (solid) above the administrators' tests (light), stacked because they add up.
function chart(rows){
  if(!rows.some(r=>r.staff+r.tests))return `<figure class="day-chart"><p class="muted small">${L('这段时间还没有人提问。','この期間はまだ質問がありません。','No questions in this period yet.')}</p></figure>`;
  const w=Math.max(rows.length*14,280),h=110,max=Math.max(1,...rows.map(r=>r.staff+r.tests)),bw=Math.max(4,Math.floor(w/rows.length)-3);
  const bars=rows.map((r,i)=>{const x=i*(w/rows.length),hs=Math.round(r.staff/max*(h-20)),ht=Math.round(r.tests/max*(h-20));
    return `<g><title>${esc(r.day)}：${L('员工','社員','employees')} ${r.staff} · ${L('测试','テスト','tests')} ${r.tests}</title><rect x="${x}" y="${h-hs-ht}" width="${bw}" height="${ht}" rx="2" class="bar-test"/><rect x="${x}" y="${h-hs}" width="${bw}" height="${hs}" rx="2" class="bar-staff"/></g>`;}).join('');
  return `<figure class="day-chart"><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${L('每天的提问数','1 日あたりの質問数','Questions per day')}">${bars}</svg><figcaption class="muted small"><span class="key staff"></span>${L('员工提问','社員の質問','Employees')} <span class="key test"></span>${L('管理员测试','管理者のテスト','Admin tests')} · ${esc(rows[0]?.day||'')} – ${esc(rows.at(-1)?.day||'')} · ${L('最高','最大','peak')} ${max}</figcaption></figure>`;
}
// F2: what employees asked that could not be answered: the list of what to add to the documents.
function gapsHtml(gaps){
  return `<h3 class="sub">${L('答不上的问题（按次数）','答えられなかった質問（回数順）','Questions that could not be answered (most asked first)')}</h3>${gaps.length?`<ol class="gaps">${gaps.map((g,i)=>`<li><span>${esc(g.question)}</span><span class="muted">× ${num(g.count)}${g.name?' · '+esc(g.name):''}</span> ${g.tested?`<span class="tag">${L('已是验收题','検証問題に登録済み','In acceptance')}</span>`:`<button class="link" data-gap="${i}">${L('加入验收题','検証問題に追加','Add to acceptance')}</button>`}</li>`).join('')}</ol><p class="muted small">${L('先补上资料，再把问题加入验收题：以后每次发布前都会检查它答不答得上。','資料を補ってから検証問題に加えると、以後の公開前に毎回答えられるか確認します。','Add the documents first, then add the question to acceptance: every release is then checked against it.')}</p>`:`<p class="muted small">${L('这段时间员工问的都答上了。','この期間の質問にはすべて回答できました。','Every employee question in this period was answered.')}</p>`}`;
}
// A plugin's own wording: when a row says where the plugin's i18n.js is, its MESSAGES ([[中文, 日本語, English], …]) are
// read once, and an error that is exactly one of them is shown in the reader's language.
const pluginWords=new Map();
async function loadWords(rows){
  for(const path of new Set(rows.map(r=>r.words).filter(p=>/^\/plugins\/[a-z0-9][a-z0-9-]*\/i18n\.js$/.test(p||'')&&!pluginWords.has(p)))){
    let list=[];try{list=(await import(path)).MESSAGES}catch{/* the plugin was unplugged meanwhile: its Chinese text stays */}
    pluginWords.set(path,new Map((Array.isArray(list)?list:[]).filter(x=>Array.isArray(x)&&typeof x[0]==='string').map(x=>[x[0],{ja:x[1],en:x[2]}])));
  }
}
const detailText=r=>{const own=pluginWords.get(r.words)?.get(r.detail)?.[lang];return typeof own==='string'&&own?own:translateMessage(r.detail,lang)};
// E8: what the assistants could not do, so the next tool, data source or rule is chosen from facts.
function capabilityHtml(rows){
  const what=r=>r.title?.[lang]||r.title?.['zh-CN']||r.what;
  const label=r=>({tool_failed:L('工具调用失败：','ツール呼び出しの失敗：','Tool call failed: ')+what(r),unchecked:L('数字没能核实的回答','数値を確認できなかった回答','Answers with unchecked numbers'),data_wrong:L('被标“有误”的查数据回答','「誤り」とされたデータ回答','Data answers marked wrong'),rejected:L('被驳回的 AI 申请：','却下された AI の申請：','AI requests rejected: ')+what(r)})[r.kind];
  const hint=r=>({tool_failed:L('看看是不是权限、连接或参数的问题；常失败的工具先修。','権限・接続・引数を確認し、よく失敗するツールから直します。','Check permissions, connections and arguments; fix the most frequent first.'),unchecked:L('回答里有工具结果里找不到的数，考虑加一个能直接算出它的工具或口径。','ツール結果にない数値です。直接計算できるツールや定義の追加を検討します。','Numbers not in any tool result: consider a tool or definition that gives them.'),data_wrong:L('把这些问题加进查数据验收题。','これらの質問をデータ照会の検証問題に加えます。','Add these questions to the data acceptance tests.'),rejected:L('被驳回多了会自动降一档；看看是规则没说清还是不该让 AI 做。','却下が多いと自動で 1 段階下がります。ルール不足か、AI に任せるべきでないかを確認します。','Many rejections lower the autonomy level automatically; check whether a rule is missing or AI should not do it.')})[r.kind];
  return `<h3 class="sub">${L('能力缺口（助手做不到的）','能力の不足（アシスタントができなかったこと）','Capability gaps (what the assistants could not do)')}</h3>${rows.length?`<ul class="gaps caps">${rows.map(r=>`<li><span><strong>${esc(label(r))}</strong> <span class="muted">× ${num(r.count)}</span><br><span class="muted small">${esc(hint(r))}${r.detail?' · '+esc(detailText(r)):''}</span></span></li>`).join('')}</ul>`:`<p class="muted small">${L('这段时间没有发现做不到的事。','この期間に問題は見つかりませんでした。','Nothing the assistants could not do in this period.')}</p>`}`;
}
// F2 + F3: the baseline before going live, and the acceptance results now compared with it.
function effectHtml(){
  if(!effect)return `<p class="muted small" aria-busy="true">${L('正在读取上线前基线…','導入前の基準を読み込み中…','Loading the baseline…')}</p>`;
  const st=effect.settings,KIND={knowledge:L('资料问答','資料の質問','Knowledge'),agent:L('查数据','データ照会','Data look-up')};
  const list=(title,items,tone)=>items.length?`<p class="cmp ${tone}"><strong>${title}（${items.length}）</strong>${items.slice(0,8).map(x=>`<span>${esc(typeof x==='string'?x:x.question)}</span>`).join('')}${items.length>8?`<span class="muted">… ${items.length-8}</span>`:''}</p>`:'';
  const cards=effect.compare.length?effect.compare.map(c=>`<article class="cmp-card"><h3>${esc(c.name)} · ${KIND[c.kind]}</h3>
    <div class="cmp-figures"><div><span class="label">${L('上线前','導入前','Before')}</span><b>${c.baseline?c.baseline.passed+' / '+c.baseline.total:'—'}</b><span class="muted small">${c.baseline?esc(new Date(c.baseline.recorded).toLocaleDateString('sv-SE'))+' · '+esc(c.baseline.by):L('还没记基线','未記録','not kept yet')}</span></div>
    <div><span class="label">${L('现在','現在','Now')}</span><b>${c.latest?c.latest.passed+' / '+c.latest.total:'—'}</b><span class="muted small">${c.latest?esc(new Date(c.latest.at).toLocaleDateString('sv-SE')):L('没跑过验收','未実行','not run')}</span></div></div>
    ${c.baseline&&c.latest?(c.baseline.same?`<p class="muted small">${L('之后还没有新的验收结果；改了资料或配置后重新验收，这里会逐题对比。','その後の検証結果はまだありません。資料や設定を変えて再検証すると、ここで 1 問ずつ比べます。','No newer results yet; run acceptance after changes to compare question by question.')}</p>`:list(L('修好了','改善','Fixed'),c.fixed,'good')+list(L('变坏了','悪化','Broken'),c.broken,'bad')+list(L('仍不通过','未合格のまま','Still failing'),c.stillFailing,'warn')+list(L('新加的题','新しい問題','New questions'),c.added,'')+list(L('删掉的题','削除された問題','Removed'),c.removed,'')):''}
    <div class="row">${c.latest?`<button class="secondary" data-keep="${esc(c.assistant)}" data-kind="${c.kind}">${c.baseline?L('用最新结果重新记基线','最新結果で基準を更新','Keep the latest as the baseline'):L('把最新结果记为上线前基线','最新結果を導入前の基準にする','Keep the latest as the baseline')}</button>`:''}${c.baseline?`<button class="secondary" data-drop="${esc(c.assistant)}" data-kind="${c.kind}">${L('删除基线','基準を削除','Delete baseline')}</button>`:''}</div></article>`).join(''):`<p class="muted small">${L('还没有任何验收结果。先在助手的“测试与发布”里运行一次验收（题目可以请业务负责人用 Excel 出），再回来记为上线前基线。','検証結果がまだありません。アシスタントの「テストと公開」で一度検証を実行し（問題は業務担当者に Excel で作ってもらえます）、ここで導入前の基準にしてください。','No acceptance results yet. Run acceptance once in the assistant’s Test and publish (the people who know the work can write the questions in Excel), then keep it as the baseline here.')}</p>`;
  return `<h2 class="section">${L('上线前后对比','導入前後の比較','Before and after going live')}</h2>
  <form class="baseline" data-form="baseline"><label>${L('以前每个问题要花几分钟（找人、翻资料）','以前 1 問にかかった時間（人に聞く・資料を探す）','Minutes a question used to take (asking, searching)')}<input name="minutes" inputmode="decimal" value="${st.minutes??''}" placeholder="${L('例如 15','例：15','e.g. 15')}"></label>
   <label>${L('依据（例如：人事部估计）','根拠（例：人事部の見積もり）','Basis (e.g. HR estimate)')}<input name="note" maxlength="200" value="${esc(st.note)}"></label>
   <label class="check"><input type="checkbox" name="weekly" ${st.weekly?'checked':''}>${L('每周一早上 8 点后把上周报告发给企业管理员','毎週月曜 8 時以降に先週のレポートを管理者へ送る','Send last week’s report to administrators every Monday after 8:00')}</label>
   <button class="primary">${L('保存','保存','Save')}</button>${st.updated?`<span class="muted small">${L('上次修改','最終更新','Last changed')} ${esc(new Date(st.updated).toLocaleDateString('sv-SE'))} · ${esc(st.updatedBy)}</span>`:''}</form>
  <p class="muted small">${L('估算节省 = 答上且没被标有问题的员工提问 × 以前每个问题的分钟数。是估算，不是实测。','削減時間 = 回答でき指摘のない質問数 × 以前の 1 問あたり分数。実測ではなく試算です。','Time saved = well-answered employee questions × minutes per question before. An estimate, not a measurement.')}</p>
  ${cards}`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('效果看板','効果ダッシュボード','Results')+' · 知筑';
  if(!data){root.innerHTML='';return;}
  const u=data.use,q=data.quality,c=data.cost,s=data.safety,f=q.feedback,marks=Object.values(f).reduce((a,b)=>a+b,0);
  const unansweredRate=q.answered?Math.round(q.unanswered/q.answered*100):null;
  const accept=q.acceptance.map(a=>a.passed==null?esc(a.name)+'：'+L('没跑过','未実行','not run'):esc(a.name)+'：'+a.passed+' / '+a.total+(a.current?'':L('（内容已变，需重跑）','（内容変更あり、再実行が必要）',' (content changed, run again)'))).join('<br>');
  const acceptTone=q.acceptance.length&&q.acceptance.every(a=>a.current&&a.passed===a.total)?'good':q.acceptance.some(a=>a.current&&a.passed<a.total)?'bad':'warn';
  const ap=s.approvals,apTotal=Object.values(ap).reduce((a,b)=>a+b,0);
  root.innerHTML=`<main class="content status">${spaces.length>1?`<label class="tenant">${L('企业','企業','Company')}<select id="tenant">${spaces.map(x=>`<option value="${esc(x.id)}" ${x.id===tenant?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label>`:''}
    <div class="intro"><h1>${L('效果看板','効果ダッシュボード','Results')}</h1><p class="muted">${L(`最近 ${days} 天，助手用得怎么样、答得对不对、花了多少、风险有没有管住。`,`直近 ${days} 日間、アシスタントがどれだけ使われ、正しく答え、いくらかかり、リスクが抑えられているか。`,`The last ${days} days: how much the assistants are used, how right they are, what they cost, whether risky actions are held back.`)}</p>
    <div class="period" role="group" aria-label="${L('时间范围','期間','Period')}">${[7,30,90].map(d=>`<button class="pill${d===days?' on':''}" data-days="${d}" aria-pressed="${d===days}">${d} ${L('天','日','days')}</button>`).join('')}</div></div>
    <h2 class="section">${L('用得怎么样','利用状況','Use')}</h2>
    <div class="areas">
      ${tile(L('员工提问','社員の質問','Employee questions'),num(u.questions),L('另有管理员测试 ','ほかに管理者のテスト ','Plus admin tests: ')+num(u.tests),u.questions?'good':'warn')}
      ${tile(L('用过的人','利用した人','People who asked'),num(u.askers)+' / '+num(u.members),L('企业成员里提过问的人数','企業メンバーのうち質問した人数','Members who asked at least once'),u.askers?'good':'warn')}
      ${tile(L('估算节省的时间','削減できた時間（試算）','Time saved (estimate)'),data.effect.savedHours==null?'—':num(data.effect.savedHours)+L(' 小时',' 時間',' h'),data.effect.savedHours==null?L('在下面填“以前每个问题花几分钟”后显示','下で「以前 1 問にかかった分数」を入れると表示','Fill in minutes per question below to see it'):num(data.effect.answeredWell)+L(' 个答上且没被标有问题的提问 × ',' 件（回答でき、問題の指摘なし）× ',' well-answered questions × ')+num(data.effect.minutes)+L(' 分钟',' 分',' min'),data.effect.savedHours?'good':'')}
      ${tile(L('平均回答时间','平均回答時間','Average answer time'),u.avgSeconds==null?'—':u.avgSeconds+L(' 秒',' 秒',' s'),L('从提问到给出回答','質問から回答まで','From question to answer'),u.avgSeconds!=null&&u.avgSeconds>30?'warn':'')}
    </div>
    ${chart(data.byDay)}
    <h2 class="section">${L('答得对不对','回答の品質','Answer quality')}</h2>
    <div class="areas">
      ${tile(L('答不上来、要找人的','答えられず人に回した','Could not answer'),unansweredRate==null?'—':unansweredRate+'%',num(q.unanswered)+' / '+num(q.answered)+L(' 个回答说资料里没有依据',' 件で資料に根拠なし',' said the documents had no basis'),unansweredRate>20?'warn':'')}
      ${tile(L('反馈为“对”的比例','「正しい」の割合','Marked right'),q.rightRate==null?'—':q.rightRate+'%',marks?L('对 ','正しい ','right ')+f['正确']+' · '+L('有误 ','誤り ','wrong ')+f['有误']+' · '+L('不全 ','不足 ','incomplete ')+f['不全']+' · '+L('过期 ','古い ','outdated ')+f['过期']+' · '+L('无关 ','無関係 ','off topic ')+f['无关']:L('还没有人点过反馈','まだ評価がありません','No marks yet'),q.rightRate==null?'':q.rightRate>=80?'good':'warn')}
      ${tile(L('真实模型验收','実モデルのテスト','Real-model acceptance'),q.acceptance.length?q.acceptance.filter(a=>a.current&&a.passed===a.total).length+' / '+q.acceptance.length+L(' 个助手全过',' 件が全問合格',' assistants pass'):'—',accept||L('没有查数据的助手','データを調べるアシスタントはありません','No assistant looks data up'),q.acceptance.length?acceptTone:'')}
    </div>
    ${gapsHtml(q.gaps)}
    ${capabilityHtml(q.capability||[])}
    ${effectHtml()}
    <h2 class="section">${L('花了多少','コスト','Cost')}</h2>
    <div class="areas">
      ${tile(L('员工提问用的 token','社員の質問のトークン','Tokens for employee questions'),num(c.tokens),L('含测试共 ','テスト込みで ','With tests: ')+num(c.allTokens),'')}
      ${tile(L('预算记账','予算の記録','Budget ledger'),c.micros?(c.micros/1e6).toLocaleString(lang,{maximumFractionDigits:2}):'—',c.micros?L('按“治理”里设置的单价估算','「ガバナンス」で設定した単価で試算','Estimated at the unit price set under governance'):L('没设单价，本机模型不花钱','単価未設定（ローカルモデルは無料）','No unit price set; local models cost nothing'),'')}
    </div>
    <h2 class="section">${L('风险管住了吗','リスク管理','Safety')}</h2>
    <div class="areas">
      ${tile(L('写数据、发消息前的审批','書き込み・送信前の承認','Approvals before writes and messages'),num(apTotal),apTotal?L('已批准 ','承認 ','approved ')+(ap.approved||0)+' · '+L('已拒绝 ','却下 ','rejected ')+(ap.rejected||0)+' · '+L('待处理 ','保留中 ','pending ')+(ap.pending||0):L('这段时间没有需要审批的操作','この期間に承認が必要な操作はありません','No action needed approval'),ap.pending?'warn':'good')}
    </div>
    <p class="muted small">${L('员工提问只算已发布版本上的提问；管理员在草稿上的提问算作测试。','社員の質問は公開版での質問のみ。下書きでの質問はテストとして数えます。','Employee questions are those on published versions; questions on drafts count as tests.')}</p></main>`;
}
async function load(){
  const W='/workspaces/'+tenant+'/start/insights';
  [data,effect]=await Promise.all([api(W+'?days='+days),api(W+'/baseline').catch(()=>null)]);
  await loadWords(data?.quality?.capability||[]);
  render();
}
root.addEventListener('submit',async e=>{
  if(!e.target.matches('[data-form="baseline"]'))return;
  e.preventDefault();if(busy)return;busy=true;notice.textContent='';
  const f=new FormData(e.target),btn=e.target.querySelector('button.primary');btn.disabled=true;
  try{await api('/workspaces/'+tenant+'/start/insights/baseline','PUT',{minutes:f.get('minutes').trim(),note:f.get('note'),weekly:f.has('weekly')});notice.textContent=L('已保存','保存しました','Saved');await load();}
  catch(err){notice.textContent=err.message;}finally{busy=false;btn.disabled=false;}
});
root.addEventListener('click',async e=>{
  const k=e.target.closest('[data-keep],[data-drop]');
  if(k&&!busy){
    const keep=k.hasAttribute('data-keep');
    if(!await confirmBox(keep?L('用最新的验收结果作为“上线前”的对比基准？原来的基线会被替换。','最新の検証結果を「導入前」の基準にしますか？これまでの基準は置き換わります。','Keep the latest results as the “before” baseline? Any earlier baseline is replaced.'):L('删除这条基线？之后就没有对比了。','この基準を削除しますか？比較ができなくなります。','Delete this baseline? There will be nothing to compare with.')))return;
    busy=true;
    try{await api('/workspaces/'+tenant+'/start/insights/baseline',keep?'POST':'DELETE',{assistant:k.dataset.keep||k.dataset.drop,kind:k.dataset.kind});notice.textContent=keep?L('已记为基线','基準にしました','Baseline kept'):L('已删除','削除しました','Deleted');await load();}
    catch(err){notice.textContent=err.message;}finally{busy=false;}
    return;
  }
  // D3: an unanswered question becomes an acceptance question, once the documents cover it.
  const gap=e.target.closest('[data-gap]');
  if(gap&&!busy){
    const g=data.quality.gaps[Number(gap.dataset.gap)];
    const words=await promptBox(L('正确回答里一定要有哪些词？多个用 | 分开（例如：3天|部门经理）','正しい回答に必ず入る語は？複数は | で区切る（例：3日|部長）','Which words must a right answer contain? Separate with | (e.g. 3 days|manager)'),'');
    if(!words||!words.trim())return;
    busy=true;
    try{await api('/workspaces/'+tenant+'/assistants/'+g.assistant+(g.kind==='agent'?'/agent/tests':'/tests'),'POST',{question:g.question,expected:words.trim()});notice.textContent=L('已加入验收题，发布前要重新验收','検証問題に追加しました。公開前に再検証してください','Added; run acceptance again before publishing');await load();}
    catch(err){notice.textContent=err.message;}finally{busy=false;}
    return;
  }
  const b=e.target.closest('[data-days]');if(!b)return;days=Number(b.dataset.days);load().catch(err=>notice.textContent=err.message);});
root.addEventListener('change',e=>{if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);load().catch(err=>notice.textContent=err.message);}});
(async()=>{
  try{
    const me=await api('/me');spaces=me.workspaces.filter(w=>w.role==='owner');
    if(!spaces.length){root.innerHTML=`<main class="content"><p>${L('只有企业管理员可以查看效果看板。','効果ダッシュボードは企業の管理者だけが見られます。','Only the company administrator can see the results.')}</p></main>`;return;}
    const saved=localStorage.getItem('zz_workspace');tenant=spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    await load();
  }catch(e){notice.textContent=e.message;}
})();
