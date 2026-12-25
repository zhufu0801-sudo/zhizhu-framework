import {AsyncLocalStorage} from 'node:async_hooks';
import {fail,id,now,localDay} from '../core/values.mjs';
import {transaction} from '../storage/sqlite.mjs';
export const budgetContext=new AsyncLocalStorage();
export function checkModelBudget(messages,outputTokens=1200){
 const limit=budgetContext.getStore();
 if(limit && Buffer.byteLength(JSON.stringify(messages),'utf8')+4096+outputTokens>limit)fail(413,'模型上下文超过单次预算预留，请缩小资料或问题范围');
}
const defaults={enabled:false,dailyTokens:1000000,reserveTokens:100000,dailyMicros:10000000,microsPerThousand:1000};
export function createBudget({db,get,all,run,owner,audit,deliverAlert,onAlert}){
 db.exec(`CREATE TABLE IF NOT EXISTS budget_policy(tenant TEXT PRIMARY KEY,revision INTEGER,config TEXT);
 CREATE TABLE IF NOT EXISTS budget_holds(id TEXT PRIMARY KEY,tenant TEXT,day TEXT,tokens INTEGER,micros INTEGER,state TEXT);
 CREATE INDEX IF NOT EXISTS budget_scope ON budget_holds(tenant,day);
 CREATE TABLE IF NOT EXISTS system_alerts(id TEXT PRIMARY KEY,tenant TEXT,kind TEXT,created TEXT,ack INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS alert_delivery(id TEXT PRIMARY KEY,attempts INTEGER,state TEXT,next INTEGER);`);
 let active=null,closed=false;
 async function dispatch(){
   if(!deliverAlert||closed||active)return;
   run("UPDATE alert_delivery SET state='failed' WHERE state='pending' AND attempts>=3");
   const row=get("SELECT a.id,a.tenant,a.kind,a.created,d.attempts FROM system_alerts a JOIN alert_delivery d ON d.id=a.id WHERE d.state='pending' AND d.next<=? ORDER BY d.next LIMIT 1",Date.now());
   if(!row)return;
   const attempts=row.attempts+1;
   run("UPDATE alert_delivery SET attempts=?,next=? WHERE id=?",attempts,Date.now()+300000,row.id);
   active=(async()=>{try{await deliverAlert({id:row.id,tenant:row.tenant,kind:row.kind,created:row.created});run("UPDATE alert_delivery SET state='delivered' WHERE id=?",row.id);}catch{run("UPDATE alert_delivery SET state=? WHERE id=?",attempts>=3?'failed':'pending',row.id);}})();
   try{await active;}finally{active=null;}
 }
 const timer=setInterval(()=>dispatch().catch(()=>{}),1000);timer.unref();
 const settings=t=>{const r=get('SELECT * FROM budget_policy WHERE tenant=?',t);return {...defaults,...(r?JSON.parse(r.config):{}),revision:r?.revision||0};};
 const totals=(t,day=localDay())=>get('SELECT COALESCE(SUM(tokens),0) tokens,COALESCE(SUM(micros),0) micros FROM budget_holds WHERE tenant=? AND day=?',t,day);
 function alert(t,kind){
   if(!get('SELECT id FROM system_alerts WHERE tenant=? AND kind=? AND created>?',t,kind,new Date(Date.now()-300000).toISOString())){
     const event=id();run('INSERT INTO system_alerts VALUES(?,?,?,?,0)',event,t,kind,now());
     if(deliverAlert)run("INSERT INTO alert_delivery VALUES(?,0,'pending',?)",event,Date.now());
     try{onAlert?.(t,kind);}catch{}
   }
   run('DELETE FROM system_alerts WHERE tenant=? AND id NOT IN (SELECT id FROM system_alerts WHERE tenant=? ORDER BY rowid DESC LIMIT 100)',t,t);
   run('DELETE FROM alert_delivery WHERE id NOT IN (SELECT id FROM system_alerts)');
 }
 async function track(t,kind,work){
   const p=settings(t);if(!p.enabled||kind==='mcp'||kind==='plugin'||kind==='approval')return work();
   const hold=id(),day=localDay(),cost=Math.ceil(p.reserveTokens*p.microsPerThousand/1000);
   try{transaction(db,()=>{const used=totals(t,day);if(used.tokens+p.reserveTokens>p.dailyTokens||used.micros+cost>p.dailyMicros)fail(429,'企业当日 token 或估算金额预算不足');run('INSERT INTO budget_holds VALUES(?,?,?,?,?,?)',hold,t,day,p.reserveTokens,cost,'reserved');});}
   catch(e){alert(t,'budget_exhausted');throw e;}
   try{
     const result=await budgetContext.run(p.reserveTokens,work);
     // Unknown usage remains fully charged. Never silently refund provider errors or crashes.
     const tokens=result?.generationUsed===false?0:Number.isSafeInteger(result?.tokens)&&result.tokens>0?result.tokens:p.reserveTokens;
     run("UPDATE budget_holds SET tokens=?,micros=?,state='settled' WHERE id=?",tokens,Math.ceil(tokens*p.microsPerThousand/1000),hold);
     if(tokens>p.reserveTokens)alert(t,'usage_exceeded_reservation');
     return result;
   }catch(e){run("UPDATE budget_holds SET state='failed_charged' WHERE id=?",hold);alert(t,'request_failed');throw e;}
 }
 async function routes({t,m,u,method,body}){
   owner(m);
   if(method==='GET')return {settings:settings(t),usage:totals(t),day:localDay(),deliveryConfigured:!!deliverAlert,alerts:all('SELECT a.id,a.kind,a.created,a.ack,d.state AS delivery FROM system_alerts a LEFT JOIN alert_delivery d ON d.id=a.id WHERE a.tenant=? ORDER BY a.rowid DESC LIMIT 100',t)};
   if(method==='POST') {run('UPDATE system_alerts SET ack=1 WHERE id=? AND tenant=?',String(body.id),t);audit(t,u.id,'确认系统告警');return {ok:true};}
   if(method==='PUT'){
     const prev=settings(t);if(body.revision!==prev.revision)fail(409,'预算设置已变化，请刷新');
     if(typeof body.enabled!=='boolean')fail(400,'预算开关无效');
     for(const key of ['dailyTokens','reserveTokens','dailyMicros','microsPerThousand'])if(!Number.isSafeInteger(body[key])||body[key]<1||body[key]>1000000000)fail(400,'预算数值无效');
     if(body.reserveTokens>body.dailyTokens||body.reserveTokens<6000)fail(400,'单次预留需至少6000且不超过日额度');
     const p=Object.fromEntries(Object.keys(defaults).map(k=>[k,body[k]]));
     run('INSERT INTO budget_policy VALUES(?,?,?) ON CONFLICT(tenant) DO UPDATE SET revision=excluded.revision,config=excluded.config',t,prev.revision+1,JSON.stringify(p));audit(t,u.id,'更新 token 与估算金额预算');return settings(t);
   }
 }
 return {track,routes,alert,close:async()=>{closed=true;clearInterval(timer);await active;}};
}
