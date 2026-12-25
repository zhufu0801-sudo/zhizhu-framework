import { assertSourceDestination } from '../security/classification.mjs';
import { assertModelPolicy } from '../security/model-policy.mjs';
import {normalizedQuestion} from './standard.mjs';
import {chunks} from './chunks.mjs';

function mentions(text, term) {
  const escaped=term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return new RegExp((/^[a-z0-9]/i.test(term)?'(?<![a-z0-9])':'')+escaped+(/[a-z0-9]$/i.test(term)?'(?![a-z0-9])':''),'iu').test(text);
}
const names = n => [n.label,...(n.aliases||[])];
export function graphEvidence(question, documents) {
  const edges=documents.filter(d=>d.kind==='graph'), seen=new Set(), selected=[];
  let frontier=new Set();
  for(const d of edges)for(const n of [d.meta.from,d.meta.to])if(names(n).some(name=>mentions(question,name)))frontier.add(n.id);
  for(let hop=1;hop<=2 && frontier.size;hop++) {
    const next=new Set();
    for(const d of edges) {
      if(seen.has(d.id)||(!frontier.has(d.meta.from.id)&&!frontier.has(d.meta.to.id)))continue;
      seen.add(d.id);selected.push({...d,index:1,retrieval:'graph',graphHop:hop});
      next.add(d.meta.from.id);next.add(d.meta.to.id);
      if(selected.length>=6)return selected;
    }
    frontier=next;
  }
  return selected;
}

// The ways a question can be read when the assistant is set to "auto":
//   rag       the original text
//   wiki      reviewed Wiki pages (overviews), the original text when they hold nothing
//   combined  original text plus the reviewed concepts and relations it touches
//   business  live business data (stock, orders, BOM) through the assistant's tools; the text only supports it
export const ROUTE_MODES = Object.freeze(['rag','wiki','combined','business']);
// Words that settle the choice ("strong") and words that only hint at it ("weak": the model is asked, if it may be).
const RELATION=/关系|关联|联系|有关|属于|供应(?!商)|供货|依赖|上游|下游|影响|波及|涉及|断货|缺货|停产|停供|哪些.*(?:用到|使用|受)|関係|関連|所属|つながり|依存|影響|供給|止ま|relationship|related|relation|connect|depend|supplier|suppl(?:y|ies)|affect|impact|runs? out/i;
const SUMMARY=/总结|概述|概要|简介|整体|总体|全貌|要約|まとめ|全体像|概略|summary|summari[sz]e|overview|outline/i;
const BUSINESS=/库存|在库|订单|受注|注文|发货|出荷|入库|采购单|発注|BOM|部件表|部品表|物料清单|欠品|缺件|断货|缺货|交期|納期|stock|inventory|orders?\b|shipment|bill of materials|backorder/i;
// A question about the rules for orders or stock ("who approves an order over …") is about documents, not live data.
const RULE=/规定|规则|制度|规程|审批|批准|手续|規程|規定|ルール|承認|手順|決まり|policy|rule|approv/i;
const PROCESS=/流程|步骤|从头到尾|全过程|怎么走|讲讲|介绍一下|流れ|手順|一連|process|steps|walk me through|end to end/i;
const DEFINE=/什么意思|是指|指的是|定义|含义|意思是|とは|意味|定義|何のこと|mean(?:s|ing)?\b|definition/i;
const COMPARE=/对比|区别|不同|差异|比较|違い|比較|compare|difference|versus/i;

// A question about live figures (stock, an order, a BOM) and not about the rules for them. The documents-only way of
// asking cannot answer it; when the assistant has tools, the person is told to ask the other way.
export const asksBusinessData = (question) => BUSINESS.test(question) && !RULE.test(question);
// Decided from the question and from what has been prepared, without a model call. sure=false means another way
// could fit better and nothing here settles it: the model may be asked (routeQuestion).
export function ruleRoute(question, documents, {businessTools=[]}={}) {
  const structured=documents.filter(d=>d.id.startsWith('structure:'));
  const concepts=structured.filter(d=>d.kind==='ontology'), hasGraph=structured.some(d=>d.kind==='graph');
  const hasWiki=documents.some(d=>d.id.startsWith('wiki:')), tools=businessTools.length>0;
  const named=concepts.filter(d=>names(d.meta).some(n=>mentions(question,n)));
  const linked=graphEvidence(question,structured).length>0;
  const relation=RELATION.test(question);
  if(tools&&BUSINESS.test(question)&&!RULE.test(question))return {mode:'business',reason:'business',sure:true};
  if(named.length)return {mode:'combined',reason:'concept',sure:true};
  if(relation&&(linked||hasGraph))return {mode:'combined',reason:'relation',sure:true};
  if(SUMMARY.test(question)&&hasWiki)return {mode:'wiki',reason:'summary',sure:true};
  if(!hasWiki&&!hasGraph&&!concepts.length&&!tools)return {mode:'rag',reason:'only_raw',sure:true};
  const hinted=(PROCESS.test(question)&&hasWiki)||(DEFINE.test(question)&&concepts.length>0)||(COMPARE.test(question)&&hasWiki)||linked;
  return {mode:'rag',reason:hinted?'unsure':'plain',sure:!hinted};
}
// Kept for callers that only need the mode.
export const chooseMode=(question,documents,options)=>ruleRoute(question,documents,options).mode;

// What the model is told and what it may answer. Only the question and, where the company's settings let them go to
// this model, the names of reviewed concepts and entities are sent; never the documents.
export function classificationPrompt(question, options, labels={concepts:[],entities:[]}) {
  const text={
    rag:'rag：直接查资料原文。问具体规定、数字、条款、某份资料怎么写。',
    wiki:'wiki：查已整理好的概要页。问整体流程、来龙去脉、“讲讲某件事”。',
    combined:'combined：查业务概念和关系。问某个说法是什么意思、两样东西有什么联系、影响到哪里。',
    business:'business：查实际业务数据。问库存、订单、BOM、交期的现在的数量和状态。',
  };
  const listed=(title,items)=>items.length?'\n'+title+'：'+items.join('、'):'';
  return [
    {role:'system',content:'你是公司知识库的检索路由器。根据员工的问题，从下面几种查资料的方式里选最合适的一种。只回答一行 JSON：{"mode":"方式","concept":"问题指的业务概念名，没有就留空"}。\n'+options.map(o=>text[o]).join('\n')
      +listed('已审核的业务概念',labels.concepts)+listed('已审核的实体',labels.entities)},
    {role:'user',content:question},
  ];
}
export function readClassification(reply, options, conceptNames=[]) {
  const m=String(reply||'').replace(/<think>[\s\S]*?<\/think>/g,'').match(/\{[\s\S]*?\}/);
  if(!m)return null;
  try{
    const v=JSON.parse(m[0]);
    if(!options.includes(v.mode))return null;
    const concept=typeof v.concept==='string'&&conceptNames.includes(v.concept.trim())?v.concept.trim():'';
    return {mode:v.mode,concept};
  }catch{return null;}
}

// The model is asked only when the rules are unsure, the assistant is on "auto", a model is set up, the assistant's
// privacy setting lets the question go to it, and the caller allows a model call (a retrieval-only acceptance run does
// not). A failure, a slow reply or an answer outside the choices leaves the rules' choice.
async function routeQuestion(input, documents, model) {
  const businessTools=input.businessTools||[];
  const rule=ruleRoute(input.question,documents,{businessTools});
  if(rule.sure||!model||input.allowModel===false)return {...rule,via:'rule'};
  const conf=model.config(input.tenant);
  if(!conf?.baseUrl||!conf?.model)return {...rule,via:'rule'};
  try{assertModelPolicy(conf,input.config);}catch{return {...rule,via:'rule'};}
  const structured=documents.filter(d=>d.id.startsWith('structure:'));
  const options=['rag',
    ...(documents.some(d=>d.id.startsWith('wiki:'))?['wiki']:[]),
    ...(structured.length?['combined']:[]),
    ...(businessTools.length?['business']:[])];
  const concepts=structured.filter(d=>d.kind==='ontology').slice(0,40);
  const entities=[...new Set(structured.filter(d=>d.kind==='graph').flatMap(d=>[d.meta.from.label,d.meta.to.label]))].slice(0,40);
  let labels={concepts:[],entities:[]};
  try{
    assertSourceDestination(model.get,input.tenant,input.assistantId,[...concepts,...structured.filter(d=>d.kind==='graph')],conf);
    labels={concepts:concepts.flatMap(c=>names(c.meta)).slice(0,60),entities};
  }catch{}
  try{
    model.rate(input.tenant);
    const reply=await model.call(conf,model.key(conf),classificationPrompt(input.question,options,labels),[],{timeout:8000});
    const picked=readClassification(reply?.content,options,labels.concepts);
    if(!picked)return {...rule,via:'rule'};
    const concept=picked.concept&&concepts.find(c=>names(c.meta).includes(picked.concept));
    return {mode:picked.mode,reason:'model',sure:true,via:'model',...(concept?{concept:concept.id}:{})};
  }catch(error){
    if(error?.status===499||error?.name==='AbortError')throw error;
    return {...rule,via:'rule'};
  }
}

// Two questions in one message ("年假几天？另外钢管谁供应？"): each is read in its own way. Only a question mark
// followed by more text, or a word that starts another question after a comma or full stop, splits; at most three.
const STARTS=/^(?:另外|还有|此外|顺便问一下|顺便|それと|あと|また|ついでに|and also|also)[，,、:：\s]*/i;
export function splitQuestion(question) {
  const text=String(question||'').trim();
  const parts=text.split(/(?<=[？?])\s*(?=\S)|[，,。、；;]\s*(?=(?:另外|还有|此外|顺便|それと|あと、|また、|ついでに|and also\b|also\b))/i)
    .map(p=>p.replace(STARTS,'').trim()).filter(p=>p.replace(/[\s？?。.]/g,'').length>=4);
  return parts.length>1?parts.slice(0,3):[text];
}
// The answer comes back as the list of sources it was built on; how it was read rides along as `route`
// (not enumerable, so it never ends up in stored sources).
const withRoute=(list,route)=>Object.defineProperty(list,'route',{value:route,enumerable:false});
// A Wiki page is an overview, so a question sent there gets the page, not only the passages that share its words.
// Asked to "summarise the production and purchasing flow", the one passage that matched was the page's opening
// sentence ("this page sets out the flow…"): the model had the title of the answer and none of its content.
// The page holding the best hit is handed over whole and in its own order; when it is longer than the limit, the
// passages that matched are kept and the rest filled in from the top. Hits on other pages follow while there is room.
const PAGE_PASSAGES=10, PAGE_CHARS=40000;
export function wholeWikiPage(hits,documents){
  const top=hits[0], doc=top&&documents.find(d=>d.id===top.id&&d.version===top.version);
  if(!doc||typeof doc.text!=='string')return hits;
  const all=chunks(doc);
  if(all.length<2)return hits;
  const matched=new Map(hits.filter(h=>h.id===top.id&&h.version===top.version).map(h=>[h.index,h]));
  let picked=all;
  if(all.length>PAGE_PASSAGES){
    const keep=new Set([...matched.keys()].slice(0,PAGE_PASSAGES));
    for(const c of all){if(keep.size>=PAGE_PASSAGES)break;keep.add(c.index);}
    picked=all.filter(c=>keep.has(c.index));
  }
  const out=picked.map(c=>matched.get(c.index)||{...c,score:0});
  for(const h of hits)if(out.length<PAGE_PASSAGES&&!(h.id===top.id&&h.version===top.version))out.push(h);
  let chars=0;
  return out.filter(s=>{if(chars+s.text.length>PAGE_CHARS)return false;chars+=s.text.length;return true;});
}
export function createKnowledgeRetriever({rag,get,data,model}) {
  return {async search(input) {
    const standard=input.documents.find(d=>d.kind==='standard'&&[d.question,...d.aliases].some(q=>normalizedQuestion(q)===normalizedQuestion(input.question)));
    if(standard)return withRoute([{...standard,index:1,retrieval:'standard'}],{mode:'standard',reason:'standard',via:'rule'});
    const live=await data?.search(input);if(live)return withRoute(live,{mode:'data',reason:'data',via:'rule'});
    input={...input,documents:input.documents.filter(d=>!['database','standard'].includes(d.kind))};
    const parts=(input.config.knowledgeMode||'rag')==='auto'&&input.split!==false?splitQuestion(input.question):[input.question];
    if(parts.length<2)return one(input);
    // Each part on its own, then the sources taken in turn from each, without repeats, within the usual limits.
    const found=[];
    for(const part of parts)found.push(await one({...input,question:part}));
    const merged=new Map();
    for(let i=0;merged.size<10&&found.some(f=>i<f.length);i++)for(const f of found)if(f[i]){const s=f[i];merged.set(s.id+':'+s.version+':'+s.index,s);}
    let chars=0;
    const list=[...merged.values()].filter(s=>{if(chars+s.text.length>40000)return false;chars+=s.text.length;return true;}).slice(0,10);
    return withRoute(list,{mode:'split',reason:'split',via:found.some(f=>f.route?.via==='model')?'model':'rule',parts:parts.map((question,i)=>({question,...found[i].route}))});
  }};
  async function one(input) {
    const setting=input.config.knowledgeMode||'rag';
    const route=setting==='auto'?await routeQuestion(input,input.documents,model&&{...model,get}):{mode:setting,reason:'setting',via:'setting'};
    delete route.sure;
    const mode=route.mode;
    const structured=input.documents.filter(d=>d.id.startsWith('structure:'));
    const raw=input.documents.filter(d=>!d.id.startsWith('structure:'));
    if(mode==='wiki'){
      const pages=await rag.search({...input,documents:raw.filter(d=>d.id.startsWith('wiki:'))});
      if(pages.length||setting!=='auto')return withRoute(wholeWikiPage(pages,raw),route);
      // Nothing in the Wiki: the original text is read instead of answering "no basis".
      return withRoute(await rag.search({...input,documents:raw}),{...route,fallback:'wiki_empty'});
    }
    if(mode==='rag'||mode==='business'){
      const found=await rag.search({...input,documents:raw});
      return withRoute(found,mode==='business'?{...route,tools:(input.businessTools||[]).slice(0,8)}:route);
    }
    const concepts=['ontology','combined'].includes(mode)?structured.filter(d=>d.kind==='ontology'&&(d.id===route.concept||names(d.meta).some(n=>mentions(input.question,n)))).slice(0,3):[];
    const expanded=input.question+'\n'+concepts.map(c=>names(c.meta).join(' ')).join('\n');
    const embedding=get('SELECT config FROM embedding_configs WHERE tenant=? AND enabled=1',input.tenant);
    if(embedding&&concepts.length)assertSourceDestination(get,input.tenant,input.assistantId,concepts,JSON.parse(embedding.config));
    const primary=await rag.search({...input,question:expanded,documents:raw});
    const graph=['graphrag','combined'].includes(mode)?graphEvidence(expanded,structured):[];
    const candidates=[...graph,...concepts.map(c=>({...c,index:1,retrieval:'ontology'})),...primary];
    let chars=0;
    const list=[...new Map(candidates.map(s=>[s.id+':'+s.version+':'+s.index,s])).values()].filter(s=>{if(chars+s.text.length>40000)return false;chars+=s.text.length;return true;}).slice(0,10);
    return withRoute(list,!graph.length&&!concepts.length&&setting==='auto'?{...route,fallback:'no_structure'}:route);
  }
}
