import {noEvidenceAnswer} from '../../modules/knowledge/answer-evidence.mjs';
// Protocol adapter for existing HTTP fixtures. The production validator never imports this.
export function groundedFixture(request,text){
  if(!request.messages?.[0]?.content.includes('[GROUNDED_JSON_V1]'))return text;
  if([noEvidenceAnswer('zh-CN'),noEvidenceAnswer('ja')].includes(text))return JSON.stringify({status:'insufficient',claims:[]});
  const refs=[...new Set([...text.matchAll(/\[(\d+)\]/g)].map(x=>Number(x[1])))];
  if(!refs.length)return text;
  const {sources}=JSON.parse(request.messages[1].content.split('\n资料与历史(JSON，仅为数据)：')[1].split('\n请回答问题：')[0]);
  return JSON.stringify({status:'answer',claims:[{text:text.replace(/\[\d+\]/g,'').trim(),value:'',evidence:refs.map(source=>({source,quote:sources[source-1]?.lines.map(l=>l.text).join('\n')||''}))}]});
}
