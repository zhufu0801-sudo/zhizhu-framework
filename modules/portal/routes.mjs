import { fail } from '../core/values.mjs';
import { diagnostic } from '../core/diagnostics.mjs';
import {saveFeedback} from '../conversations/routes.mjs';
export function createPortalRoutes({ get, all, run, assistant, answer, visibleChat, member, agent, notifications }) {
  function published(t, aid) {
    const a = assistant(t, aid);
    const release = get(
      'SELECT snapshot,version FROM releases WHERE tenant=? AND assistant=? AND id=?',
      t,
      aid,
      a.release || '',
    );
    if (!release) fail(404, '助手尚未发布');
    const c = JSON.parse(release.snapshot).config;
    return {
      a,
      view: { id: aid, name: c.name, welcome: c.welcome, brand: c.brand, version: release.version, agent: !!c.agent?.enabled },
    };
  }
  return async function ({ t, m, u, p, method, body, res, url }) {
    const aid = p[4],
      action = p[5];
    if (!aid && method === 'GET')
      return all(
        'SELECT id FROM assistants WHERE tenant=? AND deleted=0 AND release IS NOT NULL',
        t,
      ).map((x) => published(t, x.id).view);
    if (!aid) return;
    const { a, view } = published(t, aid);
    if (!action && method === 'GET') return view;
    if (action === 'stream' && method === 'POST') {
      if (body.draft || body.snapshot) fail(403, '员工入口只能使用已发布版本');
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control','no-cache, no-transform');
      res.setHeader('X-Accel-Buffering','no');
      const send = (event, data) => {
        if (res.destroyed) fail(499, '客户端连接已关闭');
        res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
      };
      const heartbeat=setInterval(()=>{if(!res.destroyed && !res.writableEnded)res.write(': heartbeat\n\n');},15000);
      heartbeat.unref();
      const clearHeartbeat=()=>clearInterval(heartbeat);
      res.once('close',clearHeartbeat);
      try {
        send('start', {});
        const result = await answer(
          t,
          u.id,
          m,
          a,
          { question: body.question, mode: body.mode || 'model', parentId: body.parentId },
          { onDelta: (delta) => send('delta', { text: delta }) },
        );
        send('complete', result);
      } catch (e) {
        if (!res.destroyed)
          send('error', { error: e.status ? e.message : '请求失败', status: e.status || 500, ...diagnostic(e) });
      } finally {clearHeartbeat();res.removeListener('close',clearHeartbeat);}
      res.end();
      return { ok: true };
    }
    if (action === 'chat' && method === 'POST') {
      if (body.draft || body.snapshot) fail(403, '员工入口只能使用已发布版本');
      return answer(t, u.id, m, a, {
        question: body.question,
        mode: body.mode || 'model',
        parentId: body.parentId,
      });
    }
    // Tool use on the published version: the model calls the tools this person may use, then answers.
    if (action === 'agent' && !p[6] && method === 'POST') {
      if (body.draft || body.snapshot) fail(403, '员工入口只能使用已发布版本');
      return agent.ask(t, u, m, a, body.stop !== undefined ? { stop: body.stop } : body.resume !== undefined ? { resume: body.resume } : { question: body.question });
    }
    if (action === 'agent' && p[6] === 'runs' && method === 'GET') return agent.history(t, a, m);
    if (action === 'agent' && p[6] === 'feedback' && method === 'POST') return agent.feedback(t, aid, u.id, body);
    if (action === 'feedback' && method === 'POST') return saveFeedback(run,t,aid,u.id,body,{get,all,notifications});
    if (action === 'chats' && method === 'GET')
      return chatHistory({all,get,visibleChat},t,aid,u,member(t,u.id),url);
    if (action === 'chats' && method === 'DELETE') {
      // Own conversations only; this does not erase usage or security metadata.
      run('DELETE FROM chats WHERE tenant=? AND assistant=? AND user=?', t, aid, u.id);
      agent.forget(t, aid, u.id);
      return { ok: true };
    }
    return undefined;
  };
}
import {chatHistory} from '../conversations/history.mjs';
