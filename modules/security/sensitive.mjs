// Finite pattern hints for a human import review. This is not a complete DLP classifier.
export function scanSensitive(text){
 const patterns=[['email',/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi],
  ['phone',/(?<!\d)(?:1[3-9]\d{9}|0[789]0[- ]?\d{4}[- ]?\d{4})(?!\d)/g],
  ['identity',/(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dX](?!\d)/gi],
  ['credential',/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{20,}|\bAKIA[A-Z0-9]{16}\b|Bearer\s+[A-Za-z0-9._~+/=-]{24,}/g]];
 const findings=[];
 for(const [kind,pattern]of patterns){let count=0,first;
  for(const match of text.matchAll(pattern)){count++;first??=match;}
  if(count)findings.push({kind,count,line:text.slice(0,first.index).split('\n').length,sample:first[0].slice(0,2)+'••••'});
 }return findings;
}
