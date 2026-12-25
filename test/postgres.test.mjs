import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';import pg from 'pg';
import {createApp} from '../server.mjs';
import {readPostgres,profile} from '../modules/data/postgres.mjs';

test('真实PostgreSQL只读、企业和本人过滤、审核发布与即时变更',{skip:!process.env.ZZ_TEST_PG_PORT},async t=>{
 const suffix=crypto.randomBytes(6).toString('hex'),schema='fixture_'+suffix,role='reader_'+suffix,port=Number(process.env.ZZ_TEST_PG_PORT);
 const admin=new pg.Client({host:'127.0.0.1',port,user:'fixture_admin',database:'postgres'});await admin.connect();
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zz-pg-')),app=createApp({dataDir:dir}),cookies={};
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;
 async function api(w,p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookies[w]||'','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookies[w]=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 const conf={host:'127.0.0.1',port,user:role,database:'postgres',tls:false};
 try{
 await admin.query(`CREATE ROLE ${role} LOGIN; CREATE SCHEMA ${schema}; CREATE TABLE ${schema}.departments(code text PRIMARY KEY); INSERT INTO ${schema}.departments VALUES ('sales'),('finance'); CREATE TABLE ${schema}.orders(id integer PRIMARY KEY,email text,company text,amount numeric,department text REFERENCES ${schema}.departments(code)); GRANT USAGE ON SCHEMA ${schema} TO ${role}; GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${role}`);
 await admin.query(`INSERT INTO ${schema}.orders VALUES (1,'owner@example.test','fixture',10,'sales'),(2,'member@example.test','fixture',25,'finance'),(3,'owner@example.test','foreign',999,'sales')`);
 await t.test('只读事务拒绝写入，管理账号及写权限连接拒绝',async()=>{
  await assert.rejects(readPostgres({...conf,user:'fixture_admin'},'',c=>profile(c,schema)),/专用只读/);
  await assert.rejects(readPostgres(conf,'',c=>c.query(`DELETE FROM ${schema}.orders`)),/连接或查询失败/);
  await admin.query(`GRANT UPDATE ON ${schema}.orders TO ${role}`);
  await assert.rejects(readPostgres(conf,'',c=>profile(c,schema)),/写权限/);
  await admin.query(`REVOKE UPDATE ON ${schema}.orders FROM ${role}`);
 });
 await api('o','/register','POST',{email:'owner@example.test',password:'fixture-password',name:'owner',company:'fixture'});
 const tenant=(await api('o','/me')).workspaces[0].id,base='/workspaces/'+tenant;
 const aid=(await api('o',base+'/assistants','POST',{name:'订单助手',mission:'查询本人的订单'})).id,ap=base+'/assistants/'+aid;
 const inv=await api('o',base+'/invites','POST',{role:'member'});await api('m','/register','POST',{email:'member@example.test',password:'fixture-password',name:'member',invite:inv.token});
 const c=await api('o',base+'/data/connections','POST',{...conf,password:'unused-fixture-password',name:'只读测试'});
 const catalog=await api('o',base+'/data/connections/'+c.id+'/profile','POST',{revision:1,schema});const orders=catalog.tables.find(t=>t.name==='orders');assert.equal(orders.columns.length,5);assert(orders.keys.some(k=>k.foreign_table==='departments'&&k.column_name==='department'&&k.foreign_column==='code'));
 const set=await api('o',base+'/data/datasets','POST',{connection:c.id,assistant:aid,name:'订单',table:'orders',key:'id',fields:[{column:'id',label:'订单编号'},{column:'amount',label:'金额'}],scope:'self',scopeColumn:'email',tenantColumn:'company',tenantValue:'fixture',aliases:['订单'],classification:'restricted'});
 await t.test('未审核不能查询，密钥不回显，普通员工不能改连接',async()=>{
  await api('o',base+'/data/datasets/'+set.id+'/query','POST',{revision:1},409);
  const list=await api('o',base+'/data');assert(!JSON.stringify(list).includes('unused-fixture-password'));
  await api('m',base+'/data','GET',undefined,403);
 });
 await api('o',base+'/data/datasets/'+set.id+'/approve','POST',{revision:1,confirm:true});
 await t.test('参数化计划只见本人及本企业，SQL注入不执行',async()=>{
  const result=await api('o',base+'/data/datasets/'+set.id+'/query','POST',{revision:1,plan:{operation:'sum',column:'amount'}});
  assert.equal(result.rows[0].sum,'10');
  const empty=await api('o',base+'/data/datasets/'+set.id+'/query','POST',{revision:1,plan:{filters:[{column:'id',operator:'eq',value:"1' OR TRUE--"}]}});assert.equal(empty.rows.length,0);
 });
 await t.test('发布后员工问答实时查询，只引用本人的结果且不存入复用历史',async()=>{
  await api('o',ap+'/tests','POST',{question:'订单',expected:'10'});await api('o',ap+'/evaluate','POST',{mode:'retrieval'});await api('o',ap+'/publish','POST',{});
  let answer=await api('m',ap+'/chat','POST',{question:'订单',mode:'retrieval'});
  assert(answer.answer.includes('25'));assert(!answer.answer.includes('999'));assert.equal(answer.historyStored,false);assert.equal(answer.sources[0].retrieval,'sql');
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM chats WHERE assistant=?').get(aid).n,0);
  await admin.query(`UPDATE ${schema}.orders SET amount=26 WHERE id=2`);
  answer=await api('m',ap+'/chat','POST',{question:'订单',mode:'retrieval'});assert(answer.answer.includes('26'));
  await admin.query(`DELETE FROM ${schema}.orders WHERE id=2`);
  answer=await api('m',ap+'/chat','POST',{question:'订单数量',mode:'retrieval'});assert.equal(answer.sources[0].rows[0].count,'0');
 });
 await t.test('停用连接使旧发布来源立即失效',async()=>{
  await api('o',base+'/data/connections/'+c.id,'DELETE',{revision:1});
  const answer=await api('m',ap+'/chat','POST',{question:'订单',mode:'retrieval'});assert.equal(answer.sources.length,0);
 });
 }finally{
  await app.close();fs.rmSync(dir,{recursive:true,force:true});
  await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; DROP ROLE IF EXISTS ${role}`);await admin.end();
 }
});
