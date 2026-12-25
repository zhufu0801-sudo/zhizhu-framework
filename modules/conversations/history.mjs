import {fail} from '../core/values.mjs';
export function chatHistory({all,get,visibleChat},t,aid,u,m,url) {
  const q=(url?.searchParams.get('q')||'').trim(),before=url?.searchParams.get('before')||'';
  if(q.length>200||before.length>100)fail(400,'历史查询参数过长');
  const cursor=before?get('SELECT created,id FROM chats WHERE id=? AND tenant=? AND assistant=? AND user=?',before,t,aid,u.id):null;
  if(before&&!cursor)return [];
  const args=[t,aid,u.id,q];
  if(cursor)args.push(cursor.created,cursor.created,cursor.id);
  return all('SELECT * FROM chats WHERE tenant=? AND assistant=? AND user=? AND instr(lower(question),lower(?))>0'+(cursor?' AND (created<? OR (created=? AND id<?))':'')+' ORDER BY created DESC,id DESC LIMIT 30',...args).map(c=>visibleChat(c,u,m));
}
