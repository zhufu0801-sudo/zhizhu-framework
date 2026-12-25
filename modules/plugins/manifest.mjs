// Plugin manifest (plugin.json) validation. The manifest is plain data so
// that an unapproved plugin can be listed without running any of its code.
import { schemaCheck } from './tool-schema.mjs';

export const MANIFEST_VERSION = 1;
export const LOCALES = Object.freeze(['zh-CN', 'ja', 'en']);
export const TYPES = Object.freeze(['datasource', 'feature', 'channel']);
export const AUDIENCES = Object.freeze(['member', 'editor', 'owner']);
export const CREDENTIAL_TYPES = Object.freeze(['text', 'url', 'secret']);

export const NAME = /^[a-z](?:-?[a-z0-9]){1,39}$/;
const SEMVER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const SLOT = /^[a-z][a-z0-9_]{0,39}$/;
const KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const TOOL = /^[a-z][a-z0-9_]{1,63}$/;
const ASSET = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*\.(?:html|js|css)$/;
const FIELDS = new Set([
  'manifest', 'name', 'version', 'engine', 'type', 'title', 'description', 'license',
  'defaultEnabled', 'provides', 'requires', 'uses', 'credentials', 'resources', 'pages', 'assets',
  'tools', 'schemaVersion', 'events',
]);

function bad(message) {
  throw Error(message);
}
function only(value, allowed, where) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad(where + ' 应为对象');
  for (const key of Object.keys(value)) if (!allowed.has(key)) bad(where + ' 含未知字段 ' + key);
}
function list(value, max, where) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) bad(where + ' 应为不超过 ' + max + ' 项的数组');
  return value;
}
function unique(values, where) {
  if (new Set(values).size !== values.length) bad(where + ' 存在重复项');
  return values;
}
function localized(value, max, where, required = true) {
  if (value === undefined && !required) return undefined;
  only(value, new Set(LOCALES), where);
  for (const locale of LOCALES) {
    const text = value[locale];
    if (text === undefined) continue;
    if (typeof text !== 'string' || !text.trim() || text.length > max)
      bad(where + ' 的 ' + locale + ' 文案为空或超长');
  }
  if (typeof value['zh-CN'] !== 'string') bad(where + ' 至少需要 zh-CN 文案');
  return Object.fromEntries(LOCALES.filter((l) => value[l] !== undefined).map((l) => [l, value[l].trim()]));
}

function parseVersion(text) {
  const match = SEMVER.exec(text);
  return match ? match.slice(1).map(Number) : null;
}
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}
// Range: space-separated comparators, e.g. ">=0.19.0 <1.0.0". All must hold.
export function parseRange(range) {
  if (typeof range !== 'string' || !range.trim() || range.length > 100) return null;
  const parts = range.trim().split(/\s+/);
  if (parts.length > 4) return null;
  const out = [];
  for (const part of parts) {
    const match = /^(>=|<=|>|<|=)?(.+)$/.exec(part);
    const version = match && parseVersion(match[2]);
    if (!version) return null;
    out.push([match[1] || '=', version]);
  }
  return out;
}
export function satisfies(version, range) {
  const v = parseVersion(version),
    comparators = parseRange(range);
  if (!v || !comparators) return false;
  return comparators.every(([op, target]) => {
    const c = compare(v, target);
    return op === '>=' ? c >= 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : op === '<' ? c < 0 : c === 0;
  });
}

export function normalizeManifest(raw, folder) {
  only(raw, FIELDS, 'plugin.json');
  if (raw.manifest !== MANIFEST_VERSION) bad('manifest 版本不受支持，当前为 ' + MANIFEST_VERSION);
  if (typeof raw.name !== 'string' || !NAME.test(raw.name)) bad('name 须为 2–40 位小写字母、数字或单个连字符');
  if (folder !== undefined && raw.name !== folder) bad('name 必须与插件文件夹名一致');
  if (typeof raw.version !== 'string' || !parseVersion(raw.version)) bad('version 须为 x.y.z');
  if (!parseRange(raw.engine)) bad('engine 须为核心版本范围，例如 ">=0.19.0 <1.0.0"');
  if (!TYPES.includes(raw.type)) bad('type 须为 ' + TYPES.join(' / '));
  if (raw.license !== undefined && (typeof raw.license !== 'string' || !raw.license.trim() || raw.license.length > 60))
    bad('license 为空或超长');
  if (raw.defaultEnabled !== undefined && typeof raw.defaultEnabled !== 'boolean') bad('defaultEnabled 须为布尔值');
  const schemaVersion = raw.schemaVersion ?? 1;
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion < 1 || schemaVersion > 100000) bad('schemaVersion 须为正整数');

  const slots = (value, where) =>
    unique(list(value, 20, where).map((slot) => (typeof slot === 'string' && SLOT.test(slot) ? slot : bad(where + ' 名称无效'))), where);
  const assets = unique(
    list(raw.assets, 64, 'assets').map((asset) => (typeof asset === 'string' && asset.length <= 120 && ASSET.test(asset) ? asset : bad('assets 仅允许小写路径的 html / js / css 文件'))),
    'assets',
  );
  const resources = unique(
    list(raw.resources, 8, 'resources').map((name) => (typeof name === 'string' && NAME.test(name) ? name : bad('resources 名称无效'))),
    'resources',
  );
  const credentials = list(raw.credentials, 16, 'credentials').map((item, index) => {
    const where = 'credentials[' + index + ']';
    only(item, new Set(['key', 'type', 'required', 'label', 'help']), where);
    if (typeof item.key !== 'string' || !KEY.test(item.key)) bad(where + '.key 无效');
    if (!CREDENTIAL_TYPES.includes(item.type)) bad(where + '.type 须为 ' + CREDENTIAL_TYPES.join(' / '));
    if (item.required !== undefined && typeof item.required !== 'boolean') bad(where + '.required 须为布尔值');
    return {
      key: item.key,
      type: item.type,
      required: item.required === true,
      label: localized(item.label, 80, where + '.label'),
      ...(item.help === undefined ? {} : { help: localized(item.help, 300, where + '.help') }),
    };
  });
  unique(credentials.map((c) => c.key), 'credentials');
  const pages = list(raw.pages, 8, 'pages').map((item, index) => {
    const where = 'pages[' + index + ']';
    only(item, new Set(['asset', 'title', 'audience', 'about', 'menu']), where);
    if (!assets.includes(item.asset) || !item.asset.endsWith('.html')) bad(where + '.asset 须是 assets 中的 html 文件');
    const audience = item.audience ?? 'owner';
    if (!AUDIENCES.includes(audience)) bad(where + '.audience 须为 ' + AUDIENCES.join(' / '));
    if (item.menu !== undefined && typeof item.menu !== 'boolean') bad(where + '.menu 须为布尔值');
    // about: one sentence saying what one does on the page, shown on the start page. menu: false keeps a page that
    // is only reached from another page (a confirmation, a printout) out of the menu.
    const about = localized(item.about, 120, where + '.about', false);
    return { asset: item.asset, title: localized(item.title, 80, where + '.title'), audience, ...(about ? { about } : {}), ...(item.menu === false ? { menu: false } : {}) };
  });
  const tools = list(raw.tools, 32, 'tools').map((item, index) => {
    const where = 'tools[' + index + ']';
    only(item, new Set(['name', 'title', 'description', 'readOnly', 'access', 'inputSchema', 'timeoutMs', 'external']), where);
    if (typeof item.name !== 'string' || !TOOL.test(item.name)) bad(where + '.name 无效');
    if (typeof item.readOnly !== 'boolean') bad(where + '.readOnly 必须明确声明只读或写操作');
    if (typeof item.description !== 'string' || !item.description.trim() || item.description.length > 2000)
      bad(where + '.description 为空或超长');
    const access = item.access ?? 'admin';
    if (!['all', 'admin'].includes(access)) bad(where + '.access 须为 all / admin');
    if (item.external !== undefined && typeof item.external !== 'boolean') bad(where + '.external 须为布尔值');
    const timeoutMs = item.timeoutMs ?? 15000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) bad(where + '.timeoutMs 须在 1000–60000');
    try {
      schemaCheck(item.inputSchema);
    } catch (error) {
      bad(where + '.inputSchema：' + error.message);
    }
    return {
      name: item.name,
      title: localized(item.title, 80, where + '.title'),
      description: item.description.trim(),
      readOnly: item.readOnly,
      access,
      // true: the tool sends its arguments to a system outside the company.
      external: item.external === true,
      inputSchema: item.inputSchema,
      timeoutMs,
    };
  });
  unique(tools.map((t) => t.name), 'tools');
  // Things the plugin can report so that tasks may start on them. An event is a bare signal without data.
  const events = list(raw.events, 16, 'events').map((item, index) => {
    const where = 'events[' + index + ']';
    only(item, new Set(['name', 'title', 'notify', 'urgent']), where);
    if (typeof item.name !== 'string' || !TOOL.test(item.name)) bad(where + '.name 无效');
    if (item.notify !== undefined && typeof item.notify !== 'boolean') bad(where + '.notify 须为布尔值');
    if (item.urgent !== undefined && typeof item.urgent !== 'boolean') bad(where + '.urgent 须为布尔值');
    // notify: false — a signal for tasks and flows only, too frequent to put in people's bell.
    // urgent: true — sent by email, push and webhook at once; otherwise it waits for the morning digest.
    return { name: item.name, title: localized(item.title, 80, where + '.title'), notify: item.notify !== false, urgent: item.urgent === true };
  });
  unique(events.map((e) => e.name), 'events');

  const uses = slots(raw.uses, 'uses');
  if (uses.some((slot) => slots(raw.requires, 'requires').includes(slot))) bad('uses 与 requires 不能列同一类数据');
  return Object.freeze({
    manifest: MANIFEST_VERSION,
    name: raw.name,
    version: raw.version,
    engine: raw.engine.trim(),
    type: raw.type,
    title: localized(raw.title, 80, 'title'),
    description: localized(raw.description, 400, 'description', false) || {},
    license: raw.license?.trim() || '',
    defaultEnabled: raw.defaultEnabled === true,
    provides: slots(raw.provides, 'provides'),
    requires: slots(raw.requires, 'requires'),
    // Categories the plugin reads when the company has a source for them and does without otherwise:
    // a missing one hides nothing, the plugin asks slots.ready() before each use.
    uses,
    credentials,
    resources,
    pages,
    assets,
    tools,
    events,
    schemaVersion,
  });
}
