import { fail, localDay } from '../core/values.mjs';
import { chunks } from './chunks.mjs';

// One view of existing storage/index/wiki states. It does not certify factual accuracy.
export function createPreparationRoutes({ docs, get, edit, rag, wiki }) {
  return ({ t, aid, a, u, m, p, method }) => {
    edit(m);
    const documents = docs(t, aid);
    const did = p[6];
    const doc = did && documents.find((d) => d.id === did);
    if (did && !doc) fail(404, '资料不存在');
    if (method === 'POST' && did && p[7] === 'summary') return wiki.prepareSource(t, aid, u.id, did);
    if (method !== 'GET' || p[7]) fail(405, '不支持此操作');
    if (doc) return { id: doc.id, name: doc.name, version: doc.version, chunks: chunks(doc) };
    const index = rag.status(t, aid);
    const release = a.release && get('SELECT snapshot FROM releases WHERE id=? AND tenant=? AND assistant=?', a.release, t, aid);
    const published = release ? JSON.parse(release.snapshot).docs : [];
    return {
      index,
      documents: documents.map((d) => {
        const summary = wiki.summaryFor(t, aid, d.id);
        const live = published.find((x) => x.id === d.id);
        const expired = !!d.expires && d.expires < localDay();
        return {
          id: d.id, name: d.name, version: d.version, characters: d.text.length,
          chunkCount: chunks(d).length, expired,
          published: !!live && live.version === d.version && live.text === d.text,
          summaryAvailable: d.text.length <= 600000 && !expired,
          summary: summary && { id: summary.id, status: summary.status, manual: !!summary.manual,
            job: summary.jobs[0] || null, publishedValid: summary.publishedValid,
            released: published.some((x) => x.id === 'wiki:' + summary.id && x.version === summary.published) },
        };
      }),
    };
  };
}
