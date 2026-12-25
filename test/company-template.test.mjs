// Company templates brought by a plugin (docs/COMPANY-TEMPLATES.md): listed while the plugin is loaded, applied by the
// company administrator through the ordinary interfaces. A fixture pack in a temporary folder; nothing real is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { harness } from './helpers/agent.mjs';
import { normalizeTemplate } from '../modules/industry/template.mjs';

const T = (zh, ja = zh, en = zh) => ({ 'zh-CN': zh, ja, en });
const manifest = (extra = {}) => ({
  manifest: 1, name: 'fixture-co', version: '1.0.0', engine: '>=0.19.0 <1.0.0', type: 'feature', title: T('示例行业扩展', 'サンプル業種拡張', 'Sample add-on'), description: T('测试用'),
  resources: ['fixtureco'], assets: ['index.html'], pages: [{ asset: 'index.html', audience: 'member', title: T('示例页') }],
  tools: [{ name: 'fixture_orders', title: T('查订单'), description: 'orders', readOnly: true, access: 'all', inputSchema: { type: 'object', additionalProperties: false, properties: {} } }],
  ...extra,
});
const TEMPLATE = {
  title: T('示例机械厂', 'サンプル機械メーカー', 'Sample machine maker'),
  description: T('一家虚构的机械厂：助手、公司资料、术语和每天的检查。', '架空の機械メーカー：アシスタント・会社資料・用語・毎日のチェック。', 'An invented machine maker.'),
  plugins: ['tables'],
  assistant: {
    name: T('机械厂助手', '機械メーカーアシスタント', 'Maker assistant'),
    mission: T('我们是一家虚构的机械厂，在东市和西市各有一个工厂。订单用工具查，公司情况查资料。', '当社は架空の機械メーカーで、東市と西市に工場があります。受注はツールで、会社のことは資料で調べます。', 'We are an invented machine maker with two plants.'),
    welcome: T('你好，可以问我订单和公司情况。', 'こんにちは。受注や会社のことを質問できます。', 'Hello.'),
    tools: ['core:knowledge_search', 'fixture_orders', 'plugin:tables:tables_query'],
  },
  docs: [
    { name: T('公司概要（示例）', '会社概要（サンプル）', 'Company profile (sample)'), category: T('公司', '会社', 'Company'), text: T('公司概要（示例，虚构）\n本社在东市中央路 1 号，西市另有一个工厂。主要产品是切割机和卷板机。保修期为交货后 24 个月。', '会社概要（サンプル・架空）\n本社は東市中央通り 1 番地、西市にも工場があります。主力製品は切断機とロール曲げ機です。保証期間は納入後 24 か月です。', 'Company profile (sample, invented). Head office: 1 Central Road, East City. Warranty: 24 months after delivery.') },
    { name: T('采购规则（示例）', '購買ルール（サンプル）', 'Purchasing rules (sample)'), text: T('采购规则（示例，虚构）\n单笔超过 50 万日元的采购要部门负责人批准。海外件的采购周期按 70 天算。', '購買ルール（サンプル・架空）\n1 件 50 万円を超える購買は部門責任者の承認が必要です。海外品の調達リードタイムは 70 日で計算します。', 'Purchasing rules (sample, invented). Purchases above 500,000 yen need approval.') },
  ],
  tests: [{ question: T('保修期多长？', '保証期間はどのくらいですか？', 'How long is the warranty?'), expected: T('24', '24', '24') }],
  agentTests: [{ question: T('现在有几张订单？', '受注は今いくつありますか？', 'How many orders are there?'), expected: T('2', '2', '2'), mustCall: ['fixture_orders'] }],
  glossary: ['切割头=切断ヘッド|ヘッド', '卷板机=ロール曲げ機|ベンダー'],
  tasks: [{ name: T('每日订单检查', '毎日の受注チェック', 'Daily order check'), time: '08:30', question: T('列出今天要处理的订单。', '今日対応が必要な受注を挙げてください。', 'List the orders to handle today.') }],
  page: 'index.html',
};
const code = (template) => `
export function install(ctx) {
  return {
    routes: { fixtureco: () => ({ ok: true }) },
    tools: { fixture_orders: () => ({ orders: 2 }) },
    template: ${JSON.stringify(template)},
  };
}`;
function writePack(packs, template = TEMPLATE, json = manifest()) {
  const dir = path.join(packs, 'fixture-co');
  fs.mkdirSync(path.join(dir, 'public'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify(json));
  fs.writeFileSync(path.join(dir, 'plugin.mjs'), code(template));
  fs.writeFileSync(path.join(dir, 'public', 'index.html'), '<!doctype html><title>co</title>');
}
async function setup(t, template) {
  const packs = fs.mkdtempSync(path.join(os.tmpdir(), 'co-packs-'));
  t.after(() => fs.rmSync(packs, { recursive: true, force: true }));
  const h = await harness(t, { grounded: false, app: { packsDir: packs } });
  writePack(packs, template);
  const P = h.base + '/plugins/packs';
  const plug = async () => {
    const found = (await h.call('owner', P + '/scan', 'POST', {})).packs[0];
    return h.call('owner', P + '/fixture-co/plug', 'POST', { digest: found.digest });
  };
  return { h, packs, P, plug };
}

test('公司模板：扩展装入后出现在行业包里；应用后助手、资料、验收题、术语都按页面的办法建好；再应用不重复', async (t) => {
  const { h, plug } = await setup(t);
  assert.equal((await h.call('owner', h.base + '/industry')).packs.length, 4);
  assert.equal((await plug()).plugged, true);
  const listed = (await h.call('owner', h.base + '/industry')).packs.find((p) => p.id === 'plugin:fixture-co');
  assert.deepEqual([listed.source, listed.plugin, listed.pluginVersion, listed.hotPlug, listed.tests, listed.agentTests, listed.glossary, listed.page], ['plugin', 'fixture-co', '1.0.0', true, 1, 1, 2, '/plugins/fixture-co/index.html']);
  assert.deepEqual([listed.plugins, listed.docs.map((d) => d.ja), listed.tasks.length], [['tables', 'fixture-co'], ['会社概要（サンプル）', '購買ルール（サンプル）'], 1]);
  assert.match(listed.mission.ja, /東市と西市/);
  // The company had a term of its own before: it stays, and the template's lines come after it.
  const before = await h.call('owner', h.base + '/assistants/' + h.aid + '/quality-tools/glossary', 'PUT', { text: '切割头=自家叫法' });
  assert.equal(before.ok, true);

  const first = await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'plugin:fixture-co', lang: 'ja' });
  assert.deepEqual(first.steps.filter((s) => s.state !== 'done'), []);
  assert.deepEqual(first.steps.map((s) => s.label.kind), ['plugin', 'plugin', 'assistant', 'doc', 'doc', 'tests', 'agentTests', 'glossary']);
  const plugins = Object.fromEntries((await h.call('owner', h.base + '/plugins')).plugins.map((p) => [p.name, p.enabled]));
  assert.deepEqual([plugins.tables, plugins['fixture-co']], [true, true]);
  // The assistant is told what the company is, in the language chosen, and may use the tools named.
  const assistant = await h.call('owner', h.base + '/assistants/' + first.assistant);
  assert.equal(assistant.config.name, '機械メーカーアシスタント');
  assert.match(assistant.config.mission, /架空の機械メーカー/);
  assert.deepEqual([assistant.config.agent.enabled, [...assistant.config.agent.tools].sort()], [true, ['core:knowledge_search', 'plugin:fixture-co:fixture_orders', 'plugin:tables:tables_query']]);
  // Documents are ordinary documents of that assistant; the questions are ordinary acceptance questions.
  const docs = h.db().prepare('SELECT name,category FROM docs WHERE tenant=? AND assistant=? AND deleted=0 ORDER BY name').all(h.tenant, first.assistant);
  assert.deepEqual(docs.map((d) => [d.name, d.category]), [['会社概要（サンプル）', '会社'], ['購買ルール（サンプル）', '公司']]);
  assert.deepEqual(h.db().prepare('SELECT question,expected FROM tests WHERE tenant=? AND assistant=?').all(h.tenant, first.assistant).map((x) => [x.question, x.expected]), [['保証期間はどのくらいですか？', '24']]);
  const agentTest = h.db().prepare('SELECT question,expected,must_call FROM agent_tests WHERE tenant=? AND assistant=?').get(h.tenant, first.assistant);
  assert.deepEqual([agentTest.question, agentTest.expected, JSON.parse(agentTest.must_call)], ['受注は今いくつありますか？', '2', ['plugin:fixture-co:fixture_orders']]);
  assert.deepEqual(h.db().prepare('SELECT text FROM company_glossary WHERE tenant=?').get(h.tenant).text.split('\n'), ['切割头=自家叫法', '卷板机=ロール曲げ機|ベンダー']);
  // The documents can be found by the assistant's search right away (draft), with their source.
  const found = await h.call('owner', h.base + '/assistants/' + first.assistant + '/docs');
  assert.equal((found.docs || found).length, 2);

  // Applied again: nothing is made twice.
  const again = await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'plugin:fixture-co', lang: 'ja' });
  assert.deepEqual(again.steps.map((s) => s.state), Array(8).fill('skipped'));
  assert.equal(again.assistant, first.assistant);
  assert.equal(h.db().prepare('SELECT COUNT(*) AS n FROM docs WHERE tenant=? AND assistant=? AND deleted=0').get(h.tenant, first.assistant).n, 2);
  const applied = (await h.call('owner', h.base + '/industry')).applied.find((a) => a.pack === 'plugin:fixture-co');
  assert.deepEqual([applied.lang, applied.assistant, applied.assistantName, applied.published], ['ja', first.assistant, '機械メーカーアシスタント', false]);
  assert.ok(h.db().prepare("SELECT action FROM audits WHERE tenant=? AND action LIKE '应用行业包：示例机械厂%'").get(h.tenant));
});

test('公司模板：扩展卸下后模板不再列出，也不能应用；建好的助手、资料和术语留下；装回来后再应用仍不重复', async (t) => {
  const { h, P, plug } = await setup(t);
  await plug();
  const first = await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'plugin:fixture-co', lang: 'zh-CN' });
  await h.call('owner', P + '/fixture-co/unplug', 'POST', { confirm: 'fixture-co', purge: true });
  const view = await h.call('owner', h.base + '/industry');
  assert.equal(view.packs.some((p) => p.id === 'plugin:fixture-co'), false);
  // What was applied is still on record, and the status page does not stumble over a template that is gone.
  assert.equal(view.applied.find((a) => a.pack === 'plugin:fixture-co').assistant, first.assistant);
  assert.equal((await h.call('owner', h.base + '/start')).industry.packs.length, 4);
  await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'plugin:fixture-co', lang: 'zh-CN' }, 404);
  // The company's content stays: the assistant, its documents, the glossary.
  assert.equal((await h.call('owner', h.base + '/assistants/' + first.assistant)).config.name, '机械厂助手');
  assert.equal(h.db().prepare('SELECT COUNT(*) AS n FROM docs WHERE tenant=? AND assistant=? AND deleted=0').get(h.tenant, first.assistant).n, 2);
  assert.match(h.db().prepare('SELECT text FROM company_glossary WHERE tenant=?').get(h.tenant).text, /卷板机/);
  // Its tools are simply not there any more for the assistant.
  await h.call('owner', h.base + '/fixtureco', 'GET', undefined, 404);
  await h.call('owner', h.base + '/plugins/fixture-co/tools/fixture_orders', 'POST', { arguments: {} }, 404);

  await plug();
  const again = await h.call('owner', h.base + '/industry/apply', 'POST', { pack: 'plugin:fixture-co', lang: 'zh-CN' });
  assert.equal(again.assistant, first.assistant);
  assert.deepEqual(again.steps.filter((s) => s.label.kind !== 'plugin').map((s) => s.state), Array(6).fill('skipped'));
});

test('公司模板的权限和检查：成员不能应用；别的企业应用到的是自己的企业；模板写错的扩展装不进来', async (t) => {
  const { h, packs, P, plug } = await setup(t);
  await plug();
  await h.call('member', h.base + '/industry/apply', 'POST', { pack: 'plugin:fixture-co', lang: 'zh-CN' }, 403);
  // Another company on the same server sees the template and sets itself up from it; the first company is untouched.
  await h.call('other', '/register', 'POST', { email: 'other@agent.test', password: 'test-password-123', name: 'other', company: 'second company' });
  const second = '/workspaces/' + (await h.call('other', '/me')).workspaces[0].id;
  const theirs = await h.call('other', second + '/industry/apply', 'POST', { pack: 'plugin:fixture-co', lang: 'en' });
  assert.equal((await h.call('other', second + '/assistants/' + theirs.assistant)).config.name, 'Maker assistant');
  assert.equal(h.db().prepare('SELECT COUNT(*) AS n FROM industry_applied WHERE tenant=?').get(h.tenant).n, 0);
  await h.call('owner', h.base + '/assistants/' + theirs.assistant, 'GET', undefined, 404);

  // A template that names a tool the plugin does not declare, another third-party plugin, or a page it does not have.
  const reject = (template, pattern) => assert.throws(() => normalizeTemplate(template, { plugin: 'fixture-co', own: ['fixture_orders'], bundled: ['tables', 'inventory'] }), pattern);
  reject({ ...TEMPLATE, assistant: { ...TEMPLATE.assistant, tools: ['fixture_delete_everything'] } }, /没有在 plugin\.json 里声明/);
  reject({ ...TEMPLATE, plugins: ['someone-elses-plugin'] }, /只能列出随产品自带的插件/);
  reject({ ...TEMPLATE, assistant: { ...TEMPLATE.assistant, tools: ['plugin:inventory:inventory_stock'] } }, /plugins 里列出的插件/);
  reject({ ...TEMPLATE, glossary: ['没有等号的一行'] }, /词=别名/);
  reject({ ...TEMPLATE, glossary: ['采购周期=周期'] }, /词本身的一部分/);
  reject({ ...TEMPLATE, docs: [...TEMPLATE.docs, TEMPLATE.docs[0]] }, /重复/);
  reject({ ...TEMPLATE, tasks: [{ ...TEMPLATE.tasks[0], time: '25:00' }] }, /HH:MM/);
  reject({ ...TEMPLATE, code: 'x' }, /未知字段/);
  reject({ ...TEMPLATE, assistant: { ...TEMPLATE.assistant, mission: T('短') } }, /缺失或过长/);
  // Written into a pack: it does not load, says why, and the other templates are still there.
  await h.call('owner', P + '/fixture-co/unplug', 'POST', { confirm: 'fixture-co' });
  writePack(packs, { ...TEMPLATE, page: 'missing.html' });
  const answer = await plug();
  assert.deepEqual([answer.plugged, /公司模板无效/.test(answer.problem)], [false, true]);
  assert.equal((await h.call('owner', h.base + '/industry')).packs.length, 4);
});
