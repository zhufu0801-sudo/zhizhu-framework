import pg from 'pg';
import {fail,str} from '../core/values.mjs';

export const identifier=value=>{if(typeof value!=='string'||!value||value.length>63||value.includes('\0'))fail(400,'数据库标识无效');return '"'+value.replaceAll('"','""')+'"';};
export function connectionConfig(body){
 const host=str(body.host,253),port=Number(body.port||5432);
 if(!/^[a-zA-Z0-9.:-]+$/.test(host)||!Number.isInteger(port)||port<1||port>65535)fail(400,'数据库地址无效');
 const tls=body.tls!==false;
 if(!tls&&!['127.0.0.1','localhost','::1'].includes(host))fail(400,'非本机数据库必须启用TLS');
 return {host,port,database:str(body.database,100),user:str(body.user,100),tls,...(body.ca?{ca:str(body.ca,20000)}:{})};
}

// Every operation has a dedicated connection and one read-only transaction. No user/model SQL API.
export async function readPostgres(config,password,operation,{signal}={}){
 const client=new pg.Client({host:config.host,port:config.port,database:config.database,user:config.user,password,
  ssl:config.tls?{rejectUnauthorized:true,...(config.ca?{ca:config.ca}:{})}:false,
  connectionTimeoutMillis:5000,query_timeout:7000,statement_timeout:5000,idle_in_transaction_session_timeout:8000,
  application_name:'zhizhu-readonly'});
 const abort=()=>{void client.end().catch(()=>{});};
 if(signal?.aborted)fail(499,'请求已取消');
 signal?.addEventListener('abort',abort,{once:true});
 try{
  await client.connect();
  await client.query('BEGIN READ ONLY');
  await client.query("SET LOCAL search_path = pg_catalog");
  const role=(await client.query('SELECT rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
  if(!role||Object.values(role).some(Boolean))fail(400,'请使用无管理权限的专用只读数据库账号');
  const result=await operation(client);
  if(signal?.aborted)fail(499,'请求已取消');
  await client.query('ROLLBACK');return result;
 }catch(error){
  if(error.status)throw error;
  if(signal?.aborted)fail(499,'请求已取消');
  if(['57014','ETIMEDOUT'].includes(error.code)||/timeout/i.test(error.message||''))fail(504,'数据库查询超时，请缩小范围');
  fail(502,'数据库连接或查询失败，请检查地址、TLS、权限与字段定义');
 }finally{signal?.removeEventListener('abort',abort);await client.end().catch(()=>{});}
}

export async function profile(client,schema){
 identifier(schema);if(schema==='information_schema'||schema.startsWith('pg_'))fail(400,'不可接入系统schema');
 const relations=(await client.query(`SELECT c.relname AS name,c.reltuples::bigint AS estimated_rows,c.relkind,
 c.relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AS owned,
 has_table_privilege(c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS writable
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname=$1 AND c.relkind IN ('r','p') AND has_table_privilege(c.oid,'SELECT') ORDER BY c.relname LIMIT 201`,[schema])).rows;
 if(relations.length>200)fail(400,'单个连接最多审核200张表，请使用专用schema');
 if(relations.some(r=>r.owned||r.writable))fail(400,'连接账号具有表所有权或写权限，请改用专用只读账号');
 const columns=(await client.query(`SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema=$1 ORDER BY table_name,ordinal_position LIMIT 10001`,[schema])).rows;
 if(columns.length>10000)fail(400,'字段数量超过接入上限');
 const keys=(await client.query(`SELECT c.relname AS table_name,k.conname AS constraint_name,
 CASE k.contype WHEN 'p' THEN 'PRIMARY KEY' ELSE 'FOREIGN KEY' END AS constraint_type,
 a.attname AS column_name,fn.nspname AS foreign_schema,f.relname AS foreign_table,fa.attname AS foreign_column
 FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 CROSS JOIN LATERAL unnest(k.conkey) WITH ORDINALITY AS cols(attnum,ord)
 JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=cols.attnum
 LEFT JOIN pg_class f ON f.oid=k.confrelid LEFT JOIN pg_namespace fn ON fn.oid=f.relnamespace
 LEFT JOIN pg_attribute fa ON fa.attrelid=f.oid AND fa.attnum=k.confkey[cols.ord]
 WHERE n.nspname=$1 AND k.contype IN ('p','f') AND has_table_privilege(c.oid,'SELECT')
 AND (k.contype='p' OR has_table_privilege(f.oid,'SELECT')) ORDER BY c.relname,k.conname,cols.ord LIMIT 2001`,[schema])).rows;
 if(keys.length>2000)fail(400,'关系数量超过画像上限');
 return {schema,tables:relations.map(r=>({name:r.name,estimatedRows:Math.max(0,Number(r.estimated_rows)),columns:columns.filter(c=>c.table_name===r.name).map(c=>({name:c.column_name,type:c.data_type,nullable:c.is_nullable==='YES'})),keys:keys.filter(k=>k.table_name===r.name)}))};
}

export function normalizeDataset(body,catalog){
 const table=catalog.tables.find(t=>t.name===body.table);if(!table)fail(400,'请选择画像中的数据表');
 const known=new Map(table.columns.map(c=>[c.name,c]));
 const column=x=>{if(!known.has(x))fail(400,'字段不在已审核数据表中');return x;};
 if(!Array.isArray(body.fields)||!body.fields.length||body.fields.length>20)fail(400,'请选择1至20个输出字段');
 const fields=body.fields.map(f=>({column:column(f.column),label:str(f.label,80),type:known.get(f.column).type}));
 if(new Set(fields.map(f=>f.column)).size!==fields.length)fail(400,'输出字段不能重复');
 if(!['self','department','enterprise'].includes(body.scope))fail(400,'请选择本人、部门或全企业范围');
 const scopeColumn=body.scope==='enterprise'?'':column(body.scopeColumn);
 const tenantColumn=body.tenantColumn?column(body.tenantColumn):'';
 if(!Array.isArray(body.aliases))fail(400,'请填写1至20个数据查询关键词');
 const aliases=body.aliases.map(x=>str(x,80));if(!aliases.length||aliases.length>20)fail(400,'请填写1至20个数据查询关键词');
 const departments=body.scope==='department'?body.departments:[];
 if(!Array.isArray(departments)||departments.length>100)fail(400,'部门映射无效');
 return {schema:catalog.schema,table:table.name,name:str(body.name,100),fields,scope:body.scope,scopeColumn,
  tenantColumn,tenantValue:tenantColumn?str(body.tenantValue,300):'',aliases,
  departments:departments.map(d=>({id:str(d.id,100),value:str(d.value,300)})),
  key:column(body.key),classification:body.classification==='internal'?'internal':'restricted'};
}

export function compileQuery(dataset,plan,principal){
 if(!principal?.email)fail(403,'查询身份无效');
 const values=[],param=v=>{values.push(v);return '$'+values.length;},where=[];
 const fields=new Map(dataset.fields.map(f=>[f.column,f]));
 if(dataset.tenantColumn)where.push(`${identifier(dataset.tenantColumn)}::text = ${param(dataset.tenantValue)}`);
 if(dataset.scope==='self')where.push(`${identifier(dataset.scopeColumn)}::text = ${param(principal.email)}`);
 else if(dataset.scope==='department'){
  const mapped=dataset.departments.filter(d=>principal.departments.includes(d.id)).map(d=>d.value);
  if(!mapped.length)fail(403,'没有可查询的部门数据');
  where.push(`${identifier(dataset.scopeColumn)}::text = ANY(${param(mapped)}::text[])`);
 }
 if(!['rows','count','sum'].includes(plan.operation||'rows'))fail(400,'不支持的数据库查询操作');
 if(plan.sql!==undefined)fail(400,'不接受自由SQL');
 const filters=plan.filters||[];if(!Array.isArray(filters)||filters.length>5)fail(400,'筛选条件过多');
 for(const f of filters){
  if(!fields.has(f.column)||!['eq','contains'].includes(f.operator)||typeof f.value!=='string'||f.value.length>300)fail(400,'筛选条件无效');
  if(f.operator==='eq')where.push(`${identifier(f.column)}::text = ${param(f.value)}`);
  else where.push(`strpos(lower(${identifier(f.column)}::text),lower(${param(f.value)})) > 0`);
 }
 let select;
 if(plan.operation==='count')select='COUNT(*)::text AS "count"';
 else if(plan.operation==='sum'){
  const f=fields.get(plan.column);if(!f||!['smallint','integer','bigint','numeric','real','double precision'].includes(f.type))fail(400,'求和字段必须为已审核数值列');
  select=`SUM(${identifier(f.column)})::text AS "sum"`;
 }else select=dataset.fields.map(f=>`left(${identifier(f.column)}::text,4000) AS ${identifier(f.column)}`).join(',');
 const limit=Number(plan.limit??50);if(!Number.isInteger(limit)||limit<1||limit>100)fail(400,'结果上限须为1至100');
 return {text:`SELECT ${select} FROM ${identifier(dataset.schema)}.${identifier(dataset.table)}${where.length?' WHERE '+where.join(' AND '):''}${!plan.operation||plan.operation==='rows'?' ORDER BY '+identifier(dataset.key):''} LIMIT ${param(limit)}`,values};
}
