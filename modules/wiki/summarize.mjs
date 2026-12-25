import { fail } from '../core/values.mjs';
export const WIKI_SOURCE_LIMIT = 600000;
const chunkSize = 6000, directLimit = 6000, groupSize = 3;
export function compactSummaryInput(text) {
  // Fold only long consecutive identical non-numeric prose. Preserve counts as structure,
  // not business quantities; the original text and character ranges remain unchanged.
  const lines=text.split('\n'),out=[];
  for(let i=0;i<lines.length;){let end=i+1;while(end<lines.length&&lines[end]===lines[i])end++;
    if(end-i>=3&&lines[i].length>=20&&!/[\d|\t]/.test(lines[i]))out.push(lines[i],`（上行在原文连续出现 ${end-i} 次，已折叠显示；这是重复行数，不是业务数量。）`);
    else out.push(...lines.slice(i,end));i=end;
  }
  return out.join('\n');
}
function parts(text) {
  const chunks = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + chunkSize, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    chunks.push({ text: text.slice(start, end), start, end });
    start = end;
  }
  return chunks;
}
export function summaryPlan(sources) {
  const characters = sources.reduce((n,s)=>n+s.text.length,0);
  if (characters > WIKI_SOURCE_LIMIT) fail(413, '来源合计超过 600000 字符，请缩小主题范围');
  if (characters <= directLimit) return { characters, calls:1, segmented:false };
  let calls = 1;
  for (const source of sources) {
    let count = parts(source.text).length;
    calls += count;
    while(count > 1) { count=Math.ceil(count/groupSize); calls+=count; }
  }
  if (calls > 256) fail(413,'摘要分段过多，请缩小主题范围');
  return {characters,calls,segmented:true};
}

// Intermediate text is ephemeral and never published; each model call uses the caller's live authorization and budget.
export async function summarizeWiki(sources, invoke, progress = () => {}) {
  const plan = summaryPlan(sources);
  let completed=0,readCharacters=0;
  const report=(stage)=>progress({stage,completed,total:plan.calls,readCharacters,inputCharacters:plan.characters});
  async function call(input, instruction, stage, maxCharacters) {
    report(stage);
    const result=await invoke(input,instruction,stage);
    if(maxCharacters && result.answer.length>maxCharacters) {
      const e=Error('分段摘要超过长度上限，请调整模型或缩小主题范围');e.code='WIKI_SUMMARY_LIMIT';throw e;
    }
    completed++;report(stage);return result;
  }
  if(!plan.segmented) {
    const result=await call(sources,'请输出供人工审核的知识页面。','final');
    readCharacters=plan.characters;report('complete');return result;
  }
  const condensed=[];
  const sourceLimit=Math.min(1000,Math.floor(directLimit/sources.length));
  for(const source of sources) {
    const segments=parts(source.text), summaries=[];
    for(const segment of segments) {
      const limit=segments.length===1?sourceLimit:2000;
      const result=await call([{...source,name:source.name+`（提取字符 ${segment.start+1}–${segment.end}）`,text:compactSummaryInput(segment.text)}],
        `这是同一原文的一段，后续还会合并。仅整理这段资料的事实、定义、数字、否定、适用条件和冲突，保留原文位置；只用 [1] 引用。不要推断全文结论。正文最多${limit}字符，避免重复标题及通用建议。`, 'segment',limit);
      summaries.push(result.answer);readCharacters+=segment.end-segment.start;report('segment');
    }
    let level=summaries;
    while(level.length>1) {
      const next=[];
      for(let i=0;i<level.length;i+=groupSize) {
        const group=level.slice(i,i+groupSize),limit=level.length<=groupSize?sourceLimit:2000;
        const result=await call([{...source,text:[...new Set(group)].map(x=>`待核对分段摘要\n${x}`).join('\n\n')}],
          `输入为同一原文的分段摘要，可能存在遗漏，不能当作额外独立证据。相同摘要仅展示一次，不能统计业务数量。合并已记载的事实、定义、数字、否定、条件与冲突，不因摘要顺序裁决冲突。某个背景段未提供事实仅适用于该段，不能覆盖其他片段的已有规则。保留位置，只用 [1] 引用原文。正文最多${limit}字符。`, 'merge',limit);
        next.push(result.answer);
      }
      level=next;
    }
    condensed.push({...source,text:'以下为该原文全部分段整理后形成的待核对摘要，并非新增原始事实：\n'+level[0]});
  }
  const result=await call(condensed,'根据各原文的待核对摘要整理主题知识页面。引用编号以本次来源列表为准；分段摘要内的 [1] 是旧局部编号，必须重新映射。保留限制与冲突，不能推断完整台账总量。','final');
  report('complete');return result;
}
