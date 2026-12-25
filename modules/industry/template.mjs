// A company template that a plugin brings with it: what a company of its kind is given in one step — an assistant
// told what the company is and does, the documents it answers from, the terms of the trade, the questions it has to
// get right, and the daily checks worth scheduling. It is data, not code: the core reads it, checks it here, and
// applies it through the same interfaces a person would use on the pages (modules/industry/service.mjs).
const LANGS = ['zh-CN', 'ja', 'en'];
const LIMITS = { plugins: 6, tools: 30, docs: 8, docText: 20000, tests: 20, agentTests: 20, glossary: 60, tasks: 6 };
const bad = (message) => { throw Error(message); };
const only = (value, keys, where) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad(where + ' 须为对象');
  for (const key of Object.keys(value)) if (!keys.includes(key)) bad(where + ' 含有未知字段：' + key);
};
// A text in the three interface languages; Chinese is required, the others fall back to it.
function localized(value, max, where, min = 1) {
  if (typeof value === 'string') value = { 'zh-CN': value };
  only(value, LANGS, where);
  const out = {};
  for (const lang of LANGS) {
    const text = value[lang] ?? value['zh-CN'];
    if (typeof text !== 'string' || text.trim().length < min || text.length > max) bad(where + ' 的文字缺失或过长（最多 ' + max + ' 字）');
    out[lang] = text.trim();
  }
  return Object.freeze(out);
}
const list = (value, max, where) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) bad(where + ' 须为数组，最多 ' + max + ' 项');
  return value;
};
const unique = (values, where) => { if (new Set(values).size !== values.length) bad(where + ' 有重复'); };

// → the template as the industry service uses it. `own` are the tool names the plugin declares; `bundled` the names of
// the plugins that ship with the product (a template may switch those on and let the assistant use their tools).
export function normalizeTemplate(raw, { plugin, own, bundled }) {
  only(raw, ['title', 'description', 'plugins', 'assistant', 'docs', 'tests', 'agentTests', 'glossary', 'tasks', 'page'], '公司模板');
  const plugins = list(raw.plugins, LIMITS.plugins, 'plugins').map((name) => (typeof name === 'string' && bundled.includes(name) ? name : bad('plugins 只能列出随产品自带的插件：' + String(name).slice(0, 40))));
  unique(plugins, 'plugins');
  only(raw.assistant, ['name', 'mission', 'welcome', 'tools'], 'assistant');
  // A tool is named the way the plugin declares it; the core's own document search and the tools of the bundled
  // plugins listed above are written in full.
  const tools = list(raw.assistant.tools, LIMITS.tools, 'assistant.tools').map((name) => {
    if (typeof name !== 'string') bad('assistant.tools 须为字符串');
    if (own.includes(name)) return 'plugin:' + plugin + ':' + name;
    if (name === 'core:knowledge_search') return name;
    if (!name.includes(':')) bad('assistant.tools 里的工具没有在 plugin.json 里声明：' + name.slice(0, 80));
    const parts = /^plugin:([a-z][a-z0-9-]{1,39}):([a-zA-Z0-9_.-]{1,100})$/.exec(name);
    if (!parts || !plugins.includes(parts[1])) bad('assistant.tools 只能用本插件的工具、资料检索，或 plugins 里列出的插件的工具：' + name.slice(0, 80));
    return name;
  });
  unique(tools, 'assistant.tools');
  const docs = list(raw.docs, LIMITS.docs, 'docs').map((doc, i) => {
    only(doc, ['name', 'category', 'text'], 'docs[' + i + ']');
    return Object.freeze({ name: localized(doc.name, 120, 'docs[' + i + '].name'), category: localized(doc.category ?? '公司', 40, 'docs[' + i + '].category'), text: localized(doc.text, LIMITS.docText, 'docs[' + i + '].text', 20) });
  });
  for (const lang of LANGS) unique(docs.map((doc) => doc.name[lang]), 'docs 的名称');
  const tests = list(raw.tests, LIMITS.tests, 'tests').map((test, i) => {
    only(test, ['question', 'expected'], 'tests[' + i + ']');
    return Object.freeze({ question: localized(test.question, 500, 'tests[' + i + '].question'), expected: localized(test.expected, 300, 'tests[' + i + '].expected') });
  });
  const agentTests = list(raw.agentTests, LIMITS.agentTests, 'agentTests').map((test, i) => {
    only(test, ['question', 'expected', 'mustCall'], 'agentTests[' + i + ']');
    const mustCall = list(test.mustCall, 5, 'agentTests[' + i + '].mustCall').map((name) => (own.includes(name) ? 'plugin:' + plugin + ':' + name : bad('agentTests[' + i + '].mustCall 里的工具没有在 plugin.json 里声明：' + String(name).slice(0, 60))));
    if (test.expected === undefined && !mustCall.length) bad('agentTests[' + i + '] 至少需要关键词或必须调用的工具');
    return Object.freeze({ question: localized(test.question, 500, 'agentTests[' + i + '].question'), expected: test.expected === undefined ? null : localized(test.expected, 300, 'agentTests[' + i + '].expected'), mustCall: Object.freeze(mustCall) });
  });
  // One line per term, as on the glossary page: 词=別名|alias (at most five on the right, 80 characters each).
  const glossary = list(raw.glossary, LIMITS.glossary, 'glossary').map((line, i) => {
    const parts = typeof line === 'string' ? line.trim().split('=') : [];
    if (parts.length !== 2 || parts[1].split('|').length > 5 || [parts[0], ...parts[1].split('|')].some((x) => !x.trim() || x.length > 80)) bad('glossary[' + i + '] 的格式须为 词=别名|别名');
    // A question's other names are replaced by the term; another name found inside the term itself would double it.
    if (parts[1].split('|').some((alias) => parts[0].trim().toLowerCase().includes(alias.trim().toLowerCase()))) bad('glossary[' + i + '] 的别名不能是词本身的一部分');
    return line.trim();
  });
  unique(glossary.map((line) => line.split('=')[0].trim()), 'glossary 的词');
  const tasks = list(raw.tasks, LIMITS.tasks, 'tasks').map((task, i) => {
    only(task, ['name', 'time', 'days', 'question'], 'tasks[' + i + ']');
    if (typeof task.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(task.time)) bad('tasks[' + i + '].time 须为 HH:MM');
    if (task.days !== undefined && (!Array.isArray(task.days) || !task.days.length || task.days.some((d) => !Number.isInteger(d) || d < 1 || d > 7) || new Set(task.days).size !== task.days.length)) bad('tasks[' + i + '].days 须为 1–7');
    return Object.freeze({ name: localized(task.name, 80, 'tasks[' + i + '].name'), time: task.time, ...(task.days ? { days: Object.freeze([...task.days]) } : {}), question: localized(task.question, 1000, 'tasks[' + i + '].question') });
  });
  if (raw.page !== undefined && (typeof raw.page !== 'string' || !/^[\w.-]{1,80}$/.test(raw.page))) bad('page 须为本插件的页面文件名');
  return Object.freeze({
    title: localized(raw.title, 80, 'title'),
    description: localized(raw.description, 400, 'description'),
    plugins: Object.freeze(plugins),
    assistant: Object.freeze({ name: localized(raw.assistant.name, 60, 'assistant.name'), mission: localized(raw.assistant.mission, 4000, 'assistant.mission', 10), welcome: localized(raw.assistant.welcome ?? '你好，请问有什么可以帮你？', 300, 'assistant.welcome'), tools: Object.freeze(tools) }),
    docs: Object.freeze(docs), tests: Object.freeze(tests), agentTests: Object.freeze(agentTests), glossary: Object.freeze(glossary), tasks: Object.freeze(tasks),
    page: raw.page || '',
  });
}
