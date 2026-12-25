import {id,now,str,hash,fail} from '../core/values.mjs';
import {connectionConfig,readPostgres,profile,normalizeDataset,compileQuery} from './postgres.mjs';
import {cancellationContext} from '../core/cancellation.mjs';
import {installDataFiles,createDataFiles} from './files.mjs';
import {selectFileRows} from './file-parser.mjs';

export function installDataSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS data_connections(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,name TEXT NOT NULL,config TEXT NOT NULL,secret TEXT NOT NULL,revision INTEGER NOT NULL,profile TEXT NOT NULL DEFAULT '{}',enabled INTEGER NOT NULL DEFAULT 1,updated TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS data_sets(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,connection TEXT NOT NULL,body TEXT NOT NULL,revision INTEGER NOT NULL,approved INTEGER NOT NULL DEFAULT 0,updated TEXT NOT NULL);
`);installDataFiles(db);}

export function dataDocuments({get,all},t,a){return all(`SELECT s.*,c.revision connection_revision FROM data_sets s JOIN data_connections c ON c.id=s.connection AND c.tenant=s.tenant WHERE s.tenant=? AND s.assistant=? AND s.approved=1 AND c.enabled=1`,t,a).map(s=>{
 const body=JSON.parse(s.body);
 return {id:'database:'+s.id,name:body.name,version:s.revision,connectionRevision:s.connection_revision,kind:'database',access:'all',classification:body.classification,aliases:body.aliases,text:body.name+'：'+body.fields.map(f=>f.label).join('、')};
});}

export function dataAllowed(get,t,a,d,user){
 const row=get(`SELECT s.revision,s.approved,s.body,c.revision connection_revision,c.enabled FROM data_sets s JOIN data_connections c ON c.id=s.connection AND c.tenant=s.tenant WHERE s.id=? AND s.tenant=? AND s.assistant=?`,d.id.slice(9),t,a);
 if(!row||!row.approved||!row.enabled||row.revision!==d.version||row.connection_revision!==d.connectionRevision)return false;
 if(d.principal&&d.principal!==user)return false;
 if(d.validUntil&&Date.now()>d.validUntil)return false;
 if(d.permissionStamp&&d.permissionStamp!==principalStamp(get,t,user))return false;
 return true;
}
function principalStamp(get,t,user){return hash(JSON.stringify({member:get('SELECT role FROM members WHERE tenant=? AND user=?',t,user),departments:get(`SELECT group_concat(id || ':' || revision) stamp FROM (SELECT d.id,d.revision FROM departments d JOIN department_members m ON m.department=d.id AND m.tenant=d.tenant WHERE m.user=? AND m.tenant=? AND d.active=1 ORDER BY d.id)`,user,t)?.stamp}));}

export function createDataService(context){
 const {get,all,run,vault,owner,member,assistant,audit,session,rate}=context,files=createDataFiles(context);
 const active=new Map();
 function connection(t,c){const row=get('SELECT * FROM data_connections WHERE id=? AND tenant=? AND enabled=1',c,t);if(!row)fail(404,'数据库连接不存在或已停用');return row;}
 function guard(t,u,req){if(req&&session(req)?.id!==u)fail(401,'会话已失效，请重新登录');return member(t,u);}
 async function execute(t,u,c,fn,{req,admin=false}={}){
  if(admin)owner(guard(t,u,req));else guard(t,u,req);
  rate('database:'+t,30);if((active.get(t)||0)>=2)fail(429,'数据库查询繁忙，请稍后重试');
  const revision=c.revision;active.set(t,(active.get(t)||0)+1);
  try{
   const result=await readPostgres(JSON.parse(c.config),vault.open(c.secret),fn,{signal:cancellationContext.getStore()});
   if(admin)owner(guard(t,u,req));else guard(t,u,req);
   if(connection(t,c.id).revision!==revision)fail(409,'数据库连接已变化，请重新操作');return result;
  }finally{active.set(t,active.get(t)-1);}
 }
 async function query(t,u,d,plan={},req){
  guard(t,u,req);
  const set=get('SELECT * FROM data_sets WHERE id=? AND tenant=?',d.id.slice(9),t);
  if(!set||!dataAllowed(get,t,set.assistant,d,u))fail(409,'数据集已变化或未经审核');
  const stamp=principalStamp(get,t,u),body=JSON.parse(set.body),c=connection(t,set.connection);
  const principal={email:get('SELECT email FROM users WHERE id=?',u)?.email,departments:all('SELECT d.id FROM departments d JOIN department_members m ON m.department=d.id AND m.tenant=d.tenant WHERE m.tenant=? AND m.user=? AND d.active=1',t,u).map(x=>x.id)};
  const compiled=compileQuery(body,plan,principal);
  const result=JSON.parse(c.config).kind==='file'?selectFileRows(body,plan,principal,JSON.parse(vault.open(get('SELECT payload FROM data_file_rows WHERE connection=?',c.id).payload))):await execute(t,u,c,async client=>{
   const current=await profile(client,body.schema);
   normalizeDataset(body,current); // Reject revoked columns or privilege expansion, not only a saved catalog.
   return (await client.query(compiled)).rows;
  },{req});
  if(principalStamp(get,t,u)!==stamp||!dataAllowed(get,t,set.assistant,d,u))fail(409,'数据权限已变化，请重新查询');
  const text=JSON.stringify(result);if(text.length>30000)fail(413,'查询结果过大，请增加筛选条件或减少行数');
  const checkedAt=now();
  return {...d,index:1,retrieval:'sql',principal:u,permissionStamp:stamp,validUntil:Date.now()+60000,
   text:`${body.name}\n查询时间：${checkedAt}\n范围：${body.scope}\n${result.length?text:'查询结果为空（0条记录）'}`,
   rows:result,checkedAt,operation:plan.operation||'rows',limit:plan.limit||50,liveData:true};
 }
 async function search(input){
  const candidates=input.documents.filter(d=>d.kind==='database'&&d.aliases.some(alias=>input.question.toLowerCase().includes(alias.toLowerCase())));
  if(!candidates.length)return null;
  if(candidates.length>1)fail(400,'问题匹配多个数据集，请补充具体数据集名称');
  const definition=JSON.parse(get('SELECT body FROM data_sets WHERE id=? AND tenant=?',candidates[0].id.slice(9),input.tenant).body);
  // This channel supports a bounded query language. Never silently discard dates or predicates.
  let remainder=input.question.normalize('NFKC').toLowerCase();
  const words=[...definition.aliases,definition.name,...definition.fields.flatMap(f=>[f.label,f.column]),'是多少','有多少','总金额','total amount','how many','show me','my','count','sum','records','合计','总额','总数','数量','多少','明细','列表','记录','查询','查看','请问','我的','本人','所在部门','本部门','公司','全企业','所有','全部','哪些','有什么','有哪些','合計','件数','何件','一覧','私の','自分の','部署の','教えてください','ですか','金額','查询','请','我','的','是','有','を','の','は','？','?','。','.','！','!'];
  for(const word of words.sort((a,b)=>b.length-a.length))remainder=remainder.split(word.normalize('NFKC').toLowerCase()).join('');
  if(remainder.trim())fail(400,'当前数据问答仅支持记录列表、数量和合计；日期或其他筛选条件请使用数据查询接口明确指定');
  let operation=/多少|数量|总数|何件|件数|count/i.test(input.question)?'count':'rows',column;
  if(/总额|合计|总金额|合計|sum|total amount/i.test(input.question)){
   const numeric=definition.fields.filter(f=>['smallint','integer','bigint','numeric','real','double precision'].includes(f.type));
   const mentioned=numeric.filter(f=>input.question.includes(f.label)||input.question.includes(f.column));
   const selected=mentioned.length===1?mentioned[0]:numeric.length===1?numeric[0]:null;
   if(!selected)fail(400,'请在问题中注明要合计的数值字段名称');operation='sum';column=selected.column;
  }
  return [await query(input.tenant,input.user,candidates[0],{operation,column,limit:20})];
 }
 const routes=async({req,t,u,m,p,method,body})=>{
  owner(m);const resource=p[4],key=p[5];
  if(resource==='files')return files({req,t,u,m,p,method,body});
  if(method==='GET'&&!resource)return {connections:all('SELECT id,name,config,revision,profile,enabled,updated FROM data_connections WHERE tenant=? ORDER BY name',t).map(c=>({...c,config:JSON.parse(c.config),profile:JSON.parse(c.profile)})),datasets:all('SELECT * FROM data_sets WHERE tenant=? ORDER BY updated DESC',t).map(d=>({...d,body:JSON.parse(d.body)}))};
  if(resource==='connections'){
   if(method==='POST'&&!key){
    const config=connectionConfig(body),secret=vault.seal(str(body.password,1000)),cid=id();
    run('INSERT INTO data_connections(id,tenant,name,config,secret,revision,updated) VALUES(?,?,?,?,?,1,?)',cid,t,str(body.name,100),JSON.stringify(config),secret,now());audit(t,u.id,'添加只读数据库连接');return {id:cid,revision:1};
   }
   const c=connection(t,key);
   if(body.revision!==c.revision)fail(409,'数据库连接已变化，请刷新');
   if(method==='DELETE'){run('UPDATE data_connections SET enabled=0,secret=?,revision=revision+1,updated=? WHERE id=?','',now(),c.id);audit(t,u.id,'停用数据库连接');return {ok:true};}
   if(method==='POST'&&p[6]==='profile'){
    if(JSON.parse(c.config).kind==='file')return JSON.parse(c.profile);
    const result=await execute(t,u.id,c,client=>profile(client,str(body.schema,63)),{req,admin:true});
    run('UPDATE data_connections SET profile=?,updated=? WHERE id=?',JSON.stringify(result),now(),c.id);return result;
   }
   if(method==='PUT'){
    if(JSON.parse(c.config).kind==='file')fail(400,'请通过文件预览更新结构化数据');
    const config=connectionConfig(body);if(!body.password)fail(400,'修改连接须重新填写数据库密码');
    run("UPDATE data_connections SET name=?,config=?,secret=?,revision=revision+1,profile='{}',updated=? WHERE id=?",str(body.name,100),JSON.stringify(config),vault.seal(str(body.password,1000)),now(),c.id);
    run('UPDATE data_sets SET approved=0,revision=revision+1 WHERE connection=?',c.id);audit(t,u.id,'更新数据库连接并撤销数据集审核');return {ok:true};
   }
  }
  if(resource==='datasets'){
   if(method==='POST'&&!key){
    const c=connection(t,body.connection);assistant(t,body.assistant);
    const catalog=JSON.parse(c.profile);if(!catalog.tables)fail(409,'请先读取数据库结构画像');
    const dataset=normalizeDataset(body,catalog);
    for(const dep of dataset.departments)if(!get('SELECT id FROM departments WHERE tenant=? AND id=? AND active=1',t,dep.id))fail(400,'部门映射不属于本企业');
    const sid=id();run('INSERT INTO data_sets VALUES(?,?,?,?,?,1,0,?)',sid,t,body.assistant,c.id,JSON.stringify(dataset),now());audit(t,u.id,'创建数据集草稿');return {id:sid,revision:1};
   }
   const d=get('SELECT * FROM data_sets WHERE id=? AND tenant=?',key,t);if(!d)fail(404,'数据集不存在');
   if(body.revision!==d.revision)fail(409,'数据集已变化，请刷新');
   if(method==='DELETE'){run('DELETE FROM data_sets WHERE id=?',d.id);audit(t,u.id,'删除数据集并撤销来源');return {ok:true};}
   if(method==='POST'&&p[6]==='approve'){
    if(body.confirm!==true)fail(400,'请确认数据字段和访问范围');
    const c=connection(t,d.connection),dataset=JSON.parse(d.body);
    if(JSON.parse(c.config).kind==='file')normalizeDataset(dataset,JSON.parse(c.profile));
    else await execute(t,u.id,c,async client=>normalizeDataset(dataset,await profile(client,dataset.schema)),{req,admin:true});
    if(get('SELECT revision FROM data_sets WHERE id=?',d.id)?.revision!==d.revision)fail(409,'数据集已变化，请刷新');
    run('UPDATE data_sets SET approved=1,updated=? WHERE id=?',now(),d.id);audit(t,u.id,'审核数据集字段和访问范围');return {ok:true};
   }
   if(method==='POST'&&p[6]==='query'){
    const descriptor=dataDocuments({get,all},t,d.assistant).find(x=>x.id==='database:'+d.id);if(!descriptor)fail(409,'数据集未经审核');
    return query(t,u.id,descriptor,body.plan||{},req);
   }
  }
  fail(404,'接口不存在');
 };
 return {routes,search,query};
}
