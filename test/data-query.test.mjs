import test from 'node:test';import assert from 'node:assert/strict';
import {compileQuery,normalizeDataset,connectionConfig} from '../modules/data/postgres.mjs';
const catalog={schema:'business',tables:[{name:'orders',columns:[{name:'id',type:'integer'},{name:'email',type:'text'},{name:'department',type:'text'},{name:'company',type:'text'},{name:'amount',type:'numeric'}]}]};
const body={table:'orders',key:'id',name:'订单',fields:[{column:'id',label:'编号'},{column:'amount',label:'金额'}],scope:'self',scopeColumn:'email',tenantColumn:'company',tenantValue:'fixture',aliases:['订单']};
test('参数化数据计划强制本人和企业过滤，输入不能成为SQL',()=>{
 const dataset=normalizeDataset(body,catalog),query=compileQuery(dataset,{filters:[{column:'id',operator:'eq',value:"'; DELETE FROM orders;--"}]},{email:'alice@example.test',departments:[]});
 assert(query.text.includes('"company"::text = $1'));assert(query.text.includes('"email"::text = $2'));
 assert(!query.text.includes('DELETE'));assert(query.values.includes("'; DELETE FROM orders;--"));
 assert.throws(()=>compileQuery(dataset,{sql:'SELECT * FROM orders'},{email:'a',departments:[]}),/自由SQL/);
 assert.throws(()=>compileQuery(dataset,{operation:'sum',column:'email'},{email:'a',departments:[]}),/数值列/);
 assert.throws(()=>compileQuery(dataset,{limit:101},{email:'a',departments:[]}),/1至100/);
});
test('部门映射取当前授权并集，未知字段及无授权拒绝',()=>{
 const dataset=normalizeDataset({...body,scope:'department',scopeColumn:'department',departments:[{id:'a',value:'sales'},{id:'b',value:'finance'}]},catalog);
 const query=compileQuery(dataset,{operation:'count'},{email:'x',departments:['a']});
 assert.deepEqual(query.values,['fixture',['sales'],50]);assert(query.text.includes('ANY($2::text[])'));
 assert.throws(()=>compileQuery(dataset,{}, {email:'x',departments:[]}),/没有可查询/);
 assert.throws(()=>normalizeDataset({...body,fields:[{column:'password',label:'secret'}]},catalog),/字段/);
 assert.throws(()=>connectionConfig({host:'database.example.com',database:'x',user:'r',tls:false}),/TLS/);
});
