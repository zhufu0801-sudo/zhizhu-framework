// The shared menu, the start page and 管理 read one catalog of pages (public/ui/pages.js): no page may be missing
// from it, every one is described in three languages, and each role sees what it may open.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { title, writePlugin, harness } from './helpers/agent.mjs';
import { staticFiles as STATIC_FILES } from '../modules/core/static-files.mjs';
import { PAGES, GROUPS, PLUGIN_PAGES, pageAt, pageById, pageName, managePages, may, say, workPages } from '../public/ui/pages.js';

const at = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
// Pages without a place in the menu: the ones for people who are not signed in, the employees' own page, and the
// index file itself (it is 首页).
const OUTSIDE = ['/', '/index.html', '/guest', '/sso', '/portal', '/invite', '/activate', '/recover', '/reset', '/not-found'];

test('菜单：每个页面都在目录里，三种语言都有名称和一句说明，没有重复', () => {
  const pages = Object.entries(STATIC_FILES).filter(([address, file]) => String(file).endsWith('.html') && !address.endsWith('.html')).map(([address]) => address);
  assert.ok(pages.length > 30);
  for (const address of pages) if (!OUTSIDE.includes(address)) assert.ok(pageAt(address), '页面目录里没有 ' + address);
  const seen = new Set();
  for (const page of PAGES) {
    assert.ok(!seen.has(page.id) && !seen.has(page.href), page.id); seen.add(page.id); seen.add(page.href);
    assert.ok(page.group === 'main' || page.group === 'work' || GROUPS.some(([id]) => id === page.group), page.id);
    assert.equal(page.title.length, 3); assert.equal(page.about.length, 3);
    for (const words of [...page.title, ...page.about]) assert.ok(words.trim());
    assert.ok(!/[぀-ヿ]/.test(page.title[0] + page.about[0]), page.id + ' 的中文里有假名');
    assert.ok(!/[぀-ヿ一-鿿]/.test((page.title[2] + page.about[2]).replaceAll('知筑', '')), page.id + ' 的英文里有中日文');
    if (!page.href.startsWith('/?') && page.href !== '/') assert.ok(STATIC_FILES[page.href], page.href + ' 打不开');
  }
  assert.ok(PAGES.filter((x) => x.group === 'main').length <= 5, '主菜单加上“业务”不超过六项');
  for (const [icon, about] of Object.values(PLUGIN_PAGES)) { assert.ok(icon); assert.equal(about.length, 3); }
});

test('菜单：地址对应到页面，工作台里的页面用 ?page=，标题和菜单上的名字相同', () => {
  assert.equal(pageAt('/').id, 'home');
  assert.equal(pageAt('/', 'model').id, 'model');
  assert.equal(pageAt('/', 'detail').id, 'assistants');
  assert.equal(pageAt('/', 'nonsense').id, 'home');
  assert.equal(pageAt('/approvals.html').id, 'approvals');
  assert.equal(pageAt('/plugins/x/index.html'), null);
  assert.equal(pageName('approvals', 'ja'), '承認');
  // A page that names itself in its heading takes the name from the catalog.
  for (const id of ['approvals', 'agent', 'me', 'plugins', 'standard-answers', 'quality-tools', 'source-sync', 'setup']) assert.ok(at('public/' + id + '.js').includes("${pageName('" + id + "',lang)}"), id);
});

test('菜单：各角色只看到自己能用的；行业扩展的页面排在最前，确认页不进菜单', () => {
  assert.deepEqual([may('member', 'all'), may('member', 'editor'), may('editor', 'editor'), may('editor', 'owner'), may('owner', 'owner'), may('implementer', 'editor')], [true, false, true, false, true, false]);
  const list = [
    { plugin: 'inventory', href: '/plugins/inventory/index.html', title: { 'zh-CN': '进销存', ja: '在庫', en: 'Stock' } },
    { plugin: 'mcp', href: '/plugins/mcp/index.html', title: { 'zh-CN': 'MCP 连接' } },
    { plugin: 'bakery', href: '/plugins/bakery/index.html', title: { 'zh-CN': '烘焙' }, about: { 'zh-CN': '看今天烤什么' } },
  ];
  const work = workPages(list, 'member');
  assert.deepEqual(work.slice(0, 2).map((x) => say(x.title, 'zh-CN')), ['烘焙', '进销存']);
  assert.equal(say(work[0].about, 'ja'), '看今天烤什么');
  assert.ok(!work.some((x) => x.plugin === 'mcp' || x.href.includes('/mcp/')));
  assert.deepEqual(workPages(undefined).map((x) => x.id), ['captures', 'objects', 'me', 'notifications']);
  // The plugin pages that are settings are found under 管理 instead, and only when the plugin is on.
  assert.ok(managePages(list, 'editor').some((x) => x.href === '/plugins/mcp/index.html' && x.group === 'build'));
  assert.ok(!managePages([], 'owner').some((x) => x.href.includes('/mcp/')));
  assert.ok(!managePages(list, 'editor').some((x) => x.role === 'owner'));
  assert.equal(managePages(list, 'member').filter((x) => x.role !== 'all' && x.group !== 'build').length, 0);
});

test('首页：等你处理、能做的事按数据显示；问题不放进地址；没有事时说明没有', async () => {
  const { homeHtml } = await import('../public/features/home/views.js');
  const work = workPages([{ plugin: 'bakery', href: '/plugins/bakery/index.html', title: { 'zh-CN': '烘焙<b>' } }], 'owner');
  const day = { counts: { captures: 2 }, toDecide: [1, 2, 3, 4, 5].map((n) => ({ id: String(n), title: { 'zh-CN': '调拨' + n, ja: '移動' + n, en: 'Transfer ' + n }, requester: '佐藤<i>' })) };
  const zh = homeHtml({ lang: 'zh-CN', day, work, trouble: 1, assistants: [{ id: 'a' }], editor: true });
  for (const words of ['批准：调拨1', '批准：调拨3', '还有 2 件等你批准', '单据 2 张', '有 1 处设置要处理', '烘焙&lt;b&gt;', '佐藤&lt;i&gt;', 'data-form="askHome"']) assert.ok(zh.includes(words), words);
  assert.ok(!zh.includes('调拨4') && !zh.includes('<i>') && !zh.includes('undefined'));
  const ja = homeHtml({ lang: 'ja', day: { counts: {}, toDecide: [] }, work, assistants: [{ id: 'a' }] });
  assert.ok(ja.includes('現在、対応が必要なものはありません'));
  // Nothing to ask yet: no question box; the reader is told whom to turn to, an editor where to go.
  const none = homeHtml({ lang: 'zh-CN', work, assistants: [], editor: false }), edit = homeHtml({ lang: 'zh-CN', work, assistants: [], editor: true });
  assert.ok(!none.includes('askHome') && none.includes('请联系管理员') && edit.includes('/?page=assistants'));
  assert.ok(/sessionStorage\.setItem\('zz_ask_now', b\.question\)/.test(at('public/app.js')));
});

test('菜单：每个独立页面都带公用菜单；插件页面引用的文件都在清单里', () => {
  for (const [address, file] of Object.entries(STATIC_FILES)) {
    if (!String(file).endsWith('.html') || address.endsWith('.html') || ['/', '/ask', '/guest', '/not-found'].includes(address)) continue;
    assert.ok(at('public/' + file).includes('/ui/back-nav.js'), address + ' 没有公用菜单');
  }
  assert.ok(at('public/ask.js').includes("import { startMenu } from './ui/menu.js'"));
  // A module a plugin page imports but the manifest does not list is answered with 404 and the page stays blank.
  const roots = ['plugins', 'extras'].filter((dir) => fs.existsSync(new URL('../' + dir, import.meta.url)));
  let checked = 0;
  for (const dir of roots) for (const name of fs.readdirSync(new URL('../' + dir, import.meta.url))) {
    const base = dir + '/' + name;
    if (name.startsWith('.') || !fs.existsSync(new URL('../' + base + '/plugin.json', import.meta.url))) continue;
    const manifest = JSON.parse(at(base + '/plugin.json'));
    for (const asset of manifest.assets || []) if (/\.(js|html)$/.test(asset) && !asset.startsWith('vendor/')) {
      const text = at(base + '/public/' + asset);
      for (const [, file] of text.matchAll(new RegExp('/plugins/' + manifest.name + '/([\\w./-]+\\.(?:js|css|html))', 'g'))) { checked++; assert.ok(manifest.assets.includes(file), manifest.name + ' 的清单里没有 ' + file); }
      for (const [, file] of text.matchAll(/(?:from|import)\s*\(?\s*['"]\.\/([\w./-]+\.js)['"]/g)) { checked++; assert.ok(manifest.assets.includes(file), manifest.name + ' 的清单里没有 ' + file); }
    }
  }
  assert.ok(checked > 10);
});

test('菜单：插件可以写用途、把确认页留在菜单外，也可以按企业决定列不列；清单写错会被拒绝', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-pages-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const words = { 'zh-CN': '看今天烤什么', ja: '今日焼くもの', en: 'What is baked today' };
  const manifest = (pages) => ({ manifest: 1, name: 'bakery', version: '1.0.0', engine: '>=0.26.0 <1.0.0', type: 'feature', title: title('烘焙'), assets: ['index.html', 'later.html', 'check.html'], pages });
  writePlugin(dir, 'bakery', manifest([{ asset: 'index.html', audience: 'member', title: title('烘焙'), about: words }, { asset: 'later.html', audience: 'member', title: title('以后') }, { asset: 'check.html', audience: 'member', title: title('确认'), menu: false }]),
    "export function install(){return {showPage:({asset,local})=>{if(asset==='index.html')throw Error('x');return !(asset==='later.html'&&local);}}}");
  fs.mkdirSync(path.join(dir, 'bakery', 'public'), { recursive: true });
  for (const file of ['index.html', 'later.html', 'check.html']) fs.writeFileSync(path.join(dir, 'bakery', 'public', file), '<!doctype html><title>x</title>');
  const h = await harness(t, { pluginDirs: [dir] });
  await h.stop();
  pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', 'bakery');
  await h.restart([dir]);
  await h.call('owner', h.base + '/plugins/bakery', 'PUT', { revision: 0, enabled: true });
  const pages = (await h.call('owner', h.base + '/plugins/pages')).filter((x) => x.plugin === 'bakery');
  // The page whose check throws is still listed; the one it leaves out and the confirmation page are not.
  assert.deepEqual(pages.map((x) => [x.href, x.about?.ja]), [['/plugins/bakery/index.html', '今日焼くもの']]);
});

test('菜单：打开自己角色不能用的页面时，说明谁能用；本来就给成员用的页面照常打开', async () => {
  const { closedTo } = await import('../public/ui/pages.js'), { noAccessHtml } = await import('../public/ui/no-access.js');
  const need = (href, role) => closedTo(pageAt(href), role);
  assert.deepEqual(['/people', '/shield', '/agent', '/plugins'].map((x) => need(x, 'member')), ['owner', 'owner', 'editor', 'editor']);
  assert.deepEqual(['/people', '/agent', '/harvest', '/traces'].map((x) => need(x, 'editor')), ['owner', '', '', '']);
  // Results of a task, one's own chat account and own tokens, the published wiki: a member's too, by a link.
  for (const href of ['/tasks', '/channels', '/connect', '/wiki', '/me', '/captures', '/account']) assert.equal(need(href, 'member'), '', href);
  for (const page of PAGES) assert.equal(closedTo(page, 'owner'), '', page.id);
  assert.equal(closedTo(null, 'member'), '');
  for (const [lang, word] of [['zh-CN', '企业管理员'], ['ja', '企業管理者'], ['en', 'administrators']]) for (const n of ['owner', 'editor']) assert.ok(noAccessHtml(lang, n).includes(word) && noAccessHtml(lang, n).includes('href="/"'));
  assert.notEqual(noAccessHtml('ja', 'owner'), noAccessHtml('ja', 'editor'));
});
