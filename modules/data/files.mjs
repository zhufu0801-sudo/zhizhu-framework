import {id,now,fail,str} from '../core/values.mjs';
import {parseIsolated} from '../knowledge/parsers/parse-service.mjs';
import {transaction} from '../storage/sqlite.mjs';
import {cancellationContext} from '../core/cancellation.mjs';
export function installDataFiles(db){db.exec(`
 CREATE TABLE IF NOT EXISTS data_file_rows(connection TEXT PRIMARY KEY,payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS data_file_previews(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,actor TEXT NOT NULL,name TEXT NOT NULL,payload TEXT NOT NULL,expires INTEGER NOT NULL);
`);}
export function createDataFiles({db,get,run,vault,owner,member,session,audit,rate}){
 return async({req,t,u,p,method,body})=>{
  if(p[4]!=='files')return undefined;owner(member(t,u.id));if(method!=='POST')fail(405,'仅支持POST操作');
  const guard=()=>{if(session(req)?.id!==u.id)fail(401,'会话已失效，请重新登录');owner(member(t,u.id));};
  if(p[5]==='preview'){
   rate('data-file:'+u.id,6);const name=str(body.name,150),encoded=str(body.base64,1400000);
   const parsed=await parseIsolated(name,Buffer.from(encoded,'base64'),{dataFile:true,encoding:body.encoding||'utf-8',signal:cancellationContext.getStore()});guard();
   const key=id();run('DELETE FROM data_file_previews WHERE expires<? OR (tenant=? AND actor=?)',Date.now(),t,u.id);
   run('INSERT INTO data_file_previews VALUES(?,?,?,?,?,?)',key,t,u.id,name,vault.seal(JSON.stringify(parsed)),Date.now()+15*60000);
   return {id:key,name,catalog:parsed.catalog,sample:parsed.records.slice(0,3),expires:Date.now()+15*60000};
  }
  if(p[5]==='commit'){
   if(body.confirm!==true)fail(400,'请核对结构化文件并确认导入');
   const preview=get('SELECT * FROM data_file_previews WHERE id=? AND tenant=? AND actor=? AND expires>?',body.previewId,t,u.id,Date.now());if(!preview)fail(409,'预览已失效，请重新上传');
   const parsed=JSON.parse(vault.open(preview.payload)),cid=body.connection||id();
   transaction(db,()=>{
    guard();
    if(body.connection){
     const old=get('SELECT * FROM data_connections WHERE id=? AND tenant=? AND enabled=1',cid,t);
     if(!old||JSON.parse(old.config).kind!=='file')fail(404,'文件数据源不存在');
     if(old.revision!==body.revision)fail(409,'文件数据源已变化，请重新预览');
     run('UPDATE data_connections SET profile=?,revision=revision+1,updated=? WHERE id=?',JSON.stringify(parsed.catalog),now(),cid);
     run('UPDATE data_sets SET approved=0,revision=revision+1 WHERE connection=?',cid);
    }else run('INSERT INTO data_connections(id,tenant,name,config,secret,revision,profile,updated) VALUES(?,?,?,?,?,1,?,?)',cid,t,preview.name,JSON.stringify({kind:'file'}),'',JSON.stringify(parsed.catalog),now());
    run('INSERT INTO data_file_rows VALUES(?,?) ON CONFLICT(connection) DO UPDATE SET payload=excluded.payload',cid,vault.seal(JSON.stringify(parsed.records)));
    run('DELETE FROM data_file_previews WHERE id=?',preview.id);audit(t,u.id,'导入结构化文件；更新撤销旧数据集审核');
   });return {id:cid};
  }
  fail(404,'接口不存在');
 };
}
