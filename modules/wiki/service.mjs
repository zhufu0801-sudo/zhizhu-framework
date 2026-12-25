import { id, now, fail, str, hash } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { generate } from '../models/provider.mjs';
import { assertModelPolicy } from '../security/model-policy.mjs';
import { sourceStamp, validDependencies, wikiAllowed } from './sources.mjs';
import { wikiMission, wikiSegmentMission } from './prompt.mjs';
import {assertSourceDestination} from '../security/classification.mjs';
import { lintWiki } from './lint.mjs';
import { summarizeWiki, summaryPlan } from './summarize.mjs';
export function createWiki({
  db,
  get,
  all,
  run,
  member,
  edit,
  assistant,
  docs,
  vault,
  audit,
  governance,
  rate,
  generateWiki = generate,
}) {
  let stopping = false,
    active = null, runningJob = null;
  // A crashed generation may already have incurred cost. Retry is explicit, never automatic.
  run(
    "UPDATE wiki_jobs SET state='failed',error='生成被服务重启中断，请重试',updated=? WHERE state='running'",
    now(),
  );
  const page = (t, aid, pid) => {
    const p = get(
      'SELECT * FROM wiki_pages WHERE id=? AND tenant=? AND assistant=? AND archived=0',
      pid,
      t,
      aid,
    );
    if (!p) fail(404, 'Wiki 页面不存在');
    return p;
  };
  function selected(t, aid, ids, role) {
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 12 ||
      new Set(ids).size !== ids.length ||
      ids.some((x) => typeof x !== 'string')
    )
      fail(400, '请选择 1–12 份不同的原始资料');
    const choices = docs(t, aid),
      sources = ids.map((did) => choices.find((d) => d.id === did));
    if (sources.some((d) => !d)) fail(409, '来源已删除或不属于当前助手');
    if (!validDependencies(get, t, aid, sources.map(sourceStamp), role))
      fail(409, '来源已过期或无权访问');
    summaryPlan(sources);
    return sources;
  }
  function checkBody(body, deps) {
    const value = str(body, 30000),
      citations = [...value.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
    if (!citations.length || citations.some((n) => n < 1 || n > deps.length))
      fail(400, 'Wiki 正文需包含有效的 [1] 等来源编号');
    return value;
  }
  function enqueue(t, aid, p, u, ids) {
    edit(member(t, u));
    const selectedSources = selected(t, aid, ids, 'owner');
    if (
      get(
        "SELECT id FROM wiki_jobs WHERE page=? AND tenant=? AND state IN ('queued','running')",
        p.id,
        t,
      )
    )
      fail(409, '该页面已有生成任务');
    if (
      get("SELECT COUNT(*) n FROM wiki_jobs WHERE tenant=? AND state IN ('queued','running')", t)
        .n >= 5
    )
      fail(429, '企业最多同时保留 5 个 Wiki 任务');
    const jid = id();
    run(
      'INSERT INTO wiki_jobs VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      jid,
      t,
      aid,
      p.id,
      u,
      p.revision,
      JSON.stringify(ids),
      'queued',
      '',
      now(),
      now(),
    );
    run(
      'UPDATE wiki_pages SET last_sources=?,maintainer=? WHERE id=?',
      hash(JSON.stringify(selectedSources.map(sourceStamp))),
      u,
      p.id,
    );
    return { id: p.id, jobId: jid };
  }
  async function execute(job) {
    const controller = new AbortController();
    let timedOut = false;
    const deadline = setTimeout(() => { timedOut=true;controller.abort(); }, 3600000);
    deadline.unref();
    runningJob = {page:job.page, controller};
    let stage = 'source';
    run(
      "UPDATE wiki_jobs SET state='running',updated=? WHERE id=? AND state='queued'",
      now(),
      job.id,
    );
    try {
      const p = page(job.tenant, job.assistant, job.page),
        a = assistant(job.tenant, job.assistant),
        m = member(job.tenant, job.actor);
      edit(m);
      if (p.revision !== job.revision) fail(409, '草稿已修改，未覆盖人工编辑');
      const sources = selected(job.tenant, job.assistant, JSON.parse(job.source_ids), m.role),
        deps = sources.map(sourceStamp),
        config = JSON.parse(a.config),
        model = get('SELECT model FROM tenants WHERE id=?', job.tenant).model,
        conf = JSON.parse(model);
      assertModelPolicy(conf, config);
      assertSourceDestination(get,job.tenant,job.assistant,sources,conf);
      if (!conf.baseUrl || !conf.model) fail(409, '请先配置回答模型');
      stage = 'model';
      const assertCurrent = () => {
        stage='changed';
        if (stopping || controller.signal.aborted || get('SELECT state FROM wiki_jobs WHERE id=?', job.id)?.state !== 'running') fail(499,'摘要任务已取消');
        edit(member(job.tenant,job.actor));
        if(page(job.tenant,job.assistant,job.page).revision!==job.revision || assistant(job.tenant,job.assistant).config!==a.config || get('SELECT model FROM tenants WHERE id=?',job.tenant).model!==model || !validDependencies(get,job.tenant,job.assistant,deps,'owner')) fail(409,'来源、模型或草稿已变化，请重新生成');
      };
      const result = await summarizeWiki(sources, async (input, instruction, phase) => {
        assertCurrent();stage='model';
        const part = await governance.track(job.tenant, job.actor, job.assistant, 'wiki', () => generateWiki(
          conf,
          vault.open(conf.secret),
          {
            ...config,
            grounded: true,
            mission: phase==='final'?wikiMission:wikiSegmentMission,
          },
          (phase==='final'?'整理主题：' + p.title+'。':'整理当前输入供后续合并。') + instruction,
          input,
          [],
          undefined,
          { purpose: 'wiki', signal: controller.signal },
        ));
        assertCurrent();
        if(part.truncated) {stage='truncated';fail(502,'Wiki 内容被模型截断，请缩小主题范围');}
        stage='citations';checkBody(part.answer,input);
        return part;
      }, progress => run('INSERT INTO wiki_job_progress(job,body) VALUES(?,?) ON CONFLICT(job) DO UPDATE SET body=excluded.body',job.id,JSON.stringify(progress)));
      if (stopping || get('SELECT state FROM wiki_jobs WHERE id=?', job.id)?.state !== 'running')
        return;
      stage = 'changed';
      edit(member(job.tenant, job.actor));
      const current = page(job.tenant, job.assistant, job.page),
        live = assistant(job.tenant, job.assistant);
      if (
        current.revision !== job.revision ||
        hash(live.config) !== hash(a.config) ||
        get('SELECT model FROM tenants WHERE id=?', job.tenant).model !== model ||
        !validDependencies(get, job.tenant, job.assistant, deps, 'owner')
      )
        fail(409, '来源、模型或草稿已变化，请重新生成');
      if (result.truncated) { stage = 'truncated'; fail(502, 'Wiki 内容被模型截断，请缩小主题范围'); }
      stage = 'citations';
      const body = checkBody(result.answer, deps);
      stage = 'save';
      transaction(db, () => {
        run(
          'UPDATE wiki_pages SET body=?,deps=?,manual=0,revision=revision+1,updated=? WHERE id=?',
          body,
          JSON.stringify(deps),
          now(),
          p.id,
        );
        run("UPDATE wiki_jobs SET state='ready',updated=? WHERE id=?", now(), job.id);
        audit(job.tenant, job.actor, '生成 Wiki 草稿（待人工审核）');
      });
    } catch (e) {
      if (e.code === 'MODEL_OUTPUT_LIMIT') stage = 'truncated';
      if (e.code === 'WIKI_SUMMARY_LIMIT') stage = 'summary_limit';
      if (timedOut) stage = 'time_limit';
      if (get('SELECT state FROM wiki_jobs WHERE id=?', job.id)?.state === 'running')
        run(
          "UPDATE wiki_jobs SET state='failed',error=?,updated=? WHERE id=?",
          e.status === 429
            ? '请求额度已满，请稍后重试'
            : ({source:'无法整理：请检查来源有效期、编辑权限与回答模型配置',model:'回答模型未完成摘要，请检查连接及模型输出后重试',changed:'生成期间来源、模型或草稿发生变化，结果未覆盖原稿',truncated:'摘要被模型输出上限截断，请缩小主题范围后重新生成',citations:'摘要缺少有效来源编号或正文格式无效，请重新生成并核对',save:'摘要保存失败，请检查服务状态后重试',summary_limit:'分段摘要超过长度上限，请调整模型或缩小主题范围',time_limit:'摘要超过一小时执行上限，请缩小主题范围；不会自动重试'})[stage],
          now(),
          job.id,
        );
    } finally { clearTimeout(deadline);runningJob = null; }
  }
  let scanned = 0;
  const tick = () => {
    if (stopping || active) return;
    if (Date.now() - scanned > 1000) {
      scanned = Date.now();
      for (const p of all(
        'SELECT * FROM wiki_pages WHERE archived=0 AND auto_refresh=1 AND manual=0',
      )) {
        try {
          const deps = JSON.parse(p.deps);
          if (!deps.length || validDependencies(get, p.tenant, p.assistant, deps, 'owner'))
            continue;
          const sources = selected(
              p.tenant,
              p.assistant,
              deps.map((d) => d.id),
              'owner',
            ),
            signature = hash(JSON.stringify(sources.map(sourceStamp)));
          if (signature !== p.last_sources)
            enqueue(
              p.tenant,
              p.assistant,
              p,
              p.maintainer,
              sources.map((d) => d.id),
            );
        } catch {
          /* Invalid/deleted sources or revoked maintainer remain stale, never broaden access. */
        }
      }
    }
    const job = get("SELECT * FROM wiki_jobs WHERE state='queued' ORDER BY rowid LIMIT 1");
    if (job) active = execute(job).finally(() => (active = null));
  };
  const timer = setInterval(tick, 300);
  timer.unref();
  function readable(t, aid, role, user) {
    const a = assistant(t, aid),
      release = get(
        'SELECT snapshot FROM releases WHERE id=? AND tenant=? AND assistant=?',
        a.release || '',
        t,
        aid,
      );
    if (!release) return [];
    return JSON.parse(release.snapshot).docs.filter(
      (d) => d.id.startsWith('wiki:') && wikiAllowed(get, t, aid, d, role, user),
    );
  }
  function view(t, aid, p) {
    const deps = JSON.parse(p.deps),
      valid = validDependencies(get, t, aid, deps, 'owner');
    const approved = p.published
      ? get(
          'SELECT snapshot FROM wiki_versions WHERE page=? AND version=? AND tenant=?',
          p.id,
          p.published,
          t,
        )
      : null;
    const reviewed =
      valid &&
      approved &&
      JSON.parse(approved.snapshot).text === p.body &&
      JSON.parse(approved.snapshot).name === p.title;
    return {
      ...p,
      deps,
      valid,
      status: !p.body ? 'empty' : valid ? (reviewed ? 'reviewed' : 'draft') : 'stale',
      jobs: all(
        'SELECT id,state,error,created,updated FROM wiki_jobs WHERE page=? AND tenant=? ORDER BY rowid DESC LIMIT 5',
        p.id,
        t,
      ).map(j=>({...j,progress:JSON.parse(get('SELECT body FROM wiki_job_progress WHERE job=?',j.id)?.body || 'null')})),
      publishedValid:
        !!p.published &&
        wikiAllowed(get, t, aid, { id: 'wiki:' + p.id, version: p.published }, 'owner'),
    };
  }
  function insertDraft(t, aid, u, body) {
    edit(member(t, u));
    rate('wiki-create:' + t, 10);
    const title = str(body.title, 100);
    selected(t, aid, body.sourceIds, 'owner');
    if (get('SELECT count(*) n FROM wiki_pages WHERE tenant=? AND assistant=? AND archived=0', t, aid).n >= 100)
      fail(429, '每个助手最多 100 个 Wiki 页面');
    const pid = id();
    run('INSERT INTO wiki_pages(id,tenant,assistant,title,updated,auto_refresh) VALUES(?,?,?,?,?,?)',
      pid, t, aid, title, now(), body.autoRefresh === true ? 1 : 0);
    audit(t, u, '创建 Wiki 生成任务');
    return enqueue(t, aid, page(t, aid, pid), u, body.sourceIds);
  }
  function summaryFor(t, aid, did) {
    const found = get('SELECT p.* FROM wiki_source_summaries s JOIN wiki_pages p ON p.id=s.page AND p.tenant=s.tenant AND p.assistant=s.assistant WHERE s.tenant=? AND s.assistant=? AND s.doc=? AND p.archived=0', t, aid, did);
    return found ? view(t, aid, found) : null;
  }
  function prepareSource(t, aid, u, did) {
    edit(member(t, u));
    const [source] = selected(t, aid, [did], 'owner');
    return transaction(db, () => {
      const prior = summaryFor(t, aid, did);
      // Repeated clicks never overwrite edits or spend another model request.
      if (prior) return { id: prior.id, reused: true };
      const result = insertDraft(t, aid, u, { title: ('资料摘要 · ' + source.name).slice(0, 100), sourceIds: [did] });
      run('INSERT INTO wiki_source_summaries VALUES(?,?,?,?) ON CONFLICT(tenant,assistant,doc) DO UPDATE SET page=excluded.page', t, aid, did, result.id);
      return { ...result, reused: false };
    });
  }
  async function routes({ t, m, u, aid, a, p, method, body }) {
    const pid = p[6],
      action = p[7];
    if (pid === 'lint') {
      edit(m);
      if (method !== 'GET' || action) fail(405, '仅支持读取检查结果');
      return lintWiki(
        all('SELECT id,title,body,deps,revision FROM wiki_pages WHERE tenant=? AND assistant=? AND archived=0 ORDER BY id', t, aid),
        deps => validDependencies(get, t, aid, deps, m.role),
      );
    }
    if (m.role === 'member') {
      if (method !== 'GET' || action) fail(403, '需要管理员或编辑者权限');
      const visible = readable(t, aid, m.role, u.id),
        visibleIds = new Set(visible.map((d) => d.id.slice(5)));
      const pages = visible.map((d) => ({
        id: d.id.slice(5),
        title: d.name,
        body: d.text,
        version: d.version,
        sources: d.deps.map((s, i) => ({ number: i + 1, name: s.name, version: s.version })),
        related: (d.related || []).filter((id) => visibleIds.has(id)),
      }));
      if (!pid) return pages;
      const found = pages.find((x) => x.id === pid);
      if (!found) fail(404, 'Wiki 页面尚未发布或来源已失效');
      return found;
    }
    edit(m);
    if (!pid && method === 'GET')
      return all(
        'SELECT * FROM wiki_pages WHERE tenant=? AND assistant=? AND archived=0 ORDER BY updated DESC',
        t,
        aid,
      ).map((x) => view(t, aid, x));
    if (!pid && method === 'POST') {
      return transaction(db, () => insertDraft(t, aid, u.id, body));
    }
    const current = page(t, aid, pid);
    if (action === 'maintenance' && method === 'POST') {
      if (body.revision !== current.revision || typeof body.autoRefresh !== 'boolean')
        fail(409, 'Wiki 设置已变化，请刷新');
      run(
        'UPDATE wiki_pages SET auto_refresh=?,maintainer=?,revision=revision+1,updated=? WHERE id=?',
        body.autoRefresh ? 1 : 0,
        u.id,
        now(),
        pid,
      );
      audit(t, u.id, '更新 Wiki 自动维护设置');
      return view(t, aid, page(t, aid, pid));
    }
    if (!action && method === 'GET') return view(t, aid, current);
    if (!action && method === 'PUT') {
      if (body.revision !== current.revision) fail(409, 'Wiki 草稿已修改，请刷新');
      const deps = JSON.parse(current.deps);
      if (!validDependencies(get, t, aid, deps, m.role)) fail(409, '来源已变化，请重新生成草稿');
      run(
        'UPDATE wiki_pages SET title=?,body=?,manual=1,auto_refresh=?,maintainer=?,revision=revision+1,updated=? WHERE id=?',
        str(body.title, 100),
        checkBody(body.body, deps),
        body.autoRefresh === true ? 1 : 0,
        u.id,
        now(),
        pid,
      );
      audit(t, u.id, '编辑 Wiki 草稿');
      return view(t, aid, page(t, aid, pid));
    }
    if (!action && method === 'DELETE') {
      transaction(db, () => {
        run('UPDATE wiki_pages SET archived=1,updated=? WHERE id=?', now(), pid);
        run(
          "UPDATE wiki_jobs SET state='cancelled',updated=? WHERE page=? AND state IN ('queued','running')",
          now(),
          pid,
        );
        audit(t, u.id, '归档 Wiki 并撤销历史检索');
      });
      if (runningJob?.page === pid) runningJob.controller.abort();
      return { ok: true };
    }
    if (action === 'generate' && method === 'POST') {
      if (body.revision !== current.revision) fail(409, 'Wiki 草稿已修改，请刷新');
      return enqueue(t, aid, current, u.id, body.sourceIds);
    }
    if (action === 'cancel' && method === 'POST') {
      run(
        "UPDATE wiki_jobs SET state='cancelled',updated=? WHERE page=? AND tenant=? AND state IN ('queued','running')",
        now(),
        pid,
        t,
      );
      if (runningJob?.page === pid) runningJob.controller.abort();
      return { ok: true };
    }
    if (action === 'publish' && method === 'POST') {
      if (body.revision !== current.revision || body.reviewed !== true)
        fail(409, '请核对当前草稿与来源并确认审核');
      const deps = JSON.parse(current.deps);
      if (!validDependencies(get, t, aid, deps, m.role)) fail(409, '来源已变化，请重新生成草稿');
      checkBody(current.body, deps);
      const version =
        (get('SELECT MAX(version) n FROM wiki_versions WHERE page=?', pid).n || 0) + 1;
      const related = all(
        'SELECT id,title,deps FROM wiki_pages WHERE tenant=? AND assistant=? AND archived=0 AND id<>?',
        t,
        aid,
        pid,
      )
        .filter((x) => JSON.parse(x.deps).some((s) => deps.some((d) => s.id === d.id)))
        .map((x) => x.id);
      const snap = {
        id: 'wiki:' + pid,
        name: current.title,
        text: current.body,
        category: 'Wiki',
        version,
        access: deps.some((d) => d.access === 'admin') ? 'admin' : 'all',
        deps,
        related,
      };
      transaction(db, () => {
        run(
          'INSERT INTO wiki_versions VALUES(?,?,?,?,?,?)',
          pid,
          t,
          aid,
          version,
          JSON.stringify(snap),
          now(),
        );
        run(
          'UPDATE wiki_pages SET published=?,manual=0,maintainer=?,updated=? WHERE id=?',
          version,
          u.id,
          now(),
          pid,
        );
        audit(t, u.id, '审核 Wiki 页面；仍需助手验收发布');
      });
      return { ok: true, version, assistantPublicationRequired: true };
    }
    if (action === 'versions' && method === 'GET')
      return all(
        'SELECT version,snapshot,created FROM wiki_versions WHERE page=? AND tenant=? ORDER BY version DESC',
        pid,
        t,
      ).map((v) => ({ ...v, snapshot: JSON.parse(v.snapshot) }));
    return undefined;
  }
  return {
    routes,
    prepareSource,
    summaryFor,
    close: async () => {
      stopping = true;
      clearInterval(timer);
      runningJob?.controller.abort();
      if (active) await active;
    },
  };
}
