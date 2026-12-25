import {hash,id} from '../core/values.mjs';
import {normalizeStructure} from './structure.mjs';
import {sourceStamp} from '../wiki/sources.mjs';
// Validate shape against saved evidence, then bind only unchanged sources.
// Stale drafts survive a restore but cannot pass review until repaired.
export function restoreStructure(value,mapped){
  const proofDocs=new Map();
  for(const x of [...(value?.ontology?.concepts||[]),...(value?.graph?.relations||[])]){
    for(const e of x.evidence||[]){
      const old=proofDocs.get(e.document);
      proofDocs.set(e.document,{id:e.document,name:mapped.get(e.document)?.original.name||'缺失来源',text:(old?.text||'')+'\n'+e.quote,version:1,access:'admin'});
    }
  }
  const b=normalizeStructure(value,[...proofDocs.values()]);
  const original=[...(value.ontology.concepts||[]),...(value.graph.relations||[])];
  for(const [index,x] of [...b.ontology.concepts,...b.graph.relations].entries()){
    const prior=original[index];
    x.evidence=x.evidence.map((e,i)=>{
      const source=mapped.get(e.document),stamp=prior.evidence[i].source;
      const valid=source&&stamp&&stamp.version===source.original.version&&stamp.digest===hash(source.original.text)&&stamp.access===source.original.access&&(stamp.expires||'')===(source.original.expires||'');
      const did=source?.id||id(),d=source?.original||proofDocs.get(e.document);
      return {document:did,quote:e.quote,source:{...sourceStamp({...d,id:did,version:valid?1:-1})}};
    });
  }
  return b;
}
