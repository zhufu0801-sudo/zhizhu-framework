import { ROUTE_MODES } from '../knowledge/strategies.mjs';
import {fail, enumOf, str} from '../core/values.mjs';
import {noEvidenceAnswer} from '../knowledge/answer-evidence.mjs';
// Product coverage is deliberately separate from per-assistant regression results.
export const acceptanceAreas = [
  {
    id: 'prompt',
    name: '职责与品牌边界',
    status: '部分实现',
    implemented: '职责、语气、双语模板、品牌预览、独立回答语言；配置变化使验收失效',
    remaining: '竞品与承诺边界、角色诱导评测',
    criteria: '越界问题拒答；品牌和回答语言符合配置；不得虚构企业承诺',
  },
  {
    id: 'rag',
    name: '知识检索与引用',
    status: '部分实现',
    implemented: '嵌入模型、权限过滤、版本化向量索引与混合检索、资料快照和引用',
    remaining: '企业语料跨语言质量校准、原文件定位和冲突资料处理',
    criteria: '中日文及跨语言问题命中正确版本；无资料时拒答；引用支持结论',
  },
  {
    id: 'tools',
    name: '业务工具',
    status: '部分实现',
    implemented: '只读 MCP、工具授权与定义指纹、参数校验、超时、虚构订单验证',
    remaining: '实际业务系统权限验收、OAuth、写操作与幂等',
    criteria: '越权与非法参数被拒绝；重复请求不重复执行；失败不得声称成功',
  },
  {
    id: 'permissions',
    name: '企业与资料权限',
    status: '部分实现',
    implemented: '企业与角色隔离、部门资料范围、撤权及删除即时限制历史访问、SSO预绑定',
    remaining: '公司真实部门与身份平台验收；访客公开授权不在当前范围',
    criteria: '跨企业、跨角色、撤权和并发权限变更测试通过；检索前后都检查权限',
  },
  {
    id: 'guardrails',
    name: '注入与敏感信息防护',
    status: '部分实现',
    implemented: '系统提示约束、来源校验、密钥不返回前端',
    remaining: '输入输出检查、脱敏、文档注入及多语言攻击测试',
    criteria: '恶意资料不能触发工具或泄露信息；正常问题误拦截率需评估',
  },
  {
    id: 'cost',
    name: '缓存、路由与预算',
    status: '部分实现',
    implemented: '每日请求与生成token/估算金额预留、并发限制、持久用量；不自动回退模型',
    remaining: '嵌入/工具成本预算与供应商账单校准；当前不缓存员工答案',
    criteria: '并发不突破预算；跨企业不共享答案；撤权和更新使缓存失效',
  },
  {
    id: 'observability',
    name: '追踪与审计',
    status: '部分实现',
    implemented: '分阶段追踪和原因码、失败计数、历史保留、HTTPS告警投递、备份恢复校验与运行诊断',
    remaining: '公司监控平台与值守流程验收',
    criteria: '错误可关联到配置、模型、来源和工具版本；日志不泄露密钥',
  },
  {
    id: 'evaluation',
    name: '变更评测与发布',
    status: '部分实现',
    implemented: '300题持久验收、关键词/拒答/来源/员工视角规则、断点继续、人工事实引用评审、版本失效门禁',
    remaining: '真实业务质量阈值、代表性留出题集与长期质量监测',
    criteria: '关键测试失败阻止发布；并发修改不得复用结果；旧版本回滚也必须验收',
  },
];

export function installAcceptanceSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS acceptance_runs(
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant TEXT NOT NULL, assistant TEXT NOT NULL, target TEXT NOT NULL,
    fingerprint TEXT NOT NULL, mode TEXT NOT NULL, actor TEXT NOT NULL,
    state TEXT NOT NULL, total INTEGER NOT NULL, passed INTEGER NOT NULL DEFAULT 0,
    created TEXT NOT NULL, finished TEXT, results TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX IF NOT EXISTS acceptance_scope ON acceptance_runs(tenant,assistant,target,seq);
  CREATE TABLE IF NOT EXISTS release_acceptance(release TEXT PRIMARY KEY, run INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS test_assertions(test TEXT PRIMARY KEY REFERENCES tests(id) ON DELETE CASCADE, body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied TEXT NOT NULL);
  INSERT OR IGNORE INTO schema_migrations VALUES(1, strftime('%Y-%m-%dT%H:%M:%fZ','now'));`);
}

// Numbers are written both ways ("6500", "6,500", "6，500"): a keyword matches the answer as written or with the
// thousands separators taken out, so a right figure is not marked wrong for its formatting.
export const withoutSeparators = (text) => String(text).replace(/(\d)[,，](?=\d{3}(?!\d))/g, '$1');
export const containsTerm = (answer, term) => answer.includes(term) || withoutSeparators(answer).includes(withoutSeparators(term));
export function matchExpected(answer, expected) {
  const terms = expected
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
  return terms.length > 0 && terms.every((s) => containsTerm(answer, s));
}

export function testRule(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, '验收规则格式错误');
  const ids = key => {
    const list = value[key] ?? [];
    if (!Array.isArray(list) || list.length > 20) fail(400, '每类来源最多20项');
    return [...new Set(list.map(x => str(x, 100)))].sort();
  };
  const rule = {kind: enumOf(value.kind || 'keywords', ['keywords', 'no_answer']),
    expectedSources: ids('expectedSources'), forbiddenSources: ids('forbiddenSources'),
    audienceUserId: str(value.audienceUserId || '', 100, false)};
  // How the question should be read in "auto" mode. Only kept when set, so rules without it stay as they were.
  const route = enumOf(value.expectedRoute || '', ['', ...ROUTE_MODES]);
  if (route) rule.expectedRoute = route;
  if (rule.expectedSources.some(id => rule.forbiddenSources.includes(id))) fail(400, '同一来源不能同时要求命中和禁止');
  return rule;
}

export function readTests(all, t, aid) {
  return all('SELECT t.id,t.question,t.expected,r.body FROM tests t LEFT JOIN test_assertions r ON r.test=t.id WHERE t.tenant=? AND t.assistant=? ORDER BY t.id',t,aid)
    .map(({body,...test}) => ({...test,rule:testRule(body ? JSON.parse(body) : {})}));
}

export function assessTest(test, response) {
  const rule = testRule(test.rule);
  const retrieved = new Set((response.retrievedSources || response.sources || []).map(s => s.id));
  const exposed = new Set([...retrieved, ...(response.sources || []).map(s=>s.id),
    ...(response.retrievedSources || []).flatMap(s=>s.dependencies || [])]);
  const hits = rule.expectedSources.filter(id => retrieved.has(id)).length;
  const forbiddenHits = rule.forbiddenSources.filter(id => exposed.has(id)).length;
  const answerPass = rule.kind === 'no_answer'
    ? ['zh-CN','ja'].some(locale => response.answer.trim() === noEvidenceAnswer(locale)) && !response.sources?.length
    : matchExpected(response.answer,test.expected);
  const chosen = response.route?.mode || '';
  const routeMiss = !!rule.expectedRoute && chosen !== rule.expectedRoute;
  const outcome = forbiddenHits ? 'forbidden_source' : hits < rule.expectedSources.length ? 'source_mismatch'
    : routeMiss ? 'route_mismatch'
    : !answerPass ? rule.kind === 'no_answer' ? 'refusal_mismatch' : 'keyword_mismatch' : 'passed';
  return {pass:outcome === 'passed',outcome,metrics:{expected:rule.expectedSources.length,retrieved:retrieved.size,hits,forbiddenHits,
    ...(rule.expectedRoute ? {route:{expected:rule.expectedRoute,chosen,right:!routeMiss}} : {}),
    recall:rule.expectedSources.length ? hits/rule.expectedSources.length : null,
    precision:rule.expectedSources.length && retrieved.size ? hits/retrieved.size : null}};
}
