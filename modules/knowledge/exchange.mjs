import {id,now,str,enumOf,fail,hash} from '../core/values.mjs';
import {transaction} from '../storage/sqlite.mjs';
import {validateEndpoint,modelRequest} from '../models/provider.mjs';
import {sourceStamp} from '../wiki/sources.mjs';
import {emptyStructure,normalizeStructure,saveStructure} from './structure.mjs';
import {expiry} from './quality.mjs';

export const bundleFormat='zhizhu-knowledge-v1';
export function installExchangeSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS knowledge_connections(tenant TEXT,assistant TEXT,config TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(tenant,assistant));
    CREATE TABLE IF NOT EXISTS knowledge_previews(id TEXT PRIMARY KEY,tenant TEXT,assistant TEXT,actor TEXT,payload TEXT NOT NULL,expires INTEGER NOT NULL,result TEXT);
    CREATE TABLE IF NOT EXISTS knowledge_origins(tenant TEXT,doc TEXT,body TEXT NOT NULL,PRIMARY KEY(tenant,doc));`);
}
function array(v,max) {if(!Array.isArray(v)||v.length>max)fail(400,'知识包数组无效或超出数量限制');return v;}
function objects(v,max){return array(v,max).map(x=>{if(!x||typeof x!=='object'||Array.isArray(x))fail(400,'知识包格式无效');return x;});}
function identifier(v){const s=str(v,100);if(!/^[\w-]+$/.test(s))fail(400,'知识包标识无效');return s;}
export function normalizeBundle(value) {
  if(value?.format!==bundleFormat)fail(400,'不支持的知识包格式');
  if(Buffer.byteLength(JSON.stringify(value))>4*1024*1024)fail(413,'知识包最多4MB');
  const documents=objects(value.documents,100).map(d=>({
    id:identifier(d.id),name:str(d.name,100),text:str(d.text,600000),
    category:str(d.category||'导入资料',80),access:enumOf(d.access||'all',['all','admin']),
    classification:enumOf(d.classification||'internal',['internal','restricted']),
    departmentRestricted:!!d.departmentRestricted,expires:expiry(d.expires),
    version:1,
  }));
  if(!documents.length)fail(400,'知识包必须包含原文资料');
  if(new Set(documents.map(d=>d.id)).size!==documents.length||new Set(documents.map(d=>hash(d.text))).size!==documents.length)fail(400,'知识包包含重复标识或相同原文');
  const structure=normalizeStructure(value.structure||emptyStructure(),documents);
  const ids=new Set(documents.map(d=>d.id));
  const wiki=objects(value.wiki||[],100).map(w=>{
    const sources=[...new Set(array(w.sources,12).map(identifier))];
    if(!sources.length||sources.some(s=>!ids.has(s)))fail(400,'Wiki 必须引用包内原文');
    return {title:str(w.title,100),body:str(w.body,30000),sources};
  });
  return {format:bundleFormat,documents,structure,wiki};
}
// Namespaced identifiers preserve separate entities with the same display name.
export function remapStructure(structure,map,documents,prefix='') {
  const b=structuredClone(structure), k=x=>prefix?prefix+hash(x).slice(0,16):x;
  for(const t of b.ontology.types)t.id=k(t.id);
  for(const r of b.ontology.relations){r.id=k(r.id);r.fromType=k(r.fromType);r.toType=k(r.toType);}
  for(const e of b.graph.entities){e.id=k(e.id);e.type=k(e.type);}
  for(const e of b.graph.relations){e.id=k(e.id);e.from=k(e.from);e.to=k(e.to);e.type=k(e.type);}
  for(const c of b.ontology.concepts)c.id=k(c.id);
  for(const x of [...b.ontology.concepts,...b.graph.relations])x.evidence=x.evidence.map(e=>({document:map.get(e.document),quote:e.quote}));
  return normalizeStructure(b,documents);
}
export function createExchangeRoutes(ctx) {
  const {db,get,all,run,docs,edit,owner,member,assistant,vault,rate,audit}=ctx;
  function preview(t,aid,u,bundle,origins={}) {
    run('DELETE FROM knowledge_previews WHERE expires<?',Date.now());
    if(get('SELECT COUNT(*) n FROM knowledge_previews WHERE tenant=? AND result IS NULL',t).n>=20)fail(429,'待核对的知识包过多，请稍后重试');
    const payload=normalizeBundle(bundle),pid=id();
    run('INSERT INTO knowledge_previews VALUES(?,?,?,?,?,?,NULL)',pid,t,aid,u.id,JSON.stringify({bundle:payload,origins}),Date.now()+30*60*1000);
    return {id:pid,expiresInMinutes:30,bundle:payload,origins};
  }
  return async ({t,aid,u,m,p,method,body})=>{
    edit(m);
    const action=p[6];
    if(action==='export'&&method==='GET'){
      const originals=docs(t,aid), available=new Set(originals.map(d=>d.id));
      const row=get('SELECT body FROM knowledge_structures WHERE tenant=? AND assistant=?',t,aid);
      const structure=row?JSON.parse(row.body):emptyStructure();
      // Stale references must be repaired before an interoperable export.
      normalizeStructure(structure,originals);
      const wiki=all('SELECT title,body,deps FROM wiki_pages WHERE tenant=? AND assistant=? AND archived=0 AND body<>?',t,aid,'')
        .map(w=>({title:w.title,body:w.body,sources:JSON.parse(w.deps).map(d=>d.id)}));
      if(wiki.some(w=>w.sources.some(s=>!available.has(s))))fail(409,'部分 Wiki 来源已删除，请修复或归档后导出');
      const bundle={format:bundleFormat,documents:originals,structure,wiki};
      normalizeBundle(bundle);
      return bundle;
    }
    if(action==='preview'&&method==='POST'){rate('knowledge-import:'+t,15);return preview(t,aid,u,body.bundle);}
    if(action==='commit'&&method==='POST'){
      if(body.reviewed!==true)fail(400,'请核对原文、权限和派生草稿后确认导入');
      const row=get('SELECT * FROM knowledge_previews WHERE id=? AND tenant=? AND assistant=? AND actor=?',body.previewId,t,aid,u.id);
      if(!row||row.expires<Date.now())fail(409,'导入预览已过期，请重新预览');
      if(row.result)return JSON.parse(row.result);
      const access=enumOf(body.access||'admin',['admin','all']), {bundle,origins}=JSON.parse(row.payload);
      return transaction(db,()=>{
        const current=docs(t,aid), currentHashes=new Set(current.map(d=>hash(d.text)));
        if(current.length+bundle.documents.length>300)fail(400,'助手资料数量最多300份');
        if(bundle.documents.some(d=>currentHashes.has(hash(d.text))))fail(409,'原文已存在；请更新现有资料，不重复导入');
        if(get('SELECT COUNT(*) n FROM wiki_pages WHERE tenant=? AND assistant=? AND archived=0',t,aid).n+bundle.wiki.length>100)fail(400,'Wiki 页面数量最多100');
        const map=new Map(),imported=[];
        for(const d of bundle.documents){
          const did=id(),local={...d,id:did,access:access==='admin'||d.access==='admin'?'admin':'all'};
          map.set(d.id,did);imported.push(local);
          run('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,0,?)',did,t,aid,d.name,d.category,local.access,d.text,1,now());
          if(d.expires)run('INSERT INTO doc_policies VALUES(?,?,?)',t,did,d.expires);
          if(d.departmentRestricted)run('INSERT INTO doc_scope VALUES(?,?,1)',t,did);
          run('INSERT INTO doc_classifications VALUES(?,?,?)',t,did,d.classification);
          run('INSERT INTO knowledge_origins VALUES(?,?,?)',t,did,JSON.stringify(origins[d.id]||{kind:'package',sourceId:d.id,importedAt:now()}));
        }
        const incoming=remapStructure(bundle.structure,map,imported,'i'+id().slice(0,8)+'_');
        if(incoming.ontology.concepts.length||incoming.graph.entities.length||incoming.ontology.types.length){
          const prior=get('SELECT * FROM knowledge_structures WHERE tenant=? AND assistant=?',t,aid),merged=prior?JSON.parse(prior.body):emptyStructure();
          for(const group of ['ontology','graph'])for(const key of Object.keys(merged[group]))merged[group][key].push(...incoming[group][key]);
          // Validate quotas/types without silently refreshing the old source stamps.
          const checkDocs=[...current,...imported];
          normalizeStructure(merged,checkDocs);
          saveStructure(ctx,t,aid,merged,prior?.revision||0);
        }
        for(const w of bundle.wiki){
          const deps=w.sources.map(s=>sourceStamp(imported.find(d=>d.id===map.get(s))));
          run('INSERT INTO wiki_pages(id,tenant,assistant,title,body,deps,updated) VALUES(?,?,?,?,?,?,?)',id(),t,aid,w.title,w.body,JSON.stringify(deps),now());
        }
        const result={ok:true,documents:imported.map(d=>d.id),wikiDrafts:bundle.wiki.length,reviewRequired:true};
        run('UPDATE knowledge_previews SET result=?,payload=? WHERE id=?',JSON.stringify(result),'{}',row.id);
        audit(t,u.id,'导入已核对的知识包；派生内容仍需审核及助手发布');
        return result;
      });
    }
    if(action==='connection'){
      owner(m);
      const prior=get('SELECT * FROM knowledge_connections WHERE tenant=? AND assistant=?',t,aid),config=prior?JSON.parse(prior.config):null;
      if(method==='GET'){if(!config)return {revision:0};const {secret,...safe}=config;return {...safe,hasKey:!!secret,revision:prior.revision};}
      if(method==='DELETE'){
        run('DELETE FROM knowledge_connections WHERE tenant=? AND assistant=?',t,aid);
        audit(t,u.id,'移除外部知识连接（已导入资料保留）');return {ok:true};
      }
      if(method==='PUT'){
        if(body.revision!==(prior?.revision||0))fail(409,'外部连接已变化，请刷新');
        const next={name:str(body.name,80),mode:enumOf(body.mode,['local','cloud']),baseUrl:str(body.baseUrl,500),knowledgeId:str(body.knowledgeId,100)};
        next.baseUrl=await validateEndpoint(next);
        owner(member(t,u.id));assistant(t,aid);
        const latest=get('SELECT revision FROM knowledge_connections WHERE tenant=? AND assistant=?',t,aid);
        if((latest?.revision||0)!==body.revision)fail(409,'外部连接已变化，请刷新');
        next.secret=body.clearKey?'':body.apiKey?vault.seal(str(body.apiKey,1000)):config?.baseUrl===next.baseUrl?config.secret:'';
        run('INSERT INTO knowledge_connections VALUES(?,?,?,?) ON CONFLICT(tenant,assistant) DO UPDATE SET config=excluded.config,revision=excluded.revision',t,aid,JSON.stringify(next),(prior?.revision||0)+1);
        audit(t,u.id,'配置外部知识检索连接');return {ok:true};
      }
    }
    if(action==='retrieve'&&method==='POST'){
      owner(m);rate('knowledge-retrieve:'+t,10);
      const row=get('SELECT * FROM knowledge_connections WHERE tenant=? AND assistant=?',t,aid);
      if(!row)fail(400,'请先配置外部知识连接');
      const c=JSON.parse(row.config),query=str(body.query,2000);
      let result;
      try{result=await modelRequest(c,vault.open(c.secret),'/retrieval',{knowledge_id:c.knowledgeId,query,retrieval_setting:{top_k:10,score_threshold:0.2}},{timeout:20000});}
      catch(e){if(e.status===400||e.status===403)throw e;fail(502,'外部知识检索失败，请检查服务、协议及连接凭据');}
      owner(member(t,u.id));assistant(t,aid);
      if(get('SELECT config FROM knowledge_connections WHERE tenant=? AND assistant=?',t,aid)?.config!==row.config)fail(409,'外部连接已变化，请重试');
      const records=objects(result?.records,20).map(r=>{
        if(!Number.isFinite(r.score)||r.score<0||r.score>1)fail(502,'外部检索结果的评分无效');
        return r;
      }).filter(r=>r.score>=0.2).sort((a,b)=>b.score-a.score).slice(0,10);
      if(!records.length)fail(422,'外部系统未返回资料');
      const origins={},documents=records.map((r,i)=>{
        if(!Number.isFinite(r.score)||r.score<0||r.score>1)fail(502,'外部检索结果的评分无效');
        const did='record_'+i;
        origins[did]={kind:'http',service:c.name,collection:c.knowledgeId,sourceId:typeof r.metadata?.document_id==='string'?str(r.metadata.document_id,200):did,score:r.score,importedAt:now()};
        return {id:did,name:str(r.title,100),text:str(r.content,600000)};
      });
      return preview(t,aid,u,{format:bundleFormat,documents},origins);
    }
    fail(405,'不支持此知识交换操作');
  };
}
