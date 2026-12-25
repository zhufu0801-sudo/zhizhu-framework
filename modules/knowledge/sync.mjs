import {id,now,str,fail,hash} from '../core/values.mjs';
import {transaction} from '../storage/sqlite.mjs';
import {modelRequest} from '../models/provider.mjs';
import {cancellationContext} from '../core/cancellation.mjs';

// /changes is a read-only cursor feed. Explicit tombstones, never absence from a partial page, delete documents.
export function createSourceSync({db,get,all,run,owner,member,assistant,vault,audit,budget}){
 db.exec(`CREATE TABLE IF NOT EXISTS source_sync(tenant TEXT NOT NULL,assistant TEXT NOT NULL,actor TEXT NOT NULL,enabled INTEGER NOT NULL,hours INTEGER NOT NULL,connection_revision INTEGER NOT NULL,cursor TEXT NOT NULL DEFAULT '',next INTEGER NOT NULL,state TEXT NOT NULL,revision INTEGER NOT NULL,updated TEXT NOT NULL,error TEXT NOT NULL DEFAULT '',PRIMARY KEY(tenant,assistant));
 CREATE TABLE IF NOT EXISTS source_records(tenant TEXT NOT NULL,assistant TEXT NOT NULL,source TEXT NOT NULL,doc TEXT NOT NULL,remote_version INTEGER NOT NULL,local_version INTEGER NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(tenant,assistant,source));`);
 run("UPDATE source_sync SET state='queued' WHERE state='running'");
 let stopping=false,active=null,controller=null;
 const row=(t,a)=>get('SELECT * FROM source_sync WHERE tenant=? AND assistant=?',t,a);
 async function execute(job){
  controller=new AbortController();run("UPDATE source_sync SET state='running',updated=?,error='' WHERE tenant=? AND assistant=?",now(),job.tenant,job.assistant);
  try{
   const check=()=>{
    owner(member(job.tenant,job.actor));assistant(job.tenant,job.assistant);
    const current=row(job.tenant,job.assistant),connection=get('SELECT * FROM knowledge_connections WHERE tenant=? AND assistant=?',job.tenant,job.assistant);
    if(!connection||connection.revision!==job.connection_revision||current?.revision!==job.revision)fail(409,'同步配置已变化，请重新确认');return connection;
   };
   const connection=check(),config=JSON.parse(connection.config);
   const result=await cancellationContext.run(controller.signal,()=>modelRequest(config,vault.open(config.secret),'/changes',{knowledge_id:config.knowledgeId,cursor:job.cursor,limit:100},{timeout:20000}));
   check();if(stopping)fail(499,'服务正在停止');
   if(!result||typeof result.cursor!=='string'||result.cursor.length>1000||!Array.isArray(result.changes)||result.changes.length>100||Buffer.byteLength(JSON.stringify(result))>4*1024*1024)fail(400,'同步响应格式或大小无效');
   const seen=new Set(),changes=result.changes.map(c=>{
    const key=str(c.id,100);if(seen.has(key)||!Number.isSafeInteger(c.version)||c.version<1||typeof c.deleted!=='boolean')fail(400,'同步记录标识、版本或删除标志无效');seen.add(key);
    return {key,version:c.version,deleted:c.deleted,...(!c.deleted?{name:str(c.title,100),text:str(c.content,600000)}:{})};
   });
   if(changes.length&&result.cursor===job.cursor)fail(400,'同步游标没有推进');
   transaction(db,()=>{
    check();
    for(const change of changes){
     const prior=get('SELECT * FROM source_records WHERE tenant=? AND assistant=? AND source=?',job.tenant,job.assistant,change.key),digest=hash(JSON.stringify(change));
     if(prior&&change.version<=prior.remote_version){if(change.version===prior.remote_version&&digest===prior.digest)continue;fail(409,'上游版本回退或同版本内容变化');}
     const local=prior&&get('SELECT version,deleted FROM docs WHERE id=? AND tenant=? AND assistant=?',prior.doc,job.tenant,job.assistant);
     if(prior&&(!local||local.version!==prior.local_version))fail(409,'同步资料已被本地编辑，请人工解决冲突');
     const did=prior?.doc||id(),version=(local?.version||0)+1;
     if(change.deleted){if(prior)run('UPDATE docs SET deleted=1,version=?,updated=? WHERE id=?',version,now(),did);else{run('INSERT INTO source_records VALUES(?,?,?,?,?,?,?)',job.tenant,job.assistant,change.key,did,change.version,0,digest);continue;}}
     else if(prior){
      if(local.deleted)fail(409,'资料已在本地删除，请人工解决冲突');
      run('UPDATE docs SET name=?,text=?,version=?,updated=? WHERE id=?',change.name,change.text,version,now(),did);
     }else{
      if(get('SELECT COUNT(*) n FROM docs WHERE tenant=? AND assistant=? AND deleted=0',job.tenant,job.assistant).n>=300)fail(400,'助手资料数量最多300份');
      run('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,0,?)',did,job.tenant,job.assistant,change.name,'同步资料','admin',change.text,version,now());
      run('INSERT INTO doc_classifications VALUES(?,?,?)',job.tenant,did,'restricted');
     }
     run('INSERT INTO source_records VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant,assistant,source) DO UPDATE SET remote_version=excluded.remote_version,local_version=excluded.local_version,digest=excluded.digest',job.tenant,job.assistant,change.key,did,change.version,version,digest);
     run('INSERT INTO knowledge_origins VALUES(?,?,?) ON CONFLICT(tenant,doc) DO UPDATE SET body=excluded.body',job.tenant,did,JSON.stringify({kind:'sync',sourceId:change.key,service:config.name,version:change.version,importedAt:now()}));
    }
    run("UPDATE source_sync SET cursor=?,state='completed',updated=?,error='',next=? WHERE tenant=? AND assistant=?",result.cursor,now(),Date.now()+job.hours*3600000,job.tenant,job.assistant);
    audit(job.tenant,job.actor,'同步来源变更 '+changes.length+' 项；新资料默认管理员机密；未自动发布');
   });
  }catch(error){
   run('UPDATE source_sync SET state=?,error=?,updated=?,next=? WHERE tenant=? AND assistant=?',stopping?'queued':'failed',error.status?error.message:'来源同步失败，请检查服务',now(),Date.now()+job.hours*3600000,job.tenant,job.assistant);
   if(!stopping)budget.alert(job.tenant,'source_sync_failed');
  }finally{controller=null;}
 }
 function wake(){if(stopping||active)return;const job=get("SELECT * FROM source_sync WHERE state='queued' OR (enabled=1 AND next<=?) ORDER BY next LIMIT 1",Date.now());if(job)active=execute(job).finally(()=>{active=null;});}
 const timer=setInterval(wake,1000);timer.unref();
 async function routes({t,aid,u,m,method,body,p}){
  owner(m);const previous=row(t,aid);
  if(method==='GET')return previous?{...previous,cursor:undefined,records:get('SELECT COUNT(*) n FROM source_records WHERE tenant=? AND assistant=?',t,aid).n,
   conflicts:all('SELECT s.source,s.remote_version,d.id,d.name,d.version FROM source_records s JOIN docs d ON d.id=s.doc AND d.tenant=s.tenant WHERE s.tenant=? AND s.assistant=? AND d.deleted=0 AND d.version<>s.local_version',t,aid)}:{revision:0,enabled:0,hours:24,state:'unconfigured'};
  if(method==='POST'&&p[6]==='resolve'){
   if(previous?.state==='running')fail(409,'同步正在执行，请完成后修改');
   const record=get('SELECT s.*,d.version,d.deleted FROM source_records s JOIN docs d ON d.id=s.doc AND d.tenant=s.tenant WHERE s.tenant=? AND s.assistant=? AND s.source=?',t,aid,body.source);
   if(body.confirm!==true||body.choice!=='accept-upstream')fail(400,'请明确确认下次同步可覆盖此资料的本地编辑');
   if(!record||record.deleted||record.version!==body.version||record.remote_version!==body.remoteVersion)fail(409,'冲突记录已变化，请刷新');
   run('UPDATE source_records SET local_version=? WHERE tenant=? AND assistant=? AND source=?',record.version,t,aid,record.source);audit(t,u.id,'确认由上游覆盖本地同步冲突 '+record.doc);return {ok:true};
  }
  if(method==='PUT'){
   if(previous?.state==='running')fail(409,'同步正在执行，请完成后修改');
   if(body.revision!==(previous?.revision||0))fail(409,'同步配置已变化，请刷新');
   if(typeof body.enabled!=='boolean'||!Number.isInteger(body.hours)||body.hours<1||body.hours>720||body.confirm!==true)fail(400,'请确认只读变更接口及同步周期');
   const connection=get('SELECT revision FROM knowledge_connections WHERE tenant=? AND assistant=?',t,aid);if(!connection)fail(400,'请先在知识接入页配置HTTP连接');
   if(previous&&connection.revision!==previous.connection_revision&&get('SELECT source FROM source_records WHERE tenant=? AND assistant=?',t,aid))fail(409,'来源已有同步记录，不能直接换连接；请为新来源建立独立助手');
   run('INSERT INTO source_sync VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant,assistant) DO UPDATE SET actor=excluded.actor,enabled=excluded.enabled,hours=excluded.hours,connection_revision=excluded.connection_revision,next=excluded.next,revision=excluded.revision',t,aid,u.id,body.enabled?1:0,body.hours,connection.revision,previous?.cursor||'',Date.now()+body.hours*3600000,'idle',(previous?.revision||0)+1,now(),'');
   audit(t,u.id,'配置只读来源定时同步');return {ok:true};
  }
  if(method==='POST'&&p[6]==='run'){
   if(!previous)fail(400,'请先保存同步设置');if(['queued','running'].includes(previous.state))return {state:previous.state};
   if(previous.actor!==u.id)fail(403,'请由同步设置的管理员执行或重新保存设置');
   run("UPDATE source_sync SET state='queued',next=?,error='' WHERE tenant=? AND assistant=?",Date.now(),t,aid);return {state:'queued'};
  }fail(404,'接口不存在');
 }
 return {routes,close:async()=>{stopping=true;clearInterval(timer);controller?.abort();await active;}};
}
