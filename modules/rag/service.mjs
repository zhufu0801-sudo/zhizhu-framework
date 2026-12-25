import { id, fail, hash } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { assertModelPolicy } from '../security/model-policy.mjs';
import { retrieve, matchesIdentifiers } from '../knowledge/keyword-retriever.mjs';
import { embed, chunks } from './embeddings.mjs';
import {assertSourceDestination} from '../security/classification.mjs';
import { installRagSchema } from './schema.mjs';
import {wikiDocuments} from '../wiki/sources.mjs';
export function createRagService({ db, get, all, run, vault, allowed, member, assistant, rate, onFailure=()=>{}, queryLimit=()=>60 }) {
  installRagSchema(db);
  let stopping = false,
    active = null, buildController = null;
  const config = (t) => {
    const row = get('SELECT * FROM embedding_configs WHERE tenant=?', t);
    return row ? { ...row, settings: JSON.parse(row.config) } : null;
  };
  const state = (t, aid) =>
    get('SELECT * FROM vector_state WHERE tenant=? AND assistant=?', t, aid);
  function status(t, aid) {
    const c = config(t),
      s = state(t, aid);
    return {
      enabled: !!c?.enabled,
      state: c?.enabled ? s?.state || 'queued' : 'disabled',
      generation: s?.generation || 0,
      error: c?.enabled ? s?.error || '' : '',
      dimensions: c?.enabled ? s?.dimensions || 0 : 0,
      chunks: c?.enabled ? s?.chunks || 0 : 0,
    };
  }
  function queue(t, aid) {
    run(
      "INSERT INTO vector_state(tenant,assistant) VALUES(?,?) ON CONFLICT(tenant,assistant) DO UPDATE SET generation=generation+1,state='queued',error=''",
      t,
      aid,
    );
  }
  function valid(job, revision) {
    return (
      !stopping &&
      config(job.tenant)?.revision === revision &&
      !!config(job.tenant)?.enabled &&
      state(job.tenant, job.assistant)?.generation === job.generation
    );
  }
  function sources(t, aid) {
    const map = new Map();
    const put = (d) => {
      if(['structure:','database:','standard:'].some(prefix=>d.id.startsWith(prefix)))return; // Dedicated strategies do not need vector copies.
      if (allowed(t, aid, d, 'owner')) map.set(d.id + ':' + d.version + ':' + hash(d.text), d);
    };
    all('SELECT * FROM docs WHERE tenant=? AND assistant=? AND deleted=0', t, aid).forEach(put);
    wikiDocuments({get,all},t,aid).forEach(put);
    for (const r of all('SELECT snapshot FROM releases WHERE tenant=? AND assistant=?', t, aid)) {
      const snap = JSON.parse(r.snapshot);
      if (snap.docs.some((d) => allowed(t, aid, d, 'owner')))
        assertModelPolicy(config(t).settings, snap.config);
      for (const d of snap.docs) put(d);
    }
    return [...map.values()];
  }
  async function build(job) {
    buildController = new AbortController();
    const t = job.tenant,
      aid = job.assistant,
      c = config(t);
    if (!c?.enabled) return;
    const a = get('SELECT * FROM assistants WHERE tenant=? AND id=? AND deleted=0', t, aid);
    if (!a) {
      run(
        "UPDATE vector_state SET state='disabled',chunks=0 WHERE tenant=? AND assistant=?",
        t,
        aid,
      );
      return;
    }
    run("UPDATE vector_state SET state='building',error='' WHERE tenant=? AND assistant=?", t, aid);
    try {
      assertModelPolicy(c.settings, JSON.parse(a.config));
      const documents = sources(t, aid);
      assertSourceDestination(get,t,aid,documents,c.settings);
      const pieces = documents.flatMap((d) =>
        chunks(d).map((x) => ({ ...x, digest: hash(d.text) })),
      );
      if (pieces.length > 5000) fail(413, '单助手索引超过 5000 片段，请拆分知识库');
      const cached = all(
        'SELECT doc,version,digest,chunk,vector FROM vector_chunks WHERE tenant=? AND assistant=? AND revision=?',
        t,
        aid,
        c.revision,
      );
      const cache = new Map(
        cached.map((x) => [
          x.doc + ':' + x.version + ':' + x.digest + ':' + x.chunk,
          JSON.parse(x.vector),
        ]),
      );
      let dimension = 0;
      for (let i = 0; i < pieces.length; i += 8) {
        if (!valid(job, c.revision)) return;
        assertModelPolicy(c.settings, JSON.parse(assistant(t, aid).config));
        const batch = pieces.slice(i, i + 8),
          missing = batch.filter(
            (x) => !cache.has(x.id + ':' + x.version + ':' + x.digest + ':' + x.index),
          );
        let generated = [];
        if (missing.length)
          generated = await embed(
            c.settings,
            vault.open(c.settings.secret),
            missing.map((x) => (c.settings.documentPrefix || '') + x.text),
            {signal:buildController.signal},
          );
        if (!valid(job, c.revision)) return;
        let offset = 0;
        for (const piece of batch) {
          piece.vector =
            cache.get(piece.id + ':' + piece.version + ':' + piece.digest + ':' + piece.index) ||
            generated[offset++];
          if (dimension && piece.vector.length !== dimension)
            fail(502, '嵌入模型返回格式或维度无效');
          dimension = piece.vector.length;
        }
      }
      if (!valid(job, c.revision)) return;
      transaction(db, () => {
        run('DELETE FROM vector_chunks WHERE tenant=? AND assistant=?', t, aid);
        for (const p of pieces)
          run(
            'INSERT INTO vector_chunks VALUES(?,?,?,?,?,?,?,?,?)',
            t,
            aid,
            p.id,
            p.version,
            p.digest,
            c.revision,
            p.index,
            p.text,
            JSON.stringify(p.vector),
          );
        run(
          "UPDATE vector_state SET state='ready',error='',dimensions=?,chunks=? WHERE tenant=? AND assistant=? AND generation=?",
          dimension,
          pieces.length,
          t,
          aid,
          job.generation,
        );
      });
    } catch (e) {
      if (valid(job, c.revision)) {
        run(
          "UPDATE vector_state SET state='failed',error=? WHERE tenant=? AND assistant=?",
          e.status === 403
            ? '保密设置禁止向云端模型发送问题和资料'
            : '向量索引失败，请检查嵌入模型连接、维度和资料长度后重建',
          t,
          aid,
        );
        onFailure(t);
      }
    }
  }
  async function pump() {
    while (!stopping) {
      const job = get(
        "SELECT s.* FROM vector_state s JOIN embedding_configs e ON e.tenant=s.tenant WHERE s.state='queued' AND e.enabled=1 ORDER BY s.rowid LIMIT 1",
      );
      if (!job) return;
      await build(job);
    }
  }
  function wake() {
    if (stopping || active) return;
    active = pump().finally(() => (active = null));
  }
  const timer = setInterval(wake, 500);
  timer.unref();
  async function search({
    question,
    documents,
    tenant: t,
    assistantId: aid,
    user,
    config: snapshotConfig,
  }) {
    const c = config(t);
    if (!c?.enabled) return retrieve(question, documents);
    // A queued draft must not disable a complete, still-authorized published snapshot.
    // Exact version/digest/revision and complete chunk coverage below are the readiness boundary.
    if (!documents.length) return [];
    const current = assistant(t, aid);
    assertModelPolicy(c.settings, snapshotConfig, JSON.parse(current.config));
    const role = member(t, user).role;
    const permitted = documents.filter((d) => allowed(t, aid, d, role, user));
    if (!permitted.length) return [];
    // SQL is scoped to exact authorized document versions; other tenants and roles never enter ranking.
    const candidates = [];
    for (const d of permitted) {
      const rows = all(
        'SELECT chunk,text,vector FROM vector_chunks WHERE tenant=? AND assistant=? AND doc=? AND version=? AND digest=? AND revision=?',
        t,
        aid,
        d.id,
        d.version,
        hash(d.text),
        c.revision,
      );
      const pieces = chunks(d);
      if (rows.length !== pieces.length) fail(409, '向量索引与资料版本不一致，请重建');
      for (const row of rows)
        candidates.push({
          id: d.id,
          name: d.name,
          version: d.version,
          access: d.access,
          ...(d.origin ? {origin:d.origin} : {}),
          ...(d.authority ? {authority:d.authority} : {}),
          index: row.chunk,
          location: pieces[row.chunk - 1]?.location,
          text: row.text,
          vector: JSON.parse(row.vector),
        });
    }
    rate('embedding-query:' + t, queryLimit(t));
    const [query] = await embed(c.settings, vault.open(c.settings.secret), [
      (c.settings.queryPrefix || '') + question,
    ]);
    if (
      config(t)?.revision !== c.revision ||
      !config(t)?.enabled
    )
      fail(409, '索引或模型配置已变化，请重新提问');
    assertModelPolicy(c.settings, snapshotConfig, JSON.parse(assistant(t, aid).config));
    const fresh = member(t, user);
    for(const d of permitted){
      const count=get('SELECT COUNT(*) n FROM vector_chunks WHERE tenant=? AND assistant=? AND doc=? AND version=? AND digest=? AND revision=?',t,aid,d.id,d.version,hash(d.text),c.revision).n;
      if(count!==chunks(d).length)fail(409,'索引或资料已变化，请重新提问');
    }
    const dense = candidates
      .filter((x) => allowed(t, aid, x, fresh.role, user))
      .map((x) => {
        if (x.vector.length !== query.length) fail(502, '嵌入模型返回格式或维度无效');
        return { ...x, similarity: x.vector.reduce((sum, v, i) => sum + v * query[i], 0) };
      })
      .filter((x) => x.similarity >= c.settings.minScore && matchesIdentifiers(question,x.text))
      .sort((a, b) => b.similarity - a.similarity);
    const lexical = retrieve(
      question,
      permitted.filter((d) => allowed(t, aid, d, fresh.role, user)),
    );
    const fused=new Map();
    for(const ranked of [dense,lexical])ranked.forEach((x,i)=>{
      const key=x.id+':'+x.version+':'+x.index;
      if(!fused.has(key)){
        const {vector,score,...source}=x;
        fused.set(key,{...source,score:0,retrieval:'hybrid'});
      }
      fused.get(key).score+=1/(60+i);
    });
    return [...fused.values()]
      .sort((a, b) => b.score - a.score || (b.similarity||0) - (a.similarity||0))
      .slice(0, 5);
  }
  return {
    config,
    status,
    queue,
    search,
    wake,
    close: async () => {
      stopping = true;
      clearInterval(timer);
      buildController?.abort();
      if (active) await active;
    },
  };
}
