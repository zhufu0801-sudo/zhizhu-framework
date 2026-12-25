import { id, now, fail, hash } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import {readTests} from './catalog.mjs';
export function createEvaluationService({
  db,
  get,
  all,
  run,
  audit,
  snapshot,
  allowed,
  engineFingerprint,
  rag,
  quality,
  agent,
  pluginMetadata = () => ({}),
}) {
  function candidate(t, a, target = 'draft') {
    if (target === 'draft') return snapshot(t, a);
    const row = get(
      'SELECT snapshot FROM releases WHERE id=? AND tenant=? AND assistant=?',
      target,
      t,
      a.id,
    );
    if (!row) fail(404, '版本不存在');
    const snap = JSON.parse(row.snapshot);
    snap.docs = snap.docs.filter((d) => allowed(t, a.id, d, 'owner'));
    return snap;
  }
  function regressionState(t, a, target = 'draft') {
    const snap = candidate(t, a, target);
    const tests = readTests(all,t,a.id);
    const model = get('SELECT model FROM tenants WHERE id=?', t).model;
    const requiredMode = JSON.parse(model).baseUrl ? 'model' : 'retrieval';
    const permissions = all(
      'SELECT id,access,deleted,version FROM docs WHERE tenant=? AND assistant=? ORDER BY id',
      t,
      a.id,
    );
    const modelRevision = JSON.parse(model).revision || 0;
    const importStates = all(
      'SELECT id,state,updated FROM import_jobs WHERE tenant=? AND assistant=? ORDER BY id',
      t,
      a.id,
    );
    const fingerprint = hash(
      JSON.stringify({
        engineFingerprint,
        qualityPolicy: quality?.policy(t,a.id),
        wikiJobs: all(
          'SELECT id,state,updated FROM wiki_jobs WHERE tenant=? AND assistant=? ORDER BY id',
          t,
          a.id,
        ),
        ...pluginMetadata(t),
        rag: rag?.config(t) ? { revision: rag.config(t).revision, ...rag.status(t, a.id) } : null,
        importStates,
        snap,
        tests,
        model,
        modelRevision,
        permissions,
        audiences: tests.filter(test=>test.rule.audienceUserId).map(test=>({user:test.rule.audienceUserId,
          member:get('SELECT role FROM members WHERE tenant=? AND user=?',t,test.rule.audienceUserId),
          departments:all('SELECT d.id,d.active,d.revision FROM departments d JOIN department_members m ON m.department=d.id AND m.tenant=d.tenant WHERE m.tenant=? AND m.user=? ORDER BY d.id',t,test.rule.audienceUserId)})),
        scopes:all('SELECT s.doc,s.restricted,d.department FROM doc_scope s LEFT JOIN doc_departments d ON d.tenant=s.tenant AND d.doc=s.doc WHERE s.tenant=? ORDER BY s.doc,d.department',t),
        currentPolicy: JSON.parse(a.config).modelPolicy,
      }),
    );
    return { snap, tests, requiredMode, fingerprint };
  }
  function gateStatus(t, a, target = 'draft') {
    const state = regressionState(t, a, target);
    const latest = get(
      'SELECT seq,mode,state,total,passed,created,finished,fingerprint FROM acceptance_runs WHERE tenant=? AND assistant=? AND target=? ORDER BY seq DESC LIMIT 1',
      t,
      a.id,
      target,
    );
    const fresh = !!latest && latest.fingerprint === state.fingerprint;
    const validTime = !!latest?.finished && Date.now() - Date.parse(latest.finished) < 86400000;
    const config = JSON.parse(a.config),
      model = JSON.parse(get('SELECT model FROM tenants WHERE id=?', t).model);
    const policyAllowed =
      !model.baseUrl ||
      ![config, state.snap.config].some((c) => c.modelPolicy === 'local-only') ||
      model.mode === 'local';
    const onboardingReady =
      !state.snap.config.requirements ||
      (!!model.baseUrl && !!model.model && state.requiredMode === 'model');
    const pendingImports = get(
      "SELECT count(*) AS n FROM import_jobs WHERE tenant=? AND assistant=? AND state NOT IN ('completed','cancelled')",
      t,
      a.id,
    ).n;
    const index = rag?.status(t, a.id);
    const indexReady = !index?.enabled || index.state === 'ready';
    const pendingWiki = get(
      "SELECT COUNT(*) n FROM wiki_jobs WHERE tenant=? AND assistant=? AND state IN ('queued','running')",
      t,
      a.id,
    ).n;
    // A version that lets the model call tools also needs its tool-use tests passed on the same content.
    const toolUse = agent?.gate(t, a, target, state) ?? { ready: true, reason: '' };
    const knowledgeReady =
      (quality?.approved(t,a.id,state.fingerprint,target) ?? true) &&
      pendingWiki === 0 &&
      indexReady &&
      pendingImports === 0 &&
      policyAllowed &&
      onboardingReady &&
      state.snap.docs.length > 0 &&
      state.tests.length > 0 &&
      fresh &&
      validTime &&
      latest.state === 'passed' &&
      latest.mode === state.requiredMode;
    const ready = knowledgeReady && toolUse.ready;
    let reason = quality && !quality.approved(t,a.id,state.fingerprint,target)
      ? '人工事实与引用评审尚未通过，请在回归测试中完成评审'
      : pendingWiki
      ? 'Wiki 生成任务尚未完成，请等待或取消后重新验收'
      : !indexReady
        ? '向量索引未就绪，请等待同步或重建'
        : pendingImports
          ? '还有未完成的导入任务，请保存或取消后重新验收'
          : !policyAllowed
            ? '保密设置禁止向云端模型发送问题和资料'
            : !onboardingReady
              ? '需求导入的助手需配置模型并通过真实模型回归'
              : knowledgeReady
                ? '当前内容已通过本机关键词回归，可发布；这不代表八类能力已全部验收'
                : !state.snap.docs.length
                  ? '至少添加一份资料'
                  : !state.tests.length
                    ? '至少添加一道有效测试题'
                    : !latest
                      ? '尚未执行验收'
                      : !fresh
                        ? '内容、权限、测试集、模型或程序版本发生变化，请重新验收'
                        : latest.state === 'running'
                          ? '验收正在运行'
                          : !validTime
                            ? '验收未完成或已超过 24 小时，请重新验收'
                            : latest.mode !== state.requiredMode
                              ? '已配置模型，必须运行模型验收'
                              : latest.state !== 'passed'
                                ? '最近一次验收未通过'
                                : '请重新验收';
    if (knowledgeReady && !toolUse.ready) reason = toolUse.reason;
    const safe = latest ? { ...latest, fingerprint: undefined } : null;
    return { ready, reason, requiredMode: state.requiredMode, target, latest: safe, toolUse: !!state.snap.config.agent?.enabled };
  }
  function requireGate(t, a, target = 'draft') {
    const gate = gateStatus(t, a, target);
    if (!gate.ready) fail(409, '发布被阻止：' + gate.reason);
    return gate.latest.seq;
  }
  function publish(t, a, u, note, snap, target = 'draft') {
    const acceptanceRun = requireGate(t, a, target);
    const version =
        (get('SELECT MAX(version) AS v FROM releases WHERE tenant=? AND assistant=?', t, a.id).v ||
          0) + 1,
      release = id();
    transaction(db, () => {
      run(
        'INSERT INTO releases VALUES(?,?,?,?,?,?,?)',
        release,
        t,
        a.id,
        version,
        JSON.stringify(snap),
        now(),
        note,
      );
      run('INSERT INTO release_acceptance VALUES(?,?)', release, acceptanceRun);
      run('UPDATE assistants SET release=? WHERE id=? AND tenant=?', release, a.id, t);
      audit(t, u, `发布「${a.name}」v${version}：${note}`);
    });
    return { id: release, version, acceptanceRun };
  }
  return { candidate, regressionState, gateStatus, requireGate, publish };
}
