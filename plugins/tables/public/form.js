// 9: a public form (no sign-in). The link is /plugins/tables/form.html#<company>.<token>; the form and its sending go
// through /hooks/tables/<company>/form. Only what the form shows can be sent.
const main=document.getElementById('form');
const [tenant,token]=decodeURIComponent(location.hash.slice(1)).split('.');
let lang=(()=>{try{return localStorage.getItem('zz_form_locale')||''}catch{return ''}})()||(navigator.language.startsWith('ja')?'ja':navigator.language.startsWith('zh')?'zh-CN':'en');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const ERRORS={'这个表单不存在或已停止公开':['このフォームは存在しないか、公開が停止されています','This form does not exist or is no longer public'],'提交太频繁，请稍后再试':['送信が多すぎます。しばらくしてからお試しください','Too many submissions. Please try again later'],'请填写：':['入力してください：','Please fill in: ']};
const tr=m=>{if(lang==='zh-CN')return m;for(const [k,v] of Object.entries(ERRORS))if(m.startsWith(k))return v[lang==='ja'?0:1]+m.slice(k.length);return m;};
const hook='/hooks/tables/'+encodeURIComponent(tenant||'x')+'/form';
let form=null,state='loading',error='',done=null;
function control(f){
  const id='f-'+f.id,name=`name="${esc(f.id)}"`;
  if(f.type==='checkbox')return `<label class="check"><input type="checkbox" ${name}>${esc(f.name)}</label>`;
  const head=`<span>${esc(f.name)}${form.required.includes(f.id)?' <span class="req" aria-label="'+L('必填','必須','required')+'">*</span>':''}</span>`;
  if(f.type==='select')return `<label>${head}<select ${name}><option value=""></option>${f.options.map(o=>`<option>${esc(o)}</option>`).join('')}</select></label>`;
  if(f.type==='multi')return `<fieldset class="choices"><legend>${head}</legend>${f.options.map(o=>`<label class="check"><input type="checkbox" ${name} value="${esc(o)}">${esc(o)}</label>`).join('')}</fieldset>`;
  if(f.type==='number')return `<label>${head}<input type="number" step="any" inputmode="decimal" ${name}></label>`;
  if(f.type==='date')return `<label>${head}<input type="date" ${name}></label>`;
  return `<label>${head}<textarea rows="2" maxlength="2000" ${name}></textarea></label>`;
}
function render(){
  document.documentElement.lang=lang;
  const switcher=`<div class="lang">${[['zh-CN','中文'],['ja','日本語'],['en','English']].map(([k,n])=>`<button type="button" data-lang="${k}" ${k===lang?'aria-current="true"':''}>${n}</button>`).join('')}</div>`;
  if(state==='loading'){main.innerHTML=switcher+`<div class="card"><p class="muted">${L('正在打开表单…','フォームを開いています…','Opening the form…')}</p></div>`;return;}
  if(state==='missing'){main.innerHTML=switcher+`<div class="card"><p class="error">${esc(tr(error))}</p></div>`;return;}
  if(state==='done'){main.innerHTML=switcher+`<div class="card"><p class="done">✓ ${L('已提交，谢谢！','送信しました。ありがとうございます。','Sent. Thank you!')}</p><p class="muted">${L('编号','番号','No.')} ${esc(done)}</p><button type="button" data-again>${L('再填一份','もう一件入力','Fill in another')}</button></div>`;return;}
  main.innerHTML=switcher+`<div class="card"><h1>${esc(form.title)}</h1>${form.note?`<p class="muted">${esc(form.note)}</p>`:''}
  <form novalidate>${form.fields.map(control).join('')}<label class="trap" aria-hidden="true">website<input name="website" tabindex="-1" autocomplete="off"></label>
  <p class="error" role="alert" data-error></p><button>${L('提交','送信','Submit')}</button>
  <p class="muted small">${L('不需要登录。提交后内容由这家公司保管。','ログインは不要です。送信内容はこの会社が管理します。','No sign-in needed. What you send is kept by this company.')}</p></form></div>`;
}
async function load(){
  if(!tenant||!token){state='missing';error='这个表单不存在或已停止公开';render();return;}
  try{const r=await fetch(hook+'?k='+encodeURIComponent(token));const v=await r.json();if(!r.ok)throw Error(v.error||r.status);form=v;state='ready';}
  catch(e){state='missing';error=e.message;}
  render();
}
main.addEventListener('click',e=>{
  const b=e.target.closest('[data-lang]');if(b){lang=b.dataset.lang;try{localStorage.setItem('zz_form_locale',lang)}catch{}render();return;}
  if(e.target.closest('[data-again]')){state='ready';error='';render();}
});
main.addEventListener('submit',async e=>{
  e.preventDefault();const f=e.target,button=f.querySelector('button:not([type])');
  const values={};
  for(const x of form.fields){
    if(x.type==='checkbox'){values[x.id]=f.elements[x.id].checked;continue;}
    if(x.type==='multi'){values[x.id]=[...f.querySelectorAll(`[name="${CSS.escape(x.id)}"]:checked`)].map(i=>i.value);continue;}
    const v=f.elements[x.id].value.trim();if(v!=='')values[x.id]=x.type==='number'?Number(v):v;
  }
  const missing=form.fields.filter(x=>form.required.includes(x.id)&&(values[x.id]===undefined||values[x.id]===false||(Array.isArray(values[x.id])&&!values[x.id].length)));
  const say=m=>{f.querySelector('[data-error]').textContent=tr(m);};
  if(missing.length){say('请填写：'+missing.map(x=>x.name).join('、'));return;}
  button.disabled=true;
  try{const r=await fetch(hook,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({k:token,values,website:f.elements.website.value})});const v=await r.json().catch(()=>({}));if(!r.ok)throw Error(v.error||r.status);done=v.no??'';state='done';render();}
  catch(err){say(err.message);button.disabled=false;}
});
render();load();
