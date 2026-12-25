// Page of the dashboard plugin. Figures come from the server; charts over data tables are
// counted here in the browser from the tables this person may read.
import {esc} from '/ui/primitives.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,tables=null,chartData=new Map(),busy=false;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#dashboard'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const text=value=>value&&typeof value==='object'?value[lang]??value['zh-CN']??'':String(value??'');
const MESSAGES={
  '只有管理员和编辑者可以管理看板':['ダッシュボードを管理できるのは管理者と編集者だけです','Only administrators and editors can manage the dashboard'],
  '只有企业管理员可以设置每日简报':['日次サマリーを設定できるのは企業管理者だけです','Only the company administrator can set up the daily brief'],
  '图表名称应为 1–40 个字':['グラフ名は 1〜40 文字にしてください','A chart title needs 1–40 characters'],
  '图表设置无效':['グラフの設定が無効です','Invalid chart settings'],
  '图表数量已达上限（12 个）':['グラフ数が上限（12）に達しました','The limit of 12 charts is reached'],
  '时间须为 HH:MM':['時刻は HH:MM 形式にしてください','The time must be HH:MM'],
  '时区无效':['タイムゾーンが無効です','Invalid time zone'],
  '没有这个图表':['このグラフはありません','No such chart'],
  '没有发出去：请先在“聊天软件”里绑定自己的账号，或选择一个公司群':['送信できませんでした。「チャットアプリ」で自分のアカウントを連携するか、会社グループを選んでください','Nothing was sent: link your own account under “Chat apps” or choose a company group'],
  '插件未启用':['プラグインが有効になっていません','The plugin is not enabled'],
  '插件指标读取失败':['プラグインの指標を読み込めませんでした','A plugin’s figures could not be read'],
};
const tm=message=>{const s=String(message||'');if(lang==='zh-CN')return s;const k=Object.keys(MESSAGES).find(x=>s===x||s.startsWith(x));return k?MESSAGES[k][lang==='ja'?0:1]+s.slice(k.length):s;};
const base=()=>'/workspaces/'+tenant+'/dashboard';
const role=()=>spaces.find(s=>s.id===tenant)?.role;
const format=(v,f)=>v===null||v===undefined?'':f==='money'?Number(v).toLocaleString(lang,{minimumFractionDigits:2,maximumFractionDigits:2}):Number(v).toLocaleString(lang,{maximumFractionDigits:2});
const CHANNELS={wecom:L('企业微信','WeCom','WeCom'),dingtalk:L('钉钉','DingTalk','DingTalk')};
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(Error(tm(v.error||r.status)),{status:r.status});
  return v;
}

// Bars for one or two series that share their labels. Plain SVG: no library, nothing loaded from elsewhere.
function bars(series,f){
  const labels=series[0]?.points.map(p=>p.label)||[];
  if(!labels.length)return `<p class="empty-chart">${L('没有数据','データなし','No data')}</p>`;
  // Nothing but zeros: said in words, an empty grid looks like a chart that failed to load.
  if(series.every(s=>s.points.every(p=>!p.value)))return `<p class="empty-chart">${esc(labels[0])}～${esc(labels.at(-1))}：${L('这段时间没有记录','この期間の記録はありません','nothing recorded in this period')}</p>`;
  const max=Math.max(1,...series.flatMap(s=>s.points.map(p=>p.value))),W=360,H=150,left=34,bottom=18,step=(W-left)/labels.length,group=Math.min(26,step*0.7),bw=group/series.length;
  const y=v=>H-bottom-(v/max)*(H-bottom-8);
  const ticks=[0,max/2,max];
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s=>text(s.name)).join(' / '))}">
   ${ticks.map(t=>`<line class="grid" x1="${left}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text x="${left-6}" y="${y(t)+3}" text-anchor="end">${esc(format(t,f==='money'&&max>=1000?'':f).replace(/\.00$/,''))}</text>`).join('')}
   ${labels.map((label,i)=>{const x0=left+i*step+(step-group)/2;return series.map((s,k)=>{const v=s.points[i]?.value||0;return `<rect class="bar s${k}" x="${x0+k*bw}" y="${y(v)}" width="${Math.max(1,bw-1.5)}" height="${Math.max(0,H-bottom-y(v))}" rx="2"><title>${esc(label)} · ${esc(text(s.name))}：${esc(format(v,f))}</title></rect>`;}).join('')+(i%Math.max(1,Math.ceil(labels.length/7))===0?`<text x="${left+i*step+step/2}" y="${H-4}" text-anchor="middle">${esc(label)}</text>`:'');}).join('')}
  </svg>`;
}
function card(m){
  if(m.error)return `<div class="card"><span class="label">${esc(text(m.pluginTitle))}</span><span class="detail">${esc(tm(m.error))}</span></div>`;
  return `<div class="card ${m.tone==='warn'?'warn':m.tone==='bad'?'bad':''}"><span class="label">${esc(text(m.title))}</span>
   <span class="value">${esc(format(m.value,m.format))}${m.unit?`<small>${esc(text(m.unit))}</small>`:''}</span>
   ${m.detail?`<span class="detail">${esc(text(m.detail))}</span>`:''}
   ${m.list?.length?`<ul>${m.list.map(x=>`<li><span>${esc(x.label)}</span><span>${esc(x.value)}</span></li>`).join('')}</ul>`:''}
   ${m.link?`<a class="more" href="${esc(m.link)}">${L('查看','開く','Open')}</a>`:''}</div>`;
}
function chartBox(title,series,f,extra=''){
  return `<div class="chart"><h3>${esc(title)}</h3>${series.length>1?`<div class="legend">${series.map((s,k)=>`<span><i class="s${k}"></i>${esc(text(s.name))}</span>`).join('')}</div>`:''}${bars(series,f)}${extra}</div>`;
}
function customChart(c){
  const state=chartData.get(c.id);
  const remove=data.canManage?`<form data-action="remove-chart" data-id="${esc(c.id)}"><button class="secondary">${L('删除图表','グラフを削除','Remove chart')}</button></form>`:'';
  if(!state)return `<div class="chart"><h3>${esc(c.title)}</h3><p class="empty-chart">${L('正在统计…','集計中…','Counting…')}</p></div>`;
  if(state.error)return `<div class="chart"><h3>${esc(c.title)}</h3><p class="empty-chart">${esc(state.error)}</p>${remove}</div>`;
  return chartBox(c.title,[{name:state.name,points:state.points}],'',remove);
}
function render(){
  document.documentElement.lang=lang;
  const header=`<header><strong>${L('经营看板','経営ダッシュボード','Dashboard')}</strong><nav><a href="/portal">${L('员工入口','従業員ポータル','Employee portal')}</a>${role()==='member'?'':`<a href="/">${L('工作台','管理画面','Workbench')}</a>`}<select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>`;
  if(!data){root.innerHTML=header;return;}
  const figures=data.metrics.filter(m=>!m.series),series=data.metrics.filter(m=>m.series);
  root.innerHTML=`${header}<main class="content dashboard"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <h1>${L('经营看板','経営ダッシュボード','Dashboard')}</h1>
  <p class="intro muted">${new Date().toLocaleString(lang,{dateStyle:'full',timeStyle:'short'})} · ${L('只显示你有权限看到的数字。','あなたが見られる数字だけを表示します。','Only figures you may see are shown.')}</p>
  ${figures.length?`<div class="cards">${figures.map(card).join('')}</div>`:`<section class="panel"><p>${L('还没有可显示的数字。启用“进销存”“记账”等插件后，这里会出现它们的关键数字。','表示できる数字はまだありません。「在庫・仕入・販売」「記帳」などのプラグインを有効にすると表示されます。','Nothing to show yet. Enable plugins such as Stock and orders or Bookkeeping to see their figures here.')}</p></section>`}
  ${series.length||data.charts.length?`<div class="charts">${series.map(m=>chartBox(text(m.title),m.series,m.format)).join('')}${data.charts.map(customChart).join('')}</div>`:''}
  ${data.canManage?chartBuilder():''}
  ${data.brief?briefForm():''}
  </main>`;
}
function chartBuilder(){
  if(tables===null)return '';
  if(!tables.length)return `<section class="panel"><h2>${L('按数据表画图','データ表からグラフ','Charts from data tables')}</h2><p class="muted">${L('启用“数据表”插件并建表后，可以在这里按某个字段统计记录数或合计。','「データ表」プラグインを有効にして表を作ると、項目ごとの件数や合計をグラフにできます。','Enable the Data tables plugin and create a table to chart counts or totals by a field.')}</p></section>`;
  return `<section class="panel"><h2>${L('按数据表画图','データ表からグラフ','Charts from data tables')}</h2><form data-action="add-chart"><div class="grid3">
   <label>${L('图表名称','グラフ名','Title')}<input name="title" required maxlength="40"></label>
   <label>${L('数据表','データ表','Table')}<select name="table" data-table>${tables.map(t=>`<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select></label>
   <label>${L('按哪个字段分组','グループ化する項目','Group by')}<select name="groupBy">${fieldOptions(tables[0],f=>f.type!=='number')}</select></label>
   <label>${L('统计方式','集計方法','Measure')}<select name="agg"><option value="count">${L('记录数','件数','Number of records')}</option><option value="sum">${L('某个数字字段的合计','数値項目の合計','Total of a number field')}</option></select></label>
   <label>${L('合计哪个字段','合計する項目','Field to total')}<select name="valueField"><option value="">—</option>${fieldOptions(tables[0],f=>f.type==='number')}</select></label></div>
   <button class="primary">${L('添加图表','グラフを追加','Add chart')}</button></form></section>`;
}
const fieldOptions=(t,keep)=>(t?.fields||[]).filter(keep).map(f=>`<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('');
function briefForm(){
  const b=data.brief,zone=b.timeZone;
  return `<section class="panel"><h2>${L('每日简报','日次サマリー','Daily brief')}</h2>
  <p class="muted">${L('每天在设定的时间，把上面这些数字整理成一条消息发出去，不调用模型，不消耗额度。','毎日決まった時刻に、上の数字を 1 通のメッセージにまとめて送ります。モデルは使わず、利用枠も消費しません。','Every day at the set time, the figures above go out as one message. No model is used and no quota is spent.')}</p>
  <form data-action="brief">
   <label class="check"><input type="checkbox" name="enabled" ${b.enabled?'checked':''}>${L('开启每日简报','日次サマリーを有効にする','Send a daily brief')}</label>
   <div class="grid3"><label>${L('时间','時刻','Time')}<input type="time" name="time" value="${esc(b.time)}"></label><label>${L('时区','タイムゾーン','Time zone')}<input name="timeZone" value="${esc(zone)}"></label></div>
   <label class="check"><input type="checkbox" name="owners" ${b.owners?'checked':''}>${L('发给企业管理员（在他们绑定的聊天软件里）','企業管理者に送る（連携済みのチャットアプリへ）','Send to company administrators (in their linked chat apps)')}</label>
   ${data.channels.filter(c=>CHANNELS[c]).map(c=>`<label class="check"><input type="checkbox" name="groups" value="${esc(c)}" ${b.groups.includes(c)?'checked':''}>${L('发到','送信先：','Post to the ')}${CHANNELS[c]}${L(' 的公司群',' の会社グループ',' company group')}</label>`).join('')}
   ${data.channels.length?'':`<p class="field-help">${L('还没有启用聊天软件。先在“插件”里启用企业微信或钉钉，再到“聊天软件”绑定自己的账号。','チャットアプリが有効になっていません。プラグインで WeCom か DingTalk を有効にし、「チャットアプリ」で自分のアカウントを連携してください。','No chat app is enabled. Enable WeCom or DingTalk under Plugins, then link your account under Chat apps.')}</p>`}
   <div class="row"><button class="primary">${L('保存','保存','Save')}</button><button type="button" class="secondary" data-send-brief>${L('现在发一次','今すぐ 1 回送る','Send one now')}</button></div>
   ${b.lastDay?`<p class="field-help">${L('最近一次：','前回：','Last sent: ')}${esc(b.lastDay)}</p>`:''}</form></section>`;
}
async function count(c){
  try{
    const meta=tables?.find(t=>t.id===c.table);
    if(!meta)throw Error(L('数据表不存在或你没有权限看','データ表がないか、閲覧権限がありません','The table is gone or you may not see it'));
    const group=meta.fields.find(f=>f.id===c.groupBy),value=meta.fields.find(f=>f.id===c.valueField);
    if(!group||(c.agg==='sum'&&!value))throw Error(L('图表用到的字段已被删除','グラフの項目が削除されました','A field the chart uses was removed'));
    const totals=new Map();
    for(let offset=0;;offset+=200){
      const page=await api('/workspaces/'+tenant+'/tables/'+c.table+'/rows?limit=200&offset='+offset);
      for(const row of page.rows){
        const raw=(row.values||row.data||{})[group.id];
        const key=raw===null||raw===undefined||raw===''?L('（空）','（空欄）','(empty)'):group.type==='date'?String(raw).slice(0,7):group.type==='checkbox'?(raw?L('是','はい','Yes'):L('否','いいえ','No')):String(raw);
        totals.set(key,(totals.get(key)||0)+(c.agg==='sum'?Number((row.values||row.data||{})[value.id])||0:1));
      }
      if(offset+200>=page.matched)break;
    }
    const sorted=[...totals].sort((a,b)=>group.type==='date'?a[0].localeCompare(b[0]):b[1]-a[1]).slice(0,20);
    chartData.set(c.id,{name:c.agg==='sum'?value.name:L('记录数','件数','Records'),points:sorted.map(([label,v])=>({label,value:Math.round(v*100)/100}))});
  }catch(error){chartData.set(c.id,{error:error.message});}
}
async function load(){
  data=await api(base());
  tables=null;chartData=new Map();
  try{tables=(await api('/workspaces/'+tenant+'/tables')).tables;}catch{tables=[];}
  render();
  await Promise.all(data.charts.map(count));
  render();
}
root.addEventListener('change',async e=>{
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));location.reload();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);await load();}
    if(e.target.matches('[data-table]')){const t=tables.find(x=>x.id===e.target.value),f=e.target.form;f.groupBy.innerHTML=fieldOptions(t,x=>x.type!=='number');f.valueField.innerHTML='<option value="">—</option>'+fieldOptions(t,x=>x.type==='number');}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('click',async e=>{
  if(!e.target.closest('[data-send-brief]')||busy)return;
  busy=true;
  try{const r=await api(base()+'/brief/send','POST',{});notice.textContent=L(`已发送 ${r.sent} 条`,`${r.sent} 件送信しました`,`${r.sent} sent`);}
  catch(error){notice.textContent=error.message;}finally{busy=false;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target,form=new FormData(f),action=f.dataset.action;
  if(busy)return;busy=true;notice.textContent='';
  try{
    if(action==='add-chart')await api(base()+'/charts','POST',{title:form.get('title'),source:'tables',table:form.get('table'),groupBy:form.get('groupBy'),agg:form.get('agg'),valueField:form.get('valueField')});
    if(action==='remove-chart')await api(base()+'/charts/'+f.dataset.id,'DELETE');
    if(action==='brief'){await api(base()+'/brief','PUT',{enabled:form.has('enabled'),time:form.get('time'),timeZone:form.get('timeZone'),owners:form.has('owners'),groups:form.getAll('groups')});notice.textContent=L('已保存','保存しました','Saved');}
    await load();
  }catch(error){notice.textContent=error.message;}
  finally{busy=false;}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role!=='implementer');
  if(!spaces.length)throw Error(L('请先登录并加入企业','先にログインして企業に参加してください','Please sign in and join a company first'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){render();notice.textContent=error.message;}
