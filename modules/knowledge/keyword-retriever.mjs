import { chunks } from './chunks.mjs';
// Preserve complete mixed letter/number identifiers (A-01 is not A-010).
// Natural-language queries without identifiers retain semantic retrieval.
export function identifiers(text) {
  return [...new Set((text.normalize('NFKC').toLowerCase().match(/[a-z0-9]+(?:[-_.][a-z0-9]+)*/g)||[])
    .filter(s=>/[a-z]/.test(s)&&/\d/.test(s)))];
}
export function matchesIdentifiers(question, text) {
  const requested=identifiers(question);
  if(!requested.length)return true;
  const present=new Set(identifiers(text));
  return requested.some(s=>present.has(s));
}
export function grams(s) {
  s = s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const a = new Set();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    if (
      !['是什么', '什么', '多少', '如何', '请问', '是否', '规则', '怎么', '一下', '的是'].includes(
        g,
      )
    )
      a.add(g);
  }
  return a;
}
export function retrieve(q, docs) {
  const terms = grams(q),
    out = [];
  const pieces=docs.flatMap(chunks);
  const bodies=new Map(pieces.map(c=>[c,c.text.split('\n').filter(line=>!/^\s*(?:#{1,6}\s|第\s*\d+\s*页\s*$|工作表[：:])/.test(line)).join('\n').toLowerCase()]));
  const weights=new Map([...terms].map(t=>[t,1+Math.log((pieces.length+1)/(1+pieces.filter(c=>bodies.get(c).includes(t)).length))]));
  for (const chunk of pieces) {
      const { text } = chunk;
      if (!matchesIdentifiers(q,text)) continue;
      let score = 0,matched=0;
      const lower = text.toLowerCase();
      for (const t of terms) if (lower.includes(t)) {matched++;score += weights.get(t)*(bodies.get(chunk).includes(t)?1:0.15);}
      if (matched >= 2 || (terms.size === 1 && matched) || identifiers(q).length)
        out.push({
          ...chunk,
          score,
        });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 5);
}
export const keywordRetriever = Object.freeze({
  kind: 'keyword',
  search: ({ question, documents }) => retrieve(question, documents),
});
