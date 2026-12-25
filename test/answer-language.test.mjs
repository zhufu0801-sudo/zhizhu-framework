// 日语回答里的中文写法（modules/agent/language.mjs）：程序找出来，让模型重写一次；数据里原样引用的名称不算。
import test from 'node:test';
import assert from 'node:assert/strict';
import { strayChinese } from '../modules/agent/language.mjs';
import { fakeModel, toolResults, harness } from './helpers/agent.mjs';

test('找中文写法的规则：只查日语回答；数据和提问里原样有的不算；代码和网址不算；日语汉字不误判', () => {
  const data = ['いまリスクのある受注は？', '{"fieldNames":{"latestOrder":"最遅発注日|最晚下单日|latest order date"},"contact":"张伟","maker":"苏州精密机械"}'];
  // The case this was written for: half Chinese, half Japanese.
  assert.deepEqual(strayChinese('最晚発注日は 12/20 です。', 'ja', data), ['最晚発注日']);
  // Quoted from the data as it stands, or the data's own word inside a Japanese one: left alone.
  assert.deepEqual(strayChinese('担当者の张伟様に連絡し、苏州精密机械製の部品を確認します。項目名は「最晚下单日」です。', 'ja', data), []);
  // The same words with no such data are the model's own wording.
  assert.deepEqual(strayChinese('订单と库存を確認します。订单は 3 件です。', 'ja', []), ['订单', '库存']);
  // Japanese kanji, including ones Chinese writes differently, never count; old forms the question itself used do not either.
  assert.deepEqual(strayChinese('機種・受注・納期・発注残・在庫・仕入先・調達・検査・図番・単価・數量・變更・々', 'ja', []), []);
  assert.deepEqual(strayChinese('德永様の件を確認しました。', 'ja', ['德永さんの注文は？']), []);
  // Code, inline code and addresses are not wording.
  assert.deepEqual(strayChinese('フィールドは `订单` です。\n```\n库存\n```\nhttps://example.com/订单', 'ja', []), []);
  // Other languages are not checked here, and nothing is returned for an empty answer.
  assert.deepEqual([strayChinese('这是中文回答，订单 3 个', 'zh-CN', []), strayChinese('订单', 'en', []), strayChinese('', 'ja', []), strayChinese(null, 'ja')], [[], [], [], []]);
  // At most eight, each once.
  assert.equal(strayChinese('这 们 吗 呢 订 购 库 货 险 应 这 们', 'ja', []).length, 8);
});

test('日语回答里夹了中文词：让模型重写一次，改好了就用新的；还在就记在这次运行里，验收不通过；引用数据里的中文名称不算', async (t) => {
  const model = await fakeModel(t), h = await harness(t), run = (body) => h.call('owner', h.as + '/agent/run', 'POST', body);
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials'], maxSteps: 3 });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  const question = '安全在庫を下回っている部品はどれですか？';
  let name = '';
  const mixed = () => '安全库存を下回っている部品は「' + name + '」です。', clean = () => '安全在庫を下回っている部品は「' + name + '」です。';
  // Asked once to put it in Japanese; the rewritten answer is used and nothing is recorded.
  model.reset((request, turn) => {
    if (turn === 1) return { calls: [['factory_list_materials', {}]] };
    if (turn === 2) { name = toolResults(request)[0].data.materials[0].name; return { content: mixed() }; }
    assert.match(request.messages.at(-1).content, /回答应当全部用日语，但其中有中文写法的词：“安全库存”。不要再调用工具。/);
    return { content: clean() };
  });
  let result = await run({ question, draft: true });
  assert.equal(model.requests.length, 3);
  assert.deepEqual([result.answer, result.check.stray], [clean(), undefined]);
  // Still there after the rewrite: the answer is shown as it is (no note under it) and the words are kept with the run.
  model.reset((request, turn) => (turn === 1 ? { calls: [['factory_list_materials', {}]] } : { content: mixed() }));
  result = await run({ question, draft: true });
  assert.equal(model.requests.length, 3);
  assert.deepEqual([result.answer, result.check.stray], [mixed(), ['安全库存']]);
  // A Chinese name quoted from the data (the demo materials have Chinese names) is not a mistake: no extra request.
  model.reset((request, turn) => (turn === 1 ? { calls: [['factory_list_materials', {}]] } : { content: clean() }));
  result = await run({ question, draft: true });
  assert.deepEqual([model.requests.length, result.answer, result.check.stray, result.check.retried], [2, clean(), undefined, undefined]);
  // A Chinese question is not checked at all.
  model.reset((request, turn) => (turn === 1 ? { calls: [['factory_list_materials', {}]] } : { content: '低于安全库存的物料是“' + name + '”。' }));
  result = await run({ question: '哪些物料低于安全库存？', draft: true });
  assert.deepEqual([model.requests.length, result.check.stray], [2, undefined]);
  // Acceptance: the right words with Chinese spellings in a Japanese answer do not pass.
  await h.call('owner', h.as + '/agent/tests', 'POST', { question, expected: '部品' });
  model.reset((request) => (request.messages.some((m) => m.role === 'tool') ? { content: mixed() } : { calls: [['factory_list_materials', {}]] }));
  const outcome = await h.evaluate();
  assert.equal(outcome.passed, 0);
  assert.match(JSON.stringify(outcome.results), /日语回答里有中文写法的词：安全库存/);
});
