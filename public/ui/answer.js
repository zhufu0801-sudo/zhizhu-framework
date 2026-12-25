import {esc} from './primitives.js';
// Deliberately small Markdown subset; never interpret HTML, URLs or model-provided attributes.
export function answerHtml(text,sources=[],prefix='answer') {
  const inline=value=>esc(value).replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>').replace(/\[(\d+)\]/g,(raw,n)=>Number(n)>0&&Number(n)<=sources.length?`<button type="button" class="citation" data-source-target="${esc(prefix)}-${Number(n)}">${raw}</button>`:raw);
  const lines=String(text||'').split('\n');let output='';
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    if(line.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i+1]||'')) {
      const cells=s=>s.trim().replace(/^\||\|$/g,'').split('|');
      output+='<div class="answer-table"><table><thead><tr>'+cells(line).map(c=>'<th>'+inline(c.trim())+'</th>').join('')+'</tr></thead><tbody>';i++;
      while(i+1<lines.length&&lines[i+1].includes('|'))output+='<tr>'+cells(lines[++i]).map(c=>'<td>'+inline(c.trim())+'</td>').join('')+'</tr>';
      output+='</tbody></table></div>';continue;
    }
    const heading=/^(#{1,3})\s+(.+)$/.exec(line);
    const bullet=/^\s*(?:[-*]|\d+\.)\s+(.+)$/.exec(line);
    output+=heading?`<h4>${inline(heading[2])}</h4>`:bullet?`<p class="answer-item">• ${inline(bullet[1])}</p>`:line.trim()?`<p>${inline(line)}</p>`:'';
  }
  return output;
}
export function followCitation(event){
  const button=event.target.closest('[data-source-target]');if(!button)return;
  const target=document.getElementById(button.dataset.sourceTarget);if(!target)return;
  for(let el=target;el;el=el.parentElement)if(el.tagName==='DETAILS')el.open=true;
  target.scrollIntoView({block:'center',behavior:'smooth'});target.setAttribute('tabindex','-1');target.focus({preventScroll:true});
}
