import {fail} from '../core/values.mjs';
export function assertSourceDestination(get,t,aid,sources,config){
 if(config.mode!=='cloud')return;
 const ids=new Set();
 for(const s of sources){
   if(s.id.startsWith('standard:')){
     const row=get('SELECT deps FROM standard_answers WHERE id=? AND tenant=? AND assistant=? AND revision=? AND reviewed=1',s.id.slice(9),t,aid,s.version);
     if(!row)fail(409,'来源已失效');for(const d of JSON.parse(row.deps))ids.add(d.id);continue;
   }
   if(s.id.startsWith('database:')){
     const row=get('SELECT body FROM data_sets WHERE id=? AND tenant=? AND assistant=?',s.id.slice(9),t,aid);
     if(!row||JSON.parse(row.body).classification==='restricted')fail(403,'机密资料禁止发送到云端模型或嵌入服务');
     continue;
   }
   if(s.id.startsWith('wiki:')){
     const v=get('SELECT snapshot FROM wiki_versions WHERE page=? AND tenant=? AND assistant=? AND version=?',s.id.slice(5),t,aid,s.version);
     if(!v)fail(409,'来源已失效');
     for(const d of JSON.parse(v.snapshot).deps)ids.add(d.id);
   }else if(s.id.startsWith('structure:')){
     const row=get('SELECT deps FROM structure_items WHERE tenant=? AND assistant=? AND id=? AND version=?',t,aid,s.id,s.version);
     if(!row)fail(409,'来源已失效');
     for(const d of JSON.parse(row.deps))ids.add(d.id);
   }else ids.add(s.id);
 }
 for(const id of ids)if(get('SELECT level FROM doc_classifications WHERE tenant=? AND doc=?',t,id)?.level==='restricted')fail(403,'机密资料禁止发送到云端模型或嵌入服务');
}
export function assertNoCloudSecrets(config,body){
 if(config.mode!=='cloud'||!body)return;
 // A Responses API reasoning item returns as an opaque encrypted string produced by the model
 // service itself; random text of that length can resemble a key, so it is not scanned.
 const text=JSON.stringify(body,(key,value)=>key==='encrypted_content'?undefined:value);
 if(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{20,}|\bAKIA[A-Z0-9]{16}\b|Bearer\s+[A-Za-z0-9._~+/=-]{24,}/i.test(text))fail(403,'检测到疑似凭据，已阻止向云端发送');
}
