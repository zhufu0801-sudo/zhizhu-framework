// SPDX-License-Identifier: Apache-2.0
// 插件页面和核心同源：用当前登录用户的身份调用接口。显示任何数据前都要转义。
import {esc} from '/ui/primitives.js';
const root=document.querySelector('#template'),notice=document.querySelector('#notice');
const lang=localStorage.getItem('zz_portal_locale')||'zh-CN',L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
async function api(path,method='GET',body){
  const r=await fetch('/api'+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json();
  if(!r.ok)throw Error(v.error);
  return v;
}
try{
  const tenant=(await api('/me')).workspaces.find(w=>w.role!=='implementer')?.id;
  if(!tenant)throw Error(L('请先登录并加入企业','先にログインして企業に参加してください','Please sign in and join a company first'));
  const base='/workspaces/'+tenant;
  async function show(){
    const data=await api(base+'/template-notes');
    root.innerHTML=`<main class="content"><h1>${esc(data.label||L('记事（模板示例）','メモ（テンプレート例）','Notes (template example)'))}</h1>
    ${data.notes.length?`<ul>${data.notes.map(n=>`<li>${esc(n.text)} <span class="muted">${esc(n.author)}</span></li>`).join('')}</ul>`:`<p>${L('还没有记事。','メモはまだありません。','No notes yet.')}</p>`}
    <form id="add"><label>${L('新增记事（提交后需要审批）','メモを追加（承認が必要）','Add a note (needs approval)')}<input name="text" required maxlength="200"></label><button>${L('提交','送信','Submit')}</button></form></main>`;
  }
  await show();
  root.addEventListener('submit',async e=>{
    e.preventDefault();
    try{
      // 写操作工具不会直接执行：返回的是一条等待审批的申请。
      const filed=await api(base+'/plugins/plugin-template/tools/template_add_note','POST',{arguments:{text:new FormData(e.target).get('text')}});
      notice.textContent=filed.pending?L('已提交审批，批准后才会保存。','承認申請しました。承認されると保存されます。','Filed for approval; it is saved once approved.'):'';
      await show();
    }catch(error){notice.textContent=error.message;}
  });
}catch(error){root.textContent=error.message;}
