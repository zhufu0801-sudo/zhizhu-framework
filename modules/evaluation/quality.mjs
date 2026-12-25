import {fail,now} from '../core/values.mjs';
export function createQuality({db,get,run,owner,edit,audit,vault,state}) {
 db.exec(`CREATE TABLE IF NOT EXISTS quality_policy(tenant TEXT,assistant TEXT,enabled INTEGER NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(tenant,assistant));
 CREATE TABLE IF NOT EXISTS quality_reviews(seq INTEGER PRIMARY KEY,tenant TEXT,assistant TEXT,fingerprint TEXT,cipher TEXT,reviewer TEXT,reviewed TEXT);`);
 const policy=(t,a)=>get('SELECT enabled,revision FROM quality_policy WHERE tenant=? AND assistant=?',t,a)||{enabled:0,revision:0};
 const approved=(t,a,fp,target='draft')=>{
   if(!policy(t,a).enabled)return true;
   const latest=get('SELECT seq FROM acceptance_runs WHERE tenant=? AND assistant=? AND target=? ORDER BY seq DESC LIMIT 1',t,a,target);
   const review=latest&&get('SELECT fingerprint,reviewer,reviewed FROM quality_reviews WHERE seq=? AND tenant=? AND assistant=?',latest.seq,t,a);
   return !!review?.reviewed&&review.fingerprint===fp&&!!get("SELECT user FROM members WHERE tenant=? AND user=? AND role IN ('owner','editor')",t,review.reviewer);
 };
 function capture(t,a,seq,fp,results){
   if(!policy(t,a).enabled)return;
   run('INSERT OR REPLACE INTO quality_reviews VALUES(?,?,?,?,?,?,?)',seq,t,a,fp,vault.seal(JSON.stringify(results)),null,null);
   // Keep a bounded, encrypted review packet; legacy metadata history is unaffected.
   run('DELETE FROM quality_reviews WHERE tenant=? AND assistant=? AND seq NOT IN (SELECT seq FROM quality_reviews WHERE tenant=? AND assistant=? ORDER BY seq DESC LIMIT 5)',t,a,t,a);
 }
 async function routes({t,a,aid,m,u,method,body,url}){
   edit(m);
   if(method==='PUT'){
     owner(m);const p=policy(t,aid);
     if(body.revision!==p.revision||typeof body.enabled!=='boolean')fail(409,'质量设置已变化，请刷新');
     run('INSERT INTO quality_policy VALUES(?,?,?,?) ON CONFLICT(tenant,assistant) DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision',t,aid,body.enabled?1:0,p.revision+1);
     run('DELETE FROM quality_reviews WHERE tenant=? AND assistant=?',t,aid);
     audit(t,u.id,'更新人工质量评审门禁');return policy(t,aid);
   }
   const target=url?.searchParams.get('target')||'draft';
   const p=policy(t,aid), current=state(t,a,target);
   const latest=get("SELECT seq,state,mode,fingerprint,finished FROM acceptance_runs WHERE tenant=? AND assistant=? AND target=? ORDER BY seq DESC LIMIT 1",t,aid,target);
   const fresh=latest?.state==='passed'&&latest.mode==='model'&&latest.fingerprint===current.fingerprint&&Date.now()-Date.parse(latest.finished)<86400000;
   const row=fresh&&get('SELECT * FROM quality_reviews WHERE seq=? AND tenant=? AND assistant=?',latest.seq,t,aid);
   if(method==='GET')return {policy:p,seq:row?.seq||null,approved:!!row&&approved(t,aid,current.fingerprint,target),items:row?JSON.parse(vault.open(row.cipher)):[]};
   if(method==='POST'){
     if(!p.enabled||!row||body.seq!==row.seq)fail(409,'请启用评审并重新运行所选版本模型测试');
     const items=JSON.parse(vault.open(row.cipher));
     if(!Array.isArray(body.checks)||body.checks.length!==items.length||body.checks.some(x=>!x||x.facts!==true||x.citations!==true||x.scope!==true))fail(400,'请逐题核对事实、引用及回答边界');
     run('UPDATE quality_reviews SET reviewer=?,reviewed=? WHERE seq=?',u.id,now(),row.seq);
     audit(t,u.id,'人工确认事实、引用与回答边界 #'+row.seq);return {ok:true};
   }
 }
 return {policy,approved,capture,routes};
}
