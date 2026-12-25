import { id, fail, str, enumOf } from '../core/values.mjs';
import { validateEndpoint } from '../models/provider.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { embed } from './embeddings.mjs';
export function createRagRoutes({ rag, db, get, all, run, vault, owner, edit, audit, rate }) {
  return async ({ resource, method, t, aid, m, u, body, p }) => {
    if (resource === 'embedding') {
      owner(m);
      const c = rag.config(t);
      if (method === 'GET') {
        const { secret, ...safe } = c?.settings || {};
        return { ...safe, hasKey: !!secret, revision: c?.revision || '', enabled: !!c?.enabled };
      }
      if (p[4] === 'test' && method === 'POST') {
        if (!c?.settings.model) fail(409, '请先保存嵌入模型配置');
        rate('embedding-test:' + t, 10);
        const vectors = await embed(c.settings, vault.open(c.settings.secret), [
          '企业知识检索测试',
          '企業のナレッジ検索テスト',
        ]);
        return { ok: true, dimensions: vectors[0].length };
      }
      if (method === 'PUT' && !p[4]) {
        if (typeof body.enabled !== 'boolean') fail(400, '字段选项无效');
        const next = body.enabled
          ? {
              mode: enumOf(body.mode, ['local', 'cloud']),
              protocol: enumOf(body.protocol, ['ollama', 'compatible']),
              baseUrl: str(body.baseUrl, 500),
              model: str(body.model, 200),
              queryPrefix: str(body.queryPrefix || '', 300, false),
              documentPrefix: str(body.documentPrefix || '', 300, false),
              minScore: Number(body.minScore ?? 0.45),
            }
          : { ...(c?.settings || {}) };
        if (body.enabled) {
          if (!Number.isFinite(next.minScore) || next.minScore < 0 || next.minScore > 1)
            fail(400, '相似度阈值必须在 0 到 1 之间');
          next.baseUrl = await validateEndpoint(next);
          next.secret = body.clearKey
            ? ''
            : body.apiKey
              ? vault.seal(str(body.apiKey, 1000))
              : c?.settings.baseUrl === next.baseUrl
                ? c.settings.secret || ''
                : '';
        }
        if (body.clearKey) next.secret = '';
        if ((body.revision || '') !== (rag.config(t)?.revision || ''))
          fail(409, '嵌入配置已变化，请刷新后重试');
        transaction(db, () => {
          run(
            'INSERT INTO embedding_configs VALUES(?,?,?,?) ON CONFLICT(tenant) DO UPDATE SET config=excluded.config,revision=excluded.revision,enabled=excluded.enabled',
            t,
            JSON.stringify(next),
            id(),
            body.enabled ? 1 : 0,
          );
          run('DELETE FROM vector_chunks WHERE tenant=?', t);
          for (const a of all('SELECT id FROM assistants WHERE tenant=? AND deleted=0', t))
            rag.queue(t, a.id);
          audit(t, u.id, body.enabled ? '启用或更新嵌入模型与向量索引' : '关闭向量检索');
        });
        rag.wake();
        return { ok: true };
      }
    } else {
      edit(m);
      if (method === 'GET') return rag.status(t, aid);
      if (method === 'POST') {
        if (!rag.config(t)?.enabled) fail(409, '请先启用嵌入模型');
        rate('reindex:' + t, 10);
        transaction(db, () => {
          run('DELETE FROM vector_chunks WHERE tenant=? AND assistant=?', t, aid);
          rag.queue(t, aid);
          audit(t, u.id, '重建助手向量索引 ' + aid);
        });
        rag.wake();
        return rag.status(t, aid);
      }
    }
  };
}
