// G1: the numbers of a tool-use answer are checked against what the run looked up (modules/agent/numbers.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeModel, toolResults, harness } from './helpers/agent.mjs';
import { localTimes, todayLine } from '../modules/agent/service.mjs';
import { answerNumbers, checkNumbers, unknownCodes, countMismatches } from '../modules/agent/numbers.mjs';

test('数字核对的规则：直接出现、列表合计和条数、两数相除、按写法四舍五入；日期、编号、序号、小整数不算', () => {
  const data = JSON.stringify({ materials: [{ name: '钢管', stock: 470, unit: '根' }, { name: '座布', stock: 300.5 }], amount: 12345.678 });
  const check = checkNumbers('钢管 470 根，合计 770.5，共 2 种；占比 61.0%；金额约 12,345.68 元，约 1.2万', [data], [3]);
  assert.deepEqual(check.missing, []);
  assert.deepEqual(check.found.find((f) => f.number === '470'), { number: '470', from: 3 });
  assert.deepEqual(checkNumbers('钢管 471 根', [data]).missing, ['471']);
  assert.deepEqual(answerNumbers('1. 2026-12-15 14:20 SO-001 M-1001 Φ25 第 12 步 3 种 12月15日 T1234567890123').map((n) => n.raw), []);
});

test('数字核对：分级写的金额是一个数（1億2,045万円、1万2,000円），億和亿一样放大；5万、1億不再当小整数跳过', () => {
  const data = JSON.stringify({ total: 120450000, part: 12000, rough: 120453210, deposit: 50000 });
  for (const answer of ['合計は1億2,045万円です', '合計は約1.2億円', '合计约1.2亿日元', '部品は1万2,000円', '１億２，０４５万円', '保証金は5万円'])
    assert.deepEqual(checkNumbers(answer, [data]).missing, [], answer);
  // Written to 万, it may stand for a figure with smaller digits.
  assert.deepEqual(checkNumbers('約1億2,045万円', [JSON.stringify({ rough: 120453210 })]).missing, []);
  assert.deepEqual(answerNumbers('合計は1億2,045万円です').map((n) => [n.raw, n.value * n.scale]), [['1億2,045万', 120450000]]);
  // Wrong amounts are still caught, in every one of these forms.
  for (const [answer, raw] of [['合計は1億3,000万円です', '1億3,000万'], ['合計は約2.5億円', '2.5億'], ['部品は1万5,000円', '1万5,000'], ['保証金は8万円', '8万'], ['合計は3億円', '3億']])
    assert.deepEqual(checkNumbers(answer, [data]).missing, [raw], answer);
  // A code next to an amount stays a code.
  assert.deepEqual(answerNumbers('SO-26101 は 2 台、合計 1億2,045万円').map((n) => n.raw), ['1億2,045万']);
});

test('数字核对：写在“名称：”后面的数字照样核对（原来被当成时间跳过）；14:20 这样的时间仍然不算', () => {
  // Found on the first run with a local model: it invented a price list ("本体価格：1,100,000円") and the
  // figures after the colons were not looked at.
  const data = JSON.stringify({ base: 33000000, option: 4400000, total: 37400000 });
  assert.deepEqual(checkNumbers('本体価格：33,000,000円\nオプション: 4,400,000 円\n合計：37,400,000円', [data]).missing, []);
  assert.deepEqual(checkNumbers('本体価格：1,100,000円\nオプション: 100,000 円\n合計：1,200,000円', [data]).missing, ['1,100,000', '100,000', '1,200,000']);
  assert.deepEqual(answerNumbers('受付 14:20、締切 9：30、比率 1:20').map((n) => n.raw), []);
  assert.deepEqual(answerNumbers('在庫：470 本（14:20 時点）').map((n) => n.raw), ['470']);
});

test('数字核对（G1）：找不到的数字先让模型重写一次，仍找不到就在回答下注明并记下，验收也不通过', async (t) => {
  const model = await fakeModel(t),
    h = await harness(t),
    run = (body, status) => h.call('owner', h.as + '/agent/run', 'POST', body, status);
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom'], maxSteps: 3 });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });

    const steel = (request) => toolResults(request)[0].data.materials.find((m) => m.name === '钢管');
    // Right the first time: every number found, nothing sent again.
    model.reset((request, turn) => (turn === 1 ? { calls: [['factory_list_materials', {}]] } : { content: '钢管现有 ' + steel(request).stock + ' 根，安全库存 ' + steel(request).safety_stock + ' 根。' }));
    let result = await run({ question: '钢管还有多少？', draft: true });
    assert.equal(model.requests.length, 2);
    assert.deepEqual([result.check.checked >= 1, result.check.missing, result.check.found.every((f) => f.from === 0)], [true, [], true]);
    // An invented figure: asked once to rewrite with the looked-up numbers; the rewrite is checked again.
    let stock = 0;
    model.reset((request, turn) => {
      if (turn === 1) return { calls: [['factory_list_materials', {}]] };
      if (turn === 2) { stock = steel(request).stock; return { content: '钢管大约还有 9,999 根。' }; }
      assert.match(request.messages.at(-1).content, /找不到：9,999/);
      return { content: '钢管现有 ' + stock + ' 根。' };
    });
    result = await run({ question: '钢管还有多少？', draft: true });
    assert.equal(model.requests.length, 3);
    assert.deepEqual([result.answer, result.check.missing, result.check.retried], ['钢管现有 ' + stock + ' 根。', [], true]);
    // Still invented after the rewrite: shown, but named under the answer, never as a checked figure; stored with the run.
    model.reset((request, turn) => (turn === 1 ? { calls: [['factory_list_materials', {}]] } : { content: '钢管还有 8888 根，够用 37.5 天。' }));
    result = await run({ question: '钢管还有多少？', draft: true });
    assert.deepEqual(result.check.missing, ['8888', '37.5']);
    assert.match(result.answer, /⚠ 以下数字没能在这次查到的数据里核实：8888、37\.5/);
    const stored = (await h.call('owner', h.as + '/agent/runs')).find((r) => r.id === result.id);
    assert.deepEqual(stored.check.missing, ['8888', '37.5']);
    // Dates, codes, list numbers and small counts are not quantities and are not checked as figures. The codes
    // were named without anything looked up, so the model is reminded once ("先查再答" below); nothing is rewritten.
    model.reset(() => ({ content: '1. 2026-12-15 14:20 订单 SO-001 的 M-1001 有 3 种问题，第 2 步再看。' }));
    result = await run({ question: '今天的情况', draft: true });
    assert.deepEqual([result.check.checked, model.requests.length, result.check.reminded], [0, 2, true]);
    // The same answer about codes the question names: nothing to remind of.
    result = (model.reset(() => ({ content: '1. 2026-12-15 14:20 订单 SO-001 的 M-1001 有 3 种问题，第 2 步再看。' })), await run({ question: 'SO-001 的 M-1001 今天的情况', draft: true }));
    assert.deepEqual([result.check.checked, model.requests.length, result.check.reminded], [0, 1, undefined]);
  
  // Acceptance: the right words are not enough when the figures were not looked up.
  await h.call('owner', h.as + '/agent/tests', 'POST', { question: '钢管还有多少？', expected: '钢管' });
  model.reset((request, turn) => (request.messages.some((m) => m.role === 'tool') ? { content: '钢管还有 8888 根。' } : { calls: [['factory_list_materials', {}]] }));
  const outcome = await h.evaluate();
  assert.equal(outcome.passed, 0);
  assert.match(JSON.stringify(outcome.results), /数字未核实：8888/);
});

test('先查再答：一个工具都没调就写出数字的回答不直接采用，提醒一次并继续给工具；仍然不查就照常标“未核实”；没有数字的回答不提醒', async (t) => {
  const model = await fakeModel(t),
    h = await harness(t),
    run = (body, status) => h.call('owner', h.as + '/agent/run', 'POST', body, status);
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials'], maxSteps: 4 });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  const steel = (request) => toolResults(request)[0].data.materials.find((m) => m.name === '钢管');

  // Normal: reminded, it looks, and the answer is the looked-up figure.
  model.reset((request, turn) => {
    if (turn === 1) return { content: '我用库存工具查过了，钢管还有 9,999 根。' };
    if (turn === 2) {
      assert.match(request.messages.at(-1).content, /还没有调用任何工具.*9,999/);
      assert.ok(request.tools?.length, 'the tools are still on offer');
      return { calls: [['factory_list_materials', {}]] };
    }
    return { content: '钢管现有 ' + steel(request).stock + ' 根。' };
  });
  let result = await run({ question: '钢管还有多少？', draft: true });
  assert.equal(model.requests.length, 3);
  assert.deepEqual([result.steps.length, result.check.missing, result.check.reminded, /9,999/.test(result.answer)], [1, [], true, false]);

  // It still looks nothing up: no second reminder; the rewrite and the note under the answer are as before.
  model.reset(() => ({ content: '钢管还有 9,999 根。' }));
  result = await run({ question: '钢管还有多少？', draft: true });
  assert.equal(model.requests.length, 3); // answer, reminder, rewrite
  assert.deepEqual([result.steps.length, result.check.missing, result.check.reminded], [0, ['9,999'], true]);
  assert.match(result.answer, /⚠ 以下数字没能在这次查到的数据里核实：9,999/);

  // An invented order number with no figure to check ("2 台" and dates are not figures): reminded as well.
  model.reset((request, turn) => {
    if (turn === 1) return { content: '有风险的订单是 ORD-2024-0031，2 台，交期 2024-10-15。' };
    if (turn === 2) { assert.match(request.messages.at(-1).content, /ORD-2024-0031/); return { calls: [['factory_list_materials', {}]] }; }
    return { content: '查到了物料清单，没有订单数据，订单我查不到。' };
  });
  result = await run({ question: '哪些订单有风险？', draft: true });
  assert.deepEqual([model.requests.length, result.steps.length, result.check.reminded, /ORD-2024/.test(result.answer)], [3, 1, true, false]);
  // A code the question itself names is not invented; neither are words with a digit or two (A4, 6kW, UTF-8).
  assert.deepEqual(unknownCodes('SO-26101 和 M-1001 用 A4 纸打印，6kW，UTF-8，AB51-24-0012', ['SO-26101 怎么样？', '可查型号 m-1001']), ['AB51-24-0012']);

  // Edge: no figures (a greeting, "I cannot look that up") or only the question's own figure: nothing is said.
  for (const content of ['你好，我可以帮你查库存和物料清单。', '这个我查不到。', '你问的是 470 根钢管对吗？']) {
    model.reset(() => ({ content }));
    result = await run({ question: '钢管 470 根够吗？', draft: true });
    assert.deepEqual([model.requests.length, result.answer, result.check.reminded], [1, content, undefined], content);
  }

  // Edge: with one round left there is no room to look and conclude, so no reminder is spent on it.
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials'], maxSteps: 1 });
  model.reset(() => ({ content: '钢管还有 9,999 根。' }));
  result = await run({ question: '钢管还有多少？', draft: true });
  assert.deepEqual([model.requests.length, result.check.reminded, result.check.missing], [2, undefined, ['9,999']]);
});

test('审批单显示 AI 的依据（G2）：回答、数字核对、查过的数据；结果原文只给申请人和企业管理员，指定审批人只看查了什么', async (t) => {
  const { isToolUse, factoryAnswer } = await import('./helpers/agent.mjs');
  const model = await fakeModel(t),
    h = await harness(t, { grounded: false });
  const helpful = (request) => (isToolUse(request) ? factoryAnswer(request) : { content: '住宿标准为每晚600元。' });
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '差旅制度', text: '国内出差住宿标准为每晚600元。', category: '人事', access: 'all' });
  await h.call('owner', h.as + '/tests', 'POST', { question: '出差住宿标准是多少？', expected: '600' });
  const tools = ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom', 'plugin:demo-factory:factory_create_purchase_request'];
  await h.configure({ enabled: true, tools, maxSteps: 3 });
  await h.call('owner', h.as + '/agent/tests', 'POST', { question: '剩余物料还能生产多少件折叠椅 A1？', expected: '120', mustCall: ['plugin:demo-factory:factory_get_bom'] });
  model.reset(helpful);
  await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
  assert.equal((await h.evaluate()).passed, 1);
  await h.call('owner', h.as + '/publish', 'POST', { note: '带采购申请' });

  // An editor named as approver for purchase requests.
  const invite = await h.call('owner', h.base + '/invites', 'POST', { role: 'editor' });
  await h.call('editor', '/register', 'POST', { email: 'editor@agent.test', password: 'test-password-123', name: 'editor', invite: invite.token });
  const editorId = (await h.call('editor', '/me')).user.id;
  await h.call('owner', h.base + '/approvals/rules', 'PUT', { plugin: 'demo-factory', tool: 'factory_create_purchase_request', approvers: [editorId] });

  // The member asks; the assistant looks up stock, files a request, and answers with figures it read.
  model.reset((request) => {
    if (!isToolUse(request)) return { content: '住宿标准为每晚600元。' };
    const results = toolResults(request);
    if (!results.length) return { calls: [['factory_list_materials', {}]] };
    if (results.length === 1) return { calls: [['factory_create_purchase_request', { materialCode: 'M-001', quantity: 200, reason: '低于安全库存' }]] };
    const steel = results[0].data.materials[0];
    return { content: steel.name + '现有 ' + steel.stock + ' 件，已申请采购 200 件。' };
  });
  const result = await h.call('member', h.portal + '/agent', 'POST', { question: '钢管不够了，帮我申请采购' });
  assert.equal(result.approvals.length, 1);
  assert.deepEqual(result.check.missing, []);
  const approvalId = result.approvals[0].id;
  const seen = async (who) => (await h.call(who, h.base + '/approvals/' + approvalId)).evidence;
  for (const who of ['owner', 'member']) {
    const evidence = await seen(who);
    assert.equal(evidence.limited, false);
    assert.match(evidence.answer, /已申请采购 200 件/);
    assert.deepEqual([evidence.check.missing, evidence.steps.map((s) => s.tool)], [[], ['plugin:demo-factory:factory_list_materials']]);
    assert.match(evidence.steps[0].result, /materials/);
  }
  const limited = await seen('editor');
  assert.equal(limited.limited, true);
  assert.deepEqual(limited.steps.map((s) => [s.tool, 'result' in s]), [['plugin:demo-factory:factory_list_materials', false]]);
  // A request filed by hand carries no evidence.
  assert.equal(h.db().prepare("SELECT COUNT(*) n FROM approvals WHERE evidence=''").get().n, 0);
});

// 12-17, a demo company's rule: the answer said 50万 and the searched text said 税抜50万円; the check read the text's
// 50 as fifty and marked the answer's 500,000 as not found, so the model was told off for a correct figure.
test('数字核对：资料原文里写的“50万円”也按 500,000 算，和回答里的“50万”对得上', () => {
  const rule = JSON.stringify({ results: [{ title: '発注の承認ルール', text: '- 1回の発注金額が税抜50万円を超える場合は、工場長の承認が必要です。' }] });
  assert.deepEqual(checkNumbers('税抜50万円を超えると工場長の承認が必要です。', [rule]).missing, []);
  assert.deepEqual(checkNumbers('1億2,000万円の案件です。', ['予算は1億2,000万円']).missing, []);
  // A different amount is still not found.
  assert.deepEqual(checkNumbers('税抜60万円を超えると承認が必要です。', [rule]).missing, ['60万']);
});

test('个数和列表要一致的规则：只数编号列表；写明是一部分的、括号里是说明的不算；全角、英文、斜线分隔都认', () => {
  const pairs = (text) => countMismatches(text).map((x) => [x.stated, x.counted]);
  // The case this was made for: three stated, four order numbers named.
  assert.deepEqual(countMismatches('リスクが「高」の受注は 7件 です。残り3件（SO-26095、SO-26103、SO-26105、SO-26106）は「低」です。'),
    [{ stated: 3, counted: 4, text: '3件(SO-26095、SO-26103、SO-26105、SO-26106)' }]);
  assert.deepEqual(pairs('残り4件（SO-26095、SO-26103、SO-26105、SO-26106）は低です。'), []);
  assert.deepEqual(pairs('低于安全库存的有 3 种（M-1001, M-2002）'), [[3, 2]]);
  assert.deepEqual(pairs('There are 2 orders (SO-26101, SO-26102, SO-26104) at risk'), [[2, 3]]);
  assert.deepEqual(pairs('合計 3 件(A-100/B-200/C-300/D-400)'), [[3, 4]]);
  assert.deepEqual(pairs('３件（ＳＯ－２６１０１、ＳＯ－２６１０２）'), [[3, 2]]);
  // Said to be partial, inside the brackets or between the count and the list.
  for (const partial of ['対象は 5 台（AB-51、AB-36 など）', '安全在庫割れ 8 件（上位5件を表示）', '8 件のうち主なもの（SM-10052、EL-10027）', '共 9 个（M-1001、M-1002 等）', '6 items (including P-100, P-200)', '5件（SO-1001、SO-1002…）'])
    assert.deepEqual(pairs(partial), [], partial);
  // A remark in brackets, a single item, or names without codes: not a list this check judges.
  for (const other of ['3 件（税込、送料別）です', '2 件（SO-26101）', '3 种（钢管、座布、包装箱、螺丝）', '合计 3 件。（M-1001、M-1002）另见附表', ''])
    assert.deepEqual(pairs(other), [], other);
});

test('个数和列表对不上：先让模型重数一次；改对了就用新的；还不对就在回答下注明并记下，验收不通过', async (t) => {
  const model = await fakeModel(t), h = await harness(t), run = (body) => h.call('owner', h.as + '/agent/run', 'POST', body);
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials'], maxSteps: 3 });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  let codes = [];
  const wrong = () => '低于安全库存的物料有 2 件（' + codes.slice(0, 3).join('、') + '）。', right = () => '低于安全库存的物料有 3 件（' + codes.slice(0, 3).join('、') + '）。';
  // Asked once to count again; the corrected answer is used and nothing is added under it.
  model.reset((request, turn) => {
    if (turn === 1) return { calls: [['factory_list_materials', {}]] };
    if (turn === 2) { codes = toolResults(request)[0].data.materials.map((m) => m.code); assert.ok(codes.length >= 3); return { content: wrong() }; }
    assert.match(request.messages.at(-1).content, /个数和紧跟着列出的编号个数不一致：.*写的是 2，实际列了 3 个/);
    return { content: right() };
  });
  let result = await run({ question: '哪些物料低于安全库存？', draft: true });
  assert.equal(model.requests.length, 3);
  assert.deepEqual([result.answer, result.check.miscount, result.check.retried], [right(), undefined, true]);
  // Still wrong after the rewrite: shown with a note that names it, and kept with the run.
  model.reset((request, turn) => (turn === 1 ? { calls: [['factory_list_materials', {}]] } : { content: wrong() }));
  result = await run({ question: '哪些物料低于安全库存？', draft: true });
  assert.equal(model.requests.length, 3);
  assert.match(result.answer, /⚠ 个数和列表对不上：“2件\(.*\)”写的是 2，实际列了 3 个。请以表格或系统里的数据为准。$/);
  assert.deepEqual(result.check.miscount.map((x) => [x.stated, x.counted]), [[2, 3]]);
  // A Japanese question gets the note in Japanese.
  model.reset((request, turn) => (turn === 1 ? { calls: [['factory_list_materials', {}]] } : { content: '安全在庫を下回る部品は 2 件（' + codes.slice(0, 3).join('、') + '）です。' }));
  result = await run({ question: '安全在庫を下回っている部品はどれですか？', draft: true });
  assert.match(result.answer, /⚠ 件数と列挙が一致していません：.*は 2 と書かれていますが、挙げられているのは 3 件です/);
  // A right count is left alone: no extra request.
  model.reset((request, turn) => (turn === 1 ? { calls: [['factory_list_materials', {}]] } : { content: right() }));
  result = await run({ question: '哪些物料低于安全库存？', draft: true });
  assert.deepEqual([model.requests.length, result.check.miscount, result.check.retried], [2, undefined, undefined]);
  // Acceptance: the right words with a wrong count do not pass.
  await h.call('owner', h.as + '/agent/tests', 'POST', { question: '哪些物料低于安全库存？', expected: '安全库存' });
  model.reset((request) => (request.messages.some((m) => m.role === 'tool') ? { content: wrong() } : { calls: [['factory_list_materials', {}]] }));
  const outcome = await h.evaluate();
  assert.equal(outcome.passed, 0);
  assert.match(JSON.stringify(outcome.results), /个数和列表对不上：2件/);
});

test('助手知道今天是几号：按服务器所在地的日期写进要求里，不让模型从 UTC 时间自己猜', async (t) => {
  // 2026-12-23 08:30 in the company's place: the UTC date is still the 22nd.
  assert.match(todayLine(new Date(2026, 11, 23, 8, 30)), /^今天是 2026-12-23（星期三，公司所在地的日期）。/);
  assert.match(todayLine(new Date(2027, 0, 3, 0, 5)), /^今天是 2027-01-03（星期日，/);
  assert.match(todayLine(), /以 Z 结尾的时间是 UTC，不能直接当作今天的日期。$/);
  const model = await fakeModel(t), h = await harness(t);
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials'], maxSteps: 2 });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  model.reset(() => ({ content: '好的。' }));
  await h.call('owner', h.as + '/agent/run', 'POST', { question: '你好', draft: true });
  const now = new Date(), local = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  assert.ok(model.requests[0].body.messages[0].content.includes('今天是 ' + local + '（星期'));
});

test('工具结果里的时间按公司所在地写给模型：不再把 18:46 说成 09:46；日期、编号、外部工具的原样不动', async (t) => {
  const at = new Date(2026, 11, 24, 18, 46, 15);
  assert.deepEqual(localTimes({ copiedAt: at.toISOString(), items: [{ at: at.toISOString().replace('.000Z', 'Z'), day: '2026-12-24', midnight: '2026-12-24T00:00:00.000Z', no: 'SO-20261224T01Z', text: '2026-12-24T09:46:15.000Z 更新', qty: 3, none: null }] }),
    { copiedAt: '2026-12-24 18:46:15', items: [{ at: '2026-12-24 18:46:15', day: '2026-12-24', midnight: '2026-12-24', no: 'SO-20261224T01Z', text: '2026-12-24T09:46:15.000Z 更新', qty: 3, none: null }] });
  assert.equal(localTimes(undefined), null);
  const model = await fakeModel(t), h = await harness(t);
  await h.call('owner', h.base + '/plugins/erp', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/erp/connections', 'POST', { name: 'D', adapter: 'demo', config: {} });
  await h.call('owner', h.base + '/erp/sync', 'POST', {});
  await h.configure({ enabled: true, tools: ['plugin:erp:erp_stock'], maxSteps: 2 });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  model.reset((request) => (request.messages.some((m) => m.role === 'tool') ? { content: '好的。' } : { calls: [['erp_stock', {}]] }));
  await h.call('owner', h.as + '/agent/run', 'POST', { question: 'ERP 库存？', draft: true });
  const told = model.requests.at(-1).body.messages.find((m) => m.role === 'tool').content;
  assert.match(told, /"copiedAt":"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d"/);
  assert(!/\dT\d\d:\d\d:\d\d(\.\d+)?Z"/.test(told));
});
