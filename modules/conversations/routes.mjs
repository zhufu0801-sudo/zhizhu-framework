import { id, fail, enumOf } from '../core/values.mjs';
import {chatHistory} from './history.mjs';
import { feedbackValue, feedbackNotice } from './feedback.mjs';
// ctx ({ get, all, notifications }) lets a "wrong" or "outdated" mark reach the people who fix it.
export function saveFeedback(run, t, aid, user, body, ctx) {
  const value = feedbackValue(body.value);
  const before = ctx?.get('SELECT feedback,sources,question FROM chats WHERE id=? AND tenant=? AND user=? AND assistant=?', body.id, t, user, aid);
  const result = run('UPDATE chats SET feedback=? WHERE id=? AND tenant=? AND user=? AND assistant=?',value,body.id,t,user,aid);
  if (!result.changes) fail(404, '回答未保存或已删除，无法提交反馈');
  if (ctx && before && before.feedback !== value) feedbackNotice(ctx, t, ctx.get('SELECT name FROM assistants WHERE id=?', aid)?.name, value, before.sources, before.question);
  return {ok:true,value};
}
export function createConversationRoutes({ all, get, run, rate, busy, answer, visibleChat, notifications }) {
  return async function handle({ req, res, url, p, method, body, u, t, m, aid, a, sub, resource }) {
    if (sub === 'chat' && method === 'POST') {
      rate('chat:' + u.id, 40);
      if (busy.has(u.id)) fail(429, '已有一个请求正在处理');
      busy.add(u.id);
      try {
        return await answer(t, u.id, m, a, body);
      } finally {
        busy.delete(u.id);
      }
    }
    if (sub === 'chats' && method === 'GET')
      return chatHistory({all,get,visibleChat},t,aid,u,m,url);
    if (sub === 'feedback' && method === 'POST') {
      return saveFeedback(run,t,aid,u.id,body,{get,all,notifications});
    }
    return undefined;
  };
}
