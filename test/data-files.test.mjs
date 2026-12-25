import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';import {parseIsolated} from '../modules/knowledge/parsers/parse-service.mjs';
import {selectFileRows} from '../modules/data/file-parser.mjs';
test('结构化文件隔离解析、格式拒绝与精确小数求和',async()=>{
 const parsed=await parseIsolated('records.csv',Buffer.from('id,email,amount\n1,a@example.test,0.1\n2,a@example.test,0.2'),{dataFile:true});assert.equal(parsed.records.length,2);
 const dataset={scope:'self',scopeColumn:'email',fields:[{column:'amount'}],key:'id'};
 assert.deepEqual(selectFileRows(dataset,{operation:'sum',column:'amount'},{email:'a@example.test'},parsed.records),[{sum:'0.3'}]);
 await assert.rejects(parseIsolated('records.csv',Buffer.from('id,id\n1,2'),{dataFile:true}),/不重复/);
 await assert.rejects(parseIsolated('records.csv',Buffer.from('id,name\n1'),{dataFile:true}),/列数/);
});
test('个人文件记录：加密预检、身份过滤、更新撤销旧审核与发布来源',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zz-data-files-')),app=createApp({dataDir:dir});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;let cookie='';
 async function api(p,method='GET',body,status=200){const r=await fetch(origin+'/api'+p,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
 try{
 await api('/register','POST',{email:'owner@example.test',name:'owner',password:'fixture-password',company:'fixture'});
 const base='/workspaces/'+(await api('/me')).workspaces[0].id;
 const aid=(await api(base+'/assistants','POST',{name:'工资记录',mission:'查询本人工资'})).id,ap=base+'/assistants/'+aid;
 for(const url of ['/database','/database.js','/data-files-ui.js'])assert.equal((await fetch(origin+url)).status,200);
 const csv='id,email,amount\n1,owner@example.test,100\n2,other@example.test,999';
 const preview=await api(base+'/data/files/preview','POST',{name:'personal.csv',base64:Buffer.from(csv).toString('base64')});
 assert(!app.db.prepare('SELECT payload FROM data_file_previews').get().payload.includes('other@example.test'));
 const source=await api(base+'/data/files/commit','POST',{previewId:preview.id,confirm:true});
 await api(base+'/data/files/commit','POST',{previewId:preview.id,confirm:true},409);
 const set=await api(base+'/data/datasets','POST',{connection:source.id,assistant:aid,name:'工资记录',table:'records',key:'id',fields:[{column:'amount',label:'金额'}],scope:'self',scopeColumn:'email',aliases:['工资']});
 await api(base+'/data/datasets/'+set.id+'/approve','POST',{revision:1,confirm:true});
 let answer=await api(ap+'/chat','POST',{question:'工资',draft:true,mode:'retrieval'});assert(answer.answer.includes('100'));assert(!answer.answer.includes('999'));assert.equal(answer.historyStored,false);
 await api(ap+'/chat','POST',{question:'去年工资合计',draft:true,mode:'retrieval'},400);
 await api(ap+'/chat','POST',{question:'工资大于200的数量',draft:true,mode:'retrieval'},400);
 const replacement=await api(base+'/data/files/preview','POST',{name:'new.csv',base64:Buffer.from(csv.replace('100','101')).toString('base64')});
 await api(base+'/data/files/commit','POST',{previewId:replacement.id,confirm:true,connection:source.id,revision:1});
 answer=await api(ap+'/chat','POST',{question:'工资',draft:true,mode:'retrieval'});assert.equal(answer.sources.length,0);
 await api(base+'/data/datasets/'+set.id+'/approve','POST',{revision:2,confirm:true});
 answer=await api(ap+'/chat','POST',{question:'工资',draft:true,mode:'retrieval'});assert(answer.answer.includes('101'));
 assert(!app.db.prepare('SELECT payload FROM data_file_rows').get().payload.includes('other@example.test'));
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
