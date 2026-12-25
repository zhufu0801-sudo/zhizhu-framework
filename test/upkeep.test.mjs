// 5 知识库补缺: a newer document replaces an old one (kept on file, no longer used), conflicting documents tell their
// owners, unanswered questions become acceptance questions, and what the assistants could not do is counted.
// Fictional documents only.
import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { harness } from './helpers/agent.mjs';
import { createUpkeep } from '../modules/knowledge/upkeep.mjs';

test('新资料取代旧资料：旧的立刻不再被检索，留档可查，可以恢复；不能取代自己、不能连环取代', async (t) => {
  const h = await harness(t, { grounded: true });
  const add = async (name, text, expires) => (await h.call('owner', h.as + '/docs', 'POST', { name, text, category: '人事', access: 'all', ...(expires ? { expires } : {}) })).id;
  const old = await add('差旅制度 2025（架空）', '国内出差住宿标准为每晚 450 元。', '2099-12-31');
  const fresh = await add('差旅制度 2026（架空）', '国内出差住宿标准调整为每晚 600 元。');
  const found = async () => (await h.call('owner', h.as + '/chat', 'POST', { question: '出差住宿标准', mode: 'retrieval', draft: true })).sources.map((s) => s.title || s.name);
  assert.deepEqual((await found()).sort(), ['差旅制度 2025（架空）', '差旅制度 2026（架空）']);
  const r = await h.call('owner', h.as + '/docs/' + old + '/supersede', 'POST', { by: fresh });
  assert.equal(r.by.name, '差旅制度 2026（架空）');
  assert.deepEqual(await found(), ['差旅制度 2026（架空）']);
  const listed = (await h.call('owner', h.as + '/docs')).find((d) => d.id === old);
  assert.deepEqual([listed.replacedBy.name, listed.deleted], ['差旅制度 2026（架空）', 0], 'kept on file');
  // Not allowed: itself, twice, a replaced document as the new one, an unknown one, an ordinary member.
  await h.call('owner', h.as + '/docs/' + fresh + '/supersede', 'POST', { by: fresh }, 400);
  await h.call('owner', h.as + '/docs/' + old + '/supersede', 'POST', { by: fresh }, 409);
  await h.call('owner', h.as + '/docs/' + fresh + '/supersede', 'POST', { by: old }, 409);
  await h.call('owner', h.as + '/docs/' + fresh + '/supersede', 'POST', { by: 'nope' }, 400);
  await h.call('member', h.as + '/docs/' + old + '/supersede', 'DELETE', {}, 403);
  // Put back: used again, with the expiry it had before.
  await h.call('owner', h.as + '/docs/' + old + '/supersede', 'DELETE', {});
  assert.equal((await found()).length, 2);
  const back = (await h.call('owner', h.as + '/docs')).find((d) => d.id === old);
  assert.deepEqual([back.replacedBy, back.expires], [null, '2099-12-31']);
  await h.call('owner', h.as + '/docs/' + old + '/supersede', 'DELETE', {}, 404);
  assert((await h.call('owner', h.base + '/audit')).some((a) => /被「差旅制度 2026（架空）」取代/.test(a.action)));
});

function memory() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE members(tenant TEXT,user TEXT,role TEXT); CREATE TABLE docs(id TEXT,tenant TEXT,assistant TEXT,name TEXT,version INTEGER,deleted INTEGER,updated TEXT);
    CREATE TABLE doc_reviews(tenant TEXT,doc TEXT,owner TEXT); CREATE TABLE doc_policies(tenant TEXT,doc TEXT,expires TEXT,PRIMARY KEY(tenant,doc));
    CREATE TABLE agent_runs(tenant TEXT,created TEXT,version TEXT,steps TEXT,checks TEXT,feedback TEXT);
    CREATE TABLE approvals(tenant TEXT,created TEXT,source TEXT,state TEXT,tool TEXT,titles TEXT);
    INSERT INTO members VALUES('T','boss','owner'),('T','hr','editor'),('T','staff','member');
    INSERT INTO docs VALUES('d1','T','A','差旅制度 2025',1,0,''),('d2','T','A','差旅补充通知',1,0,'');
    INSERT INTO doc_reviews VALUES('T','d1','hr'),('T','d2','hr');`);
  const sent = [];
  const ctx = { db, get: (q, ...a) => db.prepare(q).get(...a), all: (q, ...a) => db.prepare(q).all(...a), run: (q, ...a) => db.prepare(q).run(...a), audit() {}, plugins: { asset: (p) => (p === '/plugins/parts-pack/i18n.js' ? '/x/i18n.js' : undefined) }, notifications: { notify: (t, users, n) => { sent.push({ users, body: n.body }); return users.length; } } };
  return { db, sent, upkeep: createUpkeep(ctx) };
}

test('资料冲突：回答判为冲突时通知两份资料的负责人（没有负责人时通知管理员和编辑者）；普通回答不通知', () => {
  const { sent, upkeep, db } = memory();
  const conflict = '国内住宿 450 元 [1]\n国内住宿 600 元 [2]\n资料记载存在冲突，需要负责人核实。';
  assert.equal(upkeep.conflictNotice('T', '制度助手', '出差住宿多少钱？', conflict, [{ id: 'd1' }, { id: 'd2' }, { id: 'd2', contextOnly: true }]), 1);
  assert.deepEqual(sent[0].users, ['hr']);
  assert.match(sent[0].body.ja, /^質問：出差住宿多少钱？。対象：「差旅制度 2025」、「差旅补充通知」。アシスタント：制度助手。確認後、古い方を「置き換え済み」にできます。$/);
  assert.match(sent[0].body['zh-CN'], /问题：出差住宿多少钱？。涉及：「差旅制度 2025」、「差旅补充通知」。助手：制度助手。/);
  assert.equal(upkeep.conflictNotice('T', '', 'q', '国内住宿 600 元 [1]', [{ id: 'd1' }]), 0);
  db.exec("DELETE FROM doc_reviews");
  upkeep.conflictNotice('T', '', '同じ質問', '資料の記載が一致していないため、担当者による確認が必要です。', [{ id: 'd1' }]);
  assert.deepEqual(sent[1].users.sort(), ['boss', 'hr']);
});

test('能力缺口：失败的工具、没核实的数字、被标有误的查数据回答、被驳回的 AI 申请，按次数排；草稿上的试问不算', () => {
  const { db, upkeep } = memory();
  const at = new Date().toISOString();
  const runRow = (steps, checks = {}, feedback = '', version = 'v1') => db.prepare('INSERT INTO agent_runs VALUES(?,?,?,?,?,?)').run('T', at, version, JSON.stringify(steps), JSON.stringify(checks), feedback);
  runRow([{ tool: 'erp:erp_stock', title: { 'zh-CN': '查 ERP 库存' }, ok: false, error: 'ERP 连接超时' }]);
  runRow([{ tool: 'erp:erp_stock', title: { 'zh-CN': '查 ERP 库存' }, ok: false, error: 'ERP 连接超时' }, { tool: 'x', ok: true }], { missing: [120] }, '有误');
  runRow([{ tool: 'erp:erp_stock', ok: false }], {}, '', 'draft:1');
  for (const state of ['rejected', 'rejected', 'approved']) db.prepare('INSERT INTO approvals VALUES(?,?,?,?,?,?)').run('T', at, 'agent', state, 'inventory_create_order', JSON.stringify({ tool: { 'zh-CN': '新建订单' } }));
  const rows = upkeep.capabilityGaps('T', new Date(Date.now() - 86400000).toISOString());
  assert.deepEqual(rows.map((r) => [r.kind, r.what, r.count]), [['tool_failed', '查 ERP 库存', 2], ['rejected', '新建订单', 2], ['unchecked', '', 1], ['data_wrong', '', 1]]);
  assert.equal(rows[0].detail, 'ERP 连接超时');
  // The names come with every language the tool has, so the page shows them in the reader's language.
  assert.deepEqual([rows[0].title, rows[1].title], [{ 'zh-CN': '查 ERP 库存' }, { 'zh-CN': '新建订单' }]);
  const page = fs.readFileSync(new URL('../public/insights.js', import.meta.url), 'utf8');
  assert(page.includes("r.title?.[lang]||r.title?.['zh-CN']||r.what") && page.includes('translateMessage(r.detail,lang)'));
  // A plugin's error: the row says where the plugin's own wording is (only when the loaded plugin ships it), and
  // the page reads it once and shows the error in the reader's language.
  runRow([{ tool: 'plugin:parts-pack:parts_lookup', title: { 'zh-CN': '查部件', ja: '部品を調べる' }, ok: false, error: '没有这个部件' }]);
  runRow([{ tool: 'plugin:other:other_tool', title: { 'zh-CN': '别的工具' }, ok: false, error: '出错了' }]);
  const more = upkeep.capabilityGaps('T', new Date(Date.now() - 86400000).toISOString());
  assert.deepEqual(more.filter((r) => r.kind === 'tool_failed').map((r) => [r.what, r.detail, r.words]), [['查 ERP 库存', 'ERP 连接超时', undefined], ['查部件', '没有这个部件', '/plugins/parts-pack/i18n.js'], ['别的工具', '出错了', undefined]]);
  assert(page.includes('await loadWords(data?.quality?.capability||[])') && page.includes('(await import(path)).MESSAGES') && page.includes("esc(detailText(r))") && page.includes("pluginWords.get(r.words)?.get(r.detail)?.[lang]"));
});

test('答不上的问题变验收题：清单带上助手，加入后显示“已是验收题”', async (t) => {
  const h = await harness(t, { grounded: true });
  const NO = '当前可访问的资料中没有找到足够依据。请补充资料或联系对应负责人。';
  const user = h.db().prepare("SELECT id FROM users WHERE email='member@agent.test'").get().id;
  for (let i = 0; i < 2; i++) {
    const id = 'c' + i;
    h.db().prepare('INSERT INTO chats(id,tenant,user,assistant,question,answer,sources,mode,tokens,elapsed,feedback,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id, h.tenant, user, h.aid, '婚假几天？', NO, '[]', 'model', 0, 100, '', new Date().toISOString());
    h.db().prepare('INSERT INTO chat_context VALUES(?,?,?)').run(id, null, 'v1');
  }
  let gap = (await h.call('owner', h.base + '/start/insights?days=7')).quality.gaps[0];
  assert.deepEqual([gap.question, gap.count, gap.assistant, gap.name, gap.tested], ['婚假几天？', 2, h.aid, '工厂助手', false]);
  await h.call('owner', h.as + '/tests', 'POST', { question: gap.question, expected: '3天' });
  gap = (await h.call('owner', h.base + '/start/insights?days=7')).quality.gaps[0];
  assert.equal(gap.tested, true);
  assert.deepEqual((await h.call('owner', h.base + '/start/insights?days=7')).quality.capability, []);
});
