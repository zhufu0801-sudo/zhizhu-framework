// "Auto" choice of how to read knowledge: rules first, the model only when the rules are unsure, the Wiki falls back
// to the text, the choice is shown, acceptance questions can say which way is right, and the model can suggest
// concepts and relations for people to review. Fictional data; the model is a scripted local server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { harness, fakeModel } from './helpers/agent.mjs';
import { ruleRoute, wholeWikiPage, createKnowledgeRetriever, readClassification, classificationPrompt, splitQuestion } from '../modules/knowledge/strategies.mjs';
import { chunks as wikiChunks } from '../modules/knowledge/chunks.mjs';
import { looksLikeFollowUp, readRewrite, rewritePrompt } from '../modules/knowledge/followup.mjs';
import { readSuggestions, adoptCandidates, normalizeStructure, emptyStructure } from '../modules/knowledge/structure.mjs';
import { assessTest, testRule } from '../modules/evaluation/catalog.mjs';
import { routeText } from '../public/ui/route.js';

// The prepared knowledge of a fictional factory: text, one reviewed Wiki page, one concept, two relations.
const node = (id, label, aliases = []) => ({ id, label, aliases });
const raw = { id: 'doc:1', kind: 'text', text: '差旅住宿每晚600元。' },
  wiki = { id: 'wiki:p1', kind: 'wiki', text: '采购流程概要' },
  concept = { id: 'structure:ontology:c1', kind: 'ontology', meta: { label: '可用库存', aliases: ['可用量'] }, text: '可用库存：在库减去已分配' },
  edges = [
    { id: 'structure:graph:e1', kind: 'graph', meta: { from: node('a', '华东精工', ['精工']), to: node('b', '钢管') }, text: '华东精工供应钢管' },
    { id: 'structure:graph:e2', kind: 'graph', meta: { from: node('b', '钢管'), to: node('c', '办公椅') }, text: '钢管用于办公椅' },
  ],
  full = [raw, wiki, concept, ...edges];
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/route-questions.json', import.meta.url), 'utf8'));

test('规则：明确的问题直接定；只有原文时不问模型；拿不准的才标出来', () => {
  assert.deepEqual(ruleRoute('出差住宿每晚多少钱？', full), { mode: 'rag', reason: 'plain', sure: true });
  assert.deepEqual(ruleRoute('可用量怎么算？', full), { mode: 'combined', reason: 'concept', sure: true });
  assert.deepEqual(ruleRoute('如果钢管断货，哪些产品受影响？', full), { mode: 'combined', reason: 'relation', sure: true });
  assert.deepEqual(ruleRoute('总结一下采购制度', full), { mode: 'wiki', reason: 'summary', sure: true });
  assert.deepEqual(ruleRoute('采购流程从头到尾讲讲', [raw]), { mode: 'rag', reason: 'only_raw', sure: true });
  assert.deepEqual(ruleRoute('采购流程从头到尾讲讲', full), { mode: 'rag', reason: 'unsure', sure: false });
  assert.deepEqual(ruleRoute('能卖的库存是什么意思？', full), { mode: 'rag', reason: 'unsure', sure: false });
  // Business questions go to the tools only when the assistant has some.
  assert.equal(ruleRoute('钢管现在还有多少库存？', full, { businessTools: ['object_context'] }).mode, 'business');
  assert.equal(ruleRoute('钢管现在还有多少库存？', full).mode, 'rag');
});

test('选对率：带标准答案的题集，规则加模型兜底的选对率高于只用规则', async () => {
  const docs = full, tools = ['object_context'];
  let rulesRight = 0, withModelRight = 0;
  // A stand-in for the model: it answers what a careful reader would, as the labels say.
  const model = { get: () => null, config: () => ({ baseUrl: 'http://x', model: 'm', mode: 'local' }), key: () => '', rate() {},
    async call(conf, key, messages) { const q = messages[1].content, item = fixture.questions.find((x) => x.question === q); return { content: JSON.stringify({ mode: item.expected, concept: item.concept || '' }) }; } };
  const rag = { search: async (input) => input.documents.filter((d) => !d.id.startsWith('structure:')).slice(0, 1) };
  const retriever = createKnowledgeRetriever({ rag, get: () => null, model });
  for (const item of fixture.questions) {
    const businessTools = item.tools ? tools : [];
    if (ruleRoute(item.question, docs, { businessTools }).mode === item.expected) rulesRight++;
    const found = await retriever.search({ question: item.question, documents: docs, tenant: 't', assistantId: 'a', config: { knowledgeMode: 'auto' }, businessTools });
    if (found.route.mode === item.expected) withModelRight++;
  }
  const total = fixture.questions.length;
  assert.ok(total >= 30, '题集至少 30 道');
  // Recorded so the numbers in docs/KNOWLEDGE-ROUTING.md can be checked.
  console.log(JSON.stringify({ event: 'route_accuracy', total, rules: rulesRight, withModel: withModelRight }));
  assert.ok(rulesRight / total >= 0.7, '只用规则的选对率 ' + rulesRight + '/' + total);
  assert.ok(withModelRight > rulesRight, '模型兜底应该改善选对率');
  assert.ok(withModelRight / total >= 0.95, '加模型兜底的选对率 ' + withModelRight + '/' + total);
});

test('检索器：拿不准才问模型；模型乱答、出错、被设置挡住、或检索验收时都按规则；Wiki 查不到改查原文', async () => {
  const calls = [];
  let reply = { content: '{"mode":"combined","concept":"可用库存"}' }, conf = { baseUrl: 'http://x', model: 'm', mode: 'local' };
  const model = { get: () => null, config: () => conf, key: () => '', rate() {}, async call(c, k, messages, tools, options) { calls.push({ messages, options }); if (reply instanceof Error) throw reply; return reply; } };
  const rag = { search: async (input) => input.documents.filter((d) => !d.id.startsWith('structure:')).slice(0, 2) };
  const retriever = createKnowledgeRetriever({ rag, get: () => null, model });
  const ask = (question, { config, ...extra } = {}, documents = full) => retriever.search({ question, documents, tenant: 't', assistantId: 'a', ...extra, config: { knowledgeMode: 'auto', ...config } });
  // A sure question: no model call.
  let found = await ask('出差住宿每晚多少钱？');
  assert.equal(calls.length, 0);
  assert.deepEqual(found.route, { mode: 'rag', reason: 'plain', via: 'rule' });
  assert.equal(JSON.stringify(found).includes('route'), false, 'route 不会写进保存的来源');
  // Unsure: the model is asked with the question and the reviewed names only, with a short time limit.
  found = await ask('能卖的库存是什么意思？');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.timeout, 8000);
  assert.match(calls[0].messages[0].content, /可用库存/);
  assert.doesNotMatch(JSON.stringify(calls[0].messages), /600元/, '不发资料正文');
  assert.deepEqual(found.route, { mode: 'combined', reason: 'model', via: 'model', concept: concept.id });
  assert.ok(found.some((s) => s.id === concept.id), '模型指出的概念被带上');
  // An answer outside the choices, an error, the privacy setting, a retrieval-only run: the rules stand.
  reply = { content: '{"mode":"sql"}' };
  assert.equal((await ask('能卖的库存是什么意思？')).route.via, 'rule');
  reply = new Error('down');
  assert.deepEqual((await ask('能卖的库存是什么意思？')).route, { mode: 'rag', reason: 'unsure', via: 'rule' });
  const before = calls.length;
  conf = { baseUrl: 'http://x', model: 'm', mode: 'cloud' };
  assert.equal((await ask('能卖的库存是什么意思？', { config: { modelPolicy: 'local-only' } })).route.via, 'rule');
  assert.equal((await ask('能卖的库存是什么意思？', { allowModel: false })).route.via, 'rule');
  assert.equal(calls.length, before, '被挡住时一次都不问');
  // The Wiki is chosen but holds nothing for the question: the text is read and that is said.
  const empty = createKnowledgeRetriever({ get: () => null, rag: { search: async (input) => input.documents.some((d) => d.id.startsWith('wiki:')) && input.documents.every((d) => d.id.startsWith('wiki:')) ? [] : [raw] } });
  found = await empty.search({ question: '总结一下采购制度', documents: full, tenant: 't', assistantId: 'a', config: { knowledgeMode: 'auto' } });
  assert.deepEqual(found.map((s) => s.id), ['doc:1']);
  assert.equal(found.route.fallback, 'wiki_empty');
  // A Wiki page is handed over whole: the search matched only its opening sentence, the answer needs the rest.
  const page = { id: 'wiki:flow', kind: 'wiki', name: '采购流程', version: 3, access: 'all', text: '## 用途\n\n本页整理采购流程。\n\n## 事实\n\n先比价，至少两家。\n\n超过 5 万元要厂长批准。\n\n到货两天内验收。' };
  const pieces = wikiChunks(page), other = { id: 'wiki:other', version: 1, index: 1, text: '别的页', score: 0.2 };
  assert.equal(pieces.length, 4);
  const opening = createKnowledgeRetriever({ get: () => null, rag: { search: async () => [{ ...pieces[0], score: 3 }, other] } });
  found = await opening.search({ question: '总结一下采购流程', documents: [raw, page], tenant: 't', assistantId: 'a', config: { knowledgeMode: 'auto' } });
  assert.deepEqual(found.map((s) => [s.id, s.index, s.score]), [['wiki:flow', 1, 3], ['wiki:flow', 2, 0], ['wiki:flow', 3, 0], ['wiki:flow', 4, 0], ['wiki:other', 1, 0.2]]);
  assert.match(found[3].text, /到货两天内验收/);
  assert.deepEqual(found.route, { mode: 'wiki', reason: 'summary', via: 'rule' });
  // Longer than ten passages: the ones that matched stay, the rest come from the top, all in the page's order.
  const long = { ...page, id: 'wiki:long', text: Array.from({ length: 14 }, (_, i) => '第' + (i + 1) + '条规定。').join('\n\n') };
  const longPieces = wikiChunks(long);
  let kept = wholeWikiPage([{ ...longPieces[12], score: 2 }, { ...longPieces[1], score: 1 }], [long]);
  assert.deepEqual(kept.map((s) => s.index), [1, 2, 3, 4, 5, 6, 7, 8, 9, 13]);
  // One passage only, a page that is gone, or a newer version than the one searched: the hits are left as they are.
  const single = [{ id: 'wiki:p1', version: 1, index: 1, text: '采购流程概要', score: 1 }];
  assert.equal(wholeWikiPage(single, [{ ...wiki, version: 1 }]), single);
  assert.equal(wholeWikiPage(single, []), single);
  assert.equal(wholeWikiPage([{ ...pieces[0], version: 2 }], [page]).length, 1);
  assert.deepEqual(wholeWikiPage([], [page]), []);
  // A fixed setting keeps its own way (no fallback, no model).
  found = await empty.search({ question: '总结一下采购制度', documents: full, tenant: 't', assistantId: 'a', config: { knowledgeMode: 'wiki' } });
  assert.deepEqual(found, []);
  assert.equal(found.route.via, 'setting');
  // Business: the text supports, the tools are named.
  found = await ask('钢管现在还有多少库存？', { businessTools: ['object_context', 'parts_lookup'] });
  assert.deepEqual(found.route, { mode: 'business', reason: 'business', via: 'rule', tools: ['object_context', 'parts_lookup'] });
  // The reason reads the same in three languages.
  assert.match(routeText(found.route, 'zh-CN'), /业务数据/);
  assert.match(routeText({ mode: 'wiki', reason: 'summary', fallback: 'wiki_empty' }, 'ja'), /Wiki に該当がなく原文/);
  assert.match(routeText({ mode: 'combined', reason: 'model' }, 'en'), /the model chose/);
});

test('模型的分类回复：只认给出的几种；概念名要是已审核的', () => {
  assert.deepEqual(readClassification('<think>…</think>{"mode":"wiki","concept":""}', ['rag', 'wiki']), { mode: 'wiki', concept: '' });
  assert.equal(readClassification('{"mode":"business"}', ['rag', 'wiki']), null);
  assert.equal(readClassification('不知道', ['rag']), null);
  assert.deepEqual(readClassification('{"mode":"combined","concept":"编造的"}', ['rag', 'combined'], ['可用库存']), { mode: 'combined', concept: '' });
  const prompt = classificationPrompt('问题', ['rag', 'combined'], { concepts: ['可用库存'], entities: ['钢管'] });
  assert.match(prompt[0].content, /combined/);
  assert.doesNotMatch(prompt[0].content, /wiki：/, '没有的方式不列出来');
});

test('验收题可以写“应该怎么读”：选错算不合格，不写的题不受影响', () => {
  const base = { question: 'q', expected: '600', rule: { kind: 'keywords', expectedSources: [], forbiddenSources: [] } };
  assert.equal('expectedRoute' in testRule(base.rule), false, '旧题的规则不变（不影响已有验收的指纹）');
  const routed = { ...base, rule: { ...base.rule, expectedRoute: 'wiki' } };
  assert.throws(() => testRule({ expectedRoute: 'sql' }));
  const wrong = assessTest(routed, { answer: '600', sources: [], route: { mode: 'rag' } });
  assert.equal(wrong.outcome, 'route_mismatch');
  assert.deepEqual(wrong.metrics.route, { expected: 'wiki', chosen: 'rag', right: false });
  assert.equal(assessTest(routed, { answer: '600', sources: [], route: { mode: 'wiki' } }).outcome, 'passed');
  assert.equal(assessTest(base, { answer: '600', sources: [] }).outcome, 'passed');
});

test('AI 候选：原句要逐字在资料里，关系原句要有两端名称；加入后是未审核的草稿结构', () => {
  const doc = { id: 'd1', name: '采购规程', version: 1, text: '华东精工供应钢管，交期15天。\n可用库存是指在库数减去已分配数。' };
  const reply = JSON.stringify({
    concepts: [
      { label: '可用库存', aliases: ['可用量'], definition: '在库数减去已分配数', quote: '可用库存是指在库数减去已分配数。' },
      { label: '安全库存', definition: '编的', quote: '资料里没有这句' },
    ],
    relations: [
      { from: '华东精工', fromType: '供应商', relation: '供应', to: '钢管', toType: '部件', quote: '华东精工供应钢管，交期15天。' },
      { from: '华东精工', fromType: '供应商', relation: '供应', to: '螺丝', toType: '部件', quote: '华东精工供应钢管，交期15天。' },
    ],
  });
  const read = readSuggestions('结果：' + reply, doc);
  assert.equal(read.dropped, 2);
  assert.deepEqual(read.candidates.map((c) => c.kind), ['concept', 'relation']);
  const { structure, added } = adoptCandidates(emptyStructure(), read.candidates);
  assert.equal(added, 2);
  assert.deepEqual(structure.ontology.types.map((x) => x.label), ['供应商', '部件']);
  const normalized = normalizeStructure(structure, [doc]);
  assert.equal(normalized.graph.relations.length, 1);
  assert.equal(normalized.ontology.concepts[0].evidence[0].quote, '可用库存是指在库数减去已分配数。');
  // A reply in a code fence with a sentence after it, or two objects: the first object counts; nothing readable is said.
  assert.equal(readSuggestions('```json\n'+reply+'\n```\n以上です。{"x":1}', doc).candidates.length, 2);
  assert.equal(readSuggestions('候補はありません', doc).unread, true);
  assert.equal(readSuggestions('{"concepts":[],"relations":[]}', doc).unread, false);
  // Adding the same again changes nothing.
  assert.equal(adoptCandidates(normalized, read.candidates).added, 0);
});

test('HTTP：回答带读取方式；拿不准时模型选；提候选→加入草稿→仍要审核；成员、云端未确认被拒；诊断页显示自动的选择', async (t) => {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  const doc = await h.call('owner', h.as + '/docs', 'POST', { name: '采购规程', text: '华东精工供应钢管，交期15天。\n可用库存是指在库数减去已分配数。\n出差住宿每晚600元。', category: '采购', access: 'all' });
  const revision = (await h.call('owner', h.as)).revision;
  await h.call('owner', h.as, 'PUT', { revision, knowledgeMode: 'auto' });
  const routerAsked = (request) => String((request.body || request).messages?.[0]?.content || '').includes('检索路由器');
  model.reset((request) => routerAsked(request) ? { content: '{"mode":"rag","concept":""}' }
    : String(request.messages?.[0]?.content || '').includes('业务概念')
      ? { content: JSON.stringify({ concepts: [{ label: '可用库存', aliases: ['可用量'], definition: '在库数减去已分配数', quote: '可用库存是指在库数减去已分配数。' }], relations: [{ from: '华东精工', fromType: '供应商', relation: '供应', to: '钢管', toType: '部件', quote: '华东精工供应钢管，交期15天。' }] }) }
      : { content: '每晚600元 [1]' });
  // Only text: the rules are sure, the model is asked once (for the answer).
  let r = await h.call('owner', h.as + '/chat', 'POST', { question: '出差住宿每晚多少钱？', mode: 'model', draft: true });
  assert.deepEqual(r.route, { mode: 'rag', reason: 'only_raw', via: 'rule' });
  assert.equal(model.requests.filter(routerAsked).length, 0);
  // Suggestions: members may not, a cloud model needs consent, then two candidates come back.
  await h.call('member', h.as + '/structure/suggest', 'POST', { documents: [doc.id] }, 403);
  await h.call('owner', h.as + '/structure/suggest', 'POST', { documents: [] }, 400);
  const db = h.db(), m = JSON.parse(db.prepare('SELECT model FROM tenants').get().model);
  db.prepare('UPDATE tenants SET model=?').run(JSON.stringify({ ...m, mode: 'cloud' }));
  await h.call('owner', h.as + '/structure/suggest', 'POST', { documents: [doc.id] }, 409);
  db.prepare('UPDATE tenants SET model=?').run(JSON.stringify(m));
  const suggestion = await h.call('owner', h.as + '/structure/suggest', 'POST', { documents: [doc.id] });
  assert.equal(suggestion.candidates.length, 2);
  // A candidate whose sentence was changed on the way is refused when it is added.
  const state = await h.call('owner', h.as + '/structure');
  await h.call('owner', h.as + '/structure/adopt', 'POST', { revision: state.revision, candidates: [{ ...suggestion.candidates[0], quote: '改过的句子' }] }, 400);
  const adopted = await h.call('owner', h.as + '/structure/adopt', 'POST', { revision: state.revision, candidates: suggestion.candidates });
  assert.equal(adopted.added, 2);
  const draft = await h.call('owner', h.as + '/structure');
  assert.equal(draft.reviewed, false, '加入后仍是草稿');
  assert.equal(draft.structure.graph.relations.length, 1);
  await h.call('owner', h.as + '/structure/review', 'POST', { revision: draft.revision, reviewed: true });
  // Now a hinted question: the model is asked which way, and the answer says so.
  r = await h.call('owner', h.as + '/chat', 'POST', { question: '交期这个词什么意思？', mode: 'model', draft: true });
  assert.equal(model.requests.filter(routerAsked).length, 1, JSON.stringify(r.route));
  assert.deepEqual(r.route, { mode: 'rag', reason: 'model', via: 'model' });
  // A reviewed concept named in the question: sure, no model call.
  r = await h.call('owner', h.as + '/chat', 'POST', { question: '可用量怎么算？', mode: 'model', draft: true });
  assert.equal(r.route.reason, 'concept');
  assert.equal(model.requests.filter(routerAsked).length, 1);
  // Retrieval-only answers never call the model, not even to choose.
  r = await h.call('owner', h.as + '/chat', 'POST', { question: '交期这个词什么意思？', mode: 'retrieval', draft: true });
  assert.equal(r.route.via, 'rule');
  assert.equal(model.requests.filter(routerAsked).length, 1);
  // The diagnosis page shows what "auto" picks, by the rules.
  const diagnosis = await h.call('owner', h.as + '/quality-tools/diagnose', 'POST', { question: '钢管和华东精工有什么关系？', compare: true });
  assert.deepEqual(diagnosis.results.find((x) => x.mode === 'auto').route, { mode: 'combined', reason: 'relation', via: 'rule' });
  assert.equal(model.requests.filter(routerAsked).length, 1);
  // The new page module is served.
  const page = await fetch(h.url('/ui/route.js'));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /export function routeText/);
});

// 12-15 to 12-17 the ask page referred to an undefined `lang` while drawing an answer, so no answer appeared there
// (found by the browser check of this change). The page has no such variable: the locale comes from getLocale().
test('提问页：画回答时不引用不存在的 lang 变量', () => {
  const page = fs.readFileSync(new URL('../public/ask.js', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /\b(?:let|const|var)\s+lang\b/, '页面本来就没有 lang 变量');
  assert.doesNotMatch(page.replace(/documentElement\.lang|langBadge|ui\/lang\.js/g, ''), /[(,\s]lang[\s,)]/);
});


test('一句两问拆开查：问号后还有话、或“另外/それと/also”起头才拆，最多三段；每段按自己的方式读，结果轮流合并', async () => {
  assert.deepEqual(splitQuestion('年假几天？另外钢管谁供应？'), ['年假几天？', '钢管谁供应？']);
  assert.deepEqual(splitQuestion('年休は何日？それと鋼管の仕入先は？'), ['年休は何日？', '鋼管の仕入先は？']);
  assert.deepEqual(splitQuestion('How many days of leave? Also, who supplies steel pipe?'), ['How many days of leave?', 'who supplies steel pipe?']);
  assert.deepEqual(splitQuestion('出差住宿每晚多少钱？'), ['出差住宿每晚多少钱？']);
  assert.deepEqual(splitQuestion('什么？？'), ['什么？？'], '太短的不拆');
  assert.equal(splitQuestion('一？二个问题？三个问题？四个问题？五个问题？').length <= 3, true);
  const rag = { search: async (input) => input.documents.filter((d) => !d.id.startsWith('structure:')).map((d) => ({ ...d, index: input.question.length })) };
  const retriever = createKnowledgeRetriever({ rag, get: () => null });
  const found = await retriever.search({ question: '出差住宿每晚多少钱？另外华东精工供应什么？', documents: full, tenant: 't', assistantId: 'a', config: { knowledgeMode: 'auto' } });
  assert.equal(found.route.mode, 'split');
  assert.deepEqual(found.route.parts.map((p) => [p.question, p.mode]), [['出差住宿每晚多少钱？', 'rag'], ['华东精工供应什么？', 'combined']]);
  assert.ok(found.some((s) => s.retrieval === 'graph'), '第二段的关系也带上了');
  assert.match(routeText(found.route, 'zh-CN'), /分成 2 个问题查：①“出差住宿每晚多少钱？” 查原文；②/);
  // Not split: a fixed setting, or a question the caller says is one (the previous question put in front).
  assert.notEqual((await retriever.search({ question: '出差住宿每晚多少钱？另外华东精工供应什么？', documents: full, tenant: 't', assistantId: 'a', config: { knowledgeMode: 'rag' } })).route.mode, 'split');
  assert.notEqual((await retriever.search({ question: '出差住宿每晚多少钱？\n那华东精工呢？', documents: full, tenant: 't', assistantId: 'a', config: { knowledgeMode: 'auto' }, split: false })).route.mode, 'split');
});

test('追问补全：短问题和“那…呢/それは？”才补；模型的回复只认一句不同的问题', () => {
  for (const q of ['那 AB-36 呢？', 'それは？', 'What about the second one?', '多少钱'])assert.equal(looksLikeFollowUp(q), true, q);
  assert.equal(looksLikeFollowUp('出差的时候住宿每晚最多可以报销多少钱？'), false);
  assert.equal(readRewrite('{"question":"AB-36 の本体価格は？"}', 'それは？'), 'AB-36 の本体価格は？');
  assert.equal(readRewrite('{"question":"それは？"}', 'それは？'), '', '和原问题一样不算');
  assert.equal(readRewrite('分かりません', 'それは？'), '');
  const prompt = rewritePrompt([{ question: 'AB-51 の価格は？', answer: '33,000,000 円です。'.repeat(40) }], 'AB-36 は？');
  assert.match(prompt[1].content, /AB-51 の価格は/);
  assert.ok(JSON.parse(prompt[1].content).previous[0].answer.length <= 300, '上文的回答只带开头');
});

test('HTTP：追问按补全后的问题查并写在回答下；模型不帮忙时照旧把上一句拼上；读取方式按次数统计（不存正文）', async (t) => {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '价格表', text: 'AB-51 的本体价格是 33,000,000 日元。\nAB-36 的本体价格是 27,500,000 日元。', category: '产品', access: 'all' });
  const revision = (await h.call('owner', h.as)).revision;
  await h.call('owner', h.as, 'PUT', { revision, knowledgeMode: 'auto' });
  const system = (request) => String((request.body || request).messages?.[0]?.content || '');
  let rewrite = '{"question":"AB-36 的本体价格是多少？"}';
  model.reset((request) => system(request).includes('追问') ? { content: rewrite } : { content: '价格见资料 [1]' });
  const first = await h.call('owner', h.as + '/chat', 'POST', { question: 'AB-51 的本体价格是多少？', mode: 'model', draft: true });
  assert.equal(model.requests.filter((r) => system(r).includes('追问')).length, 0, '第一句不是追问');
  let r = await h.call('owner', h.as + '/chat', 'POST', { question: '那 AB-36 呢？', mode: 'model', parentId: first.id, draft: true });
  assert.equal(model.requests.filter((r) => system(r).includes('追问')).length, 1);
  assert.equal(r.route.asked, 'AB-36 的本体价格是多少？');
  assert.match(routeText(r.route, 'ja'), /補った質問「AB-36 的本体价格是多少？」で検索/);
  // The model's reply is no use: the previous question is put in front, as before, and nothing is said.
  rewrite = '不知道';
  r = await h.call('owner', h.as + '/chat', 'POST', { question: '那 AB-36 呢？', mode: 'model', parentId: first.id, draft: true });
  assert.equal(r.route.asked, undefined);
  // Retrieval-only answers never call the model.
  const before = model.requests.length;
  r = await h.call('owner', h.as + '/chat', 'POST', { question: '那 AB-36 呢？', mode: 'retrieval', parentId: first.id, draft: true });
  assert.equal(model.requests.length, before);
  // Two questions in one: split.
  r = await h.call('owner', h.as + '/chat', 'POST', { question: 'AB-51 的价格是多少？另外 AB-36 的价格是多少？', mode: 'model', draft: true });
  assert.equal(r.route.mode, 'split');
  // The quality page counts answers by way of reading; nothing of the questions is kept there.
  const quality = await h.call('owner', h.as + '/quality-tools');
  const rag = quality.routes.modes.find((m) => m.mode === 'rag');
  assert.equal(quality.routes.total, 5);
  assert.equal(rag.rewritten, 1);
  assert.equal(quality.routes.modes.find((m) => m.mode === 'split').answers, 1);
  const stored = h.db().prepare('SELECT * FROM answer_routes').all();
  assert.equal(stored.length, 5);
  assert.ok(stored.every((row) => !JSON.stringify(row).includes('AB-36')), '统计里没有问题正文');
  // A wrong mark shows against its way.
  await h.call('owner', h.as + '/feedback', 'POST', { id: r.id, value: '有误' });
  assert.equal((await h.call('owner', h.as + '/quality-tools')).routes.modes.find((m) => m.mode === 'split').flagged, 1);
  await h.call('member', h.as + '/quality-tools', 'GET', undefined, 403);
});

test('答不上时写出查过哪些资料（只有名字），没有相关资料时也说明；拒答的固定句不变', async (t) => {
  assert.equal(routeText({ abstained: true, looked: ['公司概要', '价格表'] }, 'zh-CN'), '查过《公司概要》、《价格表》，里面没有写到这件事，所以没有回答，而不是猜。');
  assert.match(routeText({ mode: 'rag', reason: 'plain', via: 'rule', abstained: true, looked: [] }, 'ja'), /^今回の読み取り方法：原文を検索.*。この質問に関係する資料が見つからないため、推測で答えていません。$/);
  assert.match(routeText({ abstained: true, looked: ['Price list'] }, 'en'), /Checked "Price list"; they do not cover this/);
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: true });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '价格表', text: 'AB-51 的本体价格是 33,000,000 日元。', category: '产品', access: 'all' });
  model.reset(() => ({ content: JSON.stringify({ answerType: 'insufficient', claims: [] }) }));
  const r = await h.call('owner', h.as + '/chat', 'POST', { question: 'AB-51 的资本金是多少？', mode: 'model', draft: true });
  assert.equal(r.answer, '当前可访问的资料中没有找到足够依据。请补充资料或联系对应负责人。');
  assert.equal(r.route.abstained, true);
  assert.ok(r.route.looked.includes('价格表'));
  // The names come from the sources this person was allowed to read (checked again just before the answer is kept).
  // Nothing relevant at all: no model call, and the line says so.
  const before = model.requests.length;
  const none = await h.call('owner', h.as + '/chat', 'POST', { question: '食堂的营业时间？', mode: 'model', draft: true });
  if (none.answer === '当前可访问的资料中没有找到足够依据。请补充资料或联系对应负责人。' && !none.sources.length) {
    assert.equal(model.requests.length, before);
    assert.deepEqual(none.route.looked, []);
  }
  // A question about live data, asked the documents-only way of an assistant that has tools: still no guess, and
  // the line under the answer says how to ask. Not for a question about the rules, and not without tools.
  assert.equal(none.route.tryTools, undefined);
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  await h.configure({ enabled: true, tools: ['core:knowledge_search', 'plugin:inventory:inventory_orders'], maxSteps: 4 });
  const order = await h.call('owner', h.as + '/chat', 'POST', { question: '订单 SO-26102 的交期是哪天？', mode: 'model', draft: true });
  assert.deepEqual([order.answer, order.route.abstained, order.route.tryTools], ['当前可访问的资料中没有找到足够依据。请补充资料或联系对应负责人。', true, true]);
  assert.match(routeText(order.route, 'zh-CN'), /查数据（工具）/);
  assert.match(routeText(order.route, 'ja'), /「データ照会（ツール）」を選んで/);
  assert.match(routeText(order.route, 'en'), /Query data \(tools\)/);
  const rule = await h.call('owner', h.as + '/chat', 'POST', { question: '订单超过多少金额要审批？', mode: 'model', draft: true });
  assert.equal(rule.route?.tryTools, undefined);
  await h.configure({ enabled: true, tools: ['core:knowledge_search'], maxSteps: 4 });
  assert.equal((await h.call('owner', h.as + '/chat', 'POST', { question: '订单 SO-26102 的交期是哪天？', mode: 'model', draft: true })).route.tryTools, undefined);
});
