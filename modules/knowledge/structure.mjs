import { fail, str } from '../core/values.mjs';
import { randomUUID } from 'node:crypto';
import { chatWithTools } from '../models/provider.mjs';
import { assertModelPolicy } from '../security/model-policy.mjs';
import { assertSourceDestination } from '../security/classification.mjs';
import { sourceStamp, validDependencies } from '../wiki/sources.mjs';
import { transaction } from '../storage/sqlite.mjs';

export const emptyStructure = () => ({ ontology: { types: [], relations: [], concepts: [] }, graph: { entities: [], relations: [] } });
export function installStructureSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS knowledge_structures(tenant TEXT,assistant TEXT,revision INTEGER NOT NULL,body TEXT NOT NULL,reviewed INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(tenant,assistant));
    CREATE TABLE IF NOT EXISTS structure_items(tenant TEXT,assistant TEXT,id TEXT,version INTEGER,kind TEXT,name TEXT,text TEXT,meta TEXT,deps TEXT,PRIMARY KEY(tenant,assistant,id));`);
}
const key = v => { const s = str(v, 80); if (!/^[\w-]+$/.test(s)) fail(400, '对象标识只能包含字母、数字、下划线和短横线'); return s; };
function list(v, max) { if (!Array.isArray(v) || v.length > max) fail(400, '知识结构数组无效或超出数量限制'); return v; }
function objects(v,max){return list(v,max).map(x=>{if(!x||typeof x!=='object'||Array.isArray(x))fail(400,'知识结构格式无效');return x;});}
function unique(items) { if (new Set(items.map(x => x.id)).size !== items.length) fail(400, '知识结构中存在重复标识'); return items; }
const aliases = v => [...new Set(list(v || [], 12).map(x => str(x, 80)))];
export function normalizeStructure(value, documents) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400,'知识结构格式无效');
  const byDoc = new Map(documents.filter(d => !d.id.startsWith('wiki:') && !d.id.startsWith('structure:')).map(d => [d.id, d]));
  function evidence(input) {
    const entries = objects(input, 4).map(e => {
      const d = byDoc.get(e.document), quote = str(e.quote, 4000);
      if (!d || !d.text.includes(quote)) fail(400, '关系或概念的原文依据不存在，请选择当前资料中的原句');
      return { document: d.id, quote, source: sourceStamp(d) };
    });
    if (!entries.length) fail(400, '每个概念或关系至少需要一条原文依据');
    return entries;
  }
  const o = value?.ontology || {}, g = value?.graph || {};
  const types = unique(objects(o.types || [], 80).map(x => ({id:key(x.id),label:str(x.label,80)})));
  const typeIds = new Set(types.map(x => x.id));
  const relations = unique(objects(o.relations || [], 80).map(x => {
    if (!typeIds.has(x.fromType) || !typeIds.has(x.toType)) fail(400, '关系定义引用了不存在的对象类型');
    return {id:key(x.id),label:str(x.label,80),fromType:x.fromType,toType:x.toType};
  }));
  const concepts = unique(objects(o.concepts || [], 80).map(x => ({id:key(x.id),label:str(x.label,80),aliases:aliases(x.aliases),definition:str(x.definition,3000),evidence:evidence(x.evidence)})));
  const entities = unique(objects(g.entities || [], 300).map(x => {
    if (!typeIds.has(x.type)) fail(400, '实体引用了不存在的对象类型');
    return {id:key(x.id),label:str(x.label,100),type:x.type,aliases:aliases(x.aliases)};
  }));
  const nodes = new Map(entities.map(x => [x.id,x])), predicates = new Map(relations.map(x => [x.id,x]));
  const edges = unique(objects(g.relations || [], 500).map(x => {
    const from = nodes.get(x.from), to = nodes.get(x.to), type = predicates.get(x.type);
    if (!from || !to || !type || from.type !== type.fromType || to.type !== type.toType)
      fail(400, '关系两端的实体类型不符合本体定义');
    const proof = evidence(x.evidence), text = proof.map(e => e.quote).join('\n');
    if ([from,to].some(n => ![n.label,...n.aliases].some(name => text.includes(name))))
      fail(400, '关系原句必须包含两端实体的名称或别名；关系含义仍需人工核对');
    return {id:key(x.id),from:x.from,to:x.to,type:x.type,statement:str(x.statement,2000),evidence:proof};
  }));
  return {ontology:{types,relations,concepts},graph:{entities,relations:edges}};
}
export function structureItems(body, revision) {
  const nodes = new Map(body.graph.entities.map(x => [x.id,x])), predicates = new Map(body.ontology.relations.map(x => [x.id,x]));
  function item(kind, value, name, text, meta) {
    const deps = [...new Map(value.evidence.map(e => [e.document,e.source])).values()];
    return {id:`structure:${kind}:${value.id}`,version:revision,kind,name,
      text:text+'\n原文依据：\n'+value.evidence.map(e => `${e.source.name} v${e.source.version}：${e.quote}`).join('\n'),
      access:deps.some(x => x.access==='admin')?'admin':'all',meta,deps};
  }
  return [
    ...body.ontology.concepts.map(c => item('ontology',c,'业务概念 · '+c.label,`${c.label}：${c.definition}\n别名：${c.aliases.join('、')}`,{label:c.label,aliases:c.aliases})),
    ...body.graph.relations.map(e => {
      const from = nodes.get(e.from),to = nodes.get(e.to),type = predicates.get(e.type);
      return item('graph',e,`${from.label} → ${type.label} → ${to.label}`,`${from.label} —${type.label}→ ${to.label}\n${e.statement}`,{from,to,relation:type.label});
    }),
  ];
}
export function structuredAllowed(get,t,aid,d,role,user) {
  const row = get('SELECT i.deps,s.reviewed,s.revision FROM structure_items i JOIN knowledge_structures s ON s.tenant=i.tenant AND s.assistant=i.assistant WHERE i.tenant=? AND i.assistant=? AND i.id=? AND i.version=?',t,aid,d.id,d.version);
  return !!row && row.reviewed===row.revision && validDependencies(get,t,aid,JSON.parse(row.deps),role,user);
}
export function structuredDocuments({all,get},t,aid) {
  return all('SELECT * FROM structure_items WHERE tenant=? AND assistant=? ORDER BY id',t,aid)
    .map(x => ({id:x.id,version:x.version,kind:x.kind,name:x.name,text:x.text,meta:JSON.parse(x.meta),deps:JSON.parse(x.deps),category:x.kind,access:JSON.parse(x.deps).some(d=>d.access==='admin')?'admin':'all'}))
    .filter(x => structuredAllowed(get,t,aid,x,'owner'));
}
export function saveStructure({get,run},t,aid,body,revision) {
  const prior=get('SELECT revision FROM knowledge_structures WHERE tenant=? AND assistant=?',t,aid);
  if ((prior?.revision||0)!==revision) fail(409,'知识结构已变化，请刷新后编辑');
  run('INSERT INTO knowledge_structures VALUES(?,?,?,?,0) ON CONFLICT(tenant,assistant) DO UPDATE SET revision=excluded.revision,body=excluded.body,reviewed=0',t,aid,revision+1,JSON.stringify(body));
  run('DELETE FROM structure_items WHERE tenant=? AND assistant=?',t,aid);
  return revision+1;
}
// AI-suggested concepts and relations. The model reads one document at a time and proposes candidates, each with the
// sentence it rests on; a candidate whose sentence is not in the document word for word, or whose relation sentence
// does not name both ends, is dropped. Nothing is stored: people pick candidates, which then join the draft structure
// (unreviewed) and still go through the usual review and acceptance.
export const SUGGEST_LIMITS = Object.freeze({ documents: 5, chars: 12000, concepts: 8, relations: 12 });
export function suggestionPrompt(name, text) {
  return [
    {role:'system',content:'你在帮公司整理知识库里的“业务概念”和“关系”。只根据下面这份资料，找出：\n'
      +'1. 业务概念：资料里定义或解释过的说法（例如“可用库存”“调达LT”），给出定义和资料里出现的别名。\n'
      +'2. 关系：两样具体东西之间的关系（例如“某供应商 供应 某部件”“某部件 用于 某机型”），写明两端的名称和类型。\n'
      +'每一条都必须附上资料里的一句原句（逐字复制，不要改写），关系的原句里要同时出现两端的名称。资料里没有的不要编。\n'
      +'只回答一个 JSON：{"concepts":[{"label":"","aliases":[],"definition":"","quote":""}],"relations":[{"from":"","fromType":"","relation":"","to":"","toType":"","statement":"","quote":""}]}。'
      +'最多 '+SUGGEST_LIMITS.concepts+' 个概念、'+SUGGEST_LIMITS.relations+' 条关系；没有就给空数组。'},
    {role:'user',content:'资料名：'+name+'\n\n'+text},
  ];
}
// The first JSON object in a reply: code fences, a sentence before or after it, or a second object are ignored.
function firstObject(text) {
  const s=String(text||'').replace(/<think>[\s\S]*?<\/think>/g,'');
  for(let start=s.indexOf('{');start>=0;start=s.indexOf('{',start+1)){
    let depth=0,quoted=false,escaped=false;
    for(let i=start;i<s.length;i++){
      const c=s[i];
      if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}
      if(c==='"')quoted=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){try{return JSON.parse(s.slice(start,i+1));}catch{break;}}
    }
  }
  return null;
}
export function readSuggestions(reply, doc) {
  const v=firstObject(reply);
  const out=[];let dropped=0;
  const text=s=>typeof s==='string'?s.trim():'';
  const quoted=q=>q.length>=4&&q.length<=4000&&doc.text.includes(q);
  for(const c of Array.isArray(v?.concepts)?v.concepts.slice(0,SUGGEST_LIMITS.concepts):[]){
    const label=text(c?.label).slice(0,80),quote=text(c?.quote),definition=text(c?.definition).slice(0,3000);
    if(!label||!definition||!quoted(quote)){dropped++;continue;}
    const aliases=[...new Set((Array.isArray(c.aliases)?c.aliases:[]).map(text).filter(a=>a&&a!==label).map(a=>a.slice(0,80)))].slice(0,12);
    out.push({kind:'concept',label,aliases,definition,document:doc.id,documentName:doc.name,quote});
  }
  for(const r of Array.isArray(v?.relations)?v.relations.slice(0,SUGGEST_LIMITS.relations):[]){
    const from=text(r?.from).slice(0,100),to=text(r?.to).slice(0,100),relation=text(r?.relation).slice(0,80),quote=text(r?.quote);
    const fromType=text(r?.fromType).slice(0,80)||'对象',toType=text(r?.toType).slice(0,80)||'对象';
    if(!from||!to||!relation||from===to||!quoted(quote)||!quote.includes(from)||!quote.includes(to)){dropped++;continue;}
    out.push({kind:'relation',from,fromType,relation,to,toType,statement:text(r?.statement).slice(0,2000)||quote.slice(0,2000),document:doc.id,documentName:doc.name,quote});
  }
  return {candidates:out,dropped,unread:!v||(!Array.isArray(v.concepts)&&!Array.isArray(v.relations))};
}
// Adds picked candidates to a structure body: types, entities and relation kinds are matched by name and created
// when missing; a concept whose name is already there is left alone.
export function adoptCandidates(structure, candidates) {
  const s=structuredClone(structure),uid=()=>randomUUID();
  let added=0;
  const typeOf=label=>{let t=s.ontology.types.find(x=>x.label===label);if(!t){t={id:uid(),label};s.ontology.types.push(t);}return t;};
  const entityOf=(label,type)=>{let e=s.graph.entities.find(x=>x.type===type.id&&(x.label===label||x.aliases.includes(label)));if(!e){e={id:uid(),label,type:type.id,aliases:[]};s.graph.entities.push(e);}return e;};
  for(const c of candidates){
    if(c.kind==='concept'){
      if(s.ontology.concepts.some(x=>x.label===c.label))continue;
      s.ontology.concepts.push({id:uid(),label:c.label,aliases:c.aliases||[],definition:c.definition,evidence:[{document:c.document,quote:c.quote}]});added++;
    }
    if(c.kind==='relation'){
      const ft=typeOf(c.fromType),tt=typeOf(c.toType),from=entityOf(c.from,ft),to=entityOf(c.to,tt);
      let kind=s.ontology.relations.find(x=>x.label===c.relation&&x.fromType===ft.id&&x.toType===tt.id);
      if(!kind){kind={id:uid(),label:c.relation,fromType:ft.id,toType:tt.id};s.ontology.relations.push(kind);}
      if(s.graph.relations.some(x=>x.from===from.id&&x.to===to.id&&x.type===kind.id))continue;
      s.graph.relations.push({id:uid(),from:from.id,to:to.id,type:kind.id,statement:c.statement,evidence:[{document:c.document,quote:c.quote}]});added++;
    }
  }
  return {structure:s,added};
}
export function createStructureRoutes(ctx) {
  const {db,get,run,docs,edit,audit}=ctx;
  return async ({t,aid,u,m,p,method,body}) => {
    edit(m);
    const row=get('SELECT * FROM knowledge_structures WHERE tenant=? AND assistant=?',t,aid);
    if (method==='GET' && !p[6]) {
      const structure=row?JSON.parse(row.body):emptyStructure();
      const items=row?structureItems(structure,row.revision):[];
      return {revision:row?.revision||0,reviewed:!!row&&row.reviewed===row.revision,structure,validItems:items.filter(x=>validDependencies(get,t,aid,x.deps,m.role,u.id)).length,totalItems:items.length};
    }
    if (method==='PUT' && !p[6]) {
      const normalized=normalizeStructure(body.structure,docs(t,aid));
      return transaction(db,()=>{const revision=saveStructure(ctx,t,aid,normalized,body.revision);audit(t,u.id,'保存本体与关系草稿；旧结构已失效');return {revision};});
    }
    if (method==='POST' && p[6]==='suggest') {
      const ids=Array.isArray(body.documents)?[...new Set(body.documents.map(x=>str(String(x),100)))]:[];
      if(!ids.length||ids.length>SUGGEST_LIMITS.documents)fail(400,'请选择 1 到 '+SUGGEST_LIMITS.documents+' 份资料');
      const all=docs(t,aid).filter(d=>!d.id.startsWith('wiki:')&&!d.id.startsWith('structure:'));
      const chosen=ids.map(id=>all.find(d=>d.id===id)||fail(400,'资料不存在或已变化，请刷新后重选'));
      const conf=(()=>{try{return JSON.parse(get('SELECT model FROM tenants WHERE id=?',t)?.model||'{}');}catch{return {};}})();
      if(!conf.baseUrl||!conf.model)fail(409,'尚未配置模型');
      const assistantConfig=JSON.parse(get('SELECT config FROM assistants WHERE id=? AND tenant=?',aid,t)?.config||'{}');
      assertModelPolicy(conf,assistantConfig);
      if(conf.mode==='cloud'&&body.allowCloud!==true)fail(409,'模型在云端：所选资料的正文会发送到云端模型，请确认后再提取');
      assertSourceDestination(get,t,aid,chosen,conf);
      ctx.rate('structure-suggest:'+t,5);
      const secret=conf.secret?ctx.vault.open(conf.secret):'';
      const candidates=[],unread=[],cut=[];let dropped=0;
      for(const d of chosen){
        ctx.rate('model:'+t,ctx.governance?.settings?.(t)?.modelRequestsPerMinute||30);
        // Reading a whole document and writing every candidate out takes more room than an answer does; a model that
        // thinks first (seen with DeepSeek) otherwise spends the company's usual allowance before writing anything.
        const room=Math.max(conf.outputTokens||4096,Math.min(12000,(conf.contextTokens||32768)-8192));
        const reply=await chatWithTools({...conf,outputTokens:room},secret,suggestionPrompt(d.name,d.text.slice(0,SUGGEST_LIMITS.chars)),[],{timeout:120000});
        const read=readSuggestions(reply.content,d);candidates.push(...read.candidates);dropped+=read.dropped;
        if(read.unread){unread.push(d.name);if(reply.truncated)cut.push(d.name);
          // Off unless the operator asks for it (the reply can hold company text): how to find out why nothing came back.
          if(process.env.ZHIZHU_LOG_REFUSED_ANSWERS==='1')console.error(JSON.stringify({event:'structure_suggest_unread',document:d.name,truncated:!!reply.truncated,reply:String(reply.content||'').slice(0,3000)}));}
      }
      audit(t,u.id,'让模型从 '+chosen.length+' 份资料提取概念和关系候选：'+candidates.length+' 条（丢弃原句对不上的 '+dropped+' 条）');
      return {candidates,dropped,unread,cut,looked:chosen.length,truncated:chosen.filter(d=>d.text.length>SUGGEST_LIMITS.chars).map(d=>d.name)};
    }
    if (method==='POST' && p[6]==='adopt') {
      if(!Array.isArray(body.candidates)||!body.candidates.length||body.candidates.length>100)fail(400,'请选择要加入的候选');
      const current=row?JSON.parse(row.body):emptyStructure();
      const {structure,added}=adoptCandidates(current,body.candidates.filter(c=>c&&typeof c==='object').map(c=>({...c,kind:c.kind==='relation'?'relation':'concept',aliases:Array.isArray(c.aliases)?c.aliases:[]})));
      if(!added)fail(409,'所选候选已经都在结构里了');
      const normalized=normalizeStructure(structure,docs(t,aid));
      return transaction(db,()=>{const revision=saveStructure(ctx,t,aid,normalized,body.revision);audit(t,u.id,'把 '+added+' 条 AI 候选加入本体与关系草稿；需审核后才用于回答');return {revision,added};});
    }
    if (method==='POST' && p[6]==='review') {
      if (!row || body.revision!==row.revision || body.reviewed!==true) fail(409,'请核对当前结构和原文并确认审核');
      const items=structureItems(JSON.parse(row.body),row.revision);
      if (!items.length || items.some(x=>!validDependencies(get,t,aid,x.deps,m.role,u.id))) fail(409,'结构为空或原文已变化，请重新保存并核对');
      return transaction(db,()=>{
        run('DELETE FROM structure_items WHERE tenant=? AND assistant=?',t,aid);
        for(const x of items)run('INSERT INTO structure_items VALUES(?,?,?,?,?,?,?,?,?)',t,aid,x.id,x.version,x.kind,x.name,x.text,JSON.stringify(x.meta),JSON.stringify(x.deps));
        run('UPDATE knowledge_structures SET reviewed=revision WHERE tenant=? AND assistant=?',t,aid);
        audit(t,u.id,'审核本体与关系；仍需助手验收发布');return {ok:true,assistantPublicationRequired:true};
      });
    }
    fail(405,'不支持此知识结构操作');
  };
}
