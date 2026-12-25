import {
  createEncryptedBackup,
  restoreEncryptedBackup,
} from '../modules/storage/encrypted-backup.mjs';
const [action, source, target] = process.argv.slice(2);
try {
  if (!['create', 'restore'].includes(action) || !source || !target)
    throw Error(
      '用法: node scripts/backup.mjs create|restore 来源 目标；口令通过 ZHIZHU_BACKUP_PASSWORD 环境变量传入',
    );
  const result = await (action === 'create' ? createEncryptedBackup : restoreEncryptedBackup)(
    source,
    target,
    process.env.ZHIZHU_BACKUP_PASSWORD,
  );
  console.log(JSON.stringify(result));
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
