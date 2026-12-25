import { id, now, fail, str, enumOf, hash } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { parseIsolated } from './parsers/parse-service.mjs';
import { textEncoding, TEXT_ENCODING_ERROR } from './parsers/text-decoder.mjs';
import {scanSensitive} from '../security/sensitive.mjs';
export function createImportService({
  db,
  get,
  all,
  run,
  audit,
  edit,
  budget,
  parseImport = parseIsolated,
}) {
  db.exec(
    `CREATE TABLE IF NOT EXISTS import_jobs(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,user TEXT NOT NULL,request_key TEXT NOT NULL,name TEXT NOT NULL,digest TEXT NOT NULL,state TEXT NOT NULL,payload BLOB,text TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT '',attempts INTEGER NOT NULL DEFAULT 0,doc_id TEXT,created TEXT NOT NULL,updated TEXT NOT NULL,UNIQUE(tenant,assistant,request_key));CREATE INDEX IF NOT EXISTS import_queue ON import_jobs(state,created);`,
  );
  db.exec('CREATE TABLE IF NOT EXISTS import_options(job TEXT PRIMARY KEY,force_ocr INTEGER NOT NULL)');
  if (!all('PRAGMA table_info(import_options)').some(c => c.name === 'encoding'))
    db.exec("ALTER TABLE import_options ADD COLUMN encoding TEXT NOT NULL DEFAULT 'utf-8'");
  // A stopped process cannot finish its claimed work. Requeue without changing the request identity.
  run("UPDATE import_jobs SET state='queued',updated=? WHERE state='processing'", now());
  let stopping = false,
    active = null,
    scheduled = false,
    currentJob = null,
    controller = null;
  const normalized = (s) => s.replace(/\r\n?/g, '\n').trim();
  function conflicts(j, name = j.name, ignoreId) {
    const docs = all(
      'SELECT id,name,text FROM docs WHERE tenant=? AND assistant=? AND deleted=0',
      j.tenant,
      j.assistant,
    );
    return {
      duplicate: docs.some((d) => d.id !== ignoreId && normalized(d.text) === normalized(j.text)),
      sameName: docs.some((d) => d.id !== ignoreId && d.name.toLowerCase() === name.toLowerCase()),
    };
  }
  function safe(j, detail = false) {
    return {
      id: j.id,
      name: j.name,
      state: j.state,
      error: j.error,
      attempts: j.attempts,
      forceOcr:!!get('SELECT force_ocr FROM import_options WHERE job=?',j.id)?.force_ocr,
      encoding:get('SELECT encoding FROM import_options WHERE job=?',j.id)?.encoding || 'utf-8',
      docId: j.doc_id,
      created: j.created,
      updated: j.updated,
      ...(detail && j.state === 'review'
        ? { text: j.text, characters: j.text.length, sensitiveFindings:scanSensitive(j.text), ...conflicts(j) }
        : {}),
    };
  }
  function find(t, aid, jid) {
    const j = get('SELECT * FROM import_jobs WHERE id=? AND tenant=? AND assistant=?', jid, t, aid);
    if (!j) fail(404, '导入任务不存在');
    return j;
  }
  function authorized(j) {
    const m = get('SELECT role FROM members WHERE tenant=? AND user=?', j.tenant, j.user);
    const a = get('SELECT deleted FROM assistants WHERE tenant=? AND id=?', j.tenant, j.assistant);
    return m && ['owner', 'editor'].includes(m.role) && a && !a.deleted;
  }
  async function pump() {
    while (!stopping) {
      const j = get(
        "SELECT * FROM import_jobs WHERE state='queued' ORDER BY created,rowid LIMIT 1",
      );
      if (!j) return;
      if (j.attempts >= 3) {
        run(
          "UPDATE import_jobs SET state='failed',error=?,updated=? WHERE id=?",
          '已达到三次解析上限，请取消后检查文件',
          now(),
          j.id,
        );
        continue;
      }
      run(
        "UPDATE import_jobs SET state='processing',attempts=attempts+1,updated=? WHERE id=?",
        now(),
        j.id,
      );
      currentJob = j.id;
      controller = new AbortController();
      try {
        if (!authorized(j)) throw Error('permission');
        const text = str(
          await parseImport(j.name, Buffer.from(j.payload), { signal: controller.signal, forceOcr:!!get('SELECT force_ocr FROM import_options WHERE job=?',j.id)?.force_ocr, encoding:get('SELECT encoding FROM import_options WHERE job=?',j.id)?.encoding || 'utf-8' }),
          600000,
        );
        if (!authorized(j)) throw Error('permission');
        run(
          "UPDATE import_jobs SET state='review',payload=NULL,text=?,error='',updated=? WHERE id=? AND state='processing'",
          text,
          now(),
          j.id,
        );
      } catch (e) {
        const failed=run(
          "UPDATE import_jobs SET state='failed',error=?,updated=? WHERE id=? AND state='processing'",
          authorized(j)
            ? (e.message === TEXT_ENCODING_ERROR ? TEXT_ENCODING_ERROR : '解析失败或正文为空，请检查格式、加密、扫描件及文件大小后重试')
            : '任务创建者已无编辑权限或助手已归档',
          now(),
          j.id,
        );
        if(failed.changes)budget?.alert(j.tenant,'import_failed');
      } finally {
        currentJob = null;
        controller = null;
      }
    }
  }
  function wake() {
    if (stopping || active || scheduled) return;
    scheduled = true;
    setImmediate(() => {
      scheduled = false;
      if (stopping) return;
      active = pump().finally(() => {
        active = null;
      });
    });
  }
  function enqueue(t, aid, u, b) {
    const name = str(b.name, 100),
      key = str(b.requestKey, 100);
    if (!/\.(txt|md|csv|json|pdf|docx|xlsx|png|jpe?g)$/i.test(name) || /[\/\\]/.test(name))
      fail(400, '文件格式不支持');
    if (typeof b.base64 !== 'string' || b.base64.length > 11184812) fail(413, '文件不能超过 8 MB');
    if (!b.base64 || Buffer.from(b.base64, 'base64').toString('base64') !== b.base64)
      fail(400, '文件编码无效');
    const bytes = Buffer.from(b.base64, 'base64');
    if (bytes.length > 8388608) fail(413, '文件不能超过 8 MB');
    if (!bytes.length) fail(400, '文件内容为空');
    const encoding = textEncoding(name, b.encoding);
    if (name.toLowerCase().endsWith('.json')) {
      try {
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      } catch {
        fail(400, 'JSON 文件内容无效');
      }
    }
    if(b.forceOcr!==undefined&&typeof b.forceOcr!=='boolean')fail(400,'OCR选项无效');
    const forceOcr=!!b.forceOcr;
    if(forceOcr&&!name.toLowerCase().endsWith('.pdf'))fail(400,'强制OCR仅用于PDF');
    const digest = hash(bytes),
      prior = get(
        'SELECT * FROM import_jobs WHERE tenant=? AND assistant=? AND request_key=?',
        t,
        aid,
        key,
      );
    if (prior) {
      const options = get('SELECT * FROM import_options WHERE job=?',prior.id);
      if (prior.digest !== digest || prior.name !== name || !!options?.force_ocr!==forceOcr || (options?.encoding || 'utf-8') !== encoding) fail(409, '同一请求标识不能用于不同文件');
      return safe(prior);
    }
    const pending = get(
      "SELECT count(*) AS n,coalesce(sum(length(payload)),0) AS bytes FROM import_jobs WHERE tenant=? AND state IN ('queued','processing','review','failed')",
      t,
    );
    if (pending.n >= 10 || pending.bytes + bytes.length > 33554432) {
      budget?.alert(t,'import_backlog');
      fail(429, '待处理任务过多，请先完成或取消旧任务');
    }
    const jid = id();
    transaction(db, () => {
      run(
        'INSERT INTO import_jobs(id,tenant,assistant,user,request_key,name,digest,state,payload,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        jid,
        t,
        aid,
        u,
        key,
        name,
        digest,
        'queued',
        bytes,
        now(),
        now(),
      );
      run('INSERT INTO import_options(job,force_ocr,encoding) VALUES(?,?,?)',jid,forceOcr?1:0,encoding);
      audit(t, u, '提交知识导入任务 ' + jid);
    });
    wake();
    return safe(find(t, aid, jid));
  }
  function action(t, aid, u, jid, action, b) {
    return transaction(db, () => {
      const j = find(t, aid, jid);
      if (action === 'cancel') {
        if (j.state === 'cancelled') return safe(j);
        if (j.state === 'completed') fail(409, '已保存任务不能取消，请在资料列表管理');
        run(
          "UPDATE import_jobs SET state='cancelled',payload=NULL,text='',error='',updated=? WHERE id=?",
          now(),
          jid,
        );
        if (currentJob === jid) controller?.abort();
        audit(t, u, '取消知识导入任务 ' + jid);
        return safe(find(t, aid, jid));
      }
      if (action === 'retry') {
        if (j.state !== 'failed' || !j.payload) fail(409, '只有失败任务可以重试');
        if (j.attempts >= 3) fail(409, '已达到三次解析上限，请取消后检查文件');
        if (!authorized(j)) fail(403, '任务创建者已无编辑权限或助手已归档');
        run("UPDATE import_jobs SET state='queued',error='',updated=? WHERE id=?", now(), jid);
        audit(t, u, '重试知识导入任务 ' + jid);
        wake();
        return safe(find(t, aid, jid));
      }
      if (action === 'commit') {
        if (j.state === 'completed') return { id: j.doc_id, state: j.state };
        if (j.state !== 'review') fail(409, '任务尚未完成解析或已取消');
        const targetId = b.targetDocId ? str(b.targetDocId,100) : null;
        const target = targetId && get('SELECT * FROM docs WHERE id=? AND tenant=? AND assistant=? AND deleted=0',targetId,t,aid);
        if(targetId && !target) fail(404,'要更新的资料不存在');
        if(target && (!Number.isSafeInteger(b.targetVersion) || target.version!==b.targetVersion)) fail(409,'资料已更新，请刷新后重新核对文件');
        if(target && b.confirmUpdate!==true) fail(400,'请确认已核对更新前后的资料');
        const name = str(b.name || target?.name || j.name, 100),
          category = str(b.category || target?.category || '未分类', 80),
          access = enumOf(b.access ?? target?.access, ['all', 'admin']);
        const reviewedText=b.text===undefined?j.text:str(b.text,600000);
        const sensitive=scanSensitive(reviewedText);
        if(sensitive.length&&b.confirmSensitive!==true)fail(400,'检测到疑似个人信息或凭据，请核对并确认以机密资料保存');
        const check = conflicts({...j,text:reviewedText}, name, targetId);
        if (check.duplicate) fail(409, '已有相同正文，不能重复导入');
        if (check.sameName) fail(409, '已有同名资料，请修改名称或在原资料中更新');
        const did = targetId || id();
        if(target) {
          if(target.text===reviewedText && target.name===name && target.category===category && target.access===access) fail(409,'文件内容与当前资料相同，无需更新');
          run('UPDATE docs SET name=?,category=?,access=?,text=?,version=version+1,updated=? WHERE id=? AND tenant=? AND assistant=? AND version=?',name,category,access,reviewedText,now(),did,t,aid,b.targetVersion);
        } else run(
          'INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,0,?)',
          did,
          t,
          aid,
          name,
          category,
          access,
          reviewedText,
          1,
          now(),
        );
        if(sensitive.length)run('INSERT INTO doc_classifications VALUES(?,?,?) ON CONFLICT(tenant,doc) DO UPDATE SET level=excluded.level',t,did,'restricted');
        run(
          "UPDATE import_jobs SET state='completed',doc_id=?,payload=NULL,text='',updated=? WHERE id=?",
          did,
          now(),
          jid,
        );
        audit(t, u, (target?'通过文件更新资料 '+did+' v'+(target.version+1)+'；':'')+'确认知识导入任务 ' + jid);
        return { id: did, state: 'completed' };
      }
      fail(404, '接口不存在');
    });
  }
  wake();
  return {
    enqueue,
    action,
    list: (t, aid) =>
      all(
        "SELECT id,name,state,error,attempts,doc_id,created,updated FROM import_jobs WHERE tenant=? AND assistant=? ORDER BY CASE WHEN state IN ('completed','cancelled') THEN 1 ELSE 0 END,created DESC,rowid DESC LIMIT 100",
        t,
        aid,
      ).map((j) => safe(j)),
    detail: (t, aid, jid) => safe(find(t, aid, jid), true),
    close: async () => {
      stopping = true;
      if (currentJob) {
        run("UPDATE import_jobs SET state='queued',updated=? WHERE id=? AND state='processing'", now(), currentJob);
        controller?.abort();
      }
      if (active) await active;
    },
  };
}
export function createImportRoutes({ imports, edit, rate, wiki }) {
  return async ({ t, aid, u, m, method, p, body }) => {
    edit(m);
    if (method === 'GET') return p[6] ? imports.detail(t, aid, p[6]) : imports.list(t, aid);
    if (method === 'POST') {
      rate('import:' + t, 30);
      if (!p[6]) return imports.enqueue(t, aid, u.id, body);
      if (body.prepareSummary !== undefined && typeof body.prepareSummary !== 'boolean') fail(400, '摘要选项无效');
      const result = imports.action(t, aid, u.id, p[6], p[7], body);
      if (p[7] === 'commit' && body.prepareSummary) {
        // Saving reviewed source text succeeds independently of optional derived generation.
        try { result.summary = wiki.prepareSource(t, aid, u.id, result.id); }
        catch { result.summaryError = '资料已保存；摘要任务未建立，请在资料整理中检查来源长度、有效期和任务限额后重试'; }
      }
      return result;
    }
  };
}
