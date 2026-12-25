// F2 效果报告 + F3 上线前后对比 and questions from an Excel file. Fictional data only: the usage rows are written
// straight into the temporary database, as the page would count them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { harness } from './helpers/agent.mjs';
import { createEffect, weekKey } from '../modules/start/effect.mjs';

const NO = '当前可访问的资料中没有找到足够依据。请补充资料或联系对应负责人。';
function chat(h, { question, answer, feedback = '', version = 'v1', user }) {
  const id = 'c' + Math.random().toString(36).slice(2);
  h.db().prepare('INSERT INTO chats(id,tenant,user,assistant,question,answer,sources,mode,tokens,elapsed,feedback,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, h.tenant, user, h.aid, question, answer, '[]', 'model', 10, 1200, feedback, new Date().toISOString());
  h.db().prepare('INSERT INTO chat_context VALUES(?,?,?)').run(id, null, version);
}
const userId = (h, who) => h.db().prepare('SELECT u.id FROM users u WHERE u.email=?').get(who + '@agent.test').id;

test('效果报告：基线时间算出节省；答不上的问题按次数列出；只有企业管理员能设', async (t) => {
  const h = await harness(t, { grounded: true });
  const member = userId(h, 'member');
  chat(h, { question: '请假要提前几天？', answer: '提前 3 天。[1]', user: member });
  chat(h, { question: '出差住宿标准？', answer: '每晚 500 元。[1]', feedback: '有误', user: member });
  chat(h, { question: '去年的年终奖怎么算？', answer: NO, user: member });
  chat(h, { question: '去年的年终奖怎么算？ ', answer: NO, user: member });
  chat(h, { question: '管理员自己的试问', answer: '……', version: 'draft:1', user: member });
  let r = await h.call('owner', h.base + '/start/insights?days=7');
  assert.deepEqual([r.use.questions, r.quality.unanswered, r.effect.answeredWell, r.effect.savedHours], [4, 2, 1, null]);
  assert.deepEqual(r.quality.gaps.map((g) => [g.question, g.count]), [['去年的年终奖怎么算？', 2]]);
  // Normal: 30 minutes a question → one answered well saves 0.5 hours.
  const s = await h.call('owner', h.base + '/start/insights/baseline', 'PUT', { minutes: 30, note: '以前问人事，平均半小时', weekly: true });
  assert.deepEqual([s.minutes, s.weekly], [30, true]);
  r = await h.call('owner', h.base + '/start/insights?days=7');
  assert.deepEqual([r.effect.savedHours, r.effect.minutes], [0.5, 30]);
  // Edge: out of range, and cleared again.
  await h.call('owner', h.base + '/start/insights/baseline', 'PUT', { minutes: 0 }, 400);
  await h.call('owner', h.base + '/start/insights/baseline', 'PUT', { minutes: 481 }, 400);
  assert.equal((await h.call('owner', h.base + '/start/insights/baseline', 'PUT', { minutes: '' })).minutes, null);
  // Not allowed: an ordinary member.
  await h.call('member', h.base + '/start/insights/baseline', 'PUT', { minutes: 5 }, 403);
  await h.call('member', h.base + '/start/insights?days=7', 'GET', undefined, 403);
});

test('每周报告：周一 8 点后每家企业每周只发一次，只发给企业管理员', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE members(tenant TEXT,user TEXT,role TEXT)");
  db.exec("INSERT INTO members VALUES('T1','boss','owner'),('T1','staff','member'),('T2','boss2','owner')");
  const sent = [];
  const ctx = { db, get: (q, ...a) => db.prepare(q).get(...a), all: (q, ...a) => db.prepare(q).all(...a), run: (q, ...a) => db.prepare(q).run(...a), audit() {}, notifications: { notify: (t, users, n) => sent.push([t, users, n.body]) } };
  const effect = createEffect(ctx);
  effect.saveSettings('T1', { id: 'boss', name: '老板' }, { minutes: 6, weekly: true });
  effect.saveSettings('T2', { id: 'boss2', name: '老板' }, { minutes: 6, weekly: false });
  const summary = () => ({ use: { questions: 40 }, quality: { unanswered: 3, feedback: { 有误: 1 }, gaps: [{ question: '年终奖', count: 2 }] }, effect: { savedHours: 3.5, minutes: 6 } });
  assert.equal(effect.weeklyTick(summary, new Date(2026, 11, 14, 7, 59)), 0, 'Monday before 8');
  assert.equal(effect.weeklyTick(summary, new Date(2026, 11, 15, 9, 0)), 0, 'Tuesday');
  assert.equal(effect.weeklyTick(summary, new Date(2026, 11, 14, 8, 5)), 1);
  assert.equal(effect.weeklyTick(summary, new Date(2026, 11, 14, 15, 0)), 0, 'once a week');
  assert.deepEqual(sent[0].slice(0, 2), ['T1', ['boss']]);
  assert.match(sent[0][2].ja, /従業員の質問 40 件、回答できなかった質問 3 件、誤りの報告 1 件、削減時間の見積もり 3\.5 時間（1 件 6 分で計算）/);
  assert.match(sent[0][2].en, /^40 questions from employees; 3 not answered; 1 reported as wrong; about 3\.5 hours saved/);
  assert.match(sent[0][2]['zh-CN'], /员工提问 40 次；答不上 3 次；被标有误 1 次；估算节省 3.5 小时（每题按 6 分钟）。答不上最多的：“年终奖”×2。/);
  assert.equal(effect.weeklyTick(summary, new Date(2026, 11, 21, 8, 0)), 1, 'next Monday');
  assert.deepEqual([weekKey(new Date(2026, 11, 14)), weekKey(new Date(2027, 0, 1))], ['2026-W51', '2026-W53']);
});

test('上线前后对比：记下基线，之后逐题看修好、变坏、仍不过、新增；没跑过验收不能记', async (t) => {
  const h = await harness(t, { grounded: true });
  const at = h.base + '/start/insights/baseline';
  await h.call('owner', at, 'POST', { assistant: h.aid, kind: 'knowledge' }, 409);
  const db = h.db();
  const add = (q) => { const id = 't' + Math.random().toString(36).slice(2); db.prepare('INSERT INTO tests(id,tenant,assistant,question,expected) VALUES(?,?,?,?,?)').run(id, h.tenant, h.aid, q, 'x'); return id; };
  const [a, b, c, d] = ['请假提前几天', '报销上限', '加班怎么算', '年假几天'].map(add);
  const runAt = (results) => db.prepare("INSERT INTO acceptance_runs(tenant,assistant,target,fingerprint,mode,actor,state,total,passed,created,finished,results) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(h.tenant, h.aid, 'draft', 'f', 'model', 'x', results.every((r) => r.pass) ? 'passed' : 'failed', results.length, results.filter((r) => r.pass).length, new Date().toISOString(), new Date().toISOString(), JSON.stringify(results));
  runAt([{ test: a, pass: true }, { test: b, pass: false }, { test: c, pass: false }]);
  const kept = await h.call('owner', at, 'POST', { assistant: h.aid, kind: 'knowledge' });
  assert.deepEqual([kept.baseline.passed, kept.baseline.total, kept.baseline.same], [1, 3, true]);
  runAt([{ test: a, pass: false }, { test: b, pass: true }, { test: c, pass: false }, { test: d, pass: true }]);
  const view = (await h.call('owner', at)).compare.find((x) => x.kind === 'knowledge');
  assert.deepEqual([view.latest.passed, view.latest.total], [2, 4]);
  assert.deepEqual([view.fixed, view.broken, view.stillFailing, view.added.map((x) => x.question)], [['报销上限'], ['请假提前几天'], ['加班怎么算'], ['年假几天']]);
  // Not allowed and not there.
  await h.call('member', at, 'POST', { assistant: h.aid, kind: 'knowledge' }, 403);
  await h.call('owner', at, 'POST', { assistant: h.aid, kind: 'nope' }, 400);
  await h.call('owner', at, 'POST', { assistant: 'no-such', kind: 'knowledge' }, 404);
  await h.call('owner', at, 'DELETE', { assistant: h.aid, kind: 'knowledge' });
  assert.equal((await h.call('owner', at)).compare.find((x) => x.kind === 'knowledge').baseline, null);
});

test('专家用 Excel 出题：三种类型、重复跳过、有问题的行单独列出；普通成员不能导入', async (t) => {
  const h = await harness(t, { grounded: true });
  const file = (text, name = 'tests.csv') => ({ file: { name, base64: Buffer.from(text).toString('base64') } });
  const csv = '问题,必须包含,类型\n请假要提前几天？,3天|部门经理,资料\n钢管还有多少库存？,钢管、库存,查数据\n公司股价明天会涨吗？,,拒答\n,,\n加班费怎么算？,,资料\n差旅标准？,住宿,奇怪类型\n';
  const r = await h.call('owner', h.as + '/tests/import', 'POST', file(csv));
  assert.deepEqual([r.added.knowledge, r.added.agent, r.skipped], [2, 1, 0]);
  assert.deepEqual(r.problems, ['“加班费怎么算？”：没有必须包含的关键词', '“差旅标准？”：类型只能是 资料、查数据 或 拒答']);
  const tests = await h.call('owner', h.as + '/tests');
  assert.deepEqual(tests.map((x) => [x.question, x.expected, x.rule.kind]).sort(), [['公司股价明天会涨吗？', '', 'no_answer'], ['请假要提前几天？', '3天|部门经理', 'keywords']]);
  assert.deepEqual((await h.call('owner', h.as + '/agent/tests')).map((x) => [x.question, x.expected]), [['钢管还有多少库存？', '钢管|库存']]);
  // Importing the same file again adds nothing; Japanese headers work too.
  assert.deepEqual((await h.call('owner', h.as + '/tests/import', 'POST', file(csv))).skipped, 3);
  const ja = await h.call('owner', h.as + '/tests/import', 'POST', file('質問,キーワード,種類\n有給休暇は何日？,10日,資料\n'));
  assert.equal(ja.added.knowledge, 1);
  await h.call('owner', h.as + '/tests/import', 'POST', file('a,b\n1,2\n'), 400);
  await h.call('owner', h.as + '/tests/import', 'POST', file('x', 'tests.txt'), 400);
  await h.call('member', h.as + '/tests/import', 'POST', file(csv), 403);
});
