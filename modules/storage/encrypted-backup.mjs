import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { gzipSync, gunzipSync } from 'node:zlib';
import { DatabaseSync, backup } from 'node:sqlite';
const scrypt = promisify(crypto.scrypt),
  magic = Buffer.from('ZZBACKUP1');
function passwordCheck(password) {
  if (typeof password !== 'string' || password.length < 16 || password.length > 1024)
    throw Error('备份口令须为 16–1024 字符');
}
export async function createEncryptedBackup(dataDir, target, password) {
  passwordCheck(password);
  if (fs.existsSync(target)) throw Error('备份目标已存在，不覆盖');
  const source = path.resolve(dataDir),
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'zhizhu-backup-'));
  let db;
  try {
    const master = fs.readFileSync(path.join(source, 'master.key'));
    if (master.length !== 32) throw Error('主密钥格式无效');
    db = new DatabaseSync(path.join(source, 'zhizhu.sqlite'), { readOnly: true });
    const snapshot = path.join(temp, 'snapshot.sqlite');
    await backup(db, snapshot);
    db.close();
    db = null;
    const payload = gzipSync(
      Buffer.from(
        JSON.stringify({
          format: 1,
          created: new Date().toISOString(),
          database: fs.readFileSync(snapshot).toString('base64'),
          master: master.toString('base64'),
        }),
      ),
    );
    const salt = crypto.randomBytes(16),
      iv = crypto.randomBytes(12),
      key = await scrypt(password, salt, 32),
      cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(magic);
    const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
    fs.writeFileSync(target, Buffer.concat([magic, salt, iv, cipher.getAuthTag(), ciphertext]), {
      flag: 'wx',
      mode: 0o600,
    });
    return { file: path.resolve(target), bytes: fs.statSync(target).size };
  } finally {
    db?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
export async function restoreEncryptedBackup(source, target, password) {
  passwordCheck(password);
  const destination = path.resolve(target);
  if (fs.existsSync(destination)) throw Error('恢复目标必须不存在，禁止覆盖现有数据');
  const data = fs.readFileSync(source);
  if (data.length < 53 || !data.subarray(0, 9).equals(magic)) throw Error('备份格式无效');
  let payload;
  try {
    const key = await scrypt(password, data.subarray(9, 25), 32),
      decipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(25, 37));
    decipher.setAAD(magic);
    decipher.setAuthTag(data.subarray(37, 53));
    payload = JSON.parse(
      gunzipSync(Buffer.concat([decipher.update(data.subarray(53)), decipher.final()]), {
        maxOutputLength: 1024 * 1024 * 1024,
      }).toString(),
    );
  } catch {
    throw Error('口令错误、备份损坏或文件超出恢复限制');
  }
  if (
    payload.format !== 1 ||
    typeof payload.database !== 'string' ||
    typeof payload.master !== 'string' ||
    Buffer.from(payload.master, 'base64').length !== 32
  )
    throw Error('备份内容无效');
  fs.mkdirSync(destination, { recursive: false, mode: 0o700 });
  let db;
  try {
    fs.writeFileSync(
      path.join(destination, 'zhizhu.sqlite'),
      Buffer.from(payload.database, 'base64'),
      { flag: 'wx', mode: 0o600 },
    );
    fs.writeFileSync(path.join(destination, 'master.key'), Buffer.from(payload.master, 'base64'), {
      flag: 'wx',
      mode: 0o600,
    });
    db = new DatabaseSync(path.join(destination, 'zhizhu.sqlite'));
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok')
      throw Error('数据库完整性检查失败');
    // Restored authentication must require fresh login; backup sessions cannot revive access.
    db.exec('DELETE FROM sessions');
    for (const table of ['employee_invites','employee_batches','data_file_previews','test_drafts'])
      if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table)) db.exec('DELETE FROM ' + table);
    for(const table of ['source_sync','quality_schedules'])if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table))db.exec('UPDATE '+table+' SET enabled=0');
    if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='source_sync'").get())db.exec("UPDATE source_sync SET state='idle'");
      for(const table of ['sso_states','sso_sessions'])if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table))db.exec('DELETE FROM '+table);
    if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='account_tokens'").get())db.exec('DELETE FROM account_tokens');
    if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='quality_reviews'").get())db.exec('DELETE FROM quality_reviews');
    db.close();
    db = null;
    return { directory: destination, created: payload.created, sessionsInvalidated: true };
  } catch (e) {
    db?.close();
    fs.rmSync(destination, { recursive: true, force: true });
    throw e;
  }
}
