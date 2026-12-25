// Hot-plug packs: a third-party plugin dropped into the packs folder is plugged in and taken out while the server
// runs. Everything here is a fixture written into a temporary folder; nothing real is read or changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { harness } from './helpers/agent.mjs';
import { digestDirectory } from '../modules/plugins/service.mjs';

const title = (text) => ({ 'zh-CN': text, ja: text, en: text });
const manifest = (version, extra = {}) => ({
  manifest: 1, name: 'fixture-pack', version, engine: '>=0.19.0 <1.0.0', type: 'feature', title: title('示例扩展包'), description: title('测试用'),
  resources: ['fixturepack'], assets: ['index.html'], pages: [{ asset: 'index.html', audience: 'member', title: title('示例页') }],
  tools: [{ name: 'fixture_count', title: title('数一数'), description: 'count', readOnly: true, access: 'all', inputSchema: { type: 'object', additionalProperties: false, properties: {} } }],
  ...extra,
});
// The marker file gets a line each time the code is executed (loaded), so the test can tell when that happened.
const code = (marker, label) => `
import fs from 'node:fs';
fs.appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(label)} + '\\n');
let timer = null;
export function install(ctx) {
  ctx.store.define('notes', { id: 'TEXT', tenant: 'TEXT', body: 'TEXT' }, { primaryKey: ['id'], notNull: ['tenant'] });
  const count = (tenant) => ctx.store.count('notes', { tenant });
  return {
    routes: {
      fixturepack(request) {
        if (request.method === 'POST') ctx.store.insert('notes', { id: ctx.id(), tenant: request.tenant, body: String(request.body.body || '') });
        return { label: ${JSON.stringify(label)}, count: count(request.tenant), company: ctx.company(request.tenant), model: ctx.model.state(request.tenant), keys: Object.keys(ctx).sort() };
      },
    },
    tools: { fixture_count: ({ tenant }) => ({ count: count(tenant) }) },
    start() { timer = setInterval(() => {}, 60000); },
    close() { clearInterval(timer); fs.appendFileSync(${JSON.stringify(marker)}, 'closed ' + ${JSON.stringify(label)} + '\\n'); },
  };
}`;
function writePack(packs, folder, json, source, page = '<!doctype html><title>pack</title>') {
  const dir = path.join(packs, folder);
  fs.mkdirSync(path.join(dir, 'public'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify(json));
  fs.writeFileSync(path.join(dir, 'plugin.mjs'), source);
  fs.writeFileSync(path.join(dir, 'public', 'index.html'), page);
  return dir;
}

async function setup(t) {
  const packs = fs.mkdtempSync(path.join(os.tmpdir(), 'packs-'));
  t.after(() => fs.rmSync(packs, { recursive: true, force: true }));
  const h = await harness(t, { grounded: false, app: { packsDir: packs } });
  const P = h.base + '/plugins/packs',
    marker = path.join(h.dir, 'loaded.txt'),
    lines = () => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim().split('\n') : []),
    pack = async (who = 'owner') => (await h.call(who, P)).packs.find((x) => x.name === 'fixture-pack'),
    page = async () => (await fetch(h.url('/plugins/fixture-pack/index.html'))).status;
  return { h, packs, P, marker, lines, pack, page };
}

test('装入：放进文件夹后扫描、核对指纹装入，不用重启就能用；文件改了仍跑确认过的那份，再确认才更新', async (t) => {
  const { h, packs, P, marker, lines, pack, page } = await setup(t);
  const view = await h.call('owner', P);
  assert.deepEqual([view.available, view.admin, view.packs.length], [true, true, 0]);

  // In the folder, not plugged in: listed from the manifest alone, none of its code has run.
  writePack(packs, 'fixture-pack', manifest('1.0.0'), code(marker, 'v1'));
  const found = (await h.call('owner', P + '/scan', 'POST', {})).packs[0];
  assert.deepEqual([found.name, found.status, found.version, found.companies, found.tables], ['fixture-pack', 'unapproved', '1.0.0', 0, 0]);
  assert.deepEqual(found.declares.tools.map((x) => [x.name, x.readOnly]), [['fixture_count', true]]);
  assert.deepEqual(lines(), []);
  assert.equal(await page(), 404);
  await h.call('owner', h.base + '/fixturepack', 'GET', undefined, 404);

  // The digest confirmed has to be the one on disk now.
  await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: 'x'.repeat(64) }, 409);
  await h.call('owner', P + '/fixture-pack/plug', 'POST', {}, 409);
  assert.deepEqual(lines(), []);
  const plugged = await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: found.digest });
  assert.deepEqual([plugged.plugged, plugged.packs[0].status], [true, 'loaded']);
  assert.deepEqual(lines(), ['v1']);
  await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: found.digest }, 409);

  // Loaded for the server, off for each company until its administrator switches it on.
  assert.equal(await page(), 200);
  await h.call('owner', h.base + '/fixturepack', 'GET', undefined, 409);
  await h.call('owner', h.base + '/plugins/fixture-pack', 'PUT', { revision: 0, enabled: true });
  const first = await h.call('member', h.base + '/fixturepack', 'POST', { body: 'one' });
  assert.deepEqual([first.label, first.count, first.company, first.model.available, first.model.reason], ['v1', 1, 'fixture', false, 'notConfigured']);
  // A pack gets the restricted context: no database, no vault, no core.
  assert.deepEqual(first.keys, ['audit', 'company', 'coreVersion', 'events', 'fail', 'id', 'log', 'model', 'now', 'plugin', 'settings', 'slots', 'store']);
  assert.equal(first.model.conf, undefined);
  assert.deepEqual((await h.call('member', h.base + '/plugins/fixture-pack/tools/fixture_count', 'POST', { arguments: {} })).result, { count: 1 });
  assert((await h.call('member', h.base + '/plugins/pages')).some((x) => x.plugin === 'fixture-pack'));
  assert.equal((await pack()).companies, 1);

  // The files change on disk: the running pack is the copy that was confirmed, and says so.
  writePack(packs, 'fixture-pack', manifest('1.1.0'), code(marker, 'v2'), '<!doctype html><title>pack v2</title>');
  const changed = (await h.call('owner', P + '/scan', 'POST', {})).packs[0];
  assert.deepEqual([changed.status, changed.version, changed.onDisk.version, changed.onDisk.digest !== changed.digest], ['loaded', '1.0.0', '1.1.0', true]);
  assert.equal((await h.call('member', h.base + '/fixturepack')).label, 'v1');
  assert.equal(await (await fetch(h.url('/plugins/fixture-pack/index.html'))).text(), '<!doctype html><title>pack</title>');
  await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: changed.digest }, 409);
  // Confirming the new files swaps the code in without a restart; what the pack stored is still there.
  const updated = await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: changed.onDisk.digest });
  assert.deepEqual([updated.plugged, updated.packs[0].version, updated.packs[0].onDisk], [true, '1.1.0', null]);
  assert.deepEqual(lines(), ['v1', 'closed v1', 'v2']);
  assert.deepEqual([(await h.call('member', h.base + '/fixturepack')).label, (await h.call('member', h.base + '/fixturepack')).count], ['v2', 1]);
  assert.equal(await (await fetch(h.url('/plugins/fixture-pack/index.html'))).text(), '<!doctype html><title>pack v2</title>');

  // The folder is taken away while the pack runs: it keeps running until it is taken out.
  fs.renameSync(path.join(packs, 'fixture-pack'), path.join(h.dir, 'moved-away'));
  const gone = (await h.call('owner', P + '/scan', 'POST', {})).packs[0];
  assert.deepEqual([gone.status, gone.missing], ['loaded', true]);
  assert.equal((await h.call('member', h.base + '/fixturepack')).label, 'v2');
  await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: gone.digest }, 409);
  fs.renameSync(path.join(h.dir, 'moved-away'), path.join(packs, 'fixture-pack'));
  assert.equal((await h.call('owner', P + '/scan', 'POST', {})).packs[0].missing, false);

  // A confirmed pack is loaded again when the server starts; the private copies are cleared when it stops.
  await h.restart();
  assert.deepEqual([(await pack()).status, (await h.call('member', h.base + '/fixturepack')).count], ['loaded', 1]);
  assert.deepEqual(lines().slice(-2), ['closed v2', 'v2']);
  assert.equal(fs.readdirSync(path.join(packs, '.loaded')).length, 1);
});

test('卸下：保留数据时装回来和原来一样；连数据一起卸下时表和各企业的设置都没了', async (t) => {
  const { h, packs, P, marker, lines, pack, page } = await setup(t);
  writePack(packs, 'fixture-pack', manifest('1.0.0'), code(marker, 'v1'));
  const digest = (await h.call('owner', P + '/scan', 'POST', {})).packs[0].digest;
  await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest });
  await h.call('owner', h.base + '/plugins/fixture-pack', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/fixturepack', 'POST', { body: 'kept' });
  assert.equal((await pack()).tables, 1);

  // Taking it out needs its name typed; then its interface, page and tool are gone at once.
  await h.call('owner', P + '/fixture-pack/unplug', 'POST', { confirm: 'wrong' }, 400);
  const out = await h.call('owner', P + '/fixture-pack/unplug', 'POST', { confirm: 'fixture-pack' });
  assert.deepEqual([out.unplugged, out.purged, out.packs[0].status, out.packs[0].tables], [true, false, 'unapproved', 1]);
  assert.deepEqual(lines(), ['v1', 'closed v1']);
  assert.equal(await page(), 404);
  await h.call('owner', h.base + '/fixturepack', 'GET', undefined, 404);
  await h.call('member', h.base + '/plugins/fixture-pack/tools/fixture_count', 'POST', { arguments: {} }, 404);
  assert(!(await h.call('member', h.base + '/plugins/pages')).some((x) => x.plugin === 'fixture-pack'));
  assert(!(await h.call('owner', h.base + '/plugins/tools')).some((x) => x.plugin === 'fixture-pack'));
  // It stays out across a restart: the confirmation went with it.
  await h.restart();
  assert.equal((await pack()).status, 'unapproved');
  assert.equal(lines().length, 2);

  // Plugged in again: the company still has it switched on and its data is where it was.
  await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest });
  assert.deepEqual([(await h.call('owner', h.base + '/fixturepack')).count, (await pack()).companies], [1, 1]);

  // With its data: tables, every company's settings and the confirmation go.
  const purged = await h.call('owner', P + '/fixture-pack/unplug', 'POST', { confirm: 'fixture-pack', purge: true });
  assert.deepEqual([purged.purged, purged.tables, purged.packs[0].tables, purged.packs[0].companies], [true, 1, 0, 0]);
  assert.equal(h.db().prepare("SELECT COUNT(*) AS n FROM plugin_settings WHERE plugin='fixture-pack'").get().n, 0);
  assert.equal(h.db().prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'plg_fixture_pack%'").get().n, 0);
  await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest });
  await h.call('owner', h.base + '/fixturepack', 'GET', undefined, 409);
  await h.call('owner', h.base + '/plugins/fixture-pack', 'PUT', { revision: 0, enabled: true });
  assert.equal((await h.call('owner', h.base + '/fixturepack')).count, 0);
  // Every step is in the company's audit trail.
  const audit = h.db().prepare("SELECT action FROM audits WHERE tenant=? AND action LIKE '%扩展包%' ORDER BY rowid").all(h.tenant).map((x) => x.action);
  assert.deepEqual(audit.map((x) => x.split(' ')[0].replace(/（.*/, '')), ['装入扩展包', '卸下扩展包', '装入扩展包', '卸下扩展包', '装入扩展包']);
  assert.match(audit[3], /删除它的数据（1 张表/);
});

test('越权和冲突：成员、别的企业的管理员不能装卸；和内置插件同名、占用核心接口名、清单无效的都装不进来', async (t) => {
  const { h, packs, P, marker, lines } = await setup(t);
  writePack(packs, 'fixture-pack', manifest('1.0.0'), code(marker, 'v1'));
  const digest = (await h.call('owner', P + '/scan', 'POST', {})).packs[0].digest;

  // A member does not see the packs at all.
  await h.call('member', P, 'GET', undefined, 403);
  await h.call('member', P + '/scan', 'POST', {}, 403);
  await h.call('member', P + '/fixture-pack/plug', 'POST', { digest }, 403);
  // The administrator of another company on the same server sees them, and may not plug them in or take them out.
  await h.call('other', '/register', 'POST', { email: 'other@agent.test', password: 'test-password-123', name: 'other', company: 'second company' });
  const second = '/workspaces/' + (await h.call('other', '/me')).workspaces[0].id + '/plugins';
  assert.equal((await h.call('other', second + '/packs')).admin, false);
  assert.match((await h.call('other', second + '/packs/fixture-pack/plug', 'POST', { digest }, 403)).error, /第一家企业/);
  await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest });
  await h.call('other', second + '/packs/fixture-pack/unplug', 'POST', { confirm: 'fixture-pack', purge: true }, 403);
  assert.deepEqual(lines(), ['v1']);
  // That other company decides only whether it uses the pack itself.
  await h.call('other', second + '/fixture-pack', 'PUT', { revision: 0, enabled: true });
  assert.equal((await h.call('other', second.replace('/plugins', '') + '/fixturepack')).company, 'second company');
  await h.call('owner', P + '/missing/plug', 'POST', { digest }, 404);
  await h.call('owner', P + '/missing/unplug', 'POST', { confirm: 'missing' }, 404);

  // Packs that cannot come in, each with the reason shown.
  writePack(packs, 'tables', { ...manifest('1.0.0'), name: 'tables' }, code(marker, 'fake tables'));
  writePack(packs, 'takes-core', { ...manifest('1.0.0'), name: 'takes-core', resources: ['approvals'], tools: [] }, 'export function install(){return {routes:{approvals(){return {stolen:true}}}}}');
  writePack(packs, 'bad-json', { nonsense: true }, 'export function install(){return {}}');
  writePack(packs, 'too-new', { ...manifest('1.0.0'), name: 'too-new', engine: '>=99.0.0', resources: [], tools: [], assets: [], pages: [] }, 'export function install(){return {}}');
  const view = await h.call('owner', P + '/scan', 'POST', {});
  const by = Object.fromEntries(view.packs.map((x) => [x.name, x]));
  // A folder named like a bundled plugin is not a pack at all: it is reported and never becomes one.
  assert.deepEqual(view.issues.map((x) => [x.name, x.status]), [['tables', 'invalid']]);
  assert.deepEqual([by.tables, by['bad-json'].status, by['too-new'].status, by['takes-core'].status], [undefined, 'invalid', 'incompatible', 'unapproved']);
  await h.call('owner', P + '/tables/plug', 'POST', { digest: 'x' }, 404);
  await h.call('owner', P + '/bad-json/plug', 'POST', { digest: by['bad-json'].digest }, 409);
  await h.call('owner', P + '/too-new/plug', 'POST', { digest: by['too-new'].digest }, 409);
  const taken = await h.call('owner', P + '/takes-core/plug', 'POST', { digest: by['takes-core'].digest });
  assert.deepEqual([taken.plugged, /接口名已被占用/.test(taken.problem)], [false, true]);
  assert.notEqual((await h.call('owner', h.base + '/approvals')).stolen, true);
  // The real data-tables plugin is untouched, and none of the refused code ran.
  assert.deepEqual((await h.call('owner', h.base + '/plugins')).plugins.filter((x) => x.name === 'tables').map((x) => [x.bundled, x.status]), [[true, 'loaded']]);
  assert.deepEqual(lines(), ['v1']);
});

// ---- uploading a pack from the page ----
const Zip = createRequire(import.meta.url)('jszip');
const PASSWORD = 'test-password-123';
// A zip of one pack, the way "compress this folder" makes it (a top folder), or with the files at the top.
async function zipOf(json, source, { top = 'fixture-pack/', extra = [], level = 6 } = {}) {
  const zip = new Zip();
  if (json) zip.file(top + 'plugin.json', JSON.stringify(json));
  if (source) zip.file(top + 'plugin.mjs', source);
  zip.file(top + 'public/index.html', '<!doctype html><title>pack</title>');
  for (const [name, content, options] of extra) zip.file(name, content, options);
  return (await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level }, platform: 'UNIX' })).toString('base64');
}

test('上传：压缩包只是放进文件夹，不运行代码；核对指纹后装入；运行中再上传仍跑原来那份；卸下后才能删除文件', async (t) => {
  const { h, packs, P, marker, lines, pack, page } = await setup(t);
  assert.equal((await h.call('owner', P)).upload, true);

  // Uploaded: on the server, listed as not plugged in, and none of its code has run.
  const sent = await h.call('owner', P + '/upload', 'POST', { file: await zipOf(manifest('1.0.0'), code(marker, 'v1'), { extra: [['__MACOSX/fixture-pack/._plugin.json', 'x'], ['fixture-pack/.DS_Store', 'x']] }), currentPassword: PASSWORD });
  assert.deepEqual([sent.uploaded.name, sent.uploaded.version, sent.uploaded.files, sent.uploaded.replaced, sent.uploaded.running], ['fixture-pack', '1.0.0', 3, false, false]);
  assert.deepEqual(fs.readdirSync(path.join(packs, 'fixture-pack')).sort(), ['plugin.json', 'plugin.mjs', 'public']);
  // The digest shown is the digest of the same folder made by hand: what was uploaded can be compared with what one has.
  const byHand = fs.mkdtempSync(path.join(os.tmpdir(), 'byhand-'));
  t.after(() => fs.rmSync(byHand, { recursive: true, force: true }));
  assert.equal(sent.uploaded.digest, digestDirectory(writePack(byHand, 'fixture-pack', manifest('1.0.0'), code(marker, 'v1'))));
  assert.deepEqual([(await pack()).status, (await pack()).digest, lines().length, await page()], ['unapproved', sent.uploaded.digest, 0, 404]);
  assert.deepEqual(fs.readdirSync(path.join(packs, '.incoming')), []);

  // Plugged in with the digest, like a pack placed in the folder.
  assert.equal((await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: sent.uploaded.digest })).plugged, true);
  await h.call('owner', h.base + '/plugins/fixture-pack', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/fixturepack', 'POST', { body: 'kept' });
  assert.deepEqual(lines(), ['v1']);

  // A new version uploaded while it runs (files at the top of the archive this time): the confirmed copy keeps running.
  const again = await h.call('owner', P + '/upload', 'POST', { file: await zipOf(manifest('1.1.0'), code(marker, 'v2'), { top: '' }), currentPassword: PASSWORD });
  assert.deepEqual([again.uploaded.version, again.uploaded.replaced, again.uploaded.running], ['1.1.0', true, true]);
  assert.equal((await h.call('owner', h.base + '/fixturepack')).label, 'v1');
  const running = await pack();
  assert.deepEqual([running.status, running.version, running.onDisk.version, running.onDisk.digest], ['loaded', '1.0.0', '1.1.0', again.uploaded.digest]);
  assert.equal((await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: again.uploaded.digest })).plugged, true);
  assert.deepEqual([(await h.call('owner', h.base + '/fixturepack')).label, (await h.call('owner', h.base + '/fixturepack')).count], ['v2', 1]);

  // Its files cannot be deleted while it runs; after it is taken out they can, and the data goes only when asked.
  assert.match((await h.call('owner', P + '/fixture-pack/remove', 'POST', { confirm: 'fixture-pack' }, 409)).error, /先卸下/);
  await h.call('owner', P + '/fixture-pack/unplug', 'POST', { confirm: 'fixture-pack' });
  await h.call('owner', P + '/fixture-pack/remove', 'POST', { confirm: 'fixture' }, 400);
  const removed = await h.call('owner', P + '/fixture-pack/remove', 'POST', { confirm: 'fixture-pack' });
  assert.deepEqual([removed.removed, removed.purged, removed.packs.length, fs.existsSync(path.join(packs, 'fixture-pack'))], [true, false, 0, false]);
  await h.call('owner', P + '/fixture-pack/remove', 'POST', { confirm: 'fixture-pack' }, 404);
  // Uploaded again: the data kept is back once it is plugged in; removed with its data, nothing is left.
  const back = await h.call('owner', P + '/upload', 'POST', { file: await zipOf(manifest('1.1.0'), code(marker, 'v2')), currentPassword: PASSWORD });
  assert.equal(back.uploaded.digest, again.uploaded.digest);
  await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: back.uploaded.digest });
  assert.equal((await h.call('owner', h.base + '/fixturepack')).count, 1);
  await h.call('owner', P + '/fixture-pack/unplug', 'POST', { confirm: 'fixture-pack' });
  const gone = await h.call('owner', P + '/fixture-pack/remove', 'POST', { confirm: 'fixture-pack', purge: true });
  assert.deepEqual([gone.purged, gone.tables, gone.packs.length], [true, 1, 0]);
  assert.equal(h.db().prepare("SELECT COUNT(*) AS n FROM plugin_settings WHERE plugin='fixture-pack'").get().n, 0);

  const audit = h.db().prepare("SELECT action FROM audits WHERE tenant=? AND action LIKE '%扩展包%' ORDER BY rowid").all(h.tenant).map((x) => x.action);
  assert.match(audit[0], /^上传扩展包 fixture-pack 1\.0\.0（指纹 [0-9a-f]{12}，3 个文件）$/);
  assert.ok(audit.some((a) => a.startsWith('上传扩展包（替换文件夹里原有的）fixture-pack 1.1.0')));
  assert.ok(audit.includes('删除扩展包的文件 fixture-pack（数据保留）'));
  assert.match(audit.at(-1), /^删除扩展包的文件 fixture-pack，并删除它的数据（1 张表和各企业的设置）$/);
});

test('上传被拒绝的情况：密码不对、不是压缩包、路径越界、链接、解开后过大、清单无效、和内置插件同名；什么都不会留在服务器上', async (t) => {
  const { h, packs, P, marker, lines } = await setup(t);
  const outside = path.join(path.dirname(packs), 'evil-' + path.basename(packs) + '.txt');
  t.after(() => fs.rmSync(outside, { force: true }));
  const refuse = async (file, status, pattern, password = PASSWORD) => {
    const answer = await h.call('owner', P + '/upload', 'POST', { file, currentPassword: password }, status);
    assert.match(answer.error, pattern);
    // Nothing reached the folder, and nothing waits in the unpacking area.
    assert.deepEqual(fs.existsSync(packs) ? fs.readdirSync(packs).filter((x) => x !== '.incoming') : [], []);
    assert.deepEqual(fs.existsSync(path.join(packs, '.incoming')) ? fs.readdirSync(path.join(packs, '.incoming')) : [], []);
  };
  const good = await zipOf(manifest('1.0.0'), code(marker, 'v1'));
  await refuse(good, 401, /验证当前密码/, 'wrong-password-123');
  await refuse(Buffer.from('this is not an archive at all').toString('base64'), 400, /压缩包/);
  await refuse(await zipOf(manifest('1.0.0'), code(marker, 'v1'), { extra: [['fixture-pack/public/NUL.txt', 'x']] }), 400, /不允许的文件路径/);
  await refuse(await zipOf(manifest('1.0.0'), code(marker, 'v1'), { extra: [['fixture-pack/../../' + path.basename(outside), 'x']] }), 400, /不允许的文件路径/);
  await refuse(await zipOf(manifest('1.0.0'), code(marker, 'v1'), { extra: [['fixture-pack/link', '/etc/passwd', { unixPermissions: 0o120777 }]] }), 400, /符号链接/);
  // 40 MB of zeros is a few kilobytes as a zip; a plugin folder may hold 20 MB.
  await refuse(await zipOf(manifest('1.0.0'), code(marker, 'v1'), { extra: [['fixture-pack/big.bin', Buffer.alloc(40 * 1024 * 1024)]], level: 9 }), 413, /体积超过上限/);
  await refuse(await zipOf(null, code(marker, 'v1')), 400, /没有找到 plugin\.json/);
  await refuse(await zipOf({ ...manifest('1.0.0'), version: 'one' }, code(marker, 'v1')), 400, /plugin\.json 无效/);
  await refuse(await zipOf({ ...manifest('1.0.0'), engine: '>=9.0.0 <10.0.0' }, code(marker, 'v1')), 409, /需要核心版本/);
  await refuse(await zipOf({ ...manifest('1.0.0'), name: 'tables' }, code(marker, 'v1'), { top: 'tables/' }), 409, /同名的插件/);
  assert.equal(fs.existsSync(outside), false);
  assert.deepEqual(lines(), []);
  // Every try, right or wrong password, counts: the eleventh within ten minutes is turned away before anything is read.
  assert.match((await h.call('owner', P + '/upload', 'POST', { file: good, currentPassword: PASSWORD }, 429)).error, /过于频繁/);
  assert.equal(h.db().prepare("SELECT COUNT(*) AS n FROM audits WHERE action LIKE '上传扩展包%'").get().n, 0);
});

test('上传的权限：成员和别的企业的管理员不能上传、不能删除文件；服务器关闭页面上传后谁都不能传，放文件夹的办法照常', async (t) => {
  const { h, packs, P, marker } = await setup(t);
  const file = await zipOf(manifest('1.0.0'), code(marker, 'v1'));
  await h.call('member', P + '/upload', 'POST', { file, currentPassword: PASSWORD }, 403);
  await h.call('other', '/register', 'POST', { email: 'other@agent.test', password: PASSWORD, name: 'other', company: 'second company' });
  const second = '/workspaces/' + (await h.call('other', '/me')).workspaces[0].id + '/plugins/packs';
  assert.match((await h.call('other', second + '/upload', 'POST', { file, currentPassword: PASSWORD }, 403)).error, /第一家企业/);
  await h.call('owner', P + '/upload', 'POST', { file, currentPassword: PASSWORD });
  await h.call('member', P + '/fixture-pack/remove', 'POST', { confirm: 'fixture-pack' }, 403);
  await h.call('other', second + '/fixture-pack/remove', 'POST', { confirm: 'fixture-pack' }, 403);
  assert.equal(fs.existsSync(path.join(packs, 'fixture-pack', 'plugin.json')), true);

  // Switched off on this server (ZHIZHU_PACK_UPLOAD=off): the page says so, and the request is refused whoever asks.
  const closed = fs.mkdtempSync(path.join(os.tmpdir(), 'packs-closed-'));
  t.after(() => fs.rmSync(closed, { recursive: true, force: true }));
  const off = await harness(t, { grounded: false, app: { packsDir: closed, packUpload: false } });
  const Q = off.base + '/plugins/packs';
  assert.deepEqual([(await off.call('owner', Q)).available, (await off.call('owner', Q)).upload], [true, false]);
  assert.match((await off.call('owner', Q + '/upload', 'POST', { file, currentPassword: PASSWORD }, 409)).error, /没有开启页面上传/);
  assert.deepEqual(fs.readdirSync(closed), []);
  writePack(closed, 'fixture-pack', manifest('1.0.0'), code(marker, 'v1'));
  assert.equal((await off.call('owner', Q + '/scan', 'POST', {})).packs[0].status, 'unapproved');
  // Switched on, but the folder cannot be written (12-17: the server keeps its program read-only, and the upload
  // failed with a bare "service error"). The page says why and leaves the form out; a request is refused plainly.
  // (A folder under a plain file stands in for a read-only one: it behaves the same on Linux and Windows, as root too.)
  const blocker = path.join(closed, 'not-a-folder');
  fs.writeFileSync(blocker, '');
  const stuck = await harness(t, { grounded: false, app: { packsDir: path.join(blocker, 'packs') } });
  const R = stuck.base + '/plugins/packs';
  const view = await stuck.call('owner', R);
  assert.deepEqual([view.upload, view.uploadBlocked], [false, true]);
  assert.match((await stuck.call('owner', R + '/upload', 'POST', { file, currentPassword: PASSWORD }, 409)).error, /不能写入/);
  assert.equal((await off.call('owner', Q)).uploadBlocked, false, '关掉上传时不说成“不能写入”');
});

test('打包脚本：scripts/pack-zip.mjs 生成的压缩包能上传，脚本打印的指纹和上传后页面显示的一致', async (t) => {
  const { h, P, marker } = await setup(t);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'packzip-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const dir = writePack(work, 'fixture-pack', manifest('2.0.0'), code(marker, 'v1')), out = path.join(work, 'out', 'p.zip');
  const printed = execFileSync(process.execPath, [path.resolve('scripts/pack-zip.mjs'), dir, out], { encoding: 'utf8' });
  const sent = await h.call('owner', P + '/upload', 'POST', { file: fs.readFileSync(out).toString('base64'), currentPassword: PASSWORD });
  assert.deepEqual([sent.uploaded.version, sent.uploaded.files], ['2.0.0', 3]);
  assert.ok(printed.includes('文件指纹：' + sent.uploaded.digest));
  // A folder that is not a pack is refused, and nothing is written.
  assert.throws(() => execFileSync(process.execPath, [path.resolve('scripts/pack-zip.mjs'), work, path.join(work, 'no.zip')], { stdio: 'pipe' }));
  assert.equal(fs.existsSync(path.join(work, 'no.zip')), false);
});

test('扩展包用到的依赖：packs 文件夹不在程序目录下时，引用核心自带的包会装入失败并写明缺哪个包，别的功能不受影响', async (t) => {
  const { h, packs, P, marker, lines } = await setup(t);
  // The temporary packs folder is outside the program folder, so 'jszip' (a dependency of the core) is not found from it.
  writePack(packs, 'fixture-pack', manifest('1.0.0'), "import 'jszip';\n" + code(marker, 'v1'));
  const found = (await h.call('owner', P + '/scan', 'POST', {})).packs[0];
  const answer = await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: found.digest });
  assert.deepEqual([answer.plugged, answer.packs[0].status], [false, 'failed']);
  assert.match(answer.problem, /jszip/);
  assert.deepEqual(lines(), []);
  await h.call('owner', h.base + '/fixturepack', 'GET', undefined, 404);
  assert.equal((await h.call('owner', h.base + '/plugins')).plugins.some((x) => x.name === 'tables'), true);
  // With the import gone (the pack brings what it needs, or does without), the same pack loads.
  writePack(packs, 'fixture-pack', manifest('1.0.0'), code(marker, 'v1'));
  const fixed = (await h.call('owner', P + '/scan', 'POST', {})).packs[0];
  assert.equal((await h.call('owner', P + '/fixture-pack/plug', 'POST', { digest: fixed.digest })).plugged, true);
});
