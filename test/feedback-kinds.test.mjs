// Feedback on answers: right, or wrong / incomplete / outdated / off topic. Wrong reaches administrators and
// editors, outdated reaches the owners of the cited documents, the other two are only counted. Both kinds of
// answers take it: knowledge answers (chats) and answers that looked data up (agent runs). Fictional data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeModel } from './helpers/agent.mjs';

const alerts = async (h, who) => (await h.call(who, h.base + '/notifications')).items.filter((n) => n.kind === 'alert').map((n) => n.title['zh-CN']);

test('四类反馈：有误通知管理员，过期通知资料责任人，不全和无关只计数', async (t) => {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'compatible', baseUrl: model.url, model: 'fixture' });
  const doc = (await h.call('owner', h.as + '/docs', 'POST', { name: '差旅标准（虚构）', text: '国内出差住宿每晚600元。', category: '人事', access: 'all' })).id;
  const ownerId = (await h.call('owner', '/me')).user.id;
  const version = (await h.call('owner', h.as + '/docs')).find((d) => d.id === doc).version;
  await h.call('owner', h.as + '/quality-tools/review', 'PUT', { doc, owner: ownerId, due: '2099-01-01', version });

  // A knowledge answer.
  model.reset(() => ({ content: '国内出差住宿每晚600元 [1]。' }));
  const chat = await h.call('owner', h.as + '/chat', 'POST', { question: '出差住宿标准是多少？', draft: true });
  assert(chat.id);
  await h.call('owner', h.as + '/feedback', 'POST', { id: chat.id, value: '离谱' }, 400);
  await h.call('owner', h.as + '/feedback', 'POST', { id: chat.id, value: '不全' });
  assert.deepEqual(await alerts(h, 'owner'), []);
  await h.call('owner', h.as + '/feedback', 'POST', { id: chat.id, value: '有误' });
  assert.deepEqual(await alerts(h, 'owner'), ['有人把一个回答标记为“有误”']);
  // The same mark again changes nothing and tells nobody twice.
  await h.call('owner', h.as + '/feedback', 'POST', { id: chat.id, value: '有误' });
  assert.equal((await alerts(h, 'owner')).length, 1);
  await h.call('owner', h.as + '/feedback', 'POST', { id: chat.id, value: '过期' });
  assert.deepEqual(await alerts(h, 'owner'), ['有人把一个回答标记为“过期”', '有人把一个回答标记为“有误”']);
  // The old single value is still taken.
  await h.call('owner', h.as + '/feedback', 'POST', { id: chat.id, value: '需要修改' });

  // An answer that looked data up.
  await h.configure({ enabled: true, tools: ['core:knowledge_search'], maxSteps: 2 });
  model.reset(() => ({ content: '查到了。' }));
  const runId = (await h.call('owner', h.as + '/agent/run', 'POST', { question: '住宿标准？', draft: true })).id;
  assert(runId);
  await h.call('member', h.as + '/agent/feedback', 'POST', { id: runId, value: '无关' }, 403);
  await h.call('owner', h.as + '/agent/feedback', 'POST', { id: 'nope', value: '无关' }, 404);
  await h.call('owner', h.as + '/agent/feedback', 'POST', { id: runId, value: '无关' });
  assert.equal((await h.call('owner', h.as + '/agent/runs')).find((r) => r.id === runId).feedback, '无关');
  assert.equal((await alerts(h, 'owner')).length, 2);
  await h.call('owner', h.as + '/agent/feedback', 'POST', { id: runId, value: '有误' });
  assert.equal((await alerts(h, 'owner')).length, 3);

  // Both show on the usage page and in the quality counts; members hear nothing.
  const stats = await h.call('owner', h.base + '/stats');
  assert.deepEqual(stats.feedback.map((f) => f.feedback).sort(), ['有误', '需要修改']);
  const counts = Object.fromEntries((await h.call('owner', h.as + '/quality-tools')).metrics.feedback.map((x) => [x.feedback, x.count]));
  assert.deepEqual([counts['有误'], counts['需要修改']], [1, 1]);
  assert.deepEqual(await alerts(h, 'member'), []);

  // A marked answer becomes an acceptance test of its assistant, in the set of its kind, and is shown as one.
  const byKind = Object.fromEntries(stats.feedback.map((f) => [f.kind, f]));
  assert.deepEqual([byKind.chat.assistant, byKind.agent.assistant, !!byKind.chat.tested, !!byKind.agent.tested], [h.aid, h.aid, false, false]);
  await h.call('owner', h.as + '/tests', 'POST', { question: byKind.chat.question, expected: '600' });
  await h.call('owner', h.as + '/agent/tests', 'POST', { question: byKind.agent.question, expected: '600' });
  const after = await h.call('owner', h.base + '/stats');
  assert.deepEqual(after.feedback.map((f) => !!f.tested), [true, true]);
  assert.deepEqual(stats.feedback.length, after.feedback.length);
});

test('效果看板：员工提问和管理员测试分开算，反馈、验收、用量都在，只有企业管理员能看', async (t) => {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'compatible', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '差旅标准（虚构）', text: '国内出差住宿每晚600元。', category: '人事', access: 'all' });
  model.reset(() => ({ content: '每晚600元 [1]。' }));
  const chat = await h.call('owner', h.as + '/chat', 'POST', { question: '出差住宿标准是多少？', draft: true });
  await h.call('owner', h.as + '/feedback', 'POST', { id: chat.id, value: '正确' });
  await h.call('member', h.base + '/start/insights', 'GET', undefined, 403);
  const view = await h.call('owner', h.base + '/start/insights?days=7');
  assert.equal(view.days, 7);
  assert.equal(view.byDay.length, 7);
  assert.deepEqual([view.use.questions, view.use.tests, view.use.members], [0, 1, 2]);
  assert.equal(view.quality.feedback['正确'], 1);
  assert.equal(view.quality.rightRate, 100);
  assert(view.cost.allTokens > 0);
  assert.equal((await h.call('owner', h.base + '/start/insights?days=12')).days, 30);
});
