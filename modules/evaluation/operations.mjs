import {fail,str,id,now,hash,localDay} from '../core/values.mjs';
import {retrieve} from '../knowledge/keyword-retriever.mjs';
import {transaction} from '../storage/sqlite.mjs';
import {noEvidenceAnswer} from '../knowledge/answer-evidence.mjs';
import {companyGlossary} from '../knowledge/quality.mjs';
import {routeSummary} from '../knowledge/route-stats.mjs';

export function createQualityOperations(ctx){
 const {db,get,all,run,owner,edit,member,assistant,snapshot,allowed,session,regressionState,jobs,budget,audit,vault,retriever}=ctx;
 db.exec(`CREATE TABLE IF NOT EXISTS quality_schedules(tenant TEXT NOT NULL,assistant TEXT NOT NULL,actor TEXT NOT NULL,enabled INTEGER NOT NULL,interval_hours INTEGER NOT NULL,mode TEXT NOT NULL,next INTEGER NOT NULL,last_seq INTEGER,revision INTEGER NOT NULL,PRIMARY KEY(tenant,assistant));
 CREATE TABLE IF NOT EXISTS test_drafts(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,actor TEXT NOT NULL,payload TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS doc_authority(tenant TEXT NOT NULL,doc TEXT NOT NULL,level TEXT NOT NULL,PRIMARY KEY(tenant,doc));
 CREATE TABLE IF NOT EXISTS doc_reminders(tenant TEXT NOT NULL,doc TEXT NOT NULL,kind TEXT NOT NULL,mark TEXT NOT NULL,sent TEXT NOT NULL,PRIMARY KEY(tenant,doc,kind,mark));
 CREATE TABLE IF NOT EXISTS doc_reviews(tenant TEXT NOT NULL,doc TEXT NOT NULL,owner TEXT NOT NULL,due TEXT NOT NULL,reviewed_version INTEGER,reviewed TEXT,PRIMARY KEY(tenant,doc));`);
 let closed=false,active=false,lastRemind=0;
 // Reminders about documents, once per document and date: the review date has come and the current version is not
 // reviewed yet, or the document stops being used for answers within 7 days. To its owner, else the company's editors.
 // A suggested question is in the language of its document.
 const asked=(d,part)=>/[ぁ-ヺ]/.test(d.text)?`「${d.name}」では「${part}」についてどう定めていますか？`:/[一-鿿]/.test(d.text)?`${d.name}中关于“${part}”的规定是什么？`:`What does “${d.name}” say about “${part}”?`;
 function remind(){
  const today=localDay(),soon=localDay(7);
  const send=(row,kind,mark,title,body)=>{
   if(get('SELECT 1 FROM doc_reminders WHERE tenant=? AND doc=? AND kind=? AND mark=?',row.tenant,row.doc,kind,mark))return;
   run('INSERT INTO doc_reminders VALUES(?,?,?,?,?)',row.tenant,row.doc,kind,mark,now());
   const to=row.owner&&get("SELECT 1 FROM members WHERE tenant=? AND user=? AND role IN ('owner','editor')",row.tenant,row.owner)?[row.owner]:all("SELECT user FROM members WHERE tenant=? AND role IN ('owner','editor')",row.tenant).map(x=>x.user);
   ctx.notifications?.notify(row.tenant,to,{kind:'alert',link:'/quality-tools',title,body});
  };
  for(const row of all("SELECT r.tenant,r.doc,r.owner,r.due,d.name FROM doc_reviews r JOIN docs d ON d.tenant=r.tenant AND d.id=r.doc WHERE d.deleted=0 AND r.due<=? AND (r.reviewed_version IS NULL OR r.reviewed_version<>d.version)",today))
   send(row,'review',row.due,{'zh-CN':'资料到了复核日期：'+row.name,ja:'資料の確認日になりました：'+row.name,en:'Document due for review: '+row.name},{'zh-CN':'复核日期 '+row.due+'。请核对当前版本，核对后在“质量运营”里标记已复核。',ja:'確認日 '+row.due+'。現在の版を確認し、「品質運用」で確認済みにしてください。',en:'Review date '+row.due+'. Check the current version, then mark it reviewed under Quality.'});
  for(const row of all("SELECT p.tenant,p.doc,p.expires,d.name,r.owner FROM doc_policies p JOIN docs d ON d.tenant=p.tenant AND d.id=p.doc LEFT JOIN doc_reviews r ON r.tenant=p.tenant AND r.doc=p.doc WHERE d.deleted=0 AND p.expires<>'' AND p.expires<=?",soon))
   send(row,'expiry',row.expires,{'zh-CN':(row.expires<today?'资料已过期：':'资料快过期：')+row.name,ja:(row.expires<today?'資料の期限が切れました：':'資料の期限が近づいています：')+row.name,en:(row.expires<today?'Document expired: ':'Document expires soon: ')+row.name},{'zh-CN':'有效期到 '+row.expires+'。过期后助手不再用它回答；要继续用，请更新资料或延长有效期。',ja:'有効期限は '+row.expires+' です。期限後はアシスタントがこの資料を回答に使いません。使い続けるには資料を更新するか、期限を延ばしてください。',en:'Valid until '+row.expires+'. After that the assistant stops answering from it; update the document or extend the date to keep using it.'});
 }
 function tick(){
  if(closed||active)return;active=true;
  try{
   if(Date.now()-lastRemind>3600000){lastRemind=Date.now();try{remind();}catch{}}
   for(const schedule of all('SELECT * FROM quality_schedules WHERE enabled=1 AND next<=? ORDER BY next LIMIT 5',Date.now())){
    run('UPDATE quality_schedules SET next=? WHERE tenant=? AND assistant=?',Date.now()+schedule.interval_hours*3600000,schedule.tenant,schedule.assistant);
    try{
     const m=member(schedule.tenant,schedule.actor);owner(m);
     const a=assistant(schedule.tenant,schedule.assistant);
     const job=jobs.start({t:schedule.tenant,aid:a.id,a,u:{id:schedule.actor},m,body:{background:true,mode:schedule.mode,requestKey:'scheduled:'+id()}});
     run('UPDATE quality_schedules SET last_seq=? WHERE tenant=? AND assistant=?',job.seq,schedule.tenant,a.id);
    }catch{budget.alert(schedule.tenant,'scheduled_evaluation_failed');}
   }
   for(const schedule of all('SELECT s.*,a.state FROM quality_schedules s JOIN acceptance_runs a ON a.seq=s.last_seq WHERE s.enabled=1 AND a.state IN (\'failed\',\'stale\',\'interrupted\')')){
    budget.alert(schedule.tenant,'scheduled_evaluation_failed');
    run('UPDATE quality_schedules SET last_seq=NULL WHERE tenant=? AND assistant=?',schedule.tenant,schedule.assistant);
   }
  }finally{active=false;}
 }
 const timer=setInterval(tick,1000);timer.unref();
 const schedule=(t,a)=>get('SELECT * FROM quality_schedules WHERE tenant=? AND assistant=?',t,a)||{enabled:0,interval_hours:24,mode:'retrieval',revision:0};
 const guard=(req,t,u)=>{if(session(req)?.id!==u.id)fail(401,'会话已失效，请重新登录');edit(member(t,u.id));};
 const stamp=d=>hash(JSON.stringify([d.id,d.version,d.text,d.access,d.departments,d.expires]));
 async function routes({req,t,u,m,aid,a,p,method,body}){
  edit(m);const action=p[6];
  if(method==='GET'&&!action){
   const negative=all("SELECT feedback,COUNT(*) count FROM (SELECT feedback FROM chats WHERE tenant=? AND assistant=? UNION ALL SELECT feedback FROM agent_runs WHERE tenant=? AND assistant=?) GROUP BY feedback",t,aid,t,aid);
   const total=get('SELECT COUNT(*) count FROM chats WHERE tenant=? AND assistant=?',t,aid).count;
   const gaps=get('SELECT COUNT(*) count FROM chats WHERE tenant=? AND assistant=? AND answer IN (?,?)',t,aid,noEvidenceAnswer('zh-CN'),noEvidenceAnswer('ja')).count;
   const recent=all('SELECT state,mode,total,passed,finished FROM acceptance_runs WHERE tenant=? AND assistant=? ORDER BY seq DESC LIMIT 20',t,aid);
   return {schedule:schedule(t,aid),metrics:{storedAnswers:total,noEvidence:gaps,feedback:negative},routes:routeSummary(all,t,aid,30),runs:recent,
    reviews:all('SELECT r.*,d.name,d.version,COALESCE(x.level,\'\') authority FROM doc_reviews r JOIN docs d ON d.tenant=r.tenant AND d.id=r.doc LEFT JOIN doc_authority x ON x.tenant=d.tenant AND x.doc=d.id WHERE d.tenant=? AND d.assistant=? AND d.deleted=0',t,aid),
    glossary:get('SELECT text,updated FROM company_glossary WHERE tenant=?',t)||{text:'',updated:''},
    authority:all('SELECT x.doc,x.level,d.name FROM doc_authority x JOIN docs d ON d.tenant=x.tenant AND d.id=x.doc WHERE d.tenant=? AND d.assistant=? AND d.deleted=0',t,aid),
    editors:all("SELECT u.id,u.name FROM users u JOIN members m ON m.user=u.id WHERE m.tenant=? AND m.role IN ('owner','editor')",t)};
  }
  if(action==='diagnose'&&method==='POST'){
   const question=str(body.question,2000),snap=snapshot(t,a),docs=snap.docs.filter(d=>allowed(t,aid,d,m.role,u.id));
   const start=performance.now(),keyword=retrieve(question,docs.filter(d=>!['database','graph','ontology'].includes(d.kind)));
   const result=[{mode:'keyword',elapsed:Math.round(performance.now()-start),sources:keyword}];
   if(body.compare===true){
    // "auto" first: what the assistant would pick for this question and why (the rules only, no model call).
    for(const mode of ['auto','rag','wiki','graphrag','ontology','combined']){
     const began=performance.now();const sources=await retriever.search({question,documents:docs.filter(d=>d.kind!=='database'),tenant:t,assistantId:aid,user:u.id,config:{...snap.config,knowledgeMode:mode},allowModel:false});
     guard(req,t,u);result.push({mode,elapsed:Math.round(performance.now()-began),sources,...(mode==='auto'&&sources.route?{route:sources.route}:{})});
    }
   }
   guard(req,t,u);for(const row of result)if(row.sources.some(s=>!allowed(t,aid,s,member(t,u.id).role,u.id)))fail(409,'诊断期间资料权限已变化');
   return {question,results:result.map(row=>({...row,sources:row.sources.map((s,i)=>({rank:i+1,id:s.id,name:s.name,index:s.index,text:s.text,score:s.score,retrieval:s.retrieval||row.mode}))})),note:'排名和耗时是本次检索结果，不是答案质量评分'};
  }
  if(action==='draft-tests'&&method==='POST'){
   const docs=snapshot(t,a).docs.filter(d=>!d.kind&&allowed(t,aid,d,m.role,u.id));
   const selected=body.sources||docs.slice(0,10).map(d=>d.id);if(!Array.isArray(selected)||selected.length>20)fail(400,'一次最多选择20份资料');
   const rows=selected.map(key=>{
    const d=docs.find(d=>d.id===key);if(!d)fail(400,'候选题来源无效');
    const quote=d.text.split(/\r?\n/).map(s=>s.trim()).find(s=>s.length>=8&&!/^#/.test(s))?.slice(0,180);if(!quote)fail(400,'资料缺少可生成候选题的正文');
    return {source:d.id,stamp:stamp(d),question:asked(d,quote.slice(0,30)),expected:quote,rule:{kind:'keywords',expectedSources:[d.id],forbiddenSources:[]}};
   });
   if(!rows.length)fail(400,'请先添加原始资料');const key=id();run('DELETE FROM test_drafts WHERE expires<? OR (tenant=? AND actor=?)',Date.now(),t,u.id);
   run('INSERT INTO test_drafts VALUES(?,?,?,?,?,?)',key,t,aid,u.id,vault.seal(JSON.stringify(rows)),Date.now()+900000);return {id:key,rows};
  }
  if(action==='commit-tests'&&method==='POST'){
   if(body.confirm!==true)fail(400,'请人工核对候选题和预期答案');
   const preview=get('SELECT * FROM test_drafts WHERE id=? AND tenant=? AND assistant=? AND actor=? AND expires>?',body.previewId,t,aid,u.id,Date.now());if(!preview)fail(409,'候选题预览已失效');
   const rows=JSON.parse(vault.open(preview.payload)),current=snapshot(t,a).docs;
   if(!Array.isArray(body.rows)||body.rows.length!==rows.length)fail(400,'候选题数量不一致');
   if(get('SELECT COUNT(*) n FROM tests WHERE tenant=? AND assistant=?',t,aid).n+rows.length>300)fail(400,'每个助手最多300道测试题');
   transaction(db,()=>{
    rows.forEach((row,i)=>{
     const source=current.find(d=>d.id===row.source);if(!source||stamp(source)!==row.stamp)fail(409,'候选题来源已变化');
     const tid=id(),question=str(body.rows[i].question,2000),expected=str(body.rows[i].expected,1000);if(!expected.split('|').some(s=>s.trim()))fail(400,'预期答案不能为空');
     run('INSERT INTO tests VALUES(?,?,?,?,?)',tid,t,aid,question,expected);run('INSERT INTO test_assertions VALUES(?,?)',tid,JSON.stringify(row.rule));
    });run('DELETE FROM test_drafts WHERE id=?',preview.id);audit(t,u.id,'人工确认候选验收题');
   });return {ok:true,count:rows.length};
  }
  if(action==='schedule'&&method==='PUT'){
   owner(m);const prev=schedule(t,aid);
   if(body.revision!==prev.revision)fail(409,'定时验收设置已变化');
   if(typeof body.enabled!=='boolean'||!Number.isInteger(body.intervalHours)||body.intervalHours<1||body.intervalHours>720||!['model','retrieval'].includes(body.mode))fail(400,'定时验收设置无效');
   if(body.enabled&&body.mode==='model'&&body.confirmCost!==true)fail(400,'请确认定时模型验收会消耗额度');
   run('INSERT INTO quality_schedules VALUES(?,?,?,?,?,?,?,NULL,?) ON CONFLICT(tenant,assistant) DO UPDATE SET actor=excluded.actor,enabled=excluded.enabled,interval_hours=excluded.interval_hours,mode=excluded.mode,next=excluded.next,revision=excluded.revision',t,aid,u.id,body.enabled?1:0,body.intervalHours,body.mode,Date.now()+body.intervalHours*3600000,prev.revision+1);audit(t,u.id,'更新定时验收设置');return {ok:true};
  }
  // The company's shared glossary: spoken names, model numbers, fault codes; every assistant expands questions with it.
  if(action==='glossary'&&method==='PUT'){
   const text=companyGlossary(body.text??'');
   run('INSERT INTO company_glossary VALUES(?,?,?) ON CONFLICT(tenant) DO UPDATE SET text=excluded.text,updated=excluded.updated',t,text,now());
   audit(t,u.id,'更新全公司术语表：'+text.split('\n').filter(Boolean).length+' 行');
   return {ok:true};
  }
  // How far a document may be relied on: the one definition (official), for reference, or waiting for review.
  if(action==='authority'&&method==='PUT'){
   const doc=get('SELECT id,name FROM docs WHERE tenant=? AND assistant=? AND id=? AND deleted=0',t,aid,body.doc);if(!doc)fail(404,'资料不存在');
   const level=body.level===''?'':['official','reference','review'].includes(body.level)?body.level:fail(400,'权威等级无效');
   if(level)run('INSERT INTO doc_authority VALUES(?,?,?) ON CONFLICT(tenant,doc) DO UPDATE SET level=excluded.level',t,doc.id,level);
   else run('DELETE FROM doc_authority WHERE tenant=? AND doc=?',t,doc.id);
   audit(t,u.id,'设置资料权威等级「'+doc.name+'」：'+({official:'唯一口径',reference:'仅供参考',review:'待复核'}[level]||'未标注'));
   return {ok:true,level};
  }
  if(action==='review'&&method==='PUT'){
   const doc=get('SELECT id,version FROM docs WHERE tenant=? AND assistant=? AND id=? AND deleted=0',t,aid,body.doc);if(!doc)fail(404,'资料不存在');
   if(body.version!==doc.version)fail(409,'资料已变化，请刷新');
   if(!get("SELECT user FROM members WHERE tenant=? AND user=? AND role IN ('owner','editor')",t,body.owner))fail(400,'负责人须为本企业管理员或编辑者');
   const due=str(body.due,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(Date.parse(due))||new Date(due).toISOString().slice(0,10)!==due)fail(400,'复核日期无效');
   run('INSERT INTO doc_reviews VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,doc) DO UPDATE SET owner=excluded.owner,due=excluded.due,reviewed_version=excluded.reviewed_version,reviewed=excluded.reviewed',t,doc.id,body.owner,due,body.reviewed===true?doc.version:null,body.reviewed===true?now():null);audit(t,u.id,'更新资料负责人及复核日期');return {ok:true};
  }
  fail(404,'接口不存在');
 }
 return {routes,close:()=>{closed=true;clearInterval(timer);},tick,remind};
}
