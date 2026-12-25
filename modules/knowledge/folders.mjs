// 资料文件夹同步 — folders on the server whose files become an assistant's documents and stay in step with them:
//   a new file becomes a document, a changed file a new version of it, a file that is taken away is marked
//   (or, where the folder says so, its document is withdrawn). An assistant may have several folders, each with
//   its own access, interval and rules. Decisions and limits: docs/DOC-FOLDERS.md.
//
// Nothing is published from here. New documents land in the draft; a changed document leaves the published
// version at once (origin kind 'sync', see security/permissions.mjs) and is used again after the assistant has
// been accepted and published. People who edit and administer the company hear of every round that changed something.
//
// Where a folder may be:
//   own    <docFolderDir>/<company id>/<name…>   every company; created when missing; no company can name another's
//   extra  a folder the operator listed (ZHIZHU_DOC_SYNC_ROOTS), or one below it; never created. For the company
//          the server was set up with, or those the operator named (ZHIZHU_DOC_SYNC_TENANTS).
// Links and junctions are not followed, and every directory read must really lie inside the registered folder.
//
//   GET  /api/workspaces/<t>/assistants/<a>/folders                    folders, their files, where folders may be
//   GET  …/folders/browse?location=&sub=                               folder names at a place (administrator)
//   POST …/folders   { location, sub, label?, access, classification, minutes?, recursive?, ocr?, encoding?, onRemove?, enabled? }
//   PUT  …/folders/<id>   { revision, label?, access?, classification?, minutes?, ocr?, encoding?, onRemove?, enabled? }
//   POST …/folders/<id>/run { recheck? } · /remove { removeDocs? } · /confirm-removal · /files { path, choice }
import fs from 'node:fs';
import path from 'node:path';
import { id, now, fail, hash } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { parseIsolated } from './parsers/parse-service.mjs';
import { NEEDS_OCR } from './parsers/parse.mjs';
import { TEXT_ENCODING_ERROR } from './parsers/text-decoder.mjs';
import { scanSensitive } from '../security/sensitive.mjs';

const fsp = fs.promises;
const TYPES = /\.(txt|md|csv|json|pdf|docx|xlsx|png|jpe?g)$/i,
  IMAGES = /\.(png|jpe?g)$/i,
  TEXTS = /\.(txt|md|csv)$/i;
export const FOLDER_LIMITS = Object.freeze({
  perAssistant: 10, perCompany: 30,
  files: 500, entries: 5000, depth: 4, fileBytes: 8 * 1024 * 1024,
  // Files read in one round; the rest follow in the next round, which starts at once.
  round: 30, attempts: 3, docs: 300,
  minutes: [5, 15, 60, 360, 1440],
  // Taking this many documents away at once (and more than half of the folder) waits for a person.
  massRemoval: 5,
});
const ENCODINGS = ['utf-8', 'shift_jis', 'gbk'];
const M = {
  off: '这台服务器没有开启资料文件夹同步',
  name: '文件夹名应为 1–60 个字，最多 5 层，不能含 : * ? " < > | 等字符，也不能以点开头或以点、空格结尾',
  location: '这个位置不存在，或这家企业不能使用',
  missingDir: '没有找到这个文件夹，请确认它在服务器上存在',
  outside: '这个文件夹不在允许的位置里面（不跟随快捷方式和链接）',
  dataDir: '不能同步知筑自己的数据目录',
  overlap: '这个文件夹，或它的上级、下级文件夹，已经在同步了',
  label: '名称应为 1–40 个字，同一个助手里不能重复',
  minutes: '检查间隔只能是 5、15、60、360 或 1440 分钟',
  option: '文件夹设置的选项无效',
  manyAssistant: '一个助手最多同步 10 个文件夹',
  manyCompany: '一家企业最多同步 30 个文件夹',
  stale: '文件夹设置已变化，请刷新',
  none: '没有这个同步文件夹',
  busy: '这个文件夹正在同步，请等它完成',
  file: '没有这个文件的同步记录',
  choice: '这个文件现在不能这样处理，请刷新后再看',
  encoding: '文字编码读不出来：请在这个文件夹的“设置”里选这类文本文件用的编码，或把文件另存为 UTF-8',
  unread: '文件读取失败，可能正在保存或已损坏',
};
// Why a folder is not being read (shown by the page in its own words; this text goes into the notice).
const HALTS = {
  actor: '设置这个文件夹的人已不是企业管理员，请由管理员打开设置重新保存',
  assistant: '助手已归档',
  location: '这个位置已不在服务器允许同步的范围里',
  unreadable: '文件夹不存在或读不了（共享盘可能没有连上）',
  failed: '同步时出错，下一轮会再试',
};
// The same reasons for the notice, which each reader gets in their own language.
const HALT_NOTICE = {
  actor: { ja: 'このフォルダを設定した人が管理者ではなくなりました。管理者が設定を開いて保存し直してください', en: 'The person who set up this folder is no longer an administrator; an administrator needs to open the settings and save them again' },
  assistant: { ja: 'アシスタントはアーカイブ済みです', en: 'The assistant is archived' },
  location: { ja: 'この場所は、サーバーで同期が許可された範囲の外になりました', en: 'This location is no longer inside what the server allows to be synced' },
  unreadable: { ja: 'フォルダがないか、読めません（共有ドライブが接続されていない可能性があります）', en: 'The folder is missing or cannot be read (the shared drive may not be connected)' },
  failed: { ja: '同期中にエラーが起きました。次回もう一度試します', en: 'Syncing failed; it will be tried again next round' },
};
const collator = new Intl.Collator('zh-Hans-CN', { numeric: true });
const norm = (text) => text.replace(/\r\n?/g, '\n').trim();
const pathKey = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const within = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
const BAD = /[\\/:*?"<>|\u0000-\u001f]/, DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

function segment(value) {
  const text = value.normalize('NFC').trim();
  if (!text || text.length > 60 || BAD.test(text) || text.startsWith('.') || /[. ]$/.test(text) || DEVICE.test(text)) fail(400, M.name);
  return text;
}
// 'a/b' from what the page sent ('' = the place itself). Each part is a plain name: no '..', no drive, no link syntax.
export function folderPath(value, required) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return required ? fail(400, M.name) : '';
  // A path from the top of the disk is not a name inside a place.
  if (raw.length > 400 || /^[\\/]/.test(raw)) fail(400, M.name);
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  if (!parts.length || parts.length > 5) fail(400, M.name);
  return parts.map(segment).join('/');
}
// A document's name from a file's name (documents carry at most 100 characters).
function docName(file) {
  const clean = file.replace(/[\u0000-\u001f]/g, ' ').trim() || 'file';
  if (clean.length <= 100) return clean;
  const ext = path.extname(clean).slice(0, 8);
  return clean.slice(0, 99 - ext.length) + '…' + ext;
}

export function createDocFolders(context, { baseDir = '', roots = [], tenants = [], intervalMs = 20000, parse = parseIsolated } = {}) {
  const { db, get, all, run, audit, edit, owner } = context;
  db.exec(`CREATE TABLE IF NOT EXISTS doc_folders(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,label TEXT NOT NULL,location TEXT NOT NULL,root TEXT NOT NULL,sub TEXT NOT NULL,dir TEXT NOT NULL,dir_key TEXT NOT NULL,access TEXT NOT NULL,classification TEXT NOT NULL,minutes INTEGER NOT NULL,recursive INTEGER NOT NULL,ocr INTEGER NOT NULL,encoding TEXT NOT NULL,on_remove TEXT NOT NULL,enabled INTEGER NOT NULL,actor TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'idle',next INTEGER NOT NULL DEFAULT 0,last_run TEXT NOT NULL DEFAULT '',last_error TEXT NOT NULL DEFAULT '',report TEXT NOT NULL DEFAULT '{}',confirm_removal INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 1,created TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS doc_folders_scope ON doc_folders(tenant,assistant);
    CREATE TABLE IF NOT EXISTS doc_folder_files(folder TEXT NOT NULL,tenant TEXT NOT NULL,path TEXT NOT NULL,doc TEXT NOT NULL DEFAULT '',signature TEXT NOT NULL DEFAULT '',digest TEXT NOT NULL DEFAULT '',local_version INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',detail TEXT NOT NULL DEFAULT '',attempts INTEGER NOT NULL DEFAULT 0,synced TEXT NOT NULL DEFAULT '',PRIMARY KEY(folder,path));
    CREATE INDEX IF NOT EXISTS doc_folder_files_doc ON doc_folder_files(tenant,doc);`);
  // A round the service was stopped in starts again.
  run("UPDATE doc_folders SET state='queued' WHERE state='running'");

  const base = baseDir ? path.resolve(baseDir) : '',
    extras = [...new Set(roots.map((dir) => String(dir || '').trim()).filter(Boolean).map((dir) => path.resolve(dir)))],
    named = new Set(tenants.map(String).filter(Boolean));
  // Folders the operator listed lie outside every company's own place, so they are for the company the server was
  // set up with, or for those the operator named (the rule hot-plug packs follow).
  const extraFor = (t) => (named.size ? named.has(t) : get('SELECT id FROM tenants ORDER BY rowid LIMIT 1')?.id === t);
  function locations(t) {
    if (!base) return [];
    const list = [{ key: 'own', dir: path.join(base, t), own: true }];
    if (extraFor(t)) for (const dir of extras) list.push({ key: 'x' + hash(pathKey(dir)).slice(0, 10), dir, own: false });
    return list;
  }
  const locationOf = (t, key) => locations(t).find((place) => place.key === key) || fail(400, M.location);

  // The real directory of a place and a path below it. Only a company's own place is ever created.
  async function resolveDir(place, sub, create) {
    const target = sub ? path.join(place.dir, ...sub.split('/')) : place.dir;
    if (create) await fsp.mkdir(target, { recursive: true }).catch(() => fail(400, M.missingDir));
    let realRoot, real;
    try {
      realRoot = await fsp.realpath(place.dir);
      real = await fsp.realpath(target);
      if (!(await fsp.stat(real)).isDirectory()) throw Error('not a directory');
    } catch { fail(400, M.missingDir); }
    if (!within(pathKey(real), pathKey(realRoot))) fail(400, M.outside);
    let data = '';
    try { data = pathKey(await fsp.realpath(context.dataDir)); } catch { /* no data directory to protect */ }
    if (data && (within(pathKey(real), data) || within(data, pathKey(real)))) fail(400, M.dataDir);
    return real;
  }
  // The files of a folder that can become documents ('other' are files of kinds that cannot). Breadth first, names
  // in order, so a folder over the limits is cut at the same place every time.
  async function walk(rootDir, recursive) {
    const files = [], other = [], queue = [['', 0]];
    let entries = 0, truncated = false;
    while (queue.length && !truncated) {
      const [rel, depth] = queue.shift(),
        dir = rel ? path.join(rootDir, ...rel.split('/')) : rootDir;
      if (rel) {
        const real = await fsp.realpath(dir).catch(() => '');
        if (!real || !within(pathKey(real), pathKey(rootDir))) continue;
      }
      let list;
      try { list = await fsp.readdir(dir, { withFileTypes: true }); } catch (error) { if (!rel) throw error; continue; }
      list.sort((a, b) => collator.compare(a.name, b.name));
      for (const entry of list) {
        if (++entries > FOLDER_LIMITS.entries) { truncated = true; break; }
        // Hidden files, Office's lock files (~$…) and anything reached through a link stay out.
        if (/^[.~]/.test(entry.name) || entry.isSymbolicLink()) continue;
        const child = rel ? rel + '/' + entry.name : entry.name;
        if (entry.isDirectory()) { if (recursive && depth < FOLDER_LIMITS.depth) queue.push([child, depth + 1]); continue; }
        if (!entry.isFile()) continue;
        if (!TYPES.test(entry.name)) { other.push(child); continue; }
        if (files.length >= FOLDER_LIMITS.files) { truncated = true; break; }
        const full = path.join(dir, entry.name);
        let stat;
        try { stat = await fsp.stat(full); } catch { continue; }
        files.push({ rel: child, full, name: entry.name, size: stat.size, signature: stat.size + ':' + Math.round(stat.mtimeMs) });
      }
    }
    return { files, other, truncated };
  }

  // ---- one round ----
  let stopping = false, active = null, controller = null;
  const STOP = Symbol('stop'), STALE = Symbol('stale');
  const halt = (code) => Object.assign(Error(code), { halt: code });
  // Text digests of an assistant's documents, kept by document and version so they are computed once.
  const digestCache = new Map();
  function digestOf(doc) {
    const key = doc.id + ':' + doc.version;
    if (!digestCache.has(key)) {
      if (digestCache.size > 5000) digestCache.clear();
      digestCache.set(key, hash(norm(doc.text)));
    }
    return digestCache.get(key);
  }
  async function readText(file, folder) {
    const bytes = await fsp.readFile(file.full);
    if (bytes.length > FOLDER_LIMITS.fileBytes) fail(413, '文件不能超过 8 MB');
    const options = { signal: controller?.signal, noOcr: folder.ocr !== 1 };
    let text;
    try {
      text = await parse(file.name, bytes, options);
    } catch (error) {
      // Text files saved in the company's usual older encoding (Shift_JIS, GBK) are read with it when UTF-8 fails.
      if (error?.message !== TEXT_ENCODING_ERROR || folder.encoding === 'utf-8' || !TEXTS.test(file.name)) throw error;
      text = await parse(file.name, bytes, { ...options, encoding: folder.encoding });
    }
    if (typeof text !== 'string' || !text.trim()) fail(400, '没有识别到有效文字，请提供清晰图片或含文字的文档。');
    if (text.length > 600000) fail(413, '提取文字超过 60 万字符，请拆分文档');
    return text;
  }
  const people = (t) => all("SELECT user FROM members WHERE tenant=? AND role IN ('owner','editor')", t).map((x) => x.user);

  async function execute(folder) {
    const t = folder.tenant, aid = folder.assistant;
    controller = new AbortController();
    run("UPDATE doc_folders SET state='running' WHERE id=?", folder.id);
    const report = { added: 0, updated: 0, moved: 0, removed: 0, conflicts: 0, newlyMissing: 0, pending: 0, other: 0, otherNames: [], truncated: false, massRemoval: 0 },
      touched = [];
    const current = () => {
      const row = get('SELECT revision FROM doc_folders WHERE id=?', folder.id);
      if (!row || row.revision !== folder.revision) throw STALE;
    };
    try {
      // Whoever set the folder up answers for what it reads: once that person no longer administers the company it waits.
      if (get('SELECT role FROM members WHERE tenant=? AND user=?', t, folder.actor)?.role !== 'owner') throw halt('actor');
      if (!get('SELECT 1 FROM assistants WHERE id=? AND tenant=? AND deleted=0', aid, t)) throw halt('assistant');
      const place = locations(t).find((x) => x.key === folder.location && pathKey(x.dir) === pathKey(folder.root));
      if (!place) throw halt('location');
      let listing;
      try { listing = await walk(await resolveDir(place, folder.sub, false), folder.recursive === 1); }
      catch { throw halt('unreadable'); }
      current();
      report.other = listing.other.length;
      report.otherNames = listing.other.slice(0, 5);
      report.truncated = listing.truncated;

      const rows = new Map(all('SELECT * FROM doc_folder_files WHERE folder=?', folder.id).map((row) => [row.path, row])),
        present = new Set(listing.files.map((file) => file.rel));
      const docOf = (docId) => docId && get('SELECT id,name,version,deleted,text FROM docs WHERE id=? AND tenant=? AND assistant=?', docId, t, aid);
      const put = (file, values) => {
        const prior = rows.get(file.rel),
          row = { folder: folder.id, tenant: t, path: file.rel, doc: '', signature: file.signature, digest: '', local_version: 0, state: 'ok', reason: '', detail: '', attempts: 0, synced: prior?.synced || '', ...values };
        run('INSERT INTO doc_folder_files(folder,tenant,path,doc,signature,digest,local_version,state,reason,detail,attempts,synced) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(folder,path) DO UPDATE SET doc=excluded.doc,signature=excluded.signature,digest=excluded.digest,local_version=excluded.local_version,state=excluded.state,reason=excluded.reason,detail=excluded.detail,attempts=excluded.attempts,synced=excluded.synced',
          row.folder, row.tenant, row.path, row.doc, row.signature, row.digest, row.local_version, row.state, row.reason, String(row.detail).slice(0, 300), row.attempts, row.synced);
        rows.set(file.rel, row);
        return row;
      };
      const skip = (file, reason, detail = '') => put(file, { ...keep(rows.get(file.rel)), state: 'skipped', reason, detail });
      // A file that was already a document stays tied to it whatever happens to this round's reading of it.
      const keep = (row) => (row?.doc ? { doc: row.doc, digest: row.digest, local_version: row.local_version } : {});
      let known = null; // what the assistant already holds: text digest → name, and the names in use
      const holdings = () => {
        if (!known) {
          known = { digests: new Map(), names: new Set(), count: 0 };
          for (const doc of all('SELECT id,name,version,text FROM docs WHERE tenant=? AND assistant=? AND deleted=0', t, aid)) {
            known.digests.set(digestOf(doc), doc.name);
            known.names.add(doc.name.toLowerCase());
            known.count++;
          }
        }
        return known;
      };
      const classify = (docId, text) => {
        if (folder.classification === 'restricted' || scanSensitive(text).length)
          run('INSERT INTO doc_classifications VALUES(?,?,?) ON CONFLICT(tenant,doc) DO UPDATE SET level=excluded.level', t, docId, 'restricted');
      };
      const origin = (docId, rel) => run('INSERT INTO knowledge_origins VALUES(?,?,?) ON CONFLICT(tenant,doc) DO UPDATE SET body=excluded.body', t, docId,
        JSON.stringify({ kind: 'sync', via: 'folder', folder: folder.id, service: folder.label, sourceId: rel.slice(0, 200), importedAt: now() }));

      let read = 0;
      for (const file of listing.files) {
        if (stopping) throw STOP;
        const row = rows.get(file.rel);
        // Left alone until a person says otherwise: the document was deleted in 知筑 while the file stayed.
        if (row?.reason === 'removed_here') continue;
        if (row?.doc && get('SELECT deleted FROM docs WHERE id=? AND tenant=? AND assistant=?', row.doc, t, aid)?.deleted !== 0) { put(file, { state: 'skipped', reason: 'removed_here' }); continue; }
        if (row && row.signature === file.signature) {
          if (row.state === 'missing') { put(file, { ...keep(row), state: 'ok' }); continue; }
          const again = (row.state === 'failed' && row.attempts < FOLDER_LIMITS.attempts) || (row.state === 'skipped' && row.reason === 'limit');
          if (!again) continue;
        }
        if (!file.size) { skip(file, 'empty'); continue; }
        if (file.size > FOLDER_LIMITS.fileBytes) { skip(file, 'too_big'); continue; }
        if (IMAGES.test(file.name) && folder.ocr !== 1) { skip(file, 'image'); continue; }
        if (!row?.doc && holdings().count >= FOLDER_LIMITS.docs) { skip(file, 'limit'); continue; }
        if (read >= FOLDER_LIMITS.round) { report.pending++; continue; }
        read++;
        let text;
        try {
          text = await readText(file, folder);
        } catch (error) {
          if (stopping) throw STOP;
          current();
          if (error?.message === NEEDS_OCR) skip(file, 'scan');
          else put(file, { ...keep(row), state: 'failed', reason: 'parse', attempts: (row?.signature === file.signature ? row.attempts : 0) + 1,
            detail: error?.message === TEXT_ENCODING_ERROR ? M.encoding : Number.isInteger(error?.status) ? error.message : M.unread });
          continue;
        }
        if (stopping) throw STOP;
        const digest = hash(norm(text));
        const outcome = transaction(db, () => {
          current();
          const doc = docOf(row?.doc);
          if (row?.doc && (!doc || doc.deleted)) { put(file, { state: 'skipped', reason: 'removed_here' }); return ''; }
          if (doc) {
            if (digest === row.digest) { put(file, { ...keep(row), state: 'ok', reason: row.reason === 'kept' ? 'kept' : '' }); return ''; }
            // Edited in 知筑 since it last came from the file: a person decides which one stands.
            if (doc.version !== row.local_version) { put(file, { ...keep(row), state: 'conflict' }); return row.state === 'conflict' ? '' : 'conflict'; }
            run('UPDATE docs SET text=?,version=version+1,updated=? WHERE id=? AND tenant=? AND version=?', text, now(), doc.id, t, doc.version);
            classify(doc.id, text);
            origin(doc.id, file.rel);
            put(file, { doc: doc.id, digest, local_version: doc.version + 1, synced: now() });
            if (known) { known.digests.delete(digestOf(doc)); known.digests.set(digest, doc.name); }
            return 'updated:' + doc.id;
          }
          // The same text as a file that is no longer where it was: the file was moved or renamed, the document stays.
          const moved = [...rows.values()].find((other) => other.doc && other.digest === digest && other.path !== file.rel && !present.has(other.path) && docOf(other.doc)?.deleted === 0);
          if (moved) {
            run('DELETE FROM doc_folder_files WHERE folder=? AND path=?', folder.id, moved.path);
            rows.delete(moved.path);
            put(file, { doc: moved.doc, digest, local_version: moved.local_version, state: moved.state === 'conflict' ? 'conflict' : 'ok', synced: moved.synced });
            origin(moved.doc, file.rel);
            return 'moved';
          }
          const have = holdings();
          if (have.count >= FOLDER_LIMITS.docs) { skip(file, 'limit'); return ''; }
          if (have.digests.has(digest)) { skip(file, 'duplicate', have.digests.get(digest)); return ''; }
          let name = docName(file.name);
          if (have.names.has(name.toLowerCase())) name = docName(file.rel.split('/').join(' - '));
          if (have.names.has(name.toLowerCase())) { skip(file, 'same_name', name); return ''; }
          const docId = id(), parts = file.rel.split('/');
          run('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,0,?)', docId, t, aid, name, (folder.label + (parts.length > 1 ? ' / ' + parts[0] : '')).slice(0, 80), folder.access, text, 1, now());
          classify(docId, text);
          origin(docId, file.rel);
          put(file, { doc: docId, digest, local_version: 1, synced: now() });
          have.digests.set(digest, name);
          have.names.add(name.toLowerCase());
          have.count++;
          return 'added';
        });
        if (outcome === 'added') { report.added++; touched.push(file.name); }
        else if (outcome === 'moved') report.moved++;
        else if (outcome === 'conflict') { report.conflicts++; touched.push(file.name); }
        else if (outcome.startsWith('updated:')) {
          report.updated++;
          touched.push(file.name);
          // Translations of it are now behind (D8).
          try { context.bilingual?.originalChanged(t, outcome.slice(8)); } catch { /* best effort */ }
        }
      }

      // Files that are gone. Looked at only when the folder was read whole and every new file has been read, so a
      // file that was moved is recognized before its old place counts as gone.
      if (!listing.truncated && !report.pending) {
        current();
        const gone = [...rows.values()].filter((row) => !present.has(row.path)), withDoc = [];
        for (const row of gone) {
          if (row.doc && docOf(row.doc)?.deleted === 0) withDoc.push(row);
          else { run('DELETE FROM doc_folder_files WHERE folder=? AND path=?', folder.id, row.path); rows.delete(row.path); }
        }
        const tracked = [...rows.values()].filter((row) => row.doc).length,
          withdraw = folder.on_remove === 'withdraw',
          mass = withDoc.length >= FOLDER_LIMITS.massRemoval && withDoc.length * 2 > tracked;
        if (withdraw && withDoc.length && (!mass || get('SELECT confirm_removal FROM doc_folders WHERE id=?', folder.id)?.confirm_removal === 1)) {
          transaction(db, () => {
            current();
            for (const row of withDoc) {
              run('UPDATE docs SET deleted=1,updated=? WHERE id=? AND tenant=? AND assistant=?', now(), row.doc, t, aid);
              run('DELETE FROM doc_folder_files WHERE folder=? AND path=?', folder.id, row.path);
            }
            run('UPDATE doc_folders SET confirm_removal=0 WHERE id=?', folder.id);
          });
          report.removed = withDoc.length;
          touched.push(...withDoc.map((row) => row.path.split('/').pop()));
        } else {
          for (const row of withDoc) if (row.state !== 'missing') {
            run("UPDATE doc_folder_files SET state='missing' WHERE folder=? AND path=?", folder.id, row.path);
            report.newlyMissing++;
            touched.push(row.path.split('/').pop());
          }
          if (withdraw && mass) report.massRemoval = withDoc.length;
        }
      }
      current();
      run('UPDATE doc_folders SET state=?,last_run=?,last_error=?,report=?,next=? WHERE id=?', report.pending ? 'queued' : 'idle', now(), '', JSON.stringify(report), Date.now() + folder.minutes * 60000, folder.id);
    } catch (error) {
      if (error === STALE) {
        // Changed or removed while it ran: whatever the new settings say happens in the next round.
        run("UPDATE doc_folders SET state='idle' WHERE id=? AND state='running'", folder.id);
      } else if (error === STOP || stopping) {
        run("UPDATE doc_folders SET state='queued' WHERE id=? AND state='running'", folder.id);
      } else {
        if (!error?.halt) console.error(JSON.stringify({ event: 'doc_folder_failed', error: String(error?.message || error).slice(0, 200) }));
        const code = error?.halt || 'failed', before = get('SELECT last_error FROM doc_folders WHERE id=?', folder.id)?.last_error;
        run("UPDATE doc_folders SET state='idle',last_run=?,last_error=?,next=? WHERE id=?", now(), code, Date.now() + folder.minutes * 60000, folder.id);
        // Told once, when it starts to fail; the page and the status page keep showing it.
        if (before !== code) notify(t, folder, { 'zh-CN': '资料文件夹读不了：' + folder.label, ja: '資料フォルダを読めません：' + folder.label, en: 'A document folder cannot be read: ' + folder.label }, { 'zh-CN': HALTS[code], ...HALT_NOTICE[code] }, true);
      }
      return;
    } finally {
      controller = null;
    }
    const changes = report.added + report.updated + report.removed;
    if (changes + report.moved) audit(t, folder.actor, '资料文件夹同步「' + folder.label + '」：新增 ' + report.added + '、更新 ' + report.updated + '、移动 ' + report.moved + '、停用 ' + report.removed + '；未自动发布');
    if (changes + report.conflicts + report.newlyMissing + (report.massRemoval ? 1 : 0)) {
      const names = [...new Set(touched)], counts = '＋' + report.added + ' ↻' + report.updated + ' −' + report.removed + (report.conflicts + report.newlyMissing + (report.massRemoval ? 1 : 0) ? ' ⚠' + (report.conflicts + report.newlyMissing + (report.massRemoval ? 1 : 0)) : '');
      notify(t, folder, changes
        ? { 'zh-CN': '资料文件夹有变化：' + folder.label + '（重新验收并发布后员工才会用到）', ja: '資料フォルダに変更があります：' + folder.label + '（再検証・公開後に従業員へ反映）', en: 'A document folder changed: ' + folder.label + ' (accept and publish again for employees to use it)' }
        : { 'zh-CN': '资料文件夹有文件要处理：' + folder.label, ja: '資料フォルダに確認が必要なファイルがあります：' + folder.label, en: 'Files in a document folder need a decision: ' + folder.label },
      counts + '：' + names.slice(0, 5).join('、') + (names.length > 5 ? '…' : ''));
    }
  }
  function notify(t, folder, title, body, urgent = false) {
    try { context.notifications?.notify(t, people(t), { kind: 'alert', link: '/folders', title, body, urgent }); } catch { /* best effort */ }
  }
  function wake() {
    if (stopping || active) return;
    const folder = get("SELECT * FROM doc_folders WHERE state='queued' OR (state='idle' AND enabled=1 AND next<=?) ORDER BY CASE state WHEN 'queued' THEN 0 ELSE 1 END,next LIMIT 1", Date.now());
    if (folder) active = execute(folder).catch((error) => console.error(JSON.stringify({ event: 'doc_folder_failed', error: String(error?.message || error).slice(0, 200) }))).finally(() => { active = null; if (!stopping) setImmediate(wake); });
  }
  const timer = base ? setInterval(wake, intervalMs) : null;
  timer?.unref();

  // ---- what the pages read ----
  function published(t, a) {
    const release = a.release && get('SELECT snapshot FROM releases WHERE id=? AND tenant=? AND assistant=?', a.release, t, a.id);
    if (!release) return null;
    try { return new Map(JSON.parse(release.snapshot).docs.map((doc) => [doc.id, doc.version])); } catch { return new Map(); }
  }
  function view(folder, live) {
    const files = all("SELECT f.path,f.doc,f.state,f.reason,f.detail,f.synced,f.local_version,d.name,d.version,d.deleted FROM doc_folder_files f LEFT JOIN docs d ON d.id=f.doc AND d.tenant=f.tenant WHERE f.folder=? ORDER BY CASE f.state WHEN 'ok' THEN 1 ELSE 0 END,f.path LIMIT 600", folder.id);
    const counts = { documents: 0, problems: 0, unpublished: 0 };
    for (const file of files) {
      const alive = file.doc && file.deleted === 0;
      if (alive) counts.documents++;
      if (file.state !== 'ok') counts.problems++;
      // Not in what employees get: the assistant has no published version yet, or this version of the document is newer.
      if (alive && (!live || live.get(file.doc) !== file.version)) counts.unpublished++;
    }
    let report = {};
    try { report = JSON.parse(folder.report); } catch { /* shown empty */ }
    return {
      id: folder.id, label: folder.label, location: folder.location, sub: folder.sub, dir: folder.dir,
      access: folder.access, classification: folder.classification, minutes: folder.minutes, recursive: folder.recursive === 1,
      ocr: folder.ocr === 1, encoding: folder.encoding, onRemove: folder.on_remove, enabled: folder.enabled === 1,
      state: folder.state, lastRun: folder.last_run, lastError: folder.last_error, revision: folder.revision,
      setBy: get('SELECT name FROM users WHERE id=?', folder.actor)?.name || '',
      report, counts, published: !!live,
      files: files.map((file) => ({ path: file.path, state: file.state, reason: file.reason, detail: file.detail, synced: file.synced,
        document: file.doc && file.deleted === 0 ? { id: file.doc, name: file.name, version: file.version, published: !!live && live.get(file.doc) === file.version } : null })),
    };
  }
  function overview(t, a, m) {
    const live = published(t, a), mine = m.role === 'owner';
    return {
      available: !!base,
      canConfigure: mine,
      // Where a folder may be: paths on the server are for the people who set folders up.
      locations: mine ? locations(t).map((place) => ({ key: place.key, dir: place.dir, own: place.own })) : [],
      limits: { perAssistant: FOLDER_LIMITS.perAssistant, files: FOLDER_LIMITS.files, minutes: FOLDER_LIMITS.minutes, megabytes: FOLDER_LIMITS.fileBytes / 1048576, docs: FOLDER_LIMITS.docs },
      encodings: ENCODINGS,
      folders: all('SELECT * FROM doc_folders WHERE tenant=? AND assistant=? ORDER BY created', t, a.id).map((folder) => view(folder, live)),
    };
  }
  // For the status page: folders that cannot be read, or hold files a person must decide about.
  function attention(t) {
    return all('SELECT f.id,f.label,f.last_error,f.report,a.name AS assistant FROM doc_folders f JOIN assistants a ON a.id=f.assistant AND a.tenant=f.tenant AND a.deleted=0 WHERE f.tenant=?', t)
      .map((folder) => {
        const waiting = get("SELECT COUNT(*) AS n FROM doc_folder_files WHERE folder=? AND state IN ('conflict','failed','missing')", folder.id).n;
        let mass = 0;
        try { mass = JSON.parse(folder.report).massRemoval || 0; } catch { /* none */ }
        return { label: folder.label, assistant: folder.assistant, error: folder.last_error, waiting: waiting + (mass ? 1 : 0) };
      }).filter((item) => item.error || item.waiting);
  }

  // ---- settings ----
  const one = (t, aid, fid) => get('SELECT * FROM doc_folders WHERE id=? AND tenant=? AND assistant=?', String(fid || ''), t, aid) || fail(404, M.none);
  const pick = (value, options, fallback) => (value === undefined && fallback !== undefined ? fallback : options.includes(value) ? value : fail(400, M.option));
  const flag = (value, fallback) => (value === undefined && fallback !== undefined ? fallback : typeof value === 'boolean' ? value : fail(400, M.option));
  function labelOf(t, aid, value, except) {
    const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim() : '';
    if (!text || text.length > 40) fail(400, M.label);
    if (all('SELECT id,label FROM doc_folders WHERE tenant=? AND assistant=?', t, aid).some((row) => row.id !== except && row.label.toLowerCase() === text.toLowerCase())) fail(409, M.label);
    return text;
  }
  const queue = (fid) => { run("UPDATE doc_folders SET state='queued' WHERE id=? AND state='idle'", fid); setImmediate(wake); };
  const recheck = (fid) => run("UPDATE doc_folder_files SET signature='',attempts=0 WHERE folder=? AND state IN ('failed','skipped') AND reason<>'removed_here'", fid);

  async function create(t, u, a, body) {
    if (all('SELECT id FROM doc_folders WHERE tenant=? AND assistant=?', t, a.id).length >= FOLDER_LIMITS.perAssistant) fail(400, M.manyAssistant);
    if (get('SELECT COUNT(*) AS n FROM doc_folders WHERE tenant=?', t).n >= FOLDER_LIMITS.perCompany) fail(400, M.manyCompany);
    const place = locationOf(t, body.location),
      sub = folderPath(body.sub, place.own),
      access = pick(body.access, ['all', 'admin']),
      classification = pick(body.classification, ['internal', 'restricted']),
      minutes = body.minutes === undefined ? 15 : FOLDER_LIMITS.minutes.includes(body.minutes) ? body.minutes : fail(400, M.minutes),
      recursive = flag(body.recursive, true), ocr = flag(body.ocr, false), enabled = flag(body.enabled, true),
      encoding = pick(body.encoding, ENCODINGS, 'utf-8'),
      onRemove = pick(body.onRemove, ['keep', 'withdraw'], 'keep'),
      label = labelOf(t, a.id, body.label === undefined || body.label === '' ? (sub ? sub.split('/').pop() : path.basename(place.dir)).slice(0, 40) : body.label);
    const dir = await resolveDir(place, sub, place.own), key = pathKey(dir);
    // One folder, one set of documents: not the same folder twice, nor a folder inside one that is synced already.
    if (all('SELECT dir_key FROM doc_folders').some((row) => within(key, row.dir_key) || within(row.dir_key, key))) fail(409, M.overlap);
    const fid = id();
    run('INSERT INTO doc_folders(id,tenant,assistant,label,location,root,sub,dir,dir_key,access,classification,minutes,recursive,ocr,encoding,on_remove,enabled,actor,state,next,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      fid, t, a.id, label, place.key, place.dir, sub, dir, key, access, classification, minutes, recursive ? 1 : 0, ocr ? 1 : 0, encoding, onRemove, enabled ? 1 : 0, u.id, enabled ? 'queued' : 'idle', Date.now(), now());
    audit(t, u.id, '登记资料同步文件夹「' + label + '」→ 助手「' + a.name + '」（' + (access === 'all' ? '全体成员可见' : '仅管理员和编辑者') + '，' + (classification === 'restricted' ? '不发云端' : '可发云端') + '，每 ' + minutes + ' 分钟）');
    setImmediate(wake);
    return { id: fid };
  }
  function update(t, u, a, folder, body) {
    if (body.revision !== folder.revision) fail(409, M.stale);
    if (folder.state === 'running') fail(409, M.busy);
    const next = {
      label: body.label === undefined ? folder.label : labelOf(t, a.id, body.label, folder.id),
      access: pick(body.access, ['all', 'admin'], folder.access),
      classification: pick(body.classification, ['internal', 'restricted'], folder.classification),
      minutes: body.minutes === undefined ? folder.minutes : FOLDER_LIMITS.minutes.includes(body.minutes) ? body.minutes : fail(400, M.minutes),
      ocr: flag(body.ocr, folder.ocr === 1) ? 1 : 0,
      encoding: pick(body.encoding, ENCODINGS, folder.encoding),
      onRemove: pick(body.onRemove, ['keep', 'withdraw'], folder.on_remove),
      enabled: flag(body.enabled, folder.enabled === 1) ? 1 : 0,
    };
    transaction(db, () => {
      run('UPDATE doc_folders SET label=?,access=?,classification=?,minutes=?,ocr=?,encoding=?,on_remove=?,enabled=?,actor=?,revision=revision+1,next=?,last_error=?,confirm_removal=0 WHERE id=?',
        next.label, next.access, next.classification, next.minutes, next.ocr, next.encoding, next.onRemove, next.enabled, u.id, Date.now(), '', folder.id);
      // Files left out for a reason these settings decide are looked at again.
      if (next.ocr !== folder.ocr || next.encoding !== folder.encoding) recheck(folder.id);
      audit(t, u.id, '修改资料同步文件夹「' + next.label + '」的设置' + (next.enabled !== folder.enabled ? (next.enabled ? '（开启）' : '（暂停）') : ''));
    });
    if (next.enabled) setImmediate(wake);
    return { ok: true };
  }
  function remove(t, u, folder, body) {
    if (folder.state === 'running') fail(409, M.busy);
    const withDocs = flag(body.removeDocs, false);
    const docs = all("SELECT doc FROM doc_folder_files WHERE folder=? AND doc<>''", folder.id).map((row) => row.doc);
    transaction(db, () => {
      for (const doc of docs) {
        if (withDocs) run('UPDATE docs SET deleted=1,updated=? WHERE id=? AND tenant=? AND deleted=0', now(), doc, t);
        // Kept documents become ordinary ones: nothing follows a file any more.
        else run('DELETE FROM knowledge_origins WHERE tenant=? AND doc=?', t, doc);
      }
      run('DELETE FROM doc_folder_files WHERE folder=?', folder.id);
      run('DELETE FROM doc_folders WHERE id=?', folder.id);
      audit(t, u.id, '取消资料同步文件夹「' + folder.label + '」（' + (withDocs ? '同时删除它带来的 ' + docs.length + ' 份资料' : '资料保留') + '）');
    });
    return { removed: true, documents: withDocs ? docs.length : 0 };
  }
  // What a person decides about one file.
  function decide(t, u, folder, body) {
    if (folder.state === 'running') fail(409, M.busy);
    const row = get('SELECT * FROM doc_folder_files WHERE folder=? AND path=?', folder.id, String(body.path || '')) || fail(404, M.file);
    const doc = row.doc && get('SELECT id,name,version,deleted FROM docs WHERE id=? AND tenant=?', row.doc, t), name = row.path.split('/').pop();
    const choice = body.choice;
    if (choice === 'use-file' && row.state === 'conflict' && doc && !doc.deleted) {
      // The next round sees a changed file and a document nobody touched since: the file's text becomes the next version.
      run("UPDATE doc_folder_files SET local_version=?,signature='' WHERE folder=? AND path=?", doc.version, folder.id, row.path);
      audit(t, u.id, '资料文件夹冲突：用文件覆盖「' + doc.name + '」在知筑里的修改');
      queue(folder.id);
    } else if (choice === 'keep-edit' && row.state === 'conflict') {
      run("UPDATE doc_folder_files SET state='ok',reason='kept' WHERE folder=? AND path=?", folder.id, row.path);
      audit(t, u.id, '资料文件夹冲突：保留「' + (doc?.name || name) + '」在知筑里的修改');
    } else if (choice === 'delete-document' && row.state === 'missing' && doc) {
      transaction(db, () => {
        run('UPDATE docs SET deleted=1,updated=? WHERE id=? AND tenant=?', now(), doc.id, t);
        run('DELETE FROM doc_folder_files WHERE folder=? AND path=?', folder.id, row.path);
        audit(t, u.id, '删除资料「' + doc.name + '」（文件已从同步文件夹移走）');
      });
    } else if (choice === 'keep-document' && row.state === 'missing' && doc) {
      transaction(db, () => {
        run('DELETE FROM knowledge_origins WHERE tenant=? AND doc=?', t, doc.id);
        run('DELETE FROM doc_folder_files WHERE folder=? AND path=?', folder.id, row.path);
        audit(t, u.id, '保留资料「' + doc.name + '」（文件已从同步文件夹移走，不再跟随文件）');
      });
    } else if (choice === 'import-again' && row.reason === 'removed_here') {
      run('DELETE FROM doc_folder_files WHERE folder=? AND path=?', folder.id, row.path);
      audit(t, u.id, '重新从同步文件夹导入「' + name + '」');
      queue(folder.id);
    } else fail(409, M.choice);
    return { ok: true };
  }
  async function browse(t, url) {
    const place = locationOf(t, url.searchParams.get('location') || ''), sub = folderPath(url.searchParams.get('sub') || '', false);
    let dir;
    try { dir = await resolveDir(place, sub, false); } catch (error) { if (place.own && !sub) return { sub, folders: [], files: 0 }; throw error; }
    const list = (await fsp.readdir(dir, { withFileTypes: true })).filter((entry) => !/^[.~]/.test(entry.name) && !entry.isSymbolicLink());
    return {
      sub,
      folders: list.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort(collator.compare).slice(0, 200),
      files: list.filter((entry) => entry.isFile() && TYPES.test(entry.name)).length,
    };
  }

  async function routes({ t, aid, a, u, m, method, body, p, url }) {
    edit(m);
    const target = p[6], action = p[7];
    if (!target && method === 'GET') return overview(t, a, m);
    if (!base) fail(409, M.off);
    // Deciding about one file is work on a document; everything else reads the server's folders and is for the administrator.
    if (target && action === 'files' && method === 'POST') {
      context.rate('doc-folders:' + t, 60);
      return decide(t, u, one(t, aid, target), body || {});
    }
    owner(m);
    if (target === 'browse' && method === 'GET') { context.rate('doc-folders-browse:' + t, 120); return browse(t, url); }
    context.rate('doc-folders:' + t, 60);
    if (!target && method === 'POST') return create(t, u, a, body || {});
    const folder = one(t, aid, target);
    if (!action && method === 'PUT') return update(t, u, a, folder, body || {});
    if (method !== 'POST') fail(405, '不支持此操作');
    if (action === 'run') {
      if (body?.recheck === true) recheck(folder.id);
      queue(folder.id);
      return { state: get('SELECT state FROM doc_folders WHERE id=?', folder.id).state };
    }
    if (action === 'confirm-removal') {
      run('UPDATE doc_folders SET confirm_removal=1 WHERE id=?', folder.id);
      audit(t, u.id, '确认停用资料同步文件夹「' + folder.label + '」里已移走文件的资料');
      queue(folder.id);
      return { ok: true };
    }
    if (action === 'remove') return remove(t, u, folder, body || {});
    fail(404, '接口不存在');
  }
  return {
    routes, attention, wake,
    close: async () => { stopping = true; clearInterval(timer); controller?.abort(); if (active) await active; },
  };
}
