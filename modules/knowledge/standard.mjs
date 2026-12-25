import {id,now,str,fail} from '../core/values.mjs';
import {sourceStamp,validDependencies} from '../wiki/sources.mjs';
export const normalizedQuestion=q=>q.normalize('NFKC').toLowerCase().replace(/[\s?？。.!！]+/g,'');
export function installStandards(db){db.exec('CREATE TABLE IF NOT EXISTS standard_answers(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,question TEXT NOT NULL,aliases TEXT NOT NULL,answer TEXT NOT NULL,deps TEXT NOT NULL,quotes TEXT NOT NULL,revision INTEGER NOT NULL,reviewed INTEGER NOT NULL,updated TEXT NOT NULL)');}
export function standardAllowed(get,t,a,d,role,user){const row=get('SELECT * FROM standard_answers WHERE id=? AND tenant=? AND assistant=? AND revision=? AND reviewed=1',d.id.slice(9),t,a,d.version);return !!row&&validDependencies(get,t,a,JSON.parse(row.deps),role,user);}
export function standardDocuments({get,all},t,a){return all('SELECT * FROM standard_answers WHERE tenant=? AND assistant=? AND reviewed=1',t,a).map(row=>({id:'standard:'+row.id,name:row.question,question:row.question,aliases:JSON.parse(row.aliases),answer:row.answer,kind:'standard',version:row.revision,deps:JSON.parse(row.deps),access:JSON.parse(row.deps).some(d=>d.access==='admin')?'admin':'all',text:row.answer+'\n原文依据：\n'+JSON.parse(row.quotes).map(q=>q.quote).join('\n')})).filter(d=>standardAllowed(get,t,a,d,'owner'));}
export function createStandardRoutes({get,all,run,docs,edit,audit}){return ({t,aid,u,m,p,method,body})=>{
 edit(m);const key=p[6];
 if(method==='GET')return all('SELECT * FROM standard_answers WHERE tenant=? AND assistant=? ORDER BY updated DESC',t,aid).map(row=>({...row,aliases:JSON.parse(row.aliases),quotes:JSON.parse(row.quotes),deps:undefined,valid:validDependencies(get,t,aid,JSON.parse(row.deps),m.role,u.id)}));
 const old=key&&get('SELECT * FROM standard_answers WHERE id=? AND tenant=? AND assistant=?',key,t,aid);
 if(key&&!old)fail(404,'标准答案不存在');
 if(old&&body.revision!==old.revision)fail(409,'标准答案已变化，请刷新');
 if(method==='DELETE'){if(!old)fail(404,'标准答案不存在');run('DELETE FROM standard_answers WHERE id=?',old.id);audit(t,u.id,'撤销标准答案');return {ok:true};}
 if(method==='POST'&&p[7]==='review'){
  if(!old)fail(404,'标准答案不存在');
  if(body.confirm!==true||!validDependencies(get,t,aid,JSON.parse(old.deps),m.role,u.id))fail(409,'请核对标准答案和有效原文');
  run('UPDATE standard_answers SET reviewed=1,updated=? WHERE id=?',now(),old.id);audit(t,u.id,'审核标准答案；仍需助手验收发布');return {ok:true};
 }
 if(method==='POST'||method==='PUT'){
  if(!old&&get('SELECT COUNT(*) n FROM standard_answers WHERE tenant=? AND assistant=?',t,aid).n>=100)fail(400,'每个助手最多100条标准答案');
  if(body.aliases!==undefined&&!Array.isArray(body.aliases))fail(400,'标准答案别名格式无效');
  const question=str(body.question,500),answer=str(body.answer,4000),aliases=(body.aliases||[]).map(q=>str(q,500));
  if(aliases.length>20||/\[\d+\]/.test(answer))fail(400,'最多20个别名，答案正文无需填写引用编号');
  const originals=docs(t,aid);if(!Array.isArray(body.evidence)||!body.evidence.length||body.evidence.length>12)fail(400,'请提供1至12条原文依据');
  const evidence=body.evidence.map(e=>{const doc=originals.find(d=>d.id===e.document),quote=str(e.quote,4000);if(!doc||!doc.text.includes(quote))fail(400,'标准答案的原文依据无效');return {document:doc.id,quote,source:sourceStamp(doc)};});
  const deps=[...new Map(evidence.map(e=>[e.document,e.source])).values()],sid=old?.id||id(),revision=(old?.revision||0)+1;
  const triggers=[question,...aliases].map(normalizedQuestion);
  if(triggers.some(q=>!q))fail(400,'标准问题不能为空');
  for(const other of all('SELECT id,question,aliases FROM standard_answers WHERE tenant=? AND assistant=?',t,aid))if(other.id!==sid&&[other.question,...JSON.parse(other.aliases)].some(q=>triggers.includes(normalizedQuestion(q))))fail(409,'已有相同问题或别名的标准答案');
  run('INSERT INTO standard_answers VALUES(?,?,?,?,?,?,?,?,?,0,?) ON CONFLICT(id) DO UPDATE SET question=excluded.question,aliases=excluded.aliases,answer=excluded.answer,deps=excluded.deps,quotes=excluded.quotes,revision=excluded.revision,reviewed=0,updated=excluded.updated',sid,t,aid,question,JSON.stringify(aliases),answer,JSON.stringify(deps),JSON.stringify(evidence),revision,now());audit(t,u.id,'保存标准答案草稿');return {id:sid,revision};
 }fail(405,'不支持此操作');
};}
