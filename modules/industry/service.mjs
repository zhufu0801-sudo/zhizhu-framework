// Applying an industry pack: the company administrator chooses what kind of company this is,
// and the plugins, data tables, an assistant, bookkeeping categories and the daily brief are set
// up the same way a person would set them up by hand, through the same checks. Applying twice
// does not duplicate anything: what already exists is left as it is and reported as skipped.
// Scheduled tasks need a published assistant; the pack only suggests them (the page creates them).
// A plugin may bring a pack of its own (a company template, docs/COMPANY-TEMPLATES.md): it is listed while the plugin
// is loaded, and may also carry documents, acceptance questions and glossary terms for the assistant it creates.
import { now, fail } from '../core/values.mjs';
import { PACKS, packById } from './packs.mjs';
// The currency a company working in this language most likely keeps its books in (English: no guess).
const CURRENCY = { 'zh-CN': 'CNY', ja: 'JPY' };
const CLOUD_NOTE = '使用云端模型时，助手暂时用不了这些插件的工具：',
  CLOUD_HINT = '。如需使用，请到“插件”页勾选“允许把本插件的数据发送给云端模型”。';

const LANGS = ['zh-CN', 'ja', 'en'];

export function installIndustrySchema(db) {
  db.exec('CREATE TABLE IF NOT EXISTS industry_applied(tenant TEXT NOT NULL,pack TEXT NOT NULL,lang TEXT NOT NULL,assistant TEXT NOT NULL DEFAULT \'\',applied TEXT NOT NULL,applied_by TEXT NOT NULL,PRIMARY KEY(tenant,pack))');
}

export function createIndustry(context, { workspaces }) {
  const { db, get, all, run, audit, owner } = context;
  installIndustrySchema(db);

  // A core interface called the way the router calls it.
  async function core(t, u, resource, method, path = [], body = {}) {
    const m = context.member(t, u.id);
    const result = await workspaces.get(resource)({ t, m, u, method, p: ['api', 'workspaces', t, resource, ...path], body, url: new URL('http://internal/'), resource, req: null, res: null });
    if (result === undefined) fail(404, '接口不存在');
    return result;
  }

  // A plugin's template in the shape of a pack. Its id says where it comes from; the plugin itself is switched on last.
  const fromPlugin = ({ plugin, pluginTitle, version, pack, template }) => ({
    id: 'plugin:' + plugin, source: 'plugin', plugin, pluginTitle, pluginVersion: version, hotPlug: pack,
    title: template.title, description: template.description, plugins: [...template.plugins, plugin], tables: [],
    assistant: { ...template.assistant, scene: '员工助手' }, tasks: template.tasks,
    docs: template.docs, tests: template.tests, agentTests: template.agentTests, glossary: template.glossary, page: template.page,
  });
  // A template made for this kind of company comes before the general packs.
  const packs = () => [...context.plugins.templates().map(fromPlugin), ...PACKS];

  async function apply(t, u, packId, lang) {
    const pack = packById(packId) || packs().find((x) => x.id === packId) || fail(404, '没有这个行业包');
    if (!LANGS.includes(lang)) fail(400, '语言无效');
    const steps = [];
    const step = async (label, work) => {
      try {
        const outcome = await work();
        steps.push({ label, state: outcome === false ? 'skipped' : 'done', note: typeof outcome === 'string' ? outcome : '' });
      } catch (error) {
        steps.push({ label, state: 'failed', note: Number.isInteger(error?.status) ? String(error.message).slice(0, 200) : '执行出错' });
        if (!Number.isInteger(error?.status)) console.error(JSON.stringify({ event: 'industry_step_failed', pack: pack.id, error: String(error?.message || error).slice(0, 300) }));
      }
    };
    const text = (value) => value[lang] || value['zh-CN'];

    for (const name of pack.plugins) await step({ kind: 'plugin', name }, () => context.plugins.enable(t, u, name, lang));

    if (pack.categories && context.plugins.enabled(t, 'finance'))
      await step({ kind: 'categories' }, async () => {
        const current = await context.plugins.call(t, u, 'finance', 'GET');
        // Categories someone already changed stay as they are; so does a currency already chosen.
        const untouched = JSON.stringify(current.settings.categories) === JSON.stringify((await import('../../plugins/finance/plugin.mjs')).DEFAULT_CATEGORIES);
        const change = { ...(untouched ? { categories: pack.categories[lang] } : {}), ...(!current.settings.currency && CURRENCY[lang] ? { currency: CURRENCY[lang] } : {}) };
        if (!Object.keys(change).length) return false;
        await context.plugins.call(t, u, 'finance', 'PUT', ['settings'], change);
      });

    if (pack.tables?.length && context.plugins.enabled(t, 'tables'))
      for (const table of pack.tables)
        await step({ kind: 'table', name: text(table.name) }, async () => {
          try {
            await context.plugins.call(t, u, 'tables', 'POST', [], { name: text(table.name), description: text(table.description), fields: table.fields[lang] });
          } catch (error) {
            if (error?.status === 409 && /同名/.test(error.message)) return false;
            throw error;
          }
        });

    let assistantId = get('SELECT assistant FROM industry_applied WHERE tenant=? AND pack=?', t, pack.id)?.assistant || '';
    if (assistantId && !get('SELECT 1 FROM assistants WHERE id=? AND tenant=? AND deleted=0', assistantId, t)) assistantId = '';
    await step({ kind: 'assistant', name: text(pack.assistant.name) }, async () => {
      if (assistantId) return false;
      const a = pack.assistant;
      assistantId = (await core(t, u, 'assistants', 'POST', [], { name: text(a.name), scene: a.scene, mission: text(a.mission), welcome: text(a.welcome), answerLanguage: 'auto' })).id;
      // Tool use with the tools of the plugins that are on now; the others are left out.
      const available = new Set(['core:knowledge_search', ...context.plugins.agentToolIds(t)]);
      const tools = a.tools.filter((tool) => available.has(tool));
      const revision = (await core(t, u, 'assistants', 'GET', [assistantId])).revision;
      await core(t, u, 'assistants', 'PUT', [assistantId], { revision, agent: { enabled: true, tools, maxSteps: 8 } });
      // Seen in a walkthrough: on a cloud model the stock tools were silently unavailable and the
      // assistant said it had none. Whether data may leave stays the owner's decision; this only says so.
      let mode = '';
      try { mode = JSON.parse(get('SELECT model FROM tenants WHERE id=?', t)?.model || '{}').mode || ''; } catch {}
      const blocked = mode === 'cloud' ? context.plugins.cloudBlocked(t, [...new Set(tools.filter((x) => x.startsWith('plugin:')).map((x) => x.split(':')[1]))]) : [];
      if (blocked.length) return CLOUD_NOTE + blocked.map(text).join(lang === 'en' ? ', ' : '、') + CLOUD_HINT;
    });

    // What a plugin's template adds for the assistant. Each goes in the way the pages would put it, and only what is
    // not there yet: a document of the same name, a question with the same wording, a term already listed are left alone.
    if (assistantId && pack.docs?.length)
      for (const doc of pack.docs)
        await step({ kind: 'doc', name: text(doc.name) }, async () => {
          if (get('SELECT 1 FROM docs WHERE tenant=? AND assistant=? AND name=? AND deleted=0', t, assistantId, text(doc.name))) return false;
          await core(t, u, 'assistants', 'POST', [assistantId, 'docs'], { name: text(doc.name), category: text(doc.category), access: 'all', text: text(doc.text) });
        });
    if (assistantId && pack.tests?.length)
      await step({ kind: 'tests', count: pack.tests.length }, async () => {
        const have = new Set(all('SELECT question FROM tests WHERE tenant=? AND assistant=?', t, assistantId).map((row) => row.question));
        let added = 0;
        for (const test of pack.tests) {
          if (have.has(text(test.question))) continue;
          await core(t, u, 'assistants', 'POST', [assistantId, 'tests'], { question: text(test.question), expected: text(test.expected) });
          added++;
        }
        return added ? undefined : false;
      });
    if (assistantId && pack.agentTests?.length)
      await step({ kind: 'agentTests', count: pack.agentTests.length }, async () => {
        const have = new Set(all('SELECT question FROM agent_tests WHERE tenant=? AND assistant=?', t, assistantId).map((row) => row.question));
        let added = 0;
        for (const test of pack.agentTests) {
          if (have.has(text(test.question))) continue;
          await core(t, u, 'assistants', 'POST', [assistantId, 'agent', 'tests'], { question: text(test.question), expected: test.expected ? text(test.expected) : '', mustCall: [...test.mustCall] });
          added++;
        }
        return added ? undefined : false;
      });
    if (assistantId && pack.glossary?.length)
      await step({ kind: 'glossary', count: pack.glossary.length }, async () => {
        // The company's shared list: the template's lines are added after what the company already wrote.
        const current = (get('SELECT text FROM company_glossary WHERE tenant=?', t)?.text || '').split('\n').map((x) => x.trim()).filter(Boolean),
          known = new Set(current.map((line) => line.split('=')[0].trim())),
          fresh = pack.glossary.filter((line) => !known.has(line.split('=')[0].trim()));
        if (!fresh.length) return false;
        await core(t, u, 'assistants', 'PUT', [assistantId, 'quality-tools', 'glossary'], { text: [...current, ...fresh].join('\n') });
      });

    if (context.plugins.enabled(t, 'dashboard'))
      await step({ kind: 'brief' }, async () => {
        const view = await context.plugins.call(t, u, 'dashboard', 'GET');
        if (view.brief?.enabled) return false;
        await context.plugins.call(t, u, 'dashboard', 'PUT', ['brief'], { enabled: true, time: '08:30', timeZone: view.brief?.timeZone || 'Asia/Shanghai', owners: true, groups: [] });
      });

    run('INSERT INTO industry_applied(tenant,pack,lang,assistant,applied,applied_by) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,pack) DO UPDATE SET lang=excluded.lang,assistant=excluded.assistant,applied=excluded.applied,applied_by=excluded.applied_by',
      t, pack.id, lang, assistantId, now(), u.id);
    audit(t, u.id, '应用行业包：' + pack.title['zh-CN'] + '（' + steps.filter((s) => s.state === 'done').length + ' 项完成，' + steps.filter((s) => s.state === 'failed').length + ' 项失败）');
    return { pack: pack.id, assistant: assistantId, steps };
  }

  async function routes({ t, m, u, p, method, body }) {
    owner(m);
    const target = p[4];
    if (!target && method === 'GET')
      return {
        packs: packs().map(({ id, title, description, plugins, tables, assistant, tasks, source, plugin, pluginTitle, pluginVersion, hotPlug, docs, tests, agentTests, glossary, page }) => ({
          id, title, description, plugins, tables: tables.map((x) => x.name), assistant: assistant.name, tasks,
          // A plugin's template: where it comes from and what it carries besides.
          ...(source === 'plugin' ? { source, plugin, pluginTitle, pluginVersion, hotPlug, mission: assistant.mission, docs: docs.map((x) => x.name), tests: tests.length, agentTests: agentTests.length, glossary: glossary.length, page: page ? '/plugins/' + plugin + '/' + page : '' } : {}),
        })),
        applied: all('SELECT pack,lang,assistant,applied FROM industry_applied WHERE tenant=? ORDER BY applied', t).map((row) => ({
          ...row,
          assistantName: get('SELECT name FROM assistants WHERE id=? AND tenant=? AND deleted=0', row.assistant, t)?.name || '',
          published: !!get('SELECT release FROM assistants WHERE id=? AND tenant=? AND deleted=0', row.assistant, t)?.release,
        })),
      };
    if (target === 'apply' && method === 'POST') {
      context.rate('industry-apply:' + u.id, 5);
      return apply(t, u, String(body.pack || ''), String(body.lang || 'zh-CN'));
    }
    return undefined;
  }
  return { routes, apply };
}
