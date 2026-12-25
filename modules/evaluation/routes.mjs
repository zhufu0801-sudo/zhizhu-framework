import { id, fail, str } from '../core/values.mjs';
import { acceptanceAreas, readTests, testRule } from '../evaluation/catalog.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { diagnostic } from '../core/diagnostics.mjs';
import { parseIsolated } from '../knowledge/parsers/parse-service.mjs';

// F3: business experts write acceptance questions in Excel or CSV, one per row, in Chinese, Japanese or English.
//   问题 | 必须包含（关键词，用 | 、 , / 分开）| 类型（资料 / 查数据 / 拒答，空 = 资料）
const IMPORT_COLUMNS = {
  question: ['问题', '提问', '質問', '問題', 'question'],
  expected: ['必须包含', '关键词', '正确答案关键词', '期待', 'キーワード', '必須キーワード', '含むべき語', 'expected', 'keywords'],
  kind: ['类型', '种类', '種類', 'タイプ', 'kind', 'type'],
};
const KIND_WORDS = { knowledge: ['资料', '資料', '知识', 'knowledge', 'docs', ''], agent: ['查数据', '数据', 'データ', 'データ照会', 'data', 'tools'], no_answer: ['拒答', '没有依据', '回答不能', '根拠なし', 'no answer', 'no_answer'] };
const kindOf = (value) => Object.keys(KIND_WORDS).find((k) => KIND_WORDS[k].includes(String(value || '').trim().toLowerCase())) || null;
export function createEvaluationRoutes({
  db,
  get,
  all,
  run,
  edit,
  allowed,
  snapshot,
  gateStatus,
  publish,
  regressionState,
  jobs,
  audit,
  rate,
  canary,
}) {
  // Rows are checked one by one; a row with a problem is listed and skipped, the others are added together.
  // A question the assistant already has (same words, same kind) is skipped, so a file can be imported again.
  async function importTests(t, aid, u, file) {
    if (!file || typeof file !== 'object' || typeof file.name !== 'string' || typeof file.base64 !== 'string' || !/\.(csv|xlsx)$/i.test(file.name) || file.name.length > 150) fail(400, '请上传 CSV 或 Excel（.xlsx）文件');
    const buffer = Buffer.from(file.base64, 'base64');
    if (!buffer.length) fail(400, '请上传 CSV 或 Excel（.xlsx）文件');
    if (buffer.length > 1024 * 1024) fail(413, '文件不能超过 1 MB');
    rate?.('tests-import:' + u.id, 20);
    const parsed = await parseIsolated(file.name, buffer, { dataFile: true, encoding: typeof file.encoding === 'string' ? file.encoding : 'utf-8' });
    const columns = parsed.catalog.tables[0].columns.map((c) => c.name);
    const find = (key) => columns.find((c) => IMPORT_COLUMNS[key].includes(c.trim()) || IMPORT_COLUMNS[key].includes(c.trim().toLowerCase()));
    const map = { question: find('question'), expected: find('expected'), kind: find('kind') };
    if (!map.question || !map.expected) fail(400, '文件里需要“问题”和“必须包含”两列');
    const known = { knowledge: new Set(all('SELECT question FROM tests WHERE tenant=? AND assistant=?', t, aid).map((x) => x.question)), agent: new Set(all('SELECT question FROM agent_tests WHERE tenant=? AND assistant=?', t, aid).map((x) => x.question)) };
    let knowledgeCount = get('SELECT COUNT(*) n FROM tests WHERE tenant=? AND assistant=?', t, aid).n, agentCount = known.agent.size;
    const added = { knowledge: 0, agent: 0 }, problems = [];
    let skipped = 0;
    transaction(db, () => {
      parsed.records.forEach((record, index) => {
        const cell = (key) => (map[key] ? String(record[map[key]] ?? '').trim() : '');
        const question = cell('question').replace(/\s+/g, ' ');
        // Named by the question: empty rows are dropped when the file is read, so a row number could point elsewhere.
        const line = question ? '“' + question.slice(0, 30) + '”：' : '第 ' + (index + 1) + ' 题：';
        if (!question && !cell('expected')) return;
        const kind = kindOf(cell('kind'));
        const words = [...new Set(cell('expected').split(/[|｜、,，\/／]/).map((w) => w.trim()).filter(Boolean))];
        const problem = !question ? '没有问题' : question.length > 2000 ? '问题太长（最多 2000 字）' : !kind ? '类型只能是 资料、查数据 或 拒答' : kind !== 'no_answer' && !words.length ? '没有必须包含的关键词' : words.join('|').length > 1000 ? '关键词太长' : '';
        if (problem) { if (problems.length < 20) problems.push(line + problem); return; }
        const store = kind === 'agent' ? 'agent' : 'knowledge';
        if (known[store].has(question)) { skipped++; return; }
        if (store === 'agent') {
          if (agentCount >= 50) { if (problems.length < 20) problems.push(line + '查数据验收题已达上限（50 道）'); return; }
          run('INSERT INTO agent_tests(id,tenant,assistant,question,expected,must_call,must_not_call,created) VALUES(?,?,?,?,?,?,?,?)', id(), t, aid, question, words.join('|'), '[]', '[]', new Date().toISOString());
          agentCount++;
        } else {
          if (knowledgeCount >= 300) { if (problems.length < 20) problems.push(line + '资料验收题已达上限（300 道）'); return; }
          const tid = id();
          run('INSERT INTO tests(id,tenant,assistant,question,expected) VALUES(?,?,?,?,?)', tid, t, aid, question, words.join('|'));
          run('INSERT INTO test_assertions(test,body) VALUES(?,?) ON CONFLICT(test) DO UPDATE SET body=excluded.body', tid, JSON.stringify(testRule({ kind: kind === 'no_answer' ? 'no_answer' : 'keywords' })));
          knowledgeCount++;
        }
        known[store].add(question);
        added[store]++;
      });
    });
    audit?.(t, u.id, '从 ' + file.name.slice(0, 80) + ' 导入验收题：资料 ' + added.knowledge + ' 道，查数据 ' + added.agent + ' 道');
    return { added, skipped, problems };
  }
  return async function handle({ req, res, url, p, method, body, u, t, m, aid, a, sub, resource }) {
    if (sub === 'evaluation-runs' && method === 'GET') {
      edit(m);
      const gate = gateStatus(t, a), current = regressionState(t, a).fingerprint;
      return all('SELECT seq,target,fingerprint,mode,state,total,passed,created,finished,results FROM acceptance_runs WHERE tenant=? AND assistant=? ORDER BY seq DESC LIMIT 20', t, aid).map(row => {
        let results = [];
        try { results = JSON.parse(row.results || '[]'); } catch {}
        return {
          seq: row.seq, target: row.target === 'draft' ? 'draft' : 'release', mode: row.mode,
          state: row.state, total: row.total, passed: row.passed, created: row.created, finished: row.finished,
          currentDraft: row.target === 'draft' && row.fingerprint === current,
          within24Hours: !!row.finished && Date.now() - Date.parse(row.finished) < 86400000,
          releaseEligible: gate.ready && gate.latest?.seq === row.seq,
          results: (Array.isArray(results) ? results : []).map((r, i) => ({
            number: i + 1, pass: r.pass === true,
            outcome: r.pass === true ? 'passed' : ['keyword_mismatch','request_failed','source_mismatch','forbidden_source','refusal_mismatch','route_mismatch'].includes(r.outcome) ? r.outcome : 'unknown',
            ...(r.metrics ? {metrics:r.metrics} : {}),
            ...(r.outcome === 'request_failed' ? diagnostic(r) : {}),
          })),
        };
      });
    }
    if (sub === 'acceptance' && method === 'GET') {
      edit(m);
      return {
        ...gateStatus(t, a, url.searchParams.get('target') || 'draft'),
        areas: acceptanceAreas,
        scope: '本机回归门禁；不是生产安全认证',
      };
    }
    if (sub === 'publish' && method === 'POST') {
      edit(m);
      const snap = snapshot(t, a);
      if (!snap.docs.length) fail(400, '至少添加一份资料后再发布');
      return publish(t, a, u.id, str(body.note || '更新配置与知识', 300), snap);
    }
    if (sub === 'releases') {
      edit(m);
      if (method === 'GET')
        return all(
          'SELECT id,version,created,note FROM releases WHERE tenant=? AND assistant=? ORDER BY version DESC',
          t,
          aid,
        );
      if (method === 'POST') {
        const r = get(
          'SELECT snapshot,version FROM releases WHERE id=? AND tenant=? AND assistant=?',
          body.id,
          t,
          aid,
        );
        if (!r) fail(404, '版本不存在');
        const snap = JSON.parse(r.snapshot);
        snap.docs = snap.docs.filter((d) => allowed(t, aid, d, 'owner'));
        return publish(t, a, u.id, '回滚至 v' + r.version, snap, body.id);
      }
    }
    // E6 灰度发布: the newest version to a few people first (company administrators decide).
    if (sub === 'canary') {
      edit(m);
      if (method === 'GET') return canary.status(t, aid);
      if (m.role !== 'owner') fail(403, '只有企业管理员可以灰度发布');
      if (method === 'POST' && p[6] === 'promote') return canary.promote(t, u, aid);
      if (method === 'POST' && !p[6]) return canary.start(t, u, aid, body.users);
      if (method === 'DELETE') return canary.end(t, u, aid);
    }
    if (sub === 'tests') {
      edit(m);
      if (method === 'POST' && p[6] === 'import') return importTests(t, aid, u, body.file);
      if (method === 'GET' && p[6] === 'options') return {
        sources:all('SELECT id,name FROM docs WHERE tenant=? AND assistant=? AND deleted=0 ORDER BY name',t,aid),
        members:m.role==='owner' ? all("SELECT u.id,u.name FROM users u JOIN members m ON m.user=u.id WHERE m.tenant=? AND m.role='member' ORDER BY u.name",t) : [],
      };
      if (method === 'GET')
        return readTests(all,t,aid);
      if (method === 'POST' || method === 'PUT') {
        if (method==='POST' && get('SELECT COUNT(*) n FROM tests WHERE tenant=? AND assistant=?',t,aid).n >= 300) fail(400,'每个助手最多300道测试题');
        if (method==='PUT' && !get('SELECT id FROM tests WHERE id=? AND tenant=? AND assistant=?',p[6],t,aid)) fail(404,'测试题不存在');
        const rule=testRule(body.rule), expected=str(body.expected || '',1000,rule.kind==='keywords');
        if (rule.kind==='keywords' && !expected.split('|').some(s=>s.trim())) fail(400,'测试至少需要一个非空关键词');
        for(const did of [...rule.expectedSources,...rule.forbiddenSources])
          if(!get('SELECT id FROM docs WHERE id=? AND tenant=? AND assistant=? AND deleted=0',did,t,aid))fail(400,'验收来源不存在或不属于当前助手');
        if(rule.audienceUserId && (m.role!=='owner' || !get("SELECT user FROM members WHERE tenant=? AND user=? AND role='member'",t,rule.audienceUserId)))fail(403,'请由管理员选择当前企业的普通成员作为验收视角');
        const tid=method==='PUT'?p[6]:id(),question=str(body.question,2000);
        transaction(db,()=>{
          if(method==='PUT')run('UPDATE tests SET question=?,expected=? WHERE id=? AND tenant=? AND assistant=?',question,expected,tid,t,aid);
          else run('INSERT INTO tests(id,tenant,assistant,question,expected) VALUES(?,?,?,?,?)',tid,t,aid,question,expected);
          run('INSERT INTO test_assertions(test,body) VALUES(?,?) ON CONFLICT(test) DO UPDATE SET body=excluded.body',tid,JSON.stringify(rule));
        });
        return { ok: true };
      }
      if (method === 'DELETE') {
        run('DELETE FROM tests WHERE id=? AND tenant=? AND assistant=?', p[6], t, aid);
        return { ok: true };
      }
    }
    if (sub === 'evaluation-jobs') return jobs.routes({t,aid,u,m,p,method});
    if (sub === 'evaluate' && method === 'POST') return jobs.start({t,aid,a,u,m,body});
    return undefined;
  };
}
