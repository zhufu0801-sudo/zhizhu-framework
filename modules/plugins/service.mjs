// Plugin loader and registry.
//
// A plugin is a folder with plugin.json (manifest, plain data) and plugin.mjs
// (code exporting `install(ctx)`). Bundled plugins ship with the release.
// Any other plugin is loaded only after an operator approved its exact file
// digest on the server; its code is never executed before that.
//
// Trust levels:
//   bundled      receives ctx.core (the full application context) and req.raw
//   third-party  receives only the restricted ctx: scoped storage, its own
//                settings, audit and logging. No database handle, no vault,
//                no request cookies.
//
// Hot-plug packs (docs/HOT-PLUG.md): a third-party plugin kept in the packs
// folder can be plugged in and taken out while the server runs. The person
// plugging it in confirms the digest shown; the code that runs is a private
// copy of exactly those files, so a later change on disk never reaches a
// running pack. Taking it out can also remove everything it stored.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fail, hash, id, now } from '../core/values.mjs';
import { VERSION } from '../core/version.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { normalizeManifest, satisfies, AUDIENCES } from './manifest.mjs';
import { createStore, dropPluginTables, pluginTables } from './store.mjs';
import { argumentsCheck, schemaCheck } from './tool-schema.mjs';
import { chatWithTools } from '../models/provider.mjs';
import { passwordCheck } from '../security/credentials.mjs';
import { readPackArchive } from './pack-archive.mjs';
import { normalizeTemplate } from '../industry/template.mjs';

const require = createRequire(import.meta.url);

// The bundled plugins with a partyNames hook (test/shield.test.mjs checks the list against their code).
const PARTY_PLUGINS = ['tables', 'inventory'];
export const BUNDLED = Object.freeze(['mcp', 'demo-factory', 'tables', 'wecom', 'dingtalk', 'wechat-mp', 'inventory', 'erp', 'finance', 'dashboard', 'line-works', 'chatwork', 'slack', 'teams', 'google-chat', 'freee', 'moneyforward', 'teable', 'kintone']);
// Names used by the plugin admin API itself.
const RESERVED_NAMES = new Set(['plugins', 'pages', 'tools', 'slots', 'check', 'packs']);
// API resource names owned by the core; mount() re-checks against the live table.
export const RESERVED_RESOURCES = Object.freeze([
  'setup', 'data', 'people', 'employees', 'departments', 'sso', 'budget', 'backup-status',
  'portal', 'governance', 'traces', 'embedding', 'requirements', 'assistants', 'members',
  'invites', 'model', 'templates', 'audit', 'stats', 'diagnostics', 'backup', 'restore', 'plugins', 'approvals', 'ledger', 'maintenance', 'tasks', 'channels', 'industry',
]);

const MAX_FILES = 2000,
  MAX_BYTES = 20 * 1024 * 1024,
  MAX_ASSET_BYTES = 2 * 1024 * 1024,
  ROUTE_TIMEOUT_MS = 30000,
  HOOK_TIMEOUT_MS = 15000,
  SLOT_TIMEOUT_MS = 15000,
  MAX_TOOL_RESULT = 200000;
const SLOT = /^[a-z][a-z0-9_]{0,39}$/,
  OPERATION = /^[a-z][a-z0-9_]{0,63}$/;
// Why a category of data has no usable source.
const SLOT_PROBLEM = Object.freeze({ missing: '没有启用提供这类数据的插件', ambiguous: '有多个来源，需要指定用哪一个', unavailable: '指定的来源当前不可用' });

export function installPluginSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS plugin_settings(tenant TEXT NOT NULL,plugin TEXT NOT NULL,revision INTEGER NOT NULL,enabled INTEGER NOT NULL,config TEXT NOT NULL DEFAULT '{}',secrets TEXT NOT NULL DEFAULT '{}',updated TEXT NOT NULL,PRIMARY KEY(tenant,plugin));
    CREATE TABLE IF NOT EXISTS plugin_approvals(plugin TEXT PRIMARY KEY,version TEXT NOT NULL,digest TEXT NOT NULL,approved TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS plugin_state(plugin TEXT PRIMARY KEY,version TEXT NOT NULL,schema_version INTEGER NOT NULL,digest TEXT NOT NULL,updated TEXT NOT NULL);`);
  // 0.20.0: whether this company allows the plugin's tool results to reach a cloud model.
  if (!db.prepare('PRAGMA table_info(plugin_settings)').all().some((column) => column.name === 'allow_cloud'))
    db.exec('ALTER TABLE plugin_settings ADD COLUMN allow_cloud INTEGER NOT NULL DEFAULT 0');
  // 0.25.0: which plugin a company uses as the source of a category of data, and the last connection check.
  db.exec(`CREATE TABLE IF NOT EXISTS plugin_slot_bindings(tenant TEXT NOT NULL,slot TEXT NOT NULL,plugin TEXT NOT NULL,updated TEXT NOT NULL,updated_by TEXT NOT NULL,PRIMARY KEY(tenant,slot));
    CREATE TABLE IF NOT EXISTS plugin_health(tenant TEXT NOT NULL,plugin TEXT NOT NULL,ok INTEGER NOT NULL,message TEXT NOT NULL,checked TEXT NOT NULL,PRIMARY KEY(tenant,plugin));`);
}

// Stable digest over every file of a plugin folder (names and contents).
export function digestDirectory(dir) {
  const files = [];
  let bytes = 0;
  (function walk(relative) {
    for (const entry of fs.readdirSync(path.join(dir, relative), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const name = path.posix.join(relative, entry.name);
      if (entry.isSymbolicLink()) throw Error('插件目录不能包含符号链接：' + name);
      if (entry.isDirectory()) walk(name);
      else if (entry.isFile()) {
        const content = fs.readFileSync(path.join(dir, name));
        bytes += content.length;
        if (files.push([name, hash(content)]) > MAX_FILES || bytes > MAX_BYTES) throw Error('插件文件数量或体积超过上限');
      } else throw Error('插件目录包含不支持的文件类型：' + name);
    }
  })('');
  return hash(JSON.stringify(files));
}

// Inspect plugin folders without executing any plugin code.
export function scanPlugins({ roots, get, packRoot = '' }) {
  const records = [],
    seen = new Set();
  roots.forEach((root, rootIndex) => {
    if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) return;
    const pack = !!packRoot && root === packRoot;
    for (const entry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(root, entry.name);
      if (!fs.existsSync(path.join(dir, 'plugin.json'))) continue;
      const record = {
        name: entry.name,
        dir,
        bundled: rootIndex === 0 && BUNDLED.includes(entry.name),
        pack,
        duplicate: seen.has(entry.name),
        status: 'pending',
        problem: '',
        manifest: null,
        digest: '',
        hooks: null,
      };
      records.push(record);
      const stop = (status, problem) => Object.assign(record, { status, problem });
      if (record.duplicate) { stop('invalid', '存在同名插件，已忽略后出现的目录'); continue; }
      seen.add(entry.name);
      if (RESERVED_NAMES.has(entry.name) || (BUNDLED.includes(entry.name) && !record.bundled)) { stop('invalid', '插件名称为系统保留'); continue; }
      try { record.digest = digestDirectory(dir); }
      catch (error) { stop('invalid', String(error.message).slice(0, 300)); continue; }
      try { record.manifest = normalizeManifest(JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')), entry.name); }
      catch (error) { stop('invalid', 'plugin.json 无效：' + String(error.message).slice(0, 300)); continue; }
      if (!satisfies(VERSION, record.manifest.engine)) { stop('incompatible', '需要核心版本 ' + record.manifest.engine + '，当前为 ' + VERSION); continue; }
      if (!record.bundled) {
        const approval = get('SELECT digest FROM plugin_approvals WHERE plugin=?', entry.name);
        if (!approval) { stop('unapproved', pack ? '扩展包已放进文件夹，还没有装入' : '尚未审核；需由实施维护人员在服务器上审核后才会加载'); continue; }
        if (approval.digest !== record.digest) { stop('changed', pack ? '扩展包文件在装入后发生变化，需要重新确认后装入' : '插件文件在审核后发生变化，需要重新审核'); continue; }
      }
    }
  });
  return records;
}

export function createPlugins(context, { root, pluginDirs = [], packsDir = '', packAdminTenants = [], packUpload = true }) {
  const { db, get, all, run, vault, audit, owner, operate, member, rate } = context;
  installPluginSchema(db);
  // The packs folder: third-party plugins that can be plugged in and taken out while the server runs.
  const packRoot = packsDir ? path.resolve(packsDir) : '',
    roots = [path.join(root, 'plugins'), ...pluginDirs.map((dir) => path.resolve(dir)), ...(packRoot ? [packRoot] : [])];
  const records = scanPlugins({ roots, get, packRoot });
  const byName = new Map(records.filter((r) => !r.duplicate).map((r) => [r.name, r])),
    byResource = new Map(),
    assets = new Map(),
    reserved = new Set(RESERVED_RESOURCES);
  // The table of API resources, once mount() has been given it: a pack plugged in later registers there itself.
  let mounted = null;

  const brief = (error) => String(error?.message || error).slice(0, 300);
  // Tools carry business data: maintenance staff never use them, whatever a tool declares.
  const mayUse = (m, tool) => m.role !== 'implementer' && (tool.access === 'all' || m.role !== 'member');

  // A pack runs from a private copy of the files whose digest was confirmed. What is on disk can then change, or go,
  // without reaching the running pack; and a changed pack plugged in again is new code under a new path, so it loads
  // without a restart. The copies sit inside the packs folder so that the pack's imports resolve as they do there.
  const stageRoot = packRoot ? path.join(packRoot, '.loaded') : '';
  let staged = 0;
  function sweepStages() {
    if (!stageRoot || !fs.existsSync(stageRoot)) return;
    for (const entry of fs.readdirSync(stageRoot)) {
      // Left by a process that is gone (a crash): the name ends in the process id and a counter.
      const pid = Number(/-(\d+)-\d+$/.exec(entry)?.[1]);
      let alive = false;
      try { alive = pid > 0 && (process.kill(pid, 0), true); } catch (error) { alive = error?.code === 'EPERM'; }
      if (!alive) try { fs.rmSync(path.join(stageRoot, entry), { recursive: true, force: true }); } catch { /* next start */ }
    }
  }
  function stage(record) {
    const dir = path.join(stageRoot, record.name + '-' + record.digest.slice(0, 12) + '-' + process.pid + '-' + ++staged);
    fs.cpSync(record.dir, dir, { recursive: true });
    if (digestDirectory(dir) !== record.digest) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw Error('文件在装入过程中发生变化，请重新扫描');
    }
    return dir;
  }
  function unstage(record) {
    if (record.runDir && record.runDir !== record.dir) try { fs.rmSync(record.runDir, { recursive: true, force: true }); } catch { /* swept at the next start */ }
    record.runDir = '';
  }
  const stop = (record, problem) => { unstage(record); return Object.assign(record, { status: 'failed', problem, hooks: null }); };
  try { sweepStages(); } catch { /* not worth failing the start */ }
  // Where an uploaded pack is unpacked before it takes its place in the folder, and where a replaced or removed
  // folder waits to be deleted. Named like the copies above, so what a crash leaves is swept the same way.
  const incomingRoot = packRoot ? path.join(packRoot, '.incoming') : '';
  let incoming = 0;
  const incomingDir = (name) => path.join(incomingRoot, name + '-' + process.pid + '-' + ++incoming);
  try {
    if (incomingRoot && fs.existsSync(incomingRoot)) for (const entry of fs.readdirSync(incomingRoot)) {
      const pid = Number(/-(\d+)-\d+$/.exec(entry)?.[1]);
      let alive = false;
      try { alive = pid > 0 && (process.kill(pid, 0), true); } catch (error) { alive = error?.code === 'EPERM'; }
      if (!alive) fs.rmSync(path.join(incomingRoot, entry), { recursive: true, force: true });
    }
  } catch { /* next start */ }

  function readSettings(t, record) {
    const row = get('SELECT * FROM plugin_settings WHERE tenant=? AND plugin=?', t, record.name);
    return row
      ? { revision: row.revision, enabled: !!row.enabled, allowCloud: !!row.allow_cloud, config: JSON.parse(row.config), secrets: JSON.parse(row.secrets) }
      : { revision: 0, enabled: record.bundled && record.manifest.defaultEnabled, allowCloud: false, config: {}, secrets: {} };
  }
  const active = (t, record) => record.status === 'loaded' && readSettings(t, record).enabled;
  const reads = (record, slot) => record.manifest.requires.includes(slot) || record.manifest.uses.includes(slot);

  function buildContext(record, store) {
    const name = record.name;
    const base = {
      plugin: Object.freeze({ name, version: record.manifest.version }),
      coreVersion: VERSION,
      fail,
      id,
      now,
      store,
      settings(tenant) {
        const s = readSettings(String(tenant), record);
        // allowCloud: the company lets this plugin's data go to a cloud model (and, for data read from another
        // plugin, lets that one's too). A plugin that asks a model itself must check it first.
        return { enabled: s.enabled, allowCloud: cloudAllowed(String(tenant), record), config: { ...s.config }, secrets: Object.fromEntries(Object.entries(s.secrets).map(([key, sealed]) => [key, vault.open(sealed)])) };
      },
      audit: (tenant, userId, action) => audit(String(tenant), String(userId), '[插件 ' + name + '] ' + String(action).slice(0, 300)),
      // The company's name, for the letters and headings a plugin writes.
      company: (tenant) => get('SELECT name FROM tenants WHERE id=?', String(tenant))?.name || '',
      // The company's model, for a plugin that asks it something itself. A call counts against the company's budget like
      // any other, and is refused when the model is a cloud one and the company has not allowed this plugin's data to go
      // there. The plugin never sees the model's address or key.
      model: Object.freeze({
        state: (tenant) => { const { conf, ...state } = modelState(record, String(tenant)); return state; },
        ask: (tenant, userId, messages) => askModel(record, String(tenant), String(userId || ''), messages),
      }),
      // Reports one of the events declared in plugin.json. Returns how many tasks it started.
      events: Object.freeze({ emit: (tenant, event) => emitEvent(record, String(tenant), event) }),
      // Data of a category listed in this plugin's "requires" or "uses", read from whichever plugin the company uses
      // as its source. A "uses" category is optional: the plugin asks ready() first and does without when it is not.
      slots: Object.freeze({
        call: (tenant, slot, operation, args) => callSlot(record, String(tenant), slot, operation, args),
        ready: (tenant, slot) => reads(record, slot) && active(String(tenant), record) && resolveSlot(String(tenant), slot).state === 'ready',
      }),
      log: (event, detail) => console.error(JSON.stringify({ event: 'plugin_log', plugin: name, name: String(event).slice(0, 80), ...(typeof detail === 'string' ? { detail: detail.slice(0, 500) } : {}) })),
    };
    return Object.freeze(record.bundled ? { ...base, core: context } : base);
  }

  function modelState(record, t) {
    let conf = {};
    try { conf = JSON.parse(get('SELECT model FROM tenants WHERE id=?', t)?.model || '{}') || {}; } catch { /* reads as not set up */ }
    let host = '';
    try { host = new URL(conf.baseUrl).host; } catch { /* no address yet */ }
    const info = { model: conf.model || '', mode: conf.mode === 'local' ? 'local' : 'cloud', host, conf };
    if (!conf.baseUrl || !conf.model) return { available: false, reason: 'notConfigured', ...info };
    if (info.mode === 'cloud' && !cloudAllowed(t, record)) return { available: false, reason: 'cloudBlocked', ...info };
    return { available: true, ...info };
  }
  async function askModel(record, t, userId, messages) {
    if (!active(t, record)) fail(409, '插件未启用');
    const state = modelState(record, t);
    if (!state.available) fail(409, state.reason === 'cloudBlocked' ? '企业不允许把这个插件的数据发给云端模型' : '还没有设置模型');
    if (!Array.isArray(messages) || !messages.length || messages.length > 40 || messages.some((x) => !x || !['system', 'user', 'assistant'].includes(x.role) || typeof x.content !== 'string') || messages.reduce((n, x) => n + x.content.length, 0) > 400000)
      throw Error('给模型的内容无效或过长');
    return context.governance.track(t, userId, '', 'plugin-ai', async () => {
      const r = await chatWithTools(state.conf, vault.open(state.conf.secret), messages.map(({ role, content }) => ({ role, content })), [], {});
      return { content: String(r.content || ''), tokens: r.tokens || 0 };
    });
  }

  function activate(record) {
    const m = record.manifest;
    for (const resource of m.resources)
      if (reserved.has(resource) || byResource.has(resource) || mounted?.has(resource)) return stop(record, '接口名已被占用：' + resource);
    if (record.pack) {
      try { record.runDir = stage(record); }
      catch (error) { return stop(record, '扩展包无法装入：' + brief(error)); }
    } else record.runDir = record.dir;
    const files = new Map();
    for (const asset of m.assets) {
      const file = path.join(record.runDir, 'public', ...asset.split('/'));
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return stop(record, '缺少页面文件：public/' + asset);
      const bytes = fs.readFileSync(file);
      if (bytes.length > MAX_ASSET_BYTES) return stop(record, '页面文件过大：public/' + asset);
      files.set('/plugins/' + m.name + '/' + asset, { bytes, etag: '"' + hash(bytes) + '"' });
    }
    let module, hooks;
    try { module = require(path.join(record.runDir, 'plugin.mjs')); }
    catch (error) { return stop(record, '插件代码无法加载：' + brief(error)); }
    if (typeof module?.install !== 'function') return stop(record, 'plugin.mjs 必须导出 install 函数');
    try { hooks = module.install(buildContext(record, createStore({ db, get, all, run }, m.name))); }
    catch (error) { return stop(record, '插件初始化失败：' + brief(error)); }
    if (typeof hooks?.then === 'function') {
      hooks.then(undefined, () => {});
      return stop(record, 'install 必须同步返回，不能是异步函数');
    }
    hooks = hooks || {};
    const routes = hooks.routes || {},
      tools = hooks.tools || {},
      slots = hooks.slots || {};
    if (m.resources.some((r) => typeof routes[r] !== 'function') || Object.keys(routes).some((r) => !m.resources.includes(r)))
      return stop(record, 'install 返回的 routes 须与 plugin.json 的 resources 一一对应');
    if (m.tools.some((t) => typeof tools[t.name] !== 'function') || Object.keys(tools).some((name) => !m.tools.some((t) => t.name === name)))
      return stop(record, 'install 返回的 tools 须与 plugin.json 的 tools 一一对应');
    // A plugin that says it provides a category of data must be able to answer for it.
    if (m.provides.some((slot) => typeof slots[slot] !== 'function') || Object.keys(slots).some((slot) => !m.provides.includes(slot)))
      return stop(record, 'install 返回的 slots 须与 plugin.json 的 provides 一一对应');
    for (const hook of ['testConnection', 'onEnable', 'onDisable', 'onSettingsChanged', 'start', 'metrics', 'purgeTenant', 'migrate', 'traceMetadata', 'exportConfig', 'importConfig', 'close', 'renewals', 'partyNames', 'showPage'])
      if (hooks[hook] !== undefined && typeof hooks[hook] !== 'function') return stop(record, 'install 返回的 ' + hook + ' 须为函数');
    // Interfaces of a bundled plugin that maintenance staff may call (connection setup, never business data).
    if (hooks.operatorResources !== undefined && (!record.bundled || !Array.isArray(hooks.operatorResources) || hooks.operatorResources.some((r) => !m.resources.includes(r))))
      return stop(record, 'operatorResources 仅限内置插件，且须是 plugin.json 中声明的 resources');
    // Addresses outside the sign-in, for chat apps that call back (/hooks/<plugin>/<tenant>/<name>). The plugin checks
    // each request's signature itself, so only bundled plugins may have them.
    if (hooks.webhooks !== undefined && (!record.bundled || !hooks.webhooks || typeof hooks.webhooks !== 'object' || Object.entries(hooks.webhooks).some(([key, fn]) => !/^[a-z][a-z0-9_]{0,39}$/.test(key) || typeof fn !== 'function')))
      return stop(record, 'webhooks 仅限内置插件，且须是名称到函数的对象');
    // Tools that are not listed in plugin.json cannot be reviewed from the manifest, so only bundled plugins may provide them.
    if (hooks.toolProvider !== undefined && (!record.bundled || typeof hooks.toolProvider?.list !== 'function' || typeof hooks.toolProvider?.call !== 'function'))
      return stop(record, 'toolProvider 仅限内置插件，且须提供 list 和 call');
    // A company template the plugin brings (docs/COMPANY-TEMPLATES.md): data only, checked here, applied by the core.
    let template = null;
    if (hooks.template !== undefined) {
      try { template = normalizeTemplate(hooks.template, { plugin: m.name, own: m.tools.map((tool) => tool.name), bundled: BUNDLED }); }
      catch (error) { return stop(record, '公司模板无效：' + brief(error)); }
      if (template.page && !m.pages.some((page) => page.asset === template.page)) return stop(record, '公司模板无效：page 须是 plugin.json 的 pages 里的页面');
    }
    const state = get('SELECT schema_version FROM plugin_state WHERE plugin=?', m.name);
    if (state && state.schema_version > m.schemaVersion) return stop(record, '插件数据来自更新的版本，不能用旧插件打开');
    try {
      transaction(db, () => {
        if (state && state.schema_version < m.schemaVersion) {
          if (!hooks.migrate) throw Error('数据结构版本已提高，但插件没有提供 migrate');
          hooks.migrate({ from: state.schema_version, to: m.schemaVersion });
        }
        run('INSERT INTO plugin_state(plugin,version,schema_version,digest,updated) VALUES(?,?,?,?,?) ON CONFLICT(plugin) DO UPDATE SET version=excluded.version,schema_version=excluded.schema_version,digest=excluded.digest,updated=excluded.updated',
          m.name, m.version, m.schemaVersion, record.digest, now());
      });
    } catch (error) { return stop(record, '插件数据升级失败：' + brief(error)); }
    Object.assign(record, { status: 'loaded', problem: '', hooks: { ...hooks, routes, tools, slots, template } });
    for (const resource of m.resources) {
      byResource.set(resource, record);
      mounted?.set(resource, dispatch);
    }
    for (const [route, file] of files) assets.set(route, file);
  }
  for (const record of byName.values()) if (record.status === 'pending') activate(record);
  // Takes a loaded plugin out of service: its connections are closed, its interfaces, pages and tools are gone.
  // Its code stays in memory until the next restart (a module cannot be unloaded) but is no longer called.
  async function deactivate(record) {
    const hooks = record.hooks;
    record.status = 'stopping';
    for (const resource of record.manifest.resources) {
      if (byResource.get(resource) !== record) continue;
      byResource.delete(resource);
      if (mounted?.get(resource) === dispatch) mounted.delete(resource);
    }
    for (const route of [...assets.keys()]) if (route.startsWith('/plugins/' + record.name + '/')) assets.delete(route);
    record.hooks = null;
    if (hooks?.close) await Promise.resolve().then(() => hooks.close()).catch((error) => console.error(JSON.stringify({ event: 'plugin_failed', plugin: record.name, error: brief(error) })));
    unstage(record);
  }

  // A plugin may put one of its own secrets into an error message; keep it out of the server log.
  function redact(record, tenant, text) {
    try {
      for (const sealed of Object.values(readSettings(tenant, record).secrets)) {
        const value = vault.open(sealed);
        if (value.length >= 4) text = text.split(value).join('[已隐藏]');
      }
    } catch { return '（错误信息已隐藏）'; }
    return text;
  }
  // Third-party plugin work is bounded in time and cannot surface raw errors.
  async function guarded(record, tenant, work, timeoutMs, failure) {
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(work),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(Error('插件响应超时'), { status: 504 })), timeoutMs);
        }),
      ]);
    } catch (error) {
      if (Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599) throw error;
      console.error(JSON.stringify({ event: 'plugin_failed', plugin: record.name, error: redact(record, tenant, brief(error)) }));
      fail(502, failure);
    } finally { clearTimeout(timer); }
  }

  // An event is a signal only. At most one per minute for the same event of a company gets through:
  // a plugin in a loop cannot start tasks faster than that.
  const emitted = new Map();
  function emitEvent(record, t, event) {
    if (typeof event !== 'string' || !record.manifest.events.some((e) => e.name === event)) throw Error('插件没有在 events 中声明这个事件');
    if (!active(t, record) || !get('SELECT 1 FROM tenants WHERE id=?', t)) return 0;
    const key = t + '\n' + record.name + '\n' + event,
      at = Date.now();
    if (at - (emitted.get(key) || 0) < 60000) return 0;
    emitted.set(key, at);
    if (emitted.size > 10000) for (const [k, v] of emitted) if (at - v >= 60000) emitted.delete(k);
    const declared = record.manifest.events.find((e) => e.name === event);
    context.flows?.event(t, 'plugin:' + record.name + ':' + event);
    if (declared?.notify !== false) context.notifications?.pluginEvent(t, record.name, event, declared?.title, record.manifest.pages?.[0] ? '/plugins/' + record.name + '/' + record.manifest.pages[0].asset : '', declared?.urgent === true, record.manifest.title);
    return context.tasks?.signal(t, 'plugin:' + record.name + ':' + event) ?? 0;
  }
  // Where a category of data comes from for this company.
  //   ready        one usable source: the chosen one, or the only one enabled
  //   missing      no enabled plugin provides it
  //   ambiguous    several do and none was chosen
  //   unavailable  a source was chosen and is not enabled now; it is never replaced silently by another
  function resolveSlot(t, slot) {
    const candidates = [...byName.values()].filter((r) => active(t, r) && r.manifest.provides.includes(slot)),
      bound = get('SELECT plugin FROM plugin_slot_bindings WHERE tenant=? AND slot=?', t, slot)?.plugin;
    if (bound) {
      const provider = candidates.find((r) => r.name === bound);
      return provider ? { state: 'ready', provider, bound, candidates } : { state: 'unavailable', bound, candidates };
    }
    if (candidates.length === 1) return { state: 'ready', provider: candidates[0], candidates };
    return { state: candidates.length ? 'ambiguous' : 'missing', candidates };
  }
  const unmet = (t, record) => record.manifest.requires.filter((slot) => resolveSlot(t, slot).state !== 'ready');
  // A plugin whose data sources are not in place does not offer its tools.
  function requireSources(t, record) {
    for (const slot of record.manifest.requires) {
      const state = resolveSlot(t, slot).state;
      if (state !== 'ready') fail(409, '数据来源未就绪：' + slot + '（' + SLOT_PROBLEM[state] + '）');
    }
  }
  // Data read through another plugin leaves with this plugin's tool results, so both must be allowed to reach a cloud model.
  // Optional categories ("uses") are not counted: a plugin does not answer the assistant from them. What it copies
  // from one into its own system is then that system's data, and the company turns such copying on itself.
  const cloudAllowed = (t, record) =>
    readSettings(t, record).allowCloud &&
    record.manifest.requires.every((slot) => {
      const resolved = resolveSlot(t, slot);
      return resolved.state === 'ready' && readSettings(t, resolved.provider).allowCloud;
    });
  // One read from the company's source of a data category, on behalf of a plugin that declared it needs that category.
  async function callSlot(consumer, t, slot, operation, args) {
    if (typeof slot !== 'string' || !reads(consumer, slot)) throw Error('插件没有在 requires 或 uses 中声明这类数据');
    if (typeof operation !== 'string' || !OPERATION.test(operation)) throw Error('数据操作名称无效');
    if (!active(t, consumer)) fail(409, '插件未启用');
    const resolved = resolveSlot(t, slot);
    if (resolved.state !== 'ready') fail(409, '数据来源未就绪：' + slot + '（' + SLOT_PROBLEM[resolved.state] + '）');
    let input;
    try { input = JSON.parse(JSON.stringify(args ?? {})); } catch { throw Error('数据请求的参数不能序列化'); }
    if (!input || typeof input !== 'object' || Array.isArray(input) || JSON.stringify(input).length > 100000) throw Error('数据请求的参数须为对象且不能过大');
    const provider = resolved.provider;
    const value = await guarded(provider, t, () => provider.hooks.slots[slot]({ tenant: t, slot, operation, arguments: input, consumer: consumer.name }), SLOT_TIMEOUT_MS, '数据来源读取失败');
    // The source can be disabled or replaced while it answers.
    if (resolveSlot(t, slot).provider !== provider) fail(409, '数据来源在读取期间发生变化');
    let text;
    try { text = JSON.stringify(value ?? null); } catch { fail(502, '数据来源返回了不支持的内容'); }
    if (text.length > MAX_TOOL_RESULT) fail(502, '数据来源返回的内容过大');
    return JSON.parse(text);
  }
  // Every data category this company's enabled plugins provide or need, and where it comes from.
  function slotsView(t) {
    const names = new Set(all('SELECT slot FROM plugin_slot_bindings WHERE tenant=?', t).map((row) => row.slot));
    for (const record of byName.values()) if (active(t, record)) for (const slot of [...record.manifest.provides, ...record.manifest.requires, ...record.manifest.uses]) names.add(slot);
    return [...names].sort().map((slot) => {
      const resolved = resolveSlot(t, slot);
      return {
        slot,
        state: resolved.state,
        provider: resolved.provider?.name ?? null,
        bound: resolved.bound ?? null,
        candidates: resolved.candidates.map((r) => ({ name: r.name, title: r.manifest.title })),
        consumers: [...byName.values()].filter((r) => active(t, r) && reads(r, slot)).map((r) => r.name),
      };
    });
  }
  function bindSlot(t, u, slot, pluginName) {
    if (typeof slot !== 'string' || !SLOT.test(slot)) fail(400, '数据类别名称无效');
    if (pluginName === null) {
      if (run('DELETE FROM plugin_slot_bindings WHERE tenant=? AND slot=?', t, slot).changes) audit(t, u.id, '取消指定数据来源：' + slot + '（改为自动选择唯一的来源）');
      return;
    }
    const target = typeof pluginName === 'string' ? byName.get(pluginName) : undefined;
    if (!target || !active(t, target) || !target.manifest.provides.includes(slot)) fail(400, '所选插件未启用或不提供这类数据');
    if (get('SELECT plugin FROM plugin_slot_bindings WHERE tenant=? AND slot=?', t, slot)?.plugin === target.name) return;
    run('INSERT INTO plugin_slot_bindings(tenant,slot,plugin,updated,updated_by) VALUES(?,?,?,?,?) ON CONFLICT(tenant,slot) DO UPDATE SET plugin=excluded.plugin,updated=excluded.updated,updated_by=excluded.updated_by', t, slot, target.name, now(), u.id);
    audit(t, u.id, '指定数据来源：' + slot + ' ← ' + target.name);
  }
  const health = (t, record) => {
    const row = get('SELECT ok,message,checked FROM plugin_health WHERE tenant=? AND plugin=?', t, record.name);
    return row ? { ok: !!row.ok, message: row.message, checked: row.checked } : null;
  };
  // Runs the plugin's own connection test and keeps the outcome for the management pages.
  async function checkConnection(t, record) {
    const save = (ok, message) =>
      run('INSERT INTO plugin_health(tenant,plugin,ok,message,checked) VALUES(?,?,?,?,?) ON CONFLICT(tenant,plugin) DO UPDATE SET ok=excluded.ok,message=excluded.message,checked=excluded.checked', t, record.name, ok ? 1 : 0, message, now());
    try {
      const result = await guarded(record, t, () => record.hooks.testConnection({ tenant: t }), HOOK_TIMEOUT_MS, '连接测试失败');
      const message = typeof result?.message === 'string' ? redact(record, t, result.message.slice(0, 200)) : '';
      save(true, message);
      return { ok: true, message };
    } catch (error) {
      save(false, redact(record, t, brief(error)).slice(0, 200));
      throw error;
    }
  }

  function pluginRequest(request, record) {
    const { t, m, u, method, p, body, url } = request;
    const req = {
      tenant: t,
      member: { role: m.role, user: m.user },
      user: { id: u.id, name: u.name },
      method,
      path: p.slice(4),
      query: Object.fromEntries(url.searchParams),
      body,
    };
    return record.bundled ? { ...req, raw: request } : req;
  }
  async function dispatch(request) {
    const record = byResource.get(request.resource);
    if (!record || record.status !== 'loaded') return undefined;
    if (!readSettings(request.t, record).enabled) fail(409, '插件未启用');
    const handler = record.hooks.routes[request.resource];
    if (record.bundled) return handler(pluginRequest(request, record));
    return guarded(record, request.t, () => handler(pluginRequest(request, record)), ROUTE_TIMEOUT_MS, '插件处理失败');
  }

  // `m`: the person looking. Maintenance staff are shown only the pages they can use.
  function describe(t, record, viewer) {
    const m = record.manifest,
      base = { name: record.name, bundled: record.bundled, status: record.status, problem: record.problem };
    if (!m) return base;
    const s = readSettings(t, record);
    return {
      ...base,
      version: m.version,
      type: m.type,
      engine: m.engine,
      license: m.license,
      title: m.title,
      description: m.description,
      provides: m.provides,
      requires: m.requires,
      uses: m.uses,
      // Per needed category: where it comes from now. `unmet` lists the ones without a usable source.
      sources: m.requires.map((slot) => {
        const resolved = resolveSlot(t, slot);
        return { slot, state: resolved.state, provider: resolved.provider?.name ?? null };
      }),
      unmet: unmet(t, record),
      health: record.status === 'loaded' ? health(t, record) : null,
      credentials: m.credentials,
      pages: (viewer?.role === 'implementer' && !record.hooks?.operatorResources?.length ? [] : m.pages).map((page) => ({ href: '/plugins/' + m.name + '/' + page.asset, title: page.title, audience: page.audience })),
      tools: m.tools.map(({ timeoutMs, ...tool }) => tool),
      hasTools: m.tools.length > 0 || !!record.hooks?.toolProvider,
      enabled: record.status === 'loaded' && s.enabled,
      allowCloud: s.allowCloud,
      revision: s.revision,
      config: Object.fromEntries(m.credentials.filter((c) => c.type !== 'secret' && s.config[c.key] !== undefined).map((c) => [c.key, s.config[c.key]])),
      hasSecret: Object.fromEntries(m.credentials.filter((c) => c.type === 'secret').map((c) => [c.key, !!s.secrets[c.key]])),
      canTest: !!record.hooks?.testConnection,
      canPurge: !!record.hooks?.purgeTenant,
    };
  }

  function nextSettings(record, current, body) {
    const m = record.manifest,
      config = { ...current.config },
      secrets = { ...current.secrets };
    const input = (value, message) => {
      if (value === undefined) return {};
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, message);
      return value;
    };
    for (const [key, value] of Object.entries(input(body.config, '插件设置应为对象'))) {
      const field = m.credentials.find((c) => c.key === key && c.type !== 'secret');
      if (!field) fail(400, '插件设置包含未声明的项');
      if (typeof value !== 'string' || value.length > 2000) fail(400, '插件设置的值为空或超长');
      const text = value.trim();
      if (!text) { delete config[key]; continue; }
      if (field.type === 'url') {
        let parsed;
        try { parsed = new URL(text); } catch { fail(400, '插件设置中的地址无效'); }
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) fail(400, '插件设置中的地址无效');
      }
      config[key] = text;
    }
    for (const [key, value] of Object.entries(input(body.secrets, '插件凭据应为对象'))) {
      if (!m.credentials.some((c) => c.key === key && c.type === 'secret')) fail(400, '插件凭据包含未声明的项');
      if (typeof value !== 'string' || !value || value.length > 4000) fail(400, '插件凭据为空或超长');
      secrets[key] = vault.seal(value);
    }
    if (body.clear !== undefined) {
      if (!Array.isArray(body.clear) || body.clear.some((key) => !m.credentials.some((c) => c.key === key && c.type === 'secret'))) fail(400, '插件凭据包含未声明的项');
      for (const key of body.clear) delete secrets[key];
    }
    return { config, secrets };
  }

  async function update(t, m, u, record, body, lang = '') {
    operate(m);
    if (!record.manifest) fail(409, '插件未通过加载检查，不能修改设置');
    if (typeof body.enabled !== 'boolean') fail(400, '插件启用状态无效');
    if (body.allowCloud !== undefined && typeof body.allowCloud !== 'boolean') fail(400, '云端发送设置无效');
    const current = readSettings(t, record),
      allowCloud = body.allowCloud ?? current.allowCloud;
    if (body.revision !== current.revision) fail(409, '插件设置已变化，请刷新');
    // Whether data may leave for a cloud model is the company's decision, not a technical setting.
    if (allowCloud !== current.allowCloud && m.role !== 'owner') fail(403, '是否允许发送到云端模型由企业管理员决定');
    if (body.enabled && record.status !== 'loaded') fail(409, '插件未通过加载检查，不能启用');
    const next = nextSettings(record, current, body);
    if (body.enabled && record.manifest.credentials.some((c) => c.required && !(c.type === 'secret' ? next.secrets[c.key] : next.config[c.key])))
      fail(400, '缺少必填的插件设置');
    const changed = body.enabled !== current.enabled,
      hook = record.hooks?.[body.enabled ? 'onEnable' : 'onDisable'];
    if (changed && hook) await guarded(record, t, () => hook({ tenant: t, userId: u.id, lang }), HOOK_TIMEOUT_MS, body.enabled ? '插件启用失败' : '插件停用失败');
    const fresh = member(t, u.id);
    operate(fresh);
    if (allowCloud !== current.allowCloud) owner(fresh);
    transaction(db, () => {
      if (readSettings(t, record).revision !== current.revision) fail(409, '插件设置已变化，请刷新');
      run('INSERT INTO plugin_settings(tenant,plugin,revision,enabled,config,secrets,updated,allow_cloud) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(tenant,plugin) DO UPDATE SET revision=excluded.revision,enabled=excluded.enabled,config=excluded.config,secrets=excluded.secrets,updated=excluded.updated,allow_cloud=excluded.allow_cloud',
        t, record.name, current.revision + 1, body.enabled ? 1 : 0, JSON.stringify(next.config), JSON.stringify(next.secrets), now(), allowCloud ? 1 : 0);
      audit(t, u.id, (changed ? (body.enabled ? '启用插件 ' : '停用插件 ') : '更新插件设置 ') + record.name);
      // The last connection check described the previous settings.
      run('DELETE FROM plugin_health WHERE tenant=? AND plugin=?', t, record.name);
      // A second source for a category must not disturb the plugins already reading from the first one.
      if (changed && body.enabled)
        for (const slot of record.manifest.provides) {
          if (get('SELECT 1 FROM plugin_slot_bindings WHERE tenant=? AND slot=?', t, slot)) continue;
          const others = [...byName.values()].filter((r) => r !== record && active(t, r) && r.manifest.provides.includes(slot));
          if (others.length !== 1) continue;
          run('INSERT INTO plugin_slot_bindings(tenant,slot,plugin,updated,updated_by) VALUES(?,?,?,?,?)', t, slot, others[0].name, now(), u.id);
          audit(t, u.id, '数据来源 ' + slot + ' 固定为 ' + others[0].name + '（启用 ' + record.name + ' 之前的唯一来源）');
        }
      if (allowCloud !== current.allowCloud) audit(t, u.id, (allowCloud ? '允许' : '禁止') + '插件 ' + record.name + ' 的工具结果发送到云端模型');
    });
    settingsChanged(t, record);
    return describe(t, record, fresh);
  }
  // A plugin that keeps a connection (a chat app) reconnects or disconnects after its settings change.
  function settingsChanged(t, record) {
    if (!record.hooks?.onSettingsChanged) return;
    Promise.resolve()
      .then(() => record.hooks.onSettingsChanged({ tenant: t, enabled: active(t, record) }))
      .catch((error) => console.error(JSON.stringify({ event: 'plugin_failed', plugin: record.name, error: redact(record, t, brief(error)) })));
  }
  // A call from a chat app to /hooks/<plugin>/<tenant>/<name>. The plugin checks the request's signature.
  async function webhook(pluginName, t, name, request) {
    const record = byName.get(pluginName);
    const handler = record?.status === 'loaded' && record.bundled ? record.hooks.webhooks?.[name] : undefined;
    if (!handler || !get('SELECT 1 FROM tenants WHERE id=?', t) || !active(t, record)) fail(404, '页面不存在');
    const result = await guarded(record, t, () => handler({ tenant: t, ...request }), ROUTE_TIMEOUT_MS, '插件处理失败');
    return { status: Number.isInteger(result?.status) ? result.status : 200, type: typeof result?.type === 'string' ? result.type : 'text/plain; charset=utf-8', body: result?.body === undefined ? '' : String(result.body) };
  }

  function toolList(t, m) {
    const out = [];
    for (const record of byName.values())
      if (active(t, record) && !unmet(t, record).length)
        for (const tool of record.manifest.tools)
          if (mayUse(m, tool))
            out.push({ plugin: record.name, name: tool.name, title: tool.title, description: tool.description, readOnly: tool.readOnly, inputSchema: tool.inputSchema });
    return out;
  }
  // One checked tool execution; callers decide how it is tracked.
  async function invokeTool(t, u, record, tool, args) {
    const m = member(t, u.id);
    if (!readSettings(t, record).enabled) fail(409, '插件未启用');
    if (!mayUse(m, tool)) fail(403, '工具未授权');
    requireSources(t, record);
    if (!tool.readOnly) fail(409, '写操作只能在审批通过后执行');
    argumentsCheck(tool.inputSchema, args);
    const input = { tenant: t, member: { role: m.role, user: m.user }, user: { id: u.id, name: u.name }, arguments: args };
    const value = await guarded(
      record,
      t,
      () => (tool.provided ? record.hooks.toolProvider.call({ ...input, name: tool.name }) : record.hooks.tools[tool.name](input)),
      tool.timeoutMs,
      '工具执行失败',
    );
    // Role or plugin state can change while the tool is running.
    if (!readSettings(t, record).enabled || !mayUse(member(t, u.id), tool)) fail(409, '工具权限或插件状态已变化');
    let text;
    try { text = JSON.stringify(value ?? null); } catch { fail(502, '工具返回了不支持的内容'); }
    if (text.length > MAX_TOOL_RESULT) fail(502, '工具结果过大');
    return JSON.parse(text);
  }
  async function callTool(t, m, u, record, toolName, body) {
    const tool = record.status === 'loaded' && record.manifest.tools.find((x) => x.name === toolName);
    if (!tool) fail(404, '工具不存在');
    if (!readSettings(t, record).enabled) fail(409, '插件未启用');
    if (!mayUse(m, tool)) fail(403, '工具未授权');
    requireSources(t, record);
    const args = body.arguments ?? {};
    argumentsCheck(tool.inputSchema, args);
    rate('plugin-tool:' + t + ':' + u.id, 60);
    // A write is never executed from here: it becomes a request in the approval inbox.
    if (!tool.readOnly) return { pending: true, ...context.approvals.request(t, u, m, { plugin: record.name, tool: tool.name, arguments: args, source: 'manual' }) };
    return context.governance.track(t, u.id, '', 'plugin', async () => ({ tool: record.name + '.' + tool.name, result: await invokeTool(t, u, record, tool, args), readOnly: true }));
  }
  // What an approver agrees to: the tool as declared and the plugin code as loaded.
  // Any later change to either makes a pending request invalid.
  const definitionOf = (record, tool) => hash(JSON.stringify([record.name, record.digest, tool.name, tool.description, tool.inputSchema, tool.access, tool.external]));
  // A write tool this member may ask for.
  function writeTool(t, m, pluginName, toolName) {
    const record = byName.get(pluginName),
      tool = record?.status === 'loaded' && record.manifest.tools.find((x) => x.name === toolName);
    if (!tool || tool.readOnly) fail(404, '工具不存在');
    if (!readSettings(t, record).enabled) fail(409, '插件未启用');
    if (!mayUse(m, tool)) fail(403, '工具未授权');
    requireSources(t, record);
    return { tool, definition: definitionOf(record, tool), title: tool.title, pluginTitle: record.manifest.title, record };
  }
  // Every write tool of the plugins this company has enabled: what approval rules can be set for.
  function writeTools(t) {
    const out = [];
    for (const record of byName.values())
      if (active(t, record))
        for (const tool of record.manifest.tools)
          if (!tool.readOnly) out.push({ plugin: record.name, tool: tool.name, toolTitle: tool.title, pluginTitle: record.manifest.title, inputSchema: tool.inputSchema });
    return out;
  }
  // Checks an approved request against the present state and returns the function that performs it.
  // Everything thrown here happens before the plugin is called: nothing has been written yet.
  function prepareApproved(t, approval) {
    let requester;
    try { requester = member(t, approval.requester.id); } catch { fail(409, '申请人已不在本企业，不能代其执行'); }
    const { record, tool, definition } = writeTool(t, requester, approval.plugin, approval.tool);
    if (definition !== approval.definition) fail(409, '工具或插件在申请之后发生了变化，请驳回后重新申请');
    argumentsCheck(tool.inputSchema, approval.arguments);
    const input = {
      tenant: t,
      member: { role: requester.role, user: requester.user },
      user: { id: approval.requester.id, name: approval.requester.name },
      arguments: approval.arguments,
      // The id is stable for this request: a plugin can use it to refuse doing the same thing twice.
      approval: { id: approval.id, approvedBy: { id: approval.approver.id, name: approval.approver.name } },
    };
    return async () => {
      const value = await guarded(record, t, () => record.hooks.tools[tool.name](input), tool.timeoutMs, '工具执行失败');
      let text;
      try { text = JSON.stringify(value ?? null); } catch { text = 'null'; }
      return JSON.parse(text.length > MAX_TOOL_RESULT ? 'null' : text);
    };
  }
  // Every tool this member could use, in one shape, for the agent and its settings page.
  function agentTools(t, m) {
    const out = [];
    if (m.role === 'implementer') return out;
    for (const record of byName.values()) {
      if (!active(t, record) || unmet(t, record).length) continue;
      const allowCloud = cloudAllowed(t, record);
      const add = (tool) => {
        if (!mayUse(m, tool)) return;
        out.push({
          id: 'plugin:' + record.name + ':' + tool.name,
          plugin: record.name,
          pluginTitle: record.manifest.title,
          name: tool.name,
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
          readOnly: tool.readOnly,
          external: tool.external,
          allowCloud,
          invoke: (args, user) => invokeTool(t, user, record, tool, args),
        });
      };
      for (const tool of record.manifest.tools) add(tool);
      if (!record.hooks.toolProvider) continue;
      let provided = [];
      try { provided = record.hooks.toolProvider.list({ tenant: t, member: { role: m.role, user: m.user } }) || []; }
      catch (error) { console.error(JSON.stringify({ event: 'plugin_failed', plugin: record.name, error: redact(record, t, brief(error)) })); }
      for (const tool of Array.isArray(provided) ? provided.slice(0, 100) : []) {
        if (typeof tool?.name !== 'string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(tool.name) || record.manifest.tools.some((x) => x.name === tool.name)) continue;
        try { schemaCheck(tool.inputSchema); } catch { continue; }
        add({
          name: tool.name,
          title: { 'zh-CN': tool.name },
          description: String(tool.description || '').slice(0, 2000),
          inputSchema: tool.inputSchema,
          readOnly: tool.readOnly === true,
          access: tool.access === 'all' ? 'all' : 'admin',
          external: tool.external === true,
          timeoutMs: 20000,
          provided: true,
        });
      }
    }
    return out;
  }

  // ---- Configuration export and import (maintenance console) ----
  // The file carries the technical setup of one company: which plugins are on, their
  // non-secret settings, where each data category comes from, and whatever a plugin adds
  // through exportConfig. It never carries secrets.
  const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
  async function configExport(t) {
    const plugins = [];
    for (const record of byName.values()) {
      if (record.status !== 'loaded') continue;
      const s = readSettings(t, record),
        m = record.manifest;
      let extra = null;
      if (s.enabled && record.hooks.exportConfig) extra = plain(await guarded(record, t, () => record.hooks.exportConfig({ tenant: t }), HOOK_TIMEOUT_MS, '导出插件配置失败'));
      plugins.push({
        name: record.name,
        version: m.version,
        enabled: s.enabled,
        allowCloud: s.allowCloud,
        config: Object.fromEntries(m.credentials.filter((c) => c.type !== 'secret' && s.config[c.key] !== undefined).map((c) => [c.key, s.config[c.key]])),
        // Names only: these have to be entered again wherever the file is imported.
        secrets: m.credentials.filter((c) => c.type === 'secret' && s.secrets[c.key]).map((c) => c.key),
        ...(extra === null ? {} : { extra }),
      });
    }
    return { plugins, slots: all('SELECT slot,plugin FROM plugin_slot_bindings WHERE tenant=? ORDER BY slot', t).map((row) => ({ slot: row.slot, plugin: row.plugin })) };
  }
  // What importing a file would change here. Nothing is written. Importing only adds and adjusts:
  // it never disables a plugin and never brings secrets.
  async function configPlan(t, m, data) {
    const bad = () => fail(400, '配置文件内容无效');
    if (!data || typeof data !== 'object' || !Array.isArray(data.plugins) || data.plugins.length > 200 || (data.slots !== undefined && (!Array.isArray(data.slots) || data.slots.length > 200))) bad();
    const steps = [],
      notes = [],
      willBeActive = new Set([...byName.values()].filter((r) => active(t, r)).map((r) => r.name)),
      seen = new Set();
    for (const item of data.plugins) {
      if (!item || typeof item !== 'object' || typeof item.name !== 'string' || item.name.length > 40 || seen.has(item.name)) bad();
      seen.add(item.name);
      if (typeof item.enabled !== 'boolean' || (item.config !== undefined && (!item.config || typeof item.config !== 'object' || Array.isArray(item.config)))) bad();
      const record = byName.get(item.name);
      if (!record || record.status !== 'loaded') {
        if (item.enabled) notes.push({ kind: 'missing', plugin: item.name });
        continue;
      }
      const manifest = record.manifest,
        current = readSettings(t, record),
        config = {},
        skipped = [];
      if (typeof item.version === 'string' && item.version !== manifest.version && item.enabled) notes.push({ kind: 'version', plugin: record.name, file: item.version.slice(0, 20), here: manifest.version });
      for (const [key, value] of Object.entries(item.config || {})) {
        if (!manifest.credentials.some((c) => c.key === key && c.type !== 'secret') || typeof value !== 'string') skipped.push(String(key).slice(0, 40));
        else if ((current.config[key] ?? '') !== value.trim()) config[key] = value;
      }
      if (skipped.length) notes.push({ kind: 'unknown-setting', plugin: record.name, keys: skipped });
      const merged = { ...current.config, ...config },
        needs = manifest.credentials.filter((c) => c.required && !(c.type === 'secret' ? current.secrets[c.key] : (merged[c.key] ?? '').trim())).map((c) => c.key);
      let enable = false;
      if (item.enabled && !current.enabled) {
        if (needs.length) notes.push({ kind: 'needs-credentials', plugin: record.name, keys: needs });
        else enable = true;
      }
      if (!item.enabled && current.enabled) notes.push({ kind: 'kept-enabled', plugin: record.name });
      let cloud;
      if (typeof item.allowCloud === 'boolean' && item.allowCloud !== current.allowCloud && item.enabled) {
        if (m.role === 'owner') cloud = item.allowCloud;
        else notes.push({ kind: 'cloud-owner', plugin: record.name });
      }
      if (enable || Object.keys(config).length || cloud !== undefined)
        steps.push({ type: 'plugin', plugin: record.name, enabled: current.enabled || enable, enabling: enable, config, ...(cloud === undefined ? {} : { allowCloud: cloud }) });
      if (enable) willBeActive.add(record.name);
      if (item.extra !== undefined && item.extra !== null && item.enabled) {
        if (!record.hooks.importConfig) notes.push({ kind: 'extra-unsupported', plugin: record.name });
        else if (!willBeActive.has(record.name)) notes.push({ kind: 'extra-skipped', plugin: record.name });
        else if (enable) steps.push({ type: 'extra', plugin: record.name, changes: [], notes: [], afterEnable: true });
        else {
          // The plugin itself says what it would do with its part of the file.
          const preview = plain(await guarded(record, t, () => record.hooks.importConfig({ tenant: t, data: plain(item.extra), apply: false }), HOOK_TIMEOUT_MS, '读取插件配置失败')) || {};
          const texts = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, 50).map((x) => x.slice(0, 300)) : []);
          if (texts(preview.changes).length || texts(preview.notes).length) steps.push({ type: 'extra', plugin: record.name, changes: texts(preview.changes), notes: texts(preview.notes) });
        }
      }
    }
    for (const item of data.slots || []) {
      if (!item || typeof item.slot !== 'string' || !SLOT.test(item.slot) || typeof item.plugin !== 'string') bad();
      if (get('SELECT plugin FROM plugin_slot_bindings WHERE tenant=? AND slot=?', t, item.slot)?.plugin === item.plugin) continue;
      const target = byName.get(item.plugin);
      if (target?.status === 'loaded' && willBeActive.has(target.name) && target.manifest.provides.includes(item.slot)) steps.push({ type: 'slot', slot: item.slot, plugin: target.name });
      else notes.push({ kind: 'slot-unavailable', slot: item.slot, plugin: item.plugin.slice(0, 40) });
    }
    return { steps, notes, plan: hash(JSON.stringify([steps, notes])) };
  }
  // Applies a plan the person has seen. Steps run in order and stop at the first failure;
  // each one goes through the same checks and audit records as doing it by hand.
  async function configApply(t, m, u, data, expected) {
    const plan = await configPlan(t, m, data);
    if (plan.plan !== expected) fail(409, '情况在预览之后发生了变化，请重新预览');
    const done = [];
    let failed = null;
    for (const [index, step] of plan.steps.entries()) {
      try {
        const record = byName.get(step.plugin);
        if (step.type === 'plugin') await update(t, m, u, record, { revision: readSettings(t, record).revision, enabled: step.enabled, config: step.config, ...(step.allowCloud === undefined ? {} : { allowCloud: step.allowCloud }) });
        else if (step.type === 'slot') bindSlot(t, u, step.slot, step.plugin);
        else {
          const item = data.plugins.find((x) => x.name === step.plugin);
          await guarded(record, t, () => record.hooks.importConfig({ tenant: t, data: plain(item.extra), apply: true, userId: u.id }), HOOK_TIMEOUT_MS, '导入插件配置失败');
        }
        done.push(index);
      } catch (error) {
        failed = { index, error: Number.isInteger(error?.status) ? String(error.message).slice(0, 300) : '导入时出错' };
        if (!Number.isInteger(error?.status)) console.error(JSON.stringify({ event: 'config_import_failed', error: brief(error) }));
        break;
      }
    }
    operate(member(t, u.id));
    audit(t, u.id, '导入配置：完成 ' + done.length + ' / ' + plan.steps.length + ' 项' + (failed ? '，第 ' + (failed.index + 1) + ' 项失败后停止' : ''));
    for (const record of byName.values()) settingsChanged(t, record);
    return { steps: plan.steps, notes: plan.notes, done, failed };
  }

  // ---- hot-plug packs ----
  // Plugging in and taking out reach every company on this server, so it is for the administrators of the company
  // the server was set up with (the first one), or of the companies the operator named in ZHIZHU_PACK_ADMIN_TENANTS.
  const packAdmins = new Set(packAdminTenants.map(String).filter(Boolean));
  const packAdminTenant = (t) => (packAdmins.size ? packAdmins.has(t) : get('SELECT id FROM tenants ORDER BY rowid LIMIT 1')?.id === t);
  function packAdmin(t, m) {
    owner(m);
    if (!packRoot) fail(409, '这台服务器没有开启扩展包');
    if (!packAdminTenant(t)) fail(403, '装入和卸下扩展包影响这台服务器上的所有企业，只有安装时建立的第一家企业的管理员可以操作');
  }
  let packIssues = [];
  const startOne = (record) => {
    if (record.hooks?.start) Promise.resolve().then(() => record.hooks.start()).catch((error) => console.error(JSON.stringify({ event: 'plugin_failed', plugin: record.name, error: brief(error) })));
  };
  // Looks at the packs folder again. A new folder appears as "not plugged in"; a pack confirmed earlier (its files
  // unchanged) is loaded; a loaded pack whose files changed keeps running the confirmed copy and shows the difference.
  function rescan() {
    if (!packRoot) return;
    const fresh = scanPlugins({ roots, get, packRoot }).filter((r) => r.pack);
    packIssues = fresh.filter((r) => r.duplicate).map((r) => ({ name: r.name, status: r.status, problem: r.problem }));
    const present = new Set();
    for (const found of fresh) {
      if (found.duplicate) continue;
      present.add(found.name);
      const known = byName.get(found.name);
      if (known && !known.pack) continue;
      if (!known) {
        records.push(found);
        byName.set(found.name, found);
        if (found.status === 'pending') { activate(found); startOne(found); }
        continue;
      }
      known.missing = false;
      if (known.status === 'loaded') {
        known.disk = found.digest === known.digest ? null : found;
        continue;
      }
      // A pack that failed to load is tried again only when asked to (or when its files changed).
      if (known.status === 'failed' && found.digest === known.digest && found.status === 'pending') continue;
      Object.assign(known, { dir: found.dir, status: found.status, problem: found.problem, manifest: found.manifest, digest: found.digest, hooks: null, disk: null });
      if (known.status === 'pending') { activate(known); startOne(known); }
    }
    for (const record of [...records]) {
      if (!record.pack || record.duplicate || present.has(record.name)) continue;
      // The folder is gone. A running pack keeps running from its copy until it is taken out or the server restarts.
      if (record.status === 'loaded') { record.missing = true; record.disk = null; continue; }
      records.splice(records.indexOf(record), 1);
      byName.delete(record.name);
    }
  }
  // Whether this process can write into the packs folder. A server that keeps its program read-only (systemd
  // ProtectSystem=strict, a root-owned folder) can still read packs, but a page upload would fail half-way.
  function packFolderWritable() {
    if (!packRoot) return false;
    try { fs.mkdirSync(packRoot, { recursive: true }); fs.accessSync(packRoot, fs.constants.W_OK); return true; }
    catch { return false; }
  }
  const NOT_WRITABLE = '服务器上的扩展包文件夹不能写入，页面上传用不了。请让管理服务器的人把这个文件夹设成知筑可写（做法见 docs/HOT-PLUG.md）。';
  function packsView(t, m) {
    const writable = packFolderWritable();
    return {
      available: !!packRoot,
      folder: packRoot ? path.basename(packRoot) : '',
      admin: !!packRoot && m.role === 'owner' && packAdminTenant(t),
      // Whether a pack may be sent from this page (ZHIZHU_PACK_UPLOAD=off leaves only the folder on the server).
      upload: !!packRoot && packUpload && writable,
      // Uploads are switched on but the folder cannot be written: the page says so instead of failing on send.
      uploadBlocked: !!packRoot && packUpload && !writable,
      packs: records.filter((r) => r.pack && !r.duplicate).map((r) => ({
        name: r.name, status: r.status, problem: r.problem, version: r.manifest?.version ?? '', title: r.manifest?.title ?? null, description: r.manifest?.description ?? null,
        digest: r.digest, missing: !!r.missing,
        // What is in the folder now, when it differs from what is running.
        onDisk: r.disk ? { digest: r.disk.digest, version: r.disk.manifest?.version ?? '', status: r.disk.status, problem: r.disk.manifest ? '' : r.disk.problem } : null,
        companies: get('SELECT COUNT(*) AS n FROM plugin_settings WHERE plugin=? AND enabled=1', r.name).n,
        tables: pluginTables(all, r.name).length,
        declares: r.manifest ? { resources: r.manifest.resources, tools: r.manifest.tools.map((tool) => ({ name: tool.name, title: tool.title, readOnly: tool.readOnly })), requires: r.manifest.requires, provides: r.manifest.provides, events: r.manifest.events.length, pages: r.manifest.pages.length } : null,
      })),
      issues: packIssues,
    };
  }
  async function plugPack(t, m, u, name, body) {
    packAdmin(t, m);
    rate('pack-plug:' + t, 30);
    rescan();
    const record = byName.get(name);
    if (!record?.pack) fail(404, '扩展包不存在');
    if (record.missing) fail(409, '扩展包的文件夹已经不在了');
    if (record.status === 'loaded' && !record.disk) fail(409, '扩展包已经装入');
    const disk = record.status === 'loaded' ? record.disk : record;
    if (!disk.manifest || disk.status === 'incompatible') fail(409, '扩展包不能装入：' + disk.problem);
    // The person confirms the files they were shown, not whatever is in the folder by the time the request arrives.
    if (typeof body.digest !== 'string' || body.digest !== disk.digest) fail(409, '扩展包的文件和页面上显示的不一样了，请重新扫描后再确认');
    const updating = record.status === 'loaded';
    if (updating) await deactivate(record);
    packAdmin(t, member(t, u.id));
    Object.assign(record, { dir: disk.dir, manifest: disk.manifest, digest: disk.digest, status: 'pending', problem: '', hooks: null, disk: null });
    run('INSERT INTO plugin_approvals(plugin,version,digest,approved) VALUES(?,?,?,?) ON CONFLICT(plugin) DO UPDATE SET version=excluded.version,digest=excluded.digest,approved=excluded.approved',
      name, record.manifest.version, record.digest, now());
    activate(record);
    const ok = record.status === 'loaded';
    if (ok) startOne(record);
    audit(t, u.id, (ok ? (updating ? '更新扩展包 ' : '装入扩展包 ') : '装入扩展包失败 ') + name + ' ' + record.manifest.version + '（指纹 ' + record.digest.slice(0, 12) + '）' + (ok ? '' : '：' + record.problem));
    return { ...packsView(t, m), plugged: ok, problem: ok ? '' : record.problem };
  }
  // Everything a pack keeps in the database: its tables and every company's settings for it. Inside a transaction.
  function purgePack(name) {
    const tables = dropPluginTables(db, all, name);
    for (const table of ['plugin_state', 'plugin_settings', 'plugin_health', 'plugin_slot_bindings']) run('DELETE FROM ' + table + ' WHERE plugin=?', name);
    return tables;
  }
  // Taking a pack out. Its settings and data stay unless `purge` is set, so plugging it in again brings every
  // company back to where it was; with `purge` its tables, every company's settings for it and its confirmation go.
  async function unplugPack(t, m, u, name, body) {
    packAdmin(t, m);
    rate('pack-plug:' + t, 30);
    const record = byName.get(name);
    if (!record?.pack) fail(404, '扩展包不存在');
    if (body.confirm !== name) fail(400, '请输入扩展包名称以确认');
    const purge = body.purge === true,
      wasLoaded = record.status === 'loaded';
    if (wasLoaded) await deactivate(record);
    packAdmin(t, member(t, u.id));
    let tables = [];
    transaction(db, () => {
      run('DELETE FROM plugin_approvals WHERE plugin=?', name);
      if (purge) tables = purgePack(name);
    });
    audit(t, u.id, '卸下扩展包 ' + name + (purge ? '，并删除它的数据（' + tables.length + ' 张表和各企业的设置）' : '（数据保留）'));
    rescan();
    return { ...packsView(t, m), unplugged: wasLoaded, purged: purge, tables: tables.length };
  }
  // Sending a pack from the page: the archive is unpacked into the packs folder and nothing else happens. No code of
  // it runs; it shows as "not plugged in" (or, for a pack that is running, as newer files in the folder) until its
  // digest is confirmed. It is the one step here that puts code on the server, so the administrator's password is
  // asked again: a session left open on a desk, or a stolen cookie, is not enough.
  let uploading = false;
  async function uploadPack(t, m, u, body) {
    packAdmin(t, m);
    if (!packUpload) fail(409, '这台服务器没有开启页面上传扩展包');
    if (!packFolderWritable()) fail(409, NOT_WRITABLE);
    rate('pack-upload:' + u.id, 10, 600000);
    const password = get('SELECT password FROM users WHERE id=?', u.id)?.password;
    if (typeof body.currentPassword !== 'string' || !password || !(await passwordCheck(body.currentPassword, password))) fail(401, '请验证当前密码');
    if (typeof body.file !== 'string' || !body.file || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.file)) fail(400, '请选择扩展包的压缩包（.zip）');
    if (uploading) fail(409, '另一个扩展包正在上传，请稍后再试');
    uploading = true;
    let dir = '';
    try {
      const { files, bytes } = await readPackArchive(Buffer.from(body.file, 'base64'), { maxFiles: MAX_FILES, maxBytes: MAX_BYTES });
      let manifest;
      try { manifest = normalizeManifest(JSON.parse(files.find((f) => f.name === 'plugin.json').content.toString('utf8'))); }
      catch (error) { fail(400, 'plugin.json 无效：' + brief(error)); }
      const name = manifest.name;
      if (RESERVED_NAMES.has(name) || BUNDLED.includes(name) || (byName.get(name) && !byName.get(name).pack)) fail(409, '已经有同名的插件，扩展包不能用这个名称');
      if (!satisfies(VERSION, manifest.engine)) fail(409, '扩展包不能装入：需要核心版本 ' + manifest.engine + '，当前为 ' + VERSION);
      // The person and the password are looked at again after the waiting above.
      packAdmin(t, member(t, u.id));
      if (get('SELECT password FROM users WHERE id=?', u.id)?.password !== password) fail(409, '账号已变化，请重新登录');
      dir = incomingDir(name);
      try {
        for (const file of files) {
          const target = path.join(dir, ...file.name.split('/'));
          if (path.relative(dir, target).startsWith('..')) fail(400, '压缩包里有不允许的文件路径');
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, file.content, { mode: 0o644, flag: 'wx' });
        }
      } catch (error) {
        if (['EACCES', 'EPERM', 'EROFS'].includes(error?.code)) fail(409, NOT_WRITABLE);
        throw error;
      }
      const digest = digestDirectory(dir),
        place = path.join(packRoot, name),
        replaced = fs.existsSync(place);
      if (replaced) {
        if (fs.lstatSync(place).isSymbolicLink()) fail(409, '服务器上同名的扩展包文件夹是一个链接，不能从页面替换');
        const old = incomingDir(name);
        fs.renameSync(place, old);
        try { fs.renameSync(dir, place); }
        catch (error) { fs.renameSync(old, place); throw error; }
        fs.rmSync(old, { recursive: true, force: true });
      } else fs.renameSync(dir, place);
      dir = '';
      rescan();
      audit(t, u.id, (replaced ? '上传扩展包（替换文件夹里原有的）' : '上传扩展包 ') + name + ' ' + manifest.version + '（指纹 ' + digest.slice(0, 12) + '，' + files.length + ' 个文件）');
      return { ...packsView(t, m), uploaded: { name, version: manifest.version, digest, files: files.length, bytes, replaced, running: byName.get(name)?.status === 'loaded' } };
    } finally {
      uploading = false;
      if (dir) try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* swept at the next start */ }
    }
  }
  // Removing a pack's folder from the server. Only for a pack that is not plugged in; its data stays unless `purge`.
  async function removePack(t, m, u, name, body) {
    packAdmin(t, m);
    rate('pack-plug:' + t, 30);
    rescan();
    const record = byName.get(name);
    if (!record?.pack) fail(404, '扩展包不存在');
    if (body.confirm !== name) fail(400, '请输入扩展包名称以确认');
    if (record.status === 'loaded' || record.status === 'stopping') fail(409, '扩展包正在运行，请先卸下再删除它的文件');
    const place = path.join(packRoot, name);
    if (record.dir !== place || !fs.existsSync(place)) fail(409, '扩展包的文件夹已经不在了');
    const purge = body.purge === true;
    const trash = incomingDir(name);
    fs.mkdirSync(incomingRoot, { recursive: true });
    fs.renameSync(place, trash);
    fs.rmSync(trash, { recursive: true, force: true });
    let tables = [];
    transaction(db, () => {
      run('DELETE FROM plugin_approvals WHERE plugin=?', name);
      if (purge) tables = purgePack(name);
    });
    audit(t, u.id, '删除扩展包的文件 ' + name + (purge ? '，并删除它的数据（' + tables.length + ' 张表和各企业的设置）' : '（数据保留）'));
    rescan();
    return { ...packsView(t, m), removed: true, purged: purge, tables: tables.length };
  }
  async function packRoutes({ t, m, u, method, p, body }) {
    const name = p[5], action = p[6];
    if (!name && method === 'GET') { operate(m); return packsView(t, m); }
    if (name === 'scan' && !action && method === 'POST') {
      operate(m);
      rate('pack-scan:' + t, 30);
      rescan();
      return packsView(t, m);
    }
    if (name === 'upload' && !action && method === 'POST') return uploadPack(t, m, u, body || {});
    if (name && action === 'plug' && !p[7] && method === 'POST') return plugPack(t, m, u, name, body || {});
    if (name && action === 'remove' && !p[7] && method === 'POST') return removePack(t, m, u, name, body || {});
    if (name && action === 'unplug' && !p[7] && method === 'POST') return unplugPack(t, m, u, name, body || {});
    return undefined;
  }

  async function routes({ t, m, u, method, p, body, req }) {
    const name = p[4],
      action = p[5];
    if (name === 'packs') return packRoutes({ t, m, u, method, p, body });
    if (!name) {
      if (method !== 'GET') return undefined;
      operate(m);
      // A pack that is not plugged in is shown with the packs, not among the installed plugins.
      return { coreVersion: VERSION, plugins: records.filter((r) => !r.duplicate && !(r.pack && r.status !== 'loaded')).map((r) => describe(t, r, m)), slots: slotsView(t) };
    }
    if (name === 'pages' && !action && method === 'GET') {
      const rank = AUDIENCES.indexOf(m.role),
        out = [],
        // The plugin may leave out a page that this company cannot use yet. Only the menu: opening it is not blocked.
        local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req?.headers?.host || ''),
        shown = (record, page) => { try { return record.hooks.showPage?.({ tenant: t, asset: page.asset, local }) !== false; } catch { return true; } };
      for (const record of byName.values())
        if (active(t, record))
          for (const page of record.manifest.pages)
            if (page.menu !== false && shown(record, page) && rank >= AUDIENCES.indexOf(page.audience)) out.push({ plugin: record.name, href: '/plugins/' + record.name + '/' + page.asset, title: page.title, ...(page.about ? { about: page.about } : {}) });
      return out;
    }
    if (name === 'tools' && !action && method === 'GET') return toolList(t, m);
    if (name === 'slots') {
      if (!action || p[6] || method !== 'PUT') return undefined;
      operate(m);
      if (body.plugin !== null && typeof body.plugin !== 'string') fail(400, '所选插件未启用或不提供这类数据');
      bindSlot(t, u, action, body.plugin);
      return { slots: slotsView(t) };
    }
    if (name === 'check') {
      if (action || method !== 'POST') return undefined;
      operate(m);
      rate('plugin-check:' + t, 5);
      const results = [];
      // One after another: a slow system should not be hit by several checks at once.
      for (const record of byName.values()) {
        if (!active(t, record) || !record.hooks.testConnection) continue;
        try { results.push({ plugin: record.name, ...(await checkConnection(t, record)) }); }
        catch (error) { results.push({ plugin: record.name, ok: false, message: health(t, record)?.message || '' }); }
      }
      operate(member(t, u.id));
      return { results };
    }
    const record = byName.get(name);
    if (!record) fail(404, '插件不存在');
    // The language of the page that switched a plugin on (none without the header): a plugin may use it for its defaults.
    if (!action && method === 'PUT') { const accept = String(req?.headers?.['accept-language'] || ''); return update(t, m, u, record, body, accept.startsWith('ja') ? 'ja' : accept.startsWith('en') ? 'en' : accept.startsWith('zh') ? 'zh-CN' : ''); }
    if (action === 'tools' && p[6] && !p[7] && method === 'POST') return callTool(t, m, u, record, p[6], body);
    if (action === 'test' && method === 'POST') {
      operate(m);
      if (!active(t, record)) fail(409, '插件未启用');
      if (!record.hooks.testConnection) fail(409, '该插件不提供连接测试');
      rate('plugin-test:' + t, 10);
      const result = await checkConnection(t, record);
      operate(member(t, u.id));
      return { ok: true, ...(result.message ? { message: result.message } : {}) };
    }
    if (action === 'data' && method === 'DELETE') {
      owner(m);
      if (record.status !== 'loaded' || !record.hooks.purgeTenant) fail(409, '该插件不支持清除数据');
      if (readSettings(t, record).enabled) fail(409, '请先停用插件再清除数据');
      if (body.confirm !== record.name) fail(400, '请输入插件名称以确认清除');
      await guarded(record, t, () => record.hooks.purgeTenant({ tenant: t, userId: u.id }), HOOK_TIMEOUT_MS, '清除插件数据失败');
      owner(member(t, u.id));
      audit(t, u.id, '清除插件数据 ' + record.name);
      return { ok: true };
    }
    return undefined;
  }

  return {
    routes,
    // Register plugin-owned API resources next to the core ones.
    mount(workspaces) {
      if (workspaces.has('plugins')) throw Error('plugins 接口已被占用');
      for (const [resource, record] of [...byResource]) {
        if (!workspaces.has(resource)) { workspaces.set(resource, dispatch); continue; }
        for (const owned of record.manifest.resources) byResource.delete(owned);
        for (const route of [...assets.keys()]) if (route.startsWith('/plugins/' + record.name + '/')) assets.delete(route);
        stop(record, '接口名已被核心占用：' + resource);
      }
      workspaces.set('plugins', routes);
      mounted = workspaces;
    },
    asset: (pathname) => assets.get(pathname),
    agentTools,
    writeTool,
    writeTools,
    prepareApproved,
    slots: slotsView,
    // Events a task of this company can start on.
    events: (t) => [...byName.values()].filter((r) => active(t, r)).flatMap((r) => r.manifest.events.map((e) => ({ id: 'plugin:' + r.name + ':' + e.name, plugin: r.name, pluginTitle: r.manifest.title, name: e.name, title: e.title }))),
    // For the maintenance console: state of every plugin folder, without settings.
    overview: (t) =>
      records.filter((r) => !r.duplicate).map((r) => ({
        name: r.name, bundled: r.bundled, status: r.status, problem: r.problem, version: r.manifest?.version ?? '', engine: r.manifest?.engine ?? '', type: r.manifest?.type ?? '',
        title: r.manifest?.title ?? null, enabled: !!r.manifest && active(t, r), unmet: r.manifest && active(t, r) ? unmet(t, r) : [],
        // Only the outcome: the message of a connection test is written by the plugin and may name an address.
        health: r.status === 'loaded' && health(t, r) ? { ok: health(t, r).ok, checked: health(t, r).checked } : null, canTest: !!r.hooks?.testConnection,
      })),
    // Would each installed plugin still load on another core version?
    compatibility: (version) =>
      records.filter((r) => !r.duplicate && r.manifest).map((r) => ({ name: r.name, bundled: r.bundled, version: r.manifest.version, engine: r.manifest.engine, title: r.manifest.title, compatible: satisfies(version, r.manifest.engine) })),
    configExport,
    configPlan,
    configApply,
    operatorResources: () => new Set([...byName.values()].filter((r) => r.status === 'loaded').flatMap((r) => r.hooks.operatorResources || [])),
    // Folded into the engine fingerprint: changing a loaded plugin invalidates acceptance.
    // A pack is left out: it is plugged in and out while the server runs, and it only matters to the companies that
    // switched it on, whose acceptance records carry it through traceMetadata below.
    fingerprint: (base) => hash(JSON.stringify([base, [...byName.values()].filter((r) => r.status === 'loaded' && !r.pack).map((r) => [r.name, r.digest])])),
    // Recorded with request traces and release acceptance for this tenant.
    traceMetadata(t) {
      const out = {},
        enabled = {},
        sources = {};
      for (const record of byName.values()) {
        if (record.status !== 'loaded') continue;
        const s = readSettings(t, record);
        if (!s.enabled) continue;
        enabled[record.name] = { version: record.manifest.version, revision: s.revision, ...(record.pack ? { digest: record.digest.slice(0, 12) } : {}) };
        // Which plugin each needed data category is read from: a change of source invalidates acceptance.
        for (const slot of record.manifest.requires) sources[slot] = resolveSlot(t, slot).provider?.name ?? null;
        if (!record.hooks.traceMetadata) continue;
        try {
          const extra = record.hooks.traceMetadata(t);
          if (extra && typeof extra === 'object' && !Array.isArray(extra)) Object.assign(out, JSON.parse(JSON.stringify(extra)));
        } catch (error) { console.error(JSON.stringify({ event: 'plugin_failed', plugin: record.name, error: brief(error) })); }
      }
      return { ...out, plugins: enabled, ...(Object.keys(sources).length ? { slots: sources } : {}) };
    },
    status: () => records.map((r) => ({ name: r.name, bundled: r.bundled, status: r.status, problem: r.problem, version: r.manifest?.version, digest: r.digest })),
    // Key figures every enabled plugin reports for the dashboard, as the person looking may see them.
    // Each item: { id, title: {locale: text}, value, unit?, tone?: 'good'|'warn'|'bad', series?: [{ label, value }], kind?: 'bar'|'line' }.
    async metrics(t, m) {
      const out = [];
      for (const record of byName.values()) {
        if (!active(t, record) || !record.hooks.metrics) continue;
        try {
          const items = await guarded(record, t, () => record.hooks.metrics({ tenant: t, member: { role: m.role, user: m.user } }), HOOK_TIMEOUT_MS, '插件指标读取失败');
          if (Array.isArray(items)) for (const item of items.slice(0, 20)) out.push({ ...JSON.parse(JSON.stringify(item)), plugin: record.name, pluginTitle: record.manifest.title });
        } catch (error) {
          out.push({ id: record.name + ':error', plugin: record.name, pluginTitle: record.manifest.title, error: Number.isInteger(error?.status) ? error.message : '插件指标读取失败' });
        }
      }
      return out;
    },
    // Every plugin tool id ('plugin:<name>:<tool>') a company could give its assistants now.
    // Of these plugins, the switched-on ones whose data may not go to a cloud model (their titles).
    // A4: the tools this member may use, a plugin's cloud setting, and one call as from the plugins page.
    toolsFor: (t, m) => toolList(t, m),
    cloudAllowedFor: (t, name) => { const record = byName.get(name); return !!record && active(t, record) && cloudAllowed(t, record); },
    useTool: (t, m, u, name, tool, args) => { const record = byName.get(name); if (!record) fail(404, '工具不存在'); return callTool(t, m, u, record, tool, { arguments: args }); },
    cloudBlocked: (t, names) => names.map((name) => byName.get(name)).filter((r) => r && active(t, r) && !cloudAllowed(t, r)).map((r) => r.manifest.title || { 'zh-CN': r.name }),
    agentToolIds: (t) => [...byName.values()].filter((r) => active(t, r) && !unmet(t, r).length).flatMap((r) => r.manifest.tools.map((tool) => 'plugin:' + r.name + ':' + tool.name)),
    // Switches a plugin on for a company, as the administrator would on the plugins page. Returns false when it already was.
    async enable(t, u, name, lang = '') {
      const record = byName.get(name);
      if (!record || record.status !== 'loaded') fail(409, '插件未通过加载检查，不能启用：' + name);
      const current = readSettings(t, record);
      if (current.enabled) return false;
      await update(t, member(t, u.id), u, record, { revision: current.revision, enabled: true }, lang);
      return true;
    },
    // One request to a plugin's own interface, made on behalf of a signed-in person (industry packs).
    async call(t, u, resource, method, path = [], body = {}, query = {}) {
      const m = member(t, u.id), url = new URL('http://internal/');
      for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v));
      return dispatch({ t, m, u, method, p: ['api', 'workspaces', t, resource, ...path], body, url, resource });
    },
    // What the plugins switched on for this company say goes stale (docs/RENEWALS.md): each answers with a list of
    // { id, title, checked, everyDays, note?, link? }. The answer is checked by the one who uses it; a plugin that
    // throws is skipped.
    // Customer and supplier names each plugin holds, for the privacy shield only (modules/shield/names.mjs).
    // A bundled plugin that holds such names but is not loaded (its start failed, say) is listed all the same, and
    // reading it fails: otherwise its names would go out unmasked without anybody noticing.
    partyNames: (t, hints) => [...byName.values()].filter((r) => r.bundled && (r.status === 'loaded' ? r.hooks?.partyNames : PARTY_PLUGINS.includes(r.name))).map((r) => ({ plugin: r.name,
      read: () => { if (r.status !== 'loaded') throw Object.assign(Error('plugin not loaded'), { code: 'PLUGIN_NOT_LOADED' }); return r.hooks.partyNames({ tenant: t, ...hints }); } })),
    renewals: (t) => [...byName.values()].filter((r) => active(t, r) && r.hooks?.renewals).flatMap((r) => {
      try { return [{ plugin: r.name, title: r.manifest.title, items: r.hooks.renewals({ tenant: t }) }]; }
      catch (error) { console.error(JSON.stringify({ event: 'plugin_failed', plugin: r.name, hook: 'renewals', error: brief(error) })); return []; }
    }),
    // The company templates of the plugins that are loaded now (a pack taken out takes its template with it).
    templates: () => [...byName.values()].filter((r) => r.status === 'loaded' && r.hooks?.template).map((r) => ({ plugin: r.name, pluginTitle: r.manifest.title, version: r.manifest.version, pack: !!r.pack, template: r.hooks.template })),
    // Whether a plugin is loaded and switched on for this company.
    enabled: (t, name) => { const record = byName.get(name); return !!record && active(t, record); },
    webhook,
    // Called once the whole application is assembled: plugins that keep connections open them now.
    start() {
      for (const record of byName.values())
        if (record.status === 'loaded' && record.hooks.start)
          Promise.resolve().then(() => record.hooks.start()).catch((error) => console.error(JSON.stringify({ event: 'plugin_failed', plugin: record.name, error: brief(error) })));
    },
    async close() {
      await Promise.allSettled([...byName.values()].filter((r) => r.hooks?.close).map((r) => Promise.resolve().then(() => r.hooks.close())));
      for (const record of byName.values()) if (record.pack) unstage(record);
      try { if (stageRoot && !fs.readdirSync(stageRoot).length) fs.rmdirSync(stageRoot); } catch { /* another process is using it, or it was never made */ }
    },
    packs: { scan: rescan, view: packsView },
  };
}
