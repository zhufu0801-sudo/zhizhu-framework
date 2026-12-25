// Copies the data folder of the real instance to a dated folder outside the project, before a new
// version is started on it for the first time. Nothing in the data folder is opened or changed:
// files are copied as they are. Run it with the service stopped; if the service is running, the
// copy is still made but marked, because a database that is being written to may not copy cleanly.
//   node --env-file-if-exists=.env scripts/backup-data.mjs        (or double-click backup-data.cmd)
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.resolve(root, process.env.ZHIZHU_DATA_DIR || 'data');
const targetRoot = path.resolve(process.env.ZHIZHU_MANUAL_BACKUP_DIR || path.join(path.parse(root).root, 'zhizhu-backups'));
const port = Number(process.env.PORT || 4321);
const lines = [];
const say = (line) => { console.log(line); lines.push(line); };

function measure(dir) {
  let files = 0, bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { const inner = measure(full); files += inner.files; bytes += inner.bytes; }
    else if (entry.isFile()) { files++; bytes += fs.statSync(full).size; }
  }
  return { files, bytes };
}
const megabytes = (bytes) => (bytes / 1048576).toFixed(1) + ' MB';

async function main() {
  say('==== backup started ' + new Date().toISOString());
  if (!fs.existsSync(dataDir)) { say('没有数据目录，无需备份：' + dataDir); return; }
  const inside = path.relative(dataDir, targetRoot);
  if (!inside || (!inside.startsWith('..') && !path.isAbsolute(inside))) throw new Error('备份位置不能在数据目录里面');
  let running = false;
  try { running = (await (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).json()).ok === true; } catch {}
  const source = measure(dataDir);
  const free = fs.statfsSync(fs.existsSync(targetRoot) ? targetRoot : path.parse(targetRoot).root);
  if (free.bavail * free.bsize < source.bytes * 2 + 1073741824) throw new Error(`磁盘空间不够：需要 ${megabytes(source.bytes)}，并至少再留 1 GB`);
  const now = new Date(), two = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const target = path.join(targetRoot, 'data-' + stamp + (running ? '-service-was-running' : ''));
  fs.mkdirSync(targetRoot, { recursive: true });
  fs.cpSync(dataDir, target, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
  const copy = measure(target);
  say(`数据目录：${dataDir}`);
  say(`备份到：  ${target}`);
  say(`文件 ${copy.files}/${source.files} 个，${megabytes(copy.bytes)}（原目录 ${megabytes(source.bytes)}）`);
  if (copy.files !== source.files || copy.bytes !== source.bytes) say('注意：备份与原目录的文件数或大小不一致（复制期间有文件在变化）。');
  if (running) say(`注意：端口 ${port} 上的服务正在运行。这份备份可能不完整；升级前请先停止服务，再运行一次本脚本。`);
  else say('服务未在运行，备份完成。');
}

main().catch((error) => { say('备份没有完成：' + error.message); process.exitCode = 1; }).finally(() => {
  say('==== backup finished ' + new Date().toISOString());
  try {
    fs.mkdirSync(path.join(root, 'work', 'checks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'work', 'checks', 'backup-log.txt'), lines.join('\r\n') + '\r\n');
  } catch {}
});
