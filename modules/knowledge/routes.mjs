import { id, now, fail, str, enumOf } from '../core/values.mjs';
import { parseIsolated as parseFile } from '../knowledge/parsers/parse-service.mjs';
import { expiry } from './quality.mjs';
import {transaction} from '../storage/sqlite.mjs';
export function createKnowledgeRoutes(context) {
  const { db, get, run, docs, edit, owner, audit, rate } = context, upkeep = () => context.upkeep;
  return async function handle({ req, res, url, p, method, body, u, t, m, aid, a, sub, resource }) {
    if (sub === 'docs') {
      edit(m);
      // D2: a newer document takes this one's place (POST { by }), or the old one is put back (DELETE).
      // D8: translations — mark one (POST { of }), unmark (DELETE), confirm it is up to date (PUT), or let the
      // model make one (POST …/translate { lang }).
      if (p[7] === 'translation' && p[6]) {
        if (method === 'POST') return context.bilingual.bind(t, u, aid, p[6], body.of);
        if (method === 'PUT') return context.bilingual.refreshed(t, u, aid, p[6]);
        if (method === 'DELETE') return context.bilingual.unbind(t, u, p[6]);
      }
      if (p[7] === 'translate' && p[6] && method === 'POST') return context.bilingual.translate(t, u, aid, p[6], body.lang);
      if (p[7] === 'supersede' && p[6]) {
        if (method === 'POST') return upkeep().supersede(t, u, aid, p[6], String(body.by || ''));
        if (method === 'DELETE') return upkeep().restore(t, u, aid, p[6]);
      }
      if(p[7]==='classification'&&method==='PUT'){
        owner(m);const d=get('SELECT id,version FROM docs WHERE tenant=? AND assistant=? AND id=? AND deleted=0',t,aid,p[6]);
        if(!d)fail(404,'资料不存在');if(body.version!==d.version)fail(409,'资料已更新，请刷新');
        const level=enumOf(body.level,['internal','restricted']);
        transaction(db,()=>{run('INSERT INTO doc_classifications VALUES(?,?,?) ON CONFLICT(tenant,doc) DO UPDATE SET level=excluded.level',t,d.id,level);run('UPDATE docs SET version=version+1,updated=? WHERE id=?',now(),d.id);audit(t,u.id,'更新资料发送密级');});
        return {ok:true};
      }
      if (method === 'GET') return docs(t, aid);
      if (method === 'POST' || method === 'PUT') {
        const name = str(body.name, 100),
          category = str(body.category || '未分类', 80),
          access = enumOf(body.access, ['all', 'admin']),
          text = str(body.text, 600000);
        const expires = body.expires === undefined ? undefined : expiry(body.expires);
        if (method === 'POST') {
          const did = id();
          run(
            'INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,0,?)',
            did,
            t,
            aid,
            name,
            category,
            access,
            text,
            1,
            now(),
          );
          audit(t, u.id, '新增资料「' + name + '」');
          if (expires) run('INSERT INTO doc_policies VALUES(?,?,?)', t, did, expires);
          return { id: did };
        }
        const d = get(
          'SELECT * FROM docs WHERE id=? AND tenant=? AND assistant=? AND deleted=0',
          p[6],
          t,
          aid,
        );
        if (!d) fail(404, '资料不存在');
        if (body.version !== d.version) fail(409, '资料已更新，请刷新后编辑');
        if (expires !== undefined)
          run(
            'INSERT INTO doc_policies VALUES(?,?,?) ON CONFLICT(tenant,doc) DO UPDATE SET expires=excluded.expires',
            t,
            d.id,
            expires,
          );
        run(
          'UPDATE docs SET name=?,category=?,access=?,text=?,version=version+1,updated=? WHERE id=? AND tenant=?',
          name,
          category,
          access,
          text,
          now(),
          d.id,
          t,
        );
        audit(t, u.id, '更新资料「' + name + '」');
        // D8: its translations are now behind; editors hear of it.
        try { context.bilingual?.originalChanged(t, d.id); } catch { /* best effort */ }
        return { ok: true };
      }
      if (method === 'DELETE') {
        run(
          'UPDATE docs SET deleted=1,updated=? WHERE id=? AND tenant=? AND assistant=?',
          now(),
          p[6],
          t,
          aid,
        );
        audit(t, u.id, '删除资料并撤销历史版本访问');
        return { ok: true };
      }
    }
    if (sub === 'upload' && method === 'POST') {
      edit(m);
      rate('upload:' + t, 10);
      const name = str(body.name, 100);
      if (typeof body.base64 !== 'string' || body.base64.length > 12000000) fail(413, '文件过大');
      let text;
      try {
        text = await parseFile(name, Buffer.from(body.base64, 'base64'), { encoding: body.encoding });
      } catch (e) {
        if (e.status) throw e;
        fail(400, '文件解析失败，请确认文件未加密且格式正确');
      }
      return { name, text, characters: text.length };
    }
    return undefined;
  };
}
