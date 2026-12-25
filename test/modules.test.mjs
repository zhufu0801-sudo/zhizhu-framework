import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {computeEngineFingerprint,engineFiles} from '../modules/core/engine.mjs';
import {staticFiles} from '../modules/core/static-files.mjs';
import {createConversationService} from '../modules/conversations/service.mjs';
const root=path.resolve(import.meta.dirname,'..');
test('模块资产白名单完整且浏览器模块依赖可访问',()=>{
 for(const file of Object.values(staticFiles)){
  const full=path.join(root,'public',file);assert(fs.existsSync(full),file);
  if(file.endsWith('.js'))for(const match of fs.readFileSync(full,'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)){
   const dependency=path.posix.normalize(path.posix.join(path.posix.dirname(file),match[1]));
   assert(Object.values(staticFiles).includes(dependency),dependency);
  }
 }
});
test('嵌套业务模块修改使引擎指纹变化；运行数据不参与指纹',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'engine-modules-'));
 try{for(const file of engineFiles(root)){fs.mkdirSync(path.dirname(path.join(dir,file)),{recursive:true});fs.copyFileSync(path.join(root,file),path.join(dir,file));}
 const before=computeEngineFingerprint(dir);fs.writeFileSync(path.join(dir,'runtime-data.json'),'changed');assert.equal(computeEngineFingerprint(dir),before);
 fs.appendFileSync(path.join(dir,'modules/conversations/service.mjs'),'\n// changed');assert.notEqual(computeEngineFingerprint(dir),before);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('异步检索适配器仅收到有权限的资料，处理中撤权阻断回答存储',async()=>{
 let revoked=false,writes=0,seen;
 const docs=[{id:'public',text:'public',version:1},{id:'secret',text:'secret',version:1}];
 const service=createConversationService({get(){},run(){writes++},vault:{},rate(){},snapshot:()=>({config:{grounded:true},docs}),allowed:(t,a,d)=>d.id==='public'&&!revoked,member:()=>({role:'member'}),edit(){},retriever:{async search({documents}){seen=documents;revoked=true;return documents}}});
 await assert.rejects(()=>service.answer('tenant','user',{role:'member'},{id:'assistant'},{question:'policy',mode:'retrieval',draft:true}),/权限/);
 assert.deepEqual(seen,[docs[0]]);assert.equal(writes,0);
});
