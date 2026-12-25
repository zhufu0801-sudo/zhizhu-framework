// 资料文件夹同步 (docs/DOC-FOLDERS.md): folders whose files become an assistant's documents and stay in step.
// Fictional files in temporary folders; files are read by the real parser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import iconv from 'iconv-lite';
import { harness } from './helpers/agent.mjs';
import { folderPath, FOLDER_LIMITS } from '../modules/knowledge/folders.mjs';

const company = (t, options = {}) => harness(t, { grounded: false, app: { docFolderIntervalMs: 40, ...options } });
// A company whose folders live in <tmp>/doc-sync, with one more place the operator named (<tmp>/share).
async function withFolders(t, extra = {}) {
  const probe = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'zz-folders-'));
  t.after(() => fs.rmSync(probe, { recursive: true, force: true }));
  const base = path.join(probe, 'doc-sync'), share = path.join(probe, 'share');
  fs.mkdirSync(share, { recursive: true });
  const h = await company(t, { docFolderDir: base, docFolderRoots: [share], ...extra });
  const F = h.as + '/folders';
  // Starts a round and waits until the folder is at rest with nothing queued.
  async function sync(id, body = {}) {
    await h.call('owner', F + '/' + id + '/run', 'POST', body);
    return settle(id);
  }
  async function settle(id) {
    for (let n = 0; n < 400; n++) {
      const folder = (await h.call('owner', F)).folders.find((f) => f.id === id);
      if (folder.state === 'idle' && folder.lastRun && !folder.report.pending) return folder;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail('文件夹同步没有结束');
  }
  const docs = async () => h.call('owner', h.as + '/docs');
  const own = path.join(base, h.tenant);
  return { h, F, base, share, own, sync, settle, docs, probe };
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const file = (folder, name) => folder.files.find((f) => f.path === name);

test('部件：文件夹路径只收普通的名字', () => {
  assert.equal(folderPath('制度', true), '制度');
  assert.equal(folderPath(' 制度/人事 ', true), '制度/人事');
  assert.equal(folderPath('a\\b', true), 'a/b');
  assert.equal(folderPath('', false), '');
  for (const bad of ['', '..', '/etc', '\\\\server\\share', 'a/../b', '.git', 'a/.b', 'C:', 'a:b', 'x*', 'a/b/c/d/e/f', 'nul', 'CON.txt', 'x.', 'a'.repeat(61), '\u0000a'])
    assert.throws(() => folderPath(bad, true), (e) => e.status === 400, JSON.stringify(bad));
});

test('资料文件夹：新文件成为资料，改了就更新并撤下旧内容，移动认得出；多个文件夹各有各的权限', async (t) => {
  const { h, F, share, own, sync, docs } = await withFolders(t);
  const view = await h.call('owner', F);
  assert.equal(view.available, true);
  assert.deepEqual(view.locations.map((x) => [x.own, x.dir]), [[true, own], [false, share]]);
  assert.deepEqual(view.folders, []);

  // The first folder: created when missing, read with its subfolders.
  const rules = (await h.call('owner', F, 'POST', { location: 'own', sub: '制度', access: 'all', classification: 'internal', minutes: 5 })).id;
  const dir = path.join(own, '制度');
  assert(fs.statSync(dir).isDirectory());
  write(path.join(dir, '请假规定.md'), '# 请假规定\n年假每年十五天，需提前三天申请。');
  write(path.join(dir, '财务', '报销流程.txt'), '报销单在每月二十五日前交给财务，逾期顺延到下月。');
  write(path.join(dir, '介绍.pptx'), 'not a format that is read');
  write(path.join(dir, '~$请假规定.md'), 'office lock file');
  let folder = await sync(rules);
  assert.equal(folder.label, '制度');
  assert.equal(folder.counts.documents, 2);
  assert.deepEqual([folder.report.added, folder.report.other, folder.report.otherNames], [2, 1, ['介绍.pptx']]);
  assert.deepEqual(folder.files.map((f) => [f.path, f.state]), [['请假规定.md', 'ok'], ['财务/报销流程.txt', 'ok']]);
  let list = await docs();
  const leave = list.find((d) => d.name === '请假规定.md'), claim = list.find((d) => d.name === '报销流程.txt');
  assert.deepEqual([leave.access, leave.classification, leave.category, leave.origin.kind, leave.origin.via, leave.origin.sourceId], ['all', 'internal', '制度', 'sync', 'folder', '请假规定.md']);
  assert.equal(claim.category, '制度 / 财务');
  assert.match(leave.text, /年假每年十五天/);
  // Nothing is published by syncing: the page says how many documents wait.
  assert.equal(folder.published, false);
  assert.equal(folder.counts.unpublished, 2);

  await h.call('owner', h.as + '/tests', 'POST', { question: '年假', expected: '十五' });
  await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'retrieval' });
  await h.call('owner', h.as + '/publish', 'POST', {});
  assert.equal((await h.call('member', h.as + '/chat', 'POST', { question: '年假', mode: 'retrieval' })).sources.length, 1);
  assert.equal((await h.call('owner', F)).folders[0].counts.unpublished, 0);

  // A second round with nothing changed reads no file again.
  folder = await sync(rules);
  assert.deepEqual([folder.report.added, folder.report.updated], [0, 0]);
  assert.equal((await docs()).find((d) => d.id === leave.id).version, 1);

  // The file changes: the document gets a new version, and employees no longer get the old text.
  write(path.join(dir, '请假规定.md'), '# 请假规定\n年假每年二十天，需提前五天申请。');
  folder = await sync(rules);
  assert.equal(folder.report.updated, 1);
  const changed = (await docs()).find((d) => d.id === leave.id);
  assert.equal(changed.version, 2);
  assert.match(changed.text, /二十天/);
  assert.equal((await h.call('member', h.as + '/chat', 'POST', { question: '年假', mode: 'retrieval' })).sources.length, 0);
  assert.equal(folder.counts.unpublished, 1);
  assert.equal(file(folder, '请假规定.md').document.published, false);

  // Moved into a subfolder: the same document, not a second one.
  fs.mkdirSync(path.join(dir, '人事'));
  fs.renameSync(path.join(dir, '请假规定.md'), path.join(dir, '人事', '请假规定.md'));
  folder = await sync(rules);
  assert.deepEqual([folder.report.moved, folder.report.added, folder.report.newlyMissing], [1, 0, 0]);
  assert.equal(file(folder, '人事/请假规定.md').document.id, leave.id);
  assert.equal((await docs()).length, 2);

  // A second folder, at the place the operator named, with stricter settings.
  write(path.join(share, '报价规则.md'), '批量超过一百台时，报价可以下浮百分之五。');
  const xkey = view.locations[1].key;
  const prices = (await h.call('owner', F, 'POST', { location: xkey, sub: '', label: '产品资料', access: 'admin', classification: 'restricted', minutes: 60, recursive: false })).id;
  folder = await sync(prices);
  assert.equal(folder.counts.documents, 1);
  const price = (await docs()).find((d) => d.name === '报价规则.md');
  assert.deepEqual([price.access, price.classification, price.category], ['admin', 'restricted', '产品资料']);
  assert.equal((await h.call('owner', F)).folders.length, 2);
  // The same folder, or one inside a synced folder, cannot be added again; nor a second folder under the same name.
  await h.call('owner', F, 'POST', { location: xkey, sub: '', label: '又一个', access: 'admin', classification: 'restricted' }, 409);
  await h.call('owner', F, 'POST', { location: 'own', sub: '制度/人事', access: 'all', classification: 'internal' }, 409);
  await h.call('owner', F, 'POST', { location: 'own', sub: '别的', label: '制度', access: 'all', classification: 'internal' }, 409);

  // People who edit hear of it, and the round is on record.
  const db = h.db();
  const notices = db.prepare("SELECT title,body FROM notifications WHERE link='/folders'").all();
  assert(notices.some((n) => /资料文件夹有变化：制度/.test(n.title) && /请假规定\.md/.test(n.body)));
  assert(db.prepare("SELECT 1 FROM audits WHERE action LIKE '资料文件夹同步「制度」：新增 2%'").get());

  // No longer synced, documents kept: they become ordinary documents.
  await h.call('owner', F + '/' + prices + '/remove', 'POST', { removeDocs: false });
  assert.equal((await docs()).find((d) => d.id === price.id).origin, undefined);
  // No longer synced, documents deleted with it.
  await h.call('owner', F + '/' + rules + '/remove', 'POST', { removeDocs: true });
  assert.deepEqual((await docs()).map((d) => d.name), ['报价规则.md']);
  assert.equal(fs.existsSync(path.join(dir, '人事', '请假规定.md')), true, '文件夹里的文件不动');
});

test('资料文件夹的边界：冲突、文件移走、大量消失、读不了、重复、扫描件、编码、链接', async (t) => {
  const { h, F, own, probe, sync, docs } = await withFolders(t);
  const fid = (await h.call('owner', F, 'POST', { location: 'own', sub: 'a', access: 'all', classification: 'internal' })).id;
  const dir = path.join(own, 'a');
  write(path.join(dir, '规则.md'), '加班要事先申请，由部门主管批准。');
  write(path.join(dir, '说明.md'), '仓库每周五下午盘点一次。');
  let folder = await sync(fid);
  const rule = (await docs()).find((d) => d.name === '规则.md');

  // Edited in 知筑, then the file changes: neither side is overwritten until a person decides.
  await h.call('owner', h.as + '/docs/' + rule.id, 'PUT', { ...rule, text: '加班要事先申请，由部门主管和人事批准。' });
  write(path.join(dir, '规则.md'), '加班要事先申请，由总经理批准。');
  folder = await sync(fid);
  assert.equal(file(folder, '规则.md').state, 'conflict');
  assert.equal(folder.report.conflicts, 1);
  assert.match((await docs()).find((d) => d.id === rule.id).text, /主管和人事/);
  await h.call('owner', F + '/' + fid + '/files', 'POST', { path: '规则.md', choice: 'delete-document' }, 409);
  await h.call('owner', F + '/' + fid + '/files', 'POST', { path: '规则.md', choice: 'use-file' });
  folder = await sync(fid);
  assert.equal(file(folder, '规则.md').state, 'ok');
  assert.match((await docs()).find((d) => d.id === rule.id).text, /总经理批准/);
  // The other choice: the edit made in 知筑 stays until the file changes again.
  let now = (await docs()).find((d) => d.id === rule.id);
  await h.call('owner', h.as + '/docs/' + rule.id, 'PUT', { ...now, text: '加班要事先申请，由总经理批准（节假日除外）。' });
  write(path.join(dir, '规则.md'), '加班要事先申请，由总经理书面批准。');
  folder = await sync(fid);
  assert.equal(file(folder, '规则.md').state, 'conflict');
  await h.call('owner', F + '/' + fid + '/files', 'POST', { path: '规则.md', choice: 'keep-edit' });
  folder = await sync(fid);
  assert.deepEqual([file(folder, '规则.md').state, file(folder, '规则.md').reason], ['ok', 'kept']);
  assert.match((await docs()).find((d) => d.id === rule.id).text, /节假日除外/);

  // The file is taken away: by default the document stays and a person is asked.
  fs.rmSync(path.join(dir, '说明.md'));
  folder = await sync(fid);
  assert.equal(file(folder, '说明.md').state, 'missing');
  assert.equal(folder.report.newlyMissing, 1);
  assert.equal((await docs()).some((d) => d.name === '说明.md'), true);
  // … and comes back unchanged: nothing to decide any more.
  write(path.join(dir, '说明.md'), '仓库每周五下午盘点一次。');
  folder = await sync(fid);
  assert.equal(file(folder, '说明.md').state, 'ok');
  fs.rmSync(path.join(dir, '说明.md'));
  await sync(fid);
  await h.call('owner', F + '/' + fid + '/files', 'POST', { path: '说明.md', choice: 'keep-document' });
  const kept = (await docs()).find((d) => d.name === '说明.md');
  assert.equal(kept.origin, undefined);
  folder = await sync(fid);
  assert.equal(file(folder, '说明.md'), undefined);

  // Left out, each with its reason: same text as a document already there, a picture, a file over 8 MB, an empty file,
  // a scanned PDF (nobody would check what text recognition made of it).
  write(path.join(dir, '说明-副本.md'), '仓库每周五下午盘点一次。');
  write(path.join(dir, '照片.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  write(path.join(dir, '大文件.txt'), Buffer.alloc(FOLDER_LIMITS.fileBytes + 1, 0x61));
  write(path.join(dir, '空.txt'), '');
  fs.copyFileSync(new URL('./fixtures/ocr-scan.pdf', import.meta.url), path.join(dir, '扫描件.pdf'));
  // Text saved as Shift_JIS: read once the folder is told so.
  write(path.join(dir, '就業規則.txt'), iconv.encode('休暇の申請は三日前までに行うこと。', 'shift_jis'));
  folder = await sync(fid);
  assert.deepEqual(['说明-副本.md', '照片.png', '大文件.txt', '空.txt', '扫描件.pdf'].map((n) => [file(folder, n).state, file(folder, n).reason]),
    [['skipped', 'duplicate'], ['skipped', 'image'], ['skipped', 'too_big'], ['skipped', 'empty'], ['skipped', 'scan']]);
  assert.equal(file(folder, '说明-副本.md').detail, '说明.md');
  assert.equal(file(folder, '就業規則.txt').state, 'failed');
  assert.match(file(folder, '就業規則.txt').detail, /文字编码读不出来/);
  await h.call('owner', F + '/' + fid, 'PUT', { revision: folder.revision, encoding: 'shift_jis' });
  folder = await sync(fid);
  assert.equal(file(folder, '就業規則.txt').state, 'ok');
  assert.match((await docs()).find((d) => d.name === '就業規則.txt').text, /休暇の申請/);
  await h.call('owner', F + '/' + fid, 'PUT', { revision: folder.revision - 1, minutes: 60 }, 409);
  await h.call('owner', F + '/' + fid, 'PUT', { revision: folder.revision, minutes: 7 }, 400);

  // A link out of the folder is not followed.
  if (process.platform !== 'win32') {
    write(path.join(probe, 'outside', '机密.md'), '这份文件在同步文件夹外面。');
    fs.symlinkSync(path.join(probe, 'outside'), path.join(dir, '链接'));
    fs.symlinkSync(path.join(probe, 'outside', '机密.md'), path.join(dir, '机密.md'));
    folder = await sync(fid);
    assert.equal(folder.files.some((f) => /机密/.test(f.path)), false);
    assert.equal((await docs()).some((d) => /机密/.test(d.name)), false);
  }

  // The folder cannot be read (a drive that is not connected): documents stay as they are, and it goes on by itself afterwards.
  const before = (await docs()).length;
  fs.renameSync(dir, dir + '-away');
  await h.call('owner', F + '/' + fid + '/run', 'POST', {});
  for (let n = 0; n < 200 && (await h.call('owner', F)).folders[0].lastError !== 'unreadable'; n++) await new Promise((r) => setTimeout(r, 50));
  folder = (await h.call('owner', F)).folders[0];
  assert.equal(folder.lastError, 'unreadable');
  assert.equal((await docs()).length, before);
  assert((await h.call('owner', h.base + '/start')).issues.some((i) => i.code === 'doc_folder_error' && i.params.label === 'a'));
  fs.renameSync(dir + '-away', dir);
  folder = await sync(fid);
  assert.equal(folder.lastError, '');

  // The document is deleted in 知筑 while the file stays: the file is not imported again unless a person asks.
  const again = (await docs()).find((d) => d.name === '就業規則.txt');
  await h.call('owner', h.as + '/docs/' + again.id, 'DELETE');
  folder = await sync(fid);
  assert.deepEqual([file(folder, '就業規則.txt').state, file(folder, '就業規則.txt').reason], ['skipped', 'removed_here']);
  await h.call('owner', F + '/' + fid + '/files', 'POST', { path: '就業規則.txt', choice: 'import-again' });
  folder = await sync(fid);
  assert.equal(file(folder, '就業規則.txt').state, 'ok');

  // "Withdraw when the file is taken away": one file goes, its document goes; most files gone at once waits for a person.
  const wid = (await h.call('owner', F, 'POST', { location: 'own', sub: 'b', access: 'all', classification: 'internal', onRemove: 'withdraw' })).id;
  const wdir = path.join(own, 'b');
  for (let n = 1; n <= 8; n++) write(path.join(wdir, '手册' + n + '.md'), '第 ' + n + ' 号设备的保养周期是 ' + n * 10 + ' 天。');
  folder = await sync(wid);
  assert.equal(folder.counts.documents, 8);
  fs.rmSync(path.join(wdir, '手册1.md'));
  folder = await sync(wid);
  assert.deepEqual([folder.report.removed, folder.counts.documents], [1, 7]);
  assert.equal((await docs()).some((d) => d.name === '手册1.md'), false);
  for (let n = 2; n <= 7; n++) fs.rmSync(path.join(wdir, '手册' + n + '.md'));
  folder = await sync(wid);
  assert.deepEqual([folder.report.massRemoval, folder.report.removed, folder.counts.documents], [6, 0, 7]);
  assert.equal(folder.files.filter((f) => f.state === 'missing').length, 6);
  await h.call('owner', F + '/' + wid + '/confirm-removal', 'POST', {});
  folder = await (async () => { for (let n = 0; n < 200; n++) { const f = (await h.call('owner', F)).folders.find((x) => x.id === wid); if (f.state === 'idle' && f.report.removed === 6) return f; await new Promise((r) => setTimeout(r, 50)); } assert.fail('确认后没有停用'); })();
  assert.equal(folder.counts.documents, 1);
  assert.deepEqual((await docs()).filter((d) => /^手册/.test(d.name)).map((d) => d.name), ['手册8.md']);
});

test('资料文件夹的权限：成员不能看，编辑者不能设置，别的企业读不到，位置出不了圈；关闭后不可用', async (t) => {
  const { h, F, share, own, base, sync, docs } = await withFolders(t);
  const fid = (await h.call('owner', F, 'POST', { location: 'own', sub: '共用', access: 'all', classification: 'internal' })).id;
  write(path.join(own, '共用', '甲.md'), '甲公司的内部说明：样品柜钥匙在前台。');
  write(path.join(share, '内部', '乙.md'), '共享盘里的说明。');
  await sync(fid);

  // Members: nothing. Editors: see what was read and decide about files, but do not choose folders on the server.
  await h.call('member', F, 'GET', undefined, 403);
  const invite = await h.call('owner', h.base + '/invites', 'POST', { role: 'editor' });
  await h.call('editor', '/register', 'POST', { email: 'editor@agent.test', password: 'test-password-123', name: 'editor', invite: invite.token });
  const seen = await h.call('editor', F);
  assert.deepEqual([seen.canConfigure, seen.locations, seen.folders.length], [false, [], 1]);
  const x = (await h.call('owner', F)).locations[1].key;
  await h.call('editor', F, 'POST', { location: 'own', sub: 'x', access: 'all', classification: 'internal' }, 403);
  await h.call('editor', F + '/browse?location=own&sub=', 'GET', undefined, 403);
  await h.call('editor', F + '/' + fid + '/run', 'POST', {}, 403);
  await h.call('editor', F + '/' + fid + '/remove', 'POST', {}, 403);
  await h.call('editor', F + '/' + fid + '/files', 'POST', { path: '没有.md', choice: 'use-file' }, 404);

  // The administrator: only plain names inside a place, and only places that exist.
  for (const sub of ['..', '../' + h.tenant, 'a/../../b', '/etc', 'C:\\Windows', '.ssh'])
    await h.call('owner', F, 'POST', { location: 'own', sub, access: 'all', classification: 'internal' }, 400);
  await h.call('owner', F, 'POST', { location: 'own', sub: '', access: 'all', classification: 'internal' }, 400);
  await h.call('owner', F, 'POST', { location: 'nowhere', sub: 'a', access: 'all', classification: 'internal' }, 400);
  await h.call('owner', F, 'POST', { location: x, sub: '没有这个文件夹', access: 'all', classification: 'internal' }, 400);
  await h.call('owner', F, 'POST', { location: 'own', sub: 'c', classification: 'internal' }, 400);
  await h.call('owner', F, 'POST', { location: 'own', sub: 'c', access: 'everyone', classification: 'internal' }, 400);
  assert.deepEqual(await h.call('owner', F + '/browse?location=' + x + '&sub='), { sub: '', folders: ['内部'], files: 0 });
  assert.deepEqual(await h.call('owner', F + '/browse?location=' + x + '&sub=' + encodeURIComponent('内部')), { sub: '内部', folders: [], files: 1 });
  await h.call('owner', F + '/browse?location=' + x + '&sub=' + encodeURIComponent('../doc-sync'), 'GET', undefined, 400);
  if (process.platform !== 'win32') {
    // A link inside an allowed place that leads out of it is refused as a folder.
    fs.symlinkSync(base, path.join(share, '出去'));
    await h.call('owner', F, 'POST', { location: x, sub: '出去', access: 'all', classification: 'internal' }, 400);
  }

  // Another company on the same server: its own place only; the operator's folder and the first company's are out of reach.
  await h.call('other', '/register', 'POST', { email: 'other@agent.test', password: 'test-password-123', name: 'other', company: 'another' });
  const otherBase = '/workspaces/' + (await h.call('other', '/me')).workspaces[0].id;
  const otherAid = (await h.call('other', otherBase + '/assistants', 'POST', { name: '别家的助手', mission: '回答问题' })).id, OF = otherBase + '/assistants/' + otherAid + '/folders';
  const theirs = await h.call('other', OF);
  assert.deepEqual(theirs.locations.map((p) => p.own), [true]);
  assert.notEqual(theirs.locations[0].dir, own);
  await h.call('other', OF, 'POST', { location: x, sub: '', access: 'all', classification: 'internal' }, 400);
  await h.call('other', OF, 'POST', { location: 'own', sub: '../' + h.tenant + '/共用', access: 'all', classification: 'internal' }, 400);
  await h.call('other', OF + '/browse?location=' + x + '&sub=', 'GET', undefined, 400);
  await h.call('other', F, 'GET', undefined, 403);
  await h.call('other', OF + '/' + fid + '/run', 'POST', {}, 404);
  const oid = (await h.call('other', OF, 'POST', { location: 'own', sub: '共用', access: 'all', classification: 'internal' })).id;
  assert.notEqual(oid, fid);
  assert.deepEqual(await h.call('other', otherBase + '/assistants/' + otherAid + '/docs'), []);
  assert.equal((await docs()).length, 1);

  // The administrator who set a folder up leaves: it waits until another administrator saves it again.
  const db = h.db();
  db.prepare("UPDATE members SET role='editor' WHERE tenant=? AND user=(SELECT actor FROM doc_folders WHERE id=?)").run(h.tenant, fid);
  db.prepare("UPDATE doc_folders SET state='queued' WHERE id=?").run(fid);
  for (let n = 0; n < 200 && db.prepare('SELECT last_error FROM doc_folders WHERE id=?').get(fid).last_error !== 'actor'; n++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(db.prepare('SELECT last_error FROM doc_folders WHERE id=?').get(fid).last_error, 'actor');
});

test('资料文件夹：没有开启时页面说明白，不能添加；知筑自己的数据目录不能同步', async (t) => {
  const off = await company(t);
  const view = await off.call('owner', off.as + '/folders');
  assert.deepEqual([view.available, view.locations, view.folders], [false, [], []]);
  await off.call('owner', off.as + '/folders', 'POST', { location: 'own', sub: 'a', access: 'all', classification: 'internal' }, 409);

  // The operator named a folder that holds the data directory: it is refused, as is the data directory itself.
  const probe = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'zz-folders-'));
  t.after(() => fs.rmSync(probe, { recursive: true, force: true }));
  const h = await harness(t, { grounded: false, app: { docFolderDir: path.join(probe, 'doc-sync'), docFolderRoots: [fs.realpathSync(os.tmpdir())] } });
  const F = h.as + '/folders', x = (await h.call('owner', F)).locations[1].key;
  const inside = path.relative(fs.realpathSync(os.tmpdir()), fs.realpathSync(h.dir)).split(path.sep).join('/');
  await h.call('owner', F, 'POST', { location: x, sub: inside, access: 'admin', classification: 'restricted' }, 400);
  await h.call('owner', F, 'POST', { location: x, sub: inside + '/data', access: 'admin', classification: 'restricted' }, 400);
});
