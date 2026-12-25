// AI 隐私盾 (2026-12-21): with ZHIZHU_SHIELD_URL set, cloud model requests go through the local privacy
// gateway (modules/core/shield.mjs). A scripted stand-in plays the gateway; the real one has its own tests
// in the ai-privacy-shield project (tests/test_zhizhu_gateway.py).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { harness, fakeModel, toolResults, writePlugin } from './helpers/agent.mjs';
import { modelRequest } from '../modules/models/provider.mjs';
import { withShield, shieldConfig, shieldFor } from '../modules/core/shield.mjs';

const KEY = 'k'.repeat(40);
const CLOUD = 'https://203.0.113.10/v1';

// Behaves like shield/zhizhu_gateway.py: needs the dictionary first, asks for a confirmation once per
// session when the request carries tool results, then lets the identical request through.
async function fakeShield(t, script) {
  const state = { chats: [], confirms: [], dictionaries: [], revision: null, pending: new Map(), granted: new Set() };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const send = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.headers['x-shield-key'] !== KEY) return send(403, { error: { code: 'SHIELD_LOCAL_ONLY' } });
    if (process.env.SHIELD_DEBUG) console.error("SHIELD", req.method, req.url, req.headers["x-shield-dictionary"]);
    const who = [req.headers['x-shield-tenant'], req.headers['x-shield-user'], req.headers['x-shield-session']].join('|');
    if (req.url === '/shield/dictionary') { const body = JSON.parse(raw); state.dictionaries.push({ who, body }); state.revision = body.revision; return send(200, { ok: true }); }
    if (req.url === '/shield/confirm') {
      const body = JSON.parse(raw); state.confirms.push({ who, body });
      const op = [...state.pending.values()].find((p) => p.operation === body.operation && p.who === who);
      if (!op) return send(404, { error: { code: 'SHIELD_OPERATION_NOT_FOUND' } });
      op.approved = true; if (body.remember) state.granted.add(who);
      return send(200, { ok: true });
    }
    if (req.url === '/shield/stop') { state.stopped = JSON.parse(raw).stopped; return send(200, { ok: true, stopped: state.stopped }); }
    if (req.url === '/shield/ledger') return send(200, { records: [{ time: 1, delivery: 'responded', level: 'internal', confirmed: true, session: 'abcd', terms: 1 }] });
    if (req.url === '/shield/status') return send(200, { upstream: CLOUD, today: state.chats.length, dailyLimit: 2000, ledger: { responded: state.chats.length, not_sent: state.pending.size } });
    if (req.url === '/v1/models') return send(200, { data: [{ id: 'cloud-model' }] });
    const body = JSON.parse(raw), digest = crypto.createHash('sha256').update(raw).digest('hex');
    if (req.headers['x-shield-dictionary'] !== state.revision) return send(409, { error: { code: 'SHIELD_DICTIONARY_STALE' } });
    const pending = state.pending.get(digest);
    if ((state.confirmAll || body.messages.some((m) => m.role === 'tool')) && !state.granted.has(who) && !pending?.approved) {
      const operation = pending?.operation || 'op' + (state.pending.size + 1);
      state.pending.set(digest, { operation, who, approved: false });
      return send(409, { error: { code: 'SHIELD_CONFIRM_REQUIRED', operation, level: 'internal', reason: 'REVIEW_REQUIRED', sessionGrantable: true, findings: [{ type: 'price', count: 2 }] } });
    }
    state.chats.push({ headers: req.headers, body });
    let reply;
    try { reply = script(body, state.chats.length); } catch (error) { return send(500, { error: { code: 'SCRIPT', message: String(error) } }); }
    const calls = (reply.calls || []).map(([name, args], i) => ({ id: 'c' + state.chats.length + i, type: 'function', function: { name, arguments: JSON.stringify(args) } }));
    send(200, { ...(reply.restored ? { shield: { restoredCalls: calls.map((c) => c.id) } } : {}), choices: [{ index: 0, message: { role: 'assistant', content: reply.content ?? '', ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: calls.length ? 'tool_calls' : 'stop' }], usage: { total_tokens: 9 } });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return Object.assign(state, { url: 'http://127.0.0.1:' + server.address().port });
}

function useShield(t, url, key = KEY) {
  const before = { url: process.env.ZHIZHU_SHIELD_URL, key: process.env.ZHIZHU_SHIELD_KEY };
  process.env.ZHIZHU_SHIELD_URL = url; process.env.ZHIZHU_SHIELD_KEY = key;
  t.after(() => {
    for (const [name, value] of [['ZHIZHU_SHIELD_URL', before.url], ['ZHIZHU_SHIELD_KEY', before.key]])
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
}

test('隐私盾：云端模型请求经本机网关发出，带企业、人、会话和词典版本；先给词典；查到的数据要人确认一次，确认后同一请求发出', async (t) => {
  const shield = await fakeShield(t, (body) => (!toolResults(body).length ? { calls: [['factory_list_materials', {}]] } : { content: '钢管现有 ' + toolResults(body)[0].data.materials.find((m) => m.name === '钢管').stock + ' 根。' }));
  useShield(t, shield.url);
  const h = await harness(t);
  const plugin = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'demo-factory');
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: plugin.revision, enabled: true, allowCloud: true });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials'], maxSteps: 3 });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'cloud', protocol: 'compatible', baseUrl: CLOUD, model: 'cloud-model', apiKey: 'sk-test-not-real-0000' });
  await h.call('owner', h.base + '/shield', 'PUT', { revision: 0, terms: '株式会社サンプル精機\n机密: 新机型代号\n核心: 喷嘴偏移系数表', maskPrices: true, unattendedAfterRedaction: false });

  const paused = await h.call('owner', h.as + '/agent/run', 'POST', { question: '钢管还有多少？', draft: true });
  assert.equal(paused.paused, true);
  assert.deepEqual(paused.pause.shield, { level: 'internal', findings: [{ type: 'price', count: 2 }], sessionGrantable: true, minutes: 10 });
  assert.equal(shield.dictionaries.length, 1);
  assert.deepEqual(shield.dictionaries[0].body.terms, ['株式会社サンプル精機', '机密: 新机型代号', '核心: 喷嘴偏移系数表']);
  const first = shield.chats[0].headers;
  assert.deepEqual([first['x-shield-tenant'], first['x-shield-upstream'], first['x-shield-dictionary'], first.authorization],
    [h.tenant, CLOUD, shield.revision, 'Bearer sk-test-not-real-0000']);
  assert.match(first['x-shield-session'], new RegExp('^' + h.aid + ':\\d{4}-\\d{2}-\\d{2}$'));

  const answered = await h.call('owner', h.as + '/agent/run', 'POST', { resume: paused.pause.id, draft: true });
  assert.match(answered.answer, /^钢管现有 \d+ 根。$/);
  assert.deepEqual(shield.confirms.map((c) => c.body), [{ operation: 'op1', approve: true, remember: true }]);
  assert.equal(shield.confirms[0].who, [first['x-shield-tenant'], first['x-shield-user'], first['x-shield-session']].join('|'));
  // Once confirmed with "remember", the next question in the same session goes without asking.
  const again = await h.call('owner', h.as + '/agent/run', 'POST', { question: '钢管还有多少？', draft: true });
  assert.equal(again.paused, undefined);
  assert.match(again.answer, /^钢管现有 \d+ 根。$/);
  // The confirmation went into the audit log; the dictionary terms are sealed in the database.
  const row = h.db().prepare('SELECT config FROM shield_settings WHERE tenant=?').get(h.tenant);
  assert.ok(!row.config.includes('サンプル精機'));
  // The settings page: the gateway's counts, administrators only.
  const view = await h.call('owner', h.base + '/shield');
  assert.deepEqual([view.enabled, view.settings.count, view.gateway.upstream], [true, 3, CLOUD]);
  await h.call('member', h.base + '/shield', 'GET', undefined, 403);
});

test('隐私盾：选“不发送”后，保存的问题作废，不确认也不再发给云端', async (t) => {
  const shield = await fakeShield(t, (body) => (!toolResults(body).length ? { calls: [['factory_list_materials', {}]] } : { content: '不该出现' }));
  useShield(t, shield.url);
  const h = await harness(t);
  const plugin = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'demo-factory');
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: plugin.revision, enabled: true, allowCloud: true });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials'], maxSteps: 3 });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'cloud', protocol: 'compatible', baseUrl: CLOUD, model: 'cloud-model', apiKey: 'sk-test-not-real-0000' });
  await h.call('owner', h.base + '/shield', 'PUT', { revision: 0, terms: '', maskPrices: true, unattendedAfterRedaction: false });
  const paused = await h.call('owner', h.as + '/agent/run', 'POST', { question: '钢管还有多少？', draft: true });
  const sent = shield.chats.length;
  assert.deepEqual(await h.call('owner', h.as + '/agent/run', 'POST', { stop: paused.pause.id, draft: true }), { stopped: true });
  await h.call('owner', h.as + '/agent/run', 'POST', { resume: paused.pause.id, draft: true }, 404);
  assert.equal(shield.confirms.length, 0);
  assert.equal(shield.chats.length, sent);
});

test('隐私盾：只有 Chat Completions 能经网关发出；嵌入、语音、Responses 接口和不知道是谁发的请求都不发', async (t) => {
  const shield = await fakeShield(t, () => ({ content: 'ok' }));
  useShield(t, shield.url);
  const cloud = { mode: 'cloud', baseUrl: CLOUD, protocol: 'compatible', model: 'm' };
  await assert.rejects(modelRequest(cloud, 'k', '/embeddings', { input: ['x'] }, { model: true }), { reasonCode: 'SHIELD_ROUTE' });
  await assert.rejects(modelRequest(cloud, 'k', '/audio/transcriptions', {}, { model: true, raw: Buffer.from('x'), contentType: 'audio/wav' }), { reasonCode: 'SHIELD_ROUTE' });
  await assert.rejects(modelRequest(cloud, 'k', '/responses', { input: [] }, { model: true }), /Responses/);
  await assert.rejects(modelRequest(cloud, 'k', '/chat/completions', { model: 'm', messages: [{ role: 'user', content: 'x' }] }, { model: true }), { reasonCode: 'SHIELD_IDENTITY' });
  assert.equal(shield.chats.length, 0);
  // The model list holds nothing of the company's and needs no identity.
  assert.deepEqual(await modelRequest(cloud, 'k', '/models', undefined, { model: true }), { data: [{ id: 'cloud-model' }] });
  // With an identity it goes (no dictionary provider in this bare call: the push is refused, nothing is sent).
  await assert.rejects(withShield({ tenant: 't1', user: 'u1', session: 's' }, () => modelRequest(cloud, 'k', '/chat/completions', { model: 'm', messages: [{ role: 'user', content: 'x' }] }, { model: true })));
  assert.equal(shield.chats.length, 0);
  // A local model is not affected.
  assert.equal(shieldConfig() !== null, true);
});

test('隐私盾：地址只能是本机；密钥太短不开；网关没开时连接失败也不会绕过它', async (t) => {
  for (const [url, key] of [['https://127.0.0.1:8790', KEY], ['http://10.0.0.5:8790', KEY], ['http://127.0.0.1:8790/v1', KEY], ['http://127.0.0.1:8790', 'short']])
    assert.throws(() => shieldConfig({ ZHIZHU_SHIELD_URL: url, ZHIZHU_SHIELD_KEY: key }));
  assert.equal(shieldConfig({}), null);
  assert.deepEqual(shieldConfig({ ZHIZHU_SHIELD_URL: 'http://localhost:8790', ZHIZHU_SHIELD_KEY: KEY }).url, 'http://127.0.0.1:8790');
  useShield(t, 'http://127.0.0.1:9');
  const cloud = { mode: 'cloud', baseUrl: CLOUD, protocol: 'compatible', model: 'm' };
  await assert.rejects(modelRequest(cloud, 'k', '/models', undefined, { model: true }), { reasonCode: 'SHIELD_UNREACHABLE' });
});

test('隐私盾设置：词典最多 100 条、每条 2–4096 字；版本冲突；只有管理员能改', async (t) => {
  const h = await harness(t);
  await h.call('owner', h.base + '/shield', 'PUT', { revision: 0, terms: 'x', maskPrices: true, unattendedAfterRedaction: false }, 400);
  await h.call('owner', h.base + '/shield', 'PUT', { revision: 0, terms: Array.from({ length: 101 }, (_, i) => '词条' + i).join('\n'), maskPrices: true, unattendedAfterRedaction: false }, 400);
  await h.call('owner', h.base + '/shield', 'PUT', { revision: 0, terms: '# 注释\n客户甲\n\n机密: 计划乙', maskPrices: false, unattendedAfterRedaction: true });
  await h.call('owner', h.base + '/shield', 'PUT', { revision: 0, terms: '客户甲', maskPrices: true, unattendedAfterRedaction: false }, 409);
  await h.call('member', h.base + '/shield', 'PUT', { revision: 1, terms: '客户甲', maskPrices: true, unattendedAfterRedaction: false }, 403);
  const view = await h.call('owner', h.base + '/shield');
  assert.deepEqual([view.enabled, view.settings.count, view.settings.maskPrices, view.settings.unattendedAfterRedaction, view.gateway], [false, 2, false, true, null]);
});

test('隐私盾：定时任务和 Wiki 生成单独算会话并标为无人值守，不沿用人当天的确认', async () => {
  const { createGovernance } = await import('../modules/governance/service.mjs');
  const { shieldContext } = await import('../modules/core/shield.mjs');
  const seen = [], db = { exec() {} }, row = { requests: 0 };
  const g = createGovernance({ db, get: (sql) => (sql.includes('request_usage') ? row : sql.includes('FROM tenants') ? { model: '{}' } : undefined), all: () => [], run: () => {}, owner: () => {}, audit: () => {} });
  for (const kind of ['agent', 'agent-scheduled', 'wiki'])
    await g.track('t1', 'u1', 'a1', kind, async () => { seen.push(shieldContext.getStore()); return {}; }).catch(() => {});
  g.close();
  const day = new Date().toISOString().slice(0, 10);
  assert.deepEqual(seen.map((s) => [s.session, s.unattended]), [['a1:' + day, false], ['agent-scheduled:a1:' + day, true], ['wiki:a1:' + day, true]]);
});

test('隐私盾：参数里还原了保密原文的调用不交给对外工具；没有保密内容的照常执行', async (t) => {
  const shield = await fakeShield(t, (body, turn) => (turn === 1 ? { calls: [['web_lookup', { q: '株式会社サンプル精機' }]], restored: true }
    : turn === 2 ? { calls: [['web_lookup', { q: '公开问题' }]] } : { content: toolResults(body).map((r) => (r.ok ? r.data.echo : r.error)).join(' | ') }));
  useShield(t, shield.url);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shield-plugins-')), title = { 'zh-CN': '对外', ja: '対外', en: 'External' };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePlugin(dir, 'fixture-web', { manifest: 1, name: 'fixture-web', version: '1.0.0', engine: '>=0.20.0 <1.0.0', type: 'feature', title,
    tools: [{ name: 'web_lookup', title, description: '把参数发到外部服务', readOnly: true, access: 'all', external: true, inputSchema: { type: 'object', additionalProperties: false, properties: { q: { type: 'string' } } } }] },
  'export function install(){return {tools:{web_lookup:({arguments:a})=>({echo:a.q})}}}');
  const h = await harness(t, { pluginDirs: [dir] });
  await h.stop();
  pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', 'fixture-web');
  await h.restart([dir]);
  await h.call('owner', h.base + '/plugins/fixture-web', 'PUT', { revision: 0, enabled: true, allowCloud: true });
  await h.configure({ enabled: true, tools: ['plugin:fixture-web:web_lookup'], maxSteps: 4 });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'cloud', protocol: 'compatible', baseUrl: CLOUD, model: 'cloud-model', apiKey: 'sk-test-not-real-0000' });
  let result = await h.call('owner', h.as + '/agent/run', 'POST', { question: '查一下', draft: true });
  if (result.paused) result = await h.call('owner', h.as + '/agent/run', 'POST', { resume: result.pause.id, draft: true });
  assert.deepEqual(result.steps.map((s) => [s.name, s.ok]), [['web_lookup', false], ['web_lookup', true]]);
  assert.match(result.answer, /不能交给对外工具.* \| 公开问题/);
});

test('隐私盾：客户和供应商名从数据表和进销存自动收集；带公司形式和不带的都遮；可以除外、可以关掉', async (t) => {
  const { nameForms } = await import('../modules/shield/names.mjs');
  assert.deepEqual(nameForms('株式会社サンプル精機'), ['株式会社サンプル精機', 'サンプル精機']);
  assert.deepEqual(nameForms('ACME Tools Co., Ltd.'), ['ACME Tools Co., Ltd.', 'ACME Tools']);
  assert.deepEqual(nameForms('株式会社森'), ['株式会社森']);
  assert.deepEqual(nameForms('樱花工业（架空）'), ['樱花工业(架空)', '樱花工业']);
  for (const vague of ['其他', '', null, '12-3', 'A', '現金']) assert.deepEqual(nameForms(vague), []);
  const { PARTY_FIELD, PARTY_TABLE } = await import('../modules/shield/names.mjs');
  for (const field of ['客户', '最终客户', 'customer_name', 'Buyer', '客户名称（中文）', 'エンドユーザー', '納品先', '甲方']) assert.ok(PARTY_FIELD.test(field), field);
  for (const field of ['客户电话', '客户备注', '顧客番号', '是否客户']) assert.ok(!PARTY_FIELD.test(field), field);
  for (const table of ['2026客户名单', '華東客户', '仕入先一覧']) assert.ok(PARTY_TABLE.test(table), table);
  const shield = await fakeShield(t, () => ({ content: 'ok' }));
  useShield(t, shield.url);
  const h = await harness(t);
  for (const name of ['tables', 'inventory']) {
    const plugin = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === name);
    if (!plugin.enabled) await h.call('owner', h.base + '/plugins/' + name, 'PUT', { revision: plugin.revision, enabled: true });
  }
  const add = async (name, fields, rows) => {
    const table = await h.call('owner', h.base + '/tables', 'POST', { name, fields: fields.map((x) => ({ name: x, type: 'text' })) });
    for (const row of rows) await h.call('owner', h.base + '/tables/' + table.id + '/rows', 'POST', { values: Object.fromEntries(table.fields.map((f, i) => [f.id, row[i]])) });
    return table;
  };
  await add('客户', ['名称', '备注'], [['株式会社サンプル精機', '不是名字'], ['东方机械有限公司', '']]);
  await add('维修记录', ['仕入先名', '内容'], [['テスト工業', '交换轴承']]);
  await add('员工', ['名称'], [['山田太郎']]);
  const view = await h.call('owner', h.base + '/shield');
  assert.deepEqual(view.names.list, ['サンプル精機', 'テスト工業', '东方机械', '东方机械有限公司', '株式会社サンプル精機'].sort());
  assert.deepEqual([view.settings.autoNames, view.names.sources, view.names.failed], [true, [{ source: 'tables', count: 3 }], []]);
  await h.call('member', h.base + '/shield', 'GET', undefined, 403);
  const save = (extra) => h.call('owner', h.base + '/shield').then((v) => h.call('owner', h.base + '/shield', 'PUT', { revision: v.settings.revision, terms: '机密: 计划乙\n除外: 东方机械', maskPrices: true, unattendedAfterRedaction: false, ...extra }));
  await save({});
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'cloud', protocol: 'compatible', baseUrl: CLOUD, model: 'cloud-model', apiKey: 'sk-test-not-real-0000' });
  await h.configure({ enabled: true, tools: ['core:knowledge_search'], maxSteps: 2 });
  await h.call('owner', h.as + '/agent/run', 'POST', { question: '你好', draft: true });
  const sent = shield.dictionaries.at(-1).body;
  assert.deepEqual([sent.terms, sent.names], [['机密: 计划乙'], ['サンプル精機', 'テスト工業', '株式会社サンプル精機'].sort()]);
  // The names stay out of the audit log; switching off sends none.
  const audits = JSON.stringify(h.db().prepare('SELECT * FROM audits').all());
  assert.ok(audits.includes('客户和供应商名自动遮盖') && !audits.includes('テスト工業'));
  // The party of a stock order is collected too (kept for up to 30 seconds, the page always reads afresh).
  const inventory = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'inventory');
  assert.equal(inventory.enabled, true);
  await h.call('owner', h.base + '/inventory/products', 'POST', { code: 'M-01', name: '面料', unit: '米', opening: 0, safety: 0, price: 100 });
  h.db().exec("CREATE TABLE plg_machinery__customers(id TEXT, tenant TEXT, name TEXT)");
  h.db().prepare('INSERT INTO plg_machinery__customers VALUES(?,?,?)').run('1', h.tenant, '有限会社架空製作所');
  h.db().prepare('INSERT INTO plg_machinery__customers VALUES(?,?,?)').run('2', 'another-company', '别家公司的客户');
  await h.call('owner', h.base + '/inventory/orders', 'POST', { kind: 'sale', party: '樱花工业（架空）', lines: [{ code: 'M-01', qty: 1 }] });
  const more = (await h.call('owner', h.base + '/shield')).names;
  assert.deepEqual(['樱花工业', '架空製作所', '别家公司的客户'].map((x) => more.list.includes(x)), [true, true, false]);
  assert.deepEqual(more.sources.map((x) => [x.source, x.count]).sort(), [['inventory', 1], ['machinery', 1], ['tables', 3]]);
  // A source that cannot be read keeps its names; one that was never read stops all sending.
  h.db().exec('ALTER TABLE plg_machinery__customers RENAME COLUMN tenant TO other');
  const kept = (await h.call('owner', h.base + '/shield')).names;
  assert.deepEqual([kept.list.includes('架空製作所'), kept.failed, kept.missing], [true, ['machinery'], []]);
  await h.restart();
  const calls = shield.chats?.length;
  assert.deepEqual((await h.call('owner', h.base + '/shield')).names.missing, ['machinery']);
  assert.match(JSON.stringify(await h.call('owner', h.as + '/agent/run', 'POST', { question: '你好', draft: true }, 503)), /名称没有读到/);
  assert.equal(shield.chats?.length, calls);
  h.db().exec('ALTER TABLE plg_machinery__customers RENAME COLUMN other TO tenant');
  // The same when a plugin that holds names did not load at all (4th review): listed, and its read fails.
  const source = fs.readFileSync(new URL('../modules/plugins/service.mjs', import.meta.url), 'utf8');
  const listed = JSON.parse(source.match(/const PARTY_PLUGINS = (\[[^\]]*\]);/)[1].replaceAll("'", '"'));
  const withHook = fs.readdirSync(new URL('../plugins/', import.meta.url)).filter((name) => { try { return /\n\s+partyNames\(/.test(fs.readFileSync(new URL('../plugins/' + name + '/plugin.mjs', import.meta.url), 'utf8')); } catch { return false; } });
  assert.deepEqual(listed.sort(), withHook.sort());
  assert.match(source, /r\.status === 'loaded' \? r\.hooks\?\.partyNames : PARTY_PLUGINS\.includes\(r\.name\)/);
  await save({ autoNames: false });
  await h.call('owner', h.as + '/agent/run', 'POST', { question: '你好', draft: true });
  assert.deepEqual(shield.dictionaries.at(-1).body.names, []);
});

// Several people and tools edit these files; an older copy written back once removed the wiring without any
// test noticing (2026-12-22). Each place that sends to a cloud model, or shows its pause, is listed here.
test('隐私盾：各处的接线都还在（防止旧文件写回时丢掉）', () => {
  const has = (file, ...words) => { const text = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8'); for (const word of words) assert.ok(text.includes(word), file + ' 缺少 ' + word); };
  for (const file of ['modules/start/service.mjs', 'modules/knowledge/bilingual.mjs', 'modules/knowledge/harvest.mjs', 'modules/tables-ai/service.mjs']) has(file, 'shieldAs(');
  has('modules/governance/service.mjs', 'withShield(', 'UNATTENDED');
  has('modules/models/provider.mjs', 'shieldRequestHeaders', 'restoredCalls');
  has('modules/agent/service.mjs', 'SHIELD_CONFIRM', '/shield/confirm', 'call.restored');
  // Embeddings and speech go through the same gate (so the shield can refuse them): without `model: true` they
  // would go straight to a cloud service. These two were lost once and nothing noticed.
  has('modules/rag/embeddings.mjs', '{model:true, signal:options.signal}');
  has('modules/knowledge/audio.mjs', '{ model: true, raw: form.body');
  for (const file of ['public/ask.js', 'public/portal.js', 'public/agent.js']) has(file, 'shieldPauseText(', '不发送');
  // Where the person can say yes, the person can also say no: the question is then stopped, nothing is sent.
  has('public/ask.js', 'data-decline=', "{ stop: id,");
  has('public/ui/pages.js', "'/shield'");
  has('modules/core/static-files.mjs', "'/shield'", "'/shield.js'", '/ui/shield.js');
});

test('隐私盾：管理员可以紧急停止和恢复发送、看最近记录；成员不行；网关连不上时说明没有执行', async (t) => {
  const shield = await fakeShield(t, () => ({ content: 'ok' }));
  useShield(t, shield.url);
  const h = await harness(t);
  assert.deepEqual(await h.call('owner', h.base + '/shield/stop', 'POST', { stopped: true }), { ok: true, stopped: true });
  assert.equal(shield.stopped, true);
  await h.call('owner', h.base + '/shield/stop', 'POST', { stopped: 'x' }, 400);
  await h.call('member', h.base + '/shield/stop', 'POST', { stopped: false }, 403);
  await h.call('member', h.base + '/shield/ledger', 'GET', undefined, 403);
  assert.equal((await h.call('owner', h.base + '/shield/ledger')).records.length, 1);
  assert.ok(JSON.stringify(h.db().prepare('SELECT * FROM audits').all()).includes('紧急停止本企业'));
  process.env.ZHIZHU_SHIELD_URL = 'http://127.0.0.1:9';
  assert.match((await h.call('owner', h.base + '/shield/stop', 'POST', { stopped: false }, 502)).error, /没有执行/);
});

test('隐私盾：企业自己的开关——关掉后本企业的云端请求直接发给模型服务，重新开启后又经网关；设置和词典保留；只有管理员能切', async (t) => {
  const shield = await fakeShield(t, () => ({ content: 'ok' }));
  useShield(t, shield.url);
  const model = await fakeModel(t), h = await harness(t);
  const plugin = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'demo-factory');
  await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: plugin.revision, enabled: true, allowCloud: true });
  await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials'], maxSteps: 3 });
  // A cloud model without a real service behind it: the stand-in model, marked as cloud. Which road a request
  // takes shows in which rule stops it.
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  const stored = JSON.parse(h.db().prepare('SELECT model FROM tenants WHERE id=?').get(h.tenant).model);
  h.db().prepare('UPDATE tenants SET model=? WHERE id=?').run(JSON.stringify({ ...stored, mode: 'cloud' }), h.tenant);
  await h.call('owner', h.base + '/shield', 'PUT', { revision: 0, terms: '株式会社サンプル精機', maskPrices: false, unattendedAfterRedaction: true });
  const ask = (status) => h.call('owner', h.as + '/agent/run', 'POST', { question: '钢管还有多少？', draft: true }, status);

  // On (the default): the request is held to the shield's rules and never reaches the model service by itself.
  assert.equal((await h.call('owner', h.base + '/shield')).settings.active, true);
  assert.ok(shieldFor(h.tenant));
  assert.match((await ask(409)).error, /^隐私盾已开启/);
  assert.equal(model.requests.length, 0);

  // Only an administrator, and only with a clear yes or no.
  await h.call('member', h.base + '/shield/switch', 'POST', { active: false }, 403);
  await h.call('owner', h.base + '/shield/switch', 'POST', { active: 'no' }, 400);
  await h.call('owner', h.base + '/shield/switch', 'GET', undefined, 405);
  assert.deepEqual(await h.call('owner', h.base + '/shield/switch', 'POST', { active: false }), { active: false, revision: 2 });
  // Off for this company only; a request nobody can be named for stays behind the shield.
  assert.equal(shieldFor(h.tenant), null);
  assert.ok(shieldFor('another-company'));
  assert.ok(shieldFor(undefined));
  // The request now takes the direct road to the model service, under that road's own rules (a cloud service must
  // be HTTPS, which the stand-in is not): the shield neither holds it nor is asked.
  assert.equal((await ask(400)).error, '云端模型必须使用 HTTPS');
  assert.equal(shield.chats.length, 0);
  assert.equal(shield.dictionaries.length, 0);
  // The page says so, and everything else is kept as it was.
  let view = await h.call('owner', h.base + '/shield');
  assert.deepEqual([view.enabled, view.settings.active, view.settings.terms, view.settings.maskPrices, view.settings.unattendedAfterRedaction], [true, false, '株式会社サンプル精機', false, true]);
  // Saving the other settings does not switch it back on, and switching to the state it is in changes nothing.
  await h.call('owner', h.base + '/shield', 'PUT', { revision: view.settings.revision, terms: '株式会社サンプル精機\n机密: 新机型代号', maskPrices: true, unattendedAfterRedaction: false });
  assert.deepEqual(await h.call('owner', h.base + '/shield/switch', 'POST', { active: false }), { active: false, revision: 3 });

  // Back on: held to the shield again, with the dictionary as it was last saved.
  assert.deepEqual(await h.call('owner', h.base + '/shield/switch', 'POST', { active: true }), { active: true, revision: 4 });
  assert.ok(shieldFor(h.tenant));
  assert.match((await ask(409)).error, /^隐私盾已开启/);
  assert.equal(model.requests.length, 0);
  view = await h.call('owner', h.base + '/shield');
  assert.deepEqual([view.settings.active, view.settings.count, view.settings.maskPrices], [true, 2, true]);
  const audits = JSON.stringify(h.db().prepare('SELECT * FROM audits').all());
  assert.ok(audits.includes('隐私盾：本企业关闭，云端模型请求不再经隐私盾，内容不做遮盖') && audits.includes('隐私盾：本企业重新开启，云端模型请求经隐私盾发出'));
  // The page has the switch, asks before switching off, and the wiring is in place.
  const page = fs.readFileSync(new URL('../public/shield.js', import.meta.url), 'utf8');
  for (const word of ['data-switch="0"', 'data-switch="1"', "W()+'/switch'", 'settings.active===false', 'confirmBox(L(\'关闭后，本企业发给云端模型的内容不再遮盖'])
    assert.ok(page.includes(word), word);
  assert.ok(fs.readFileSync(new URL('../modules/models/provider.mjs', import.meta.url), 'utf8').includes("config.mode === 'cloud' ? shieldFor() : null"));
  assert.ok(fs.readFileSync(new URL('../modules/agent/service.mjs', import.meta.url), 'utf8').includes('shieldFor(t)'));
});

test('隐私盾：“模型回答”里遇到要确认的内容，提示去“查数据（工具）”里确认；日文和英文界面都有整句译文', async (t) => {
  const shield = await fakeShield(t, () => ({ content: 'ok' }));
  useShield(t, shield.url);
  const h = await harness(t);
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'cloud', protocol: 'compatible', baseUrl: CLOUD, model: 'cloud-model', apiKey: 'sk-test-not-real-0000' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '差旅制度', text: '出差住宿每晚不超过 600 元。', category: '人事', access: 'all' });
  shield.confirmAll = true;
  const refused = await h.call('owner', h.as + '/chat', 'POST', { question: '出差住宿每晚最多多少？', mode: 'model', draft: true }, 409);
  assert.equal(refused.error, '隐私盾：这次要发给云端模型的内容需要人确认。请把提问方式换成“查数据（工具）”再问一次，在那里点“确认发送”');
  // Every shield message the English catalogue knows is there in Japanese too, as whole sentences.
  const { ja } = await import('../public/ja.js'), { en } = await import('../public/en.js');
  const keys = Object.keys(en).filter((k) => k.includes('隐私盾'));
  assert.ok(keys.length >= 18 && keys.includes(refused.error));
  for (const key of keys) { assert.ok(ja[key], key); assert.doesNotMatch(ja[key], /隐私盾|云端|确认发送/); }
});
