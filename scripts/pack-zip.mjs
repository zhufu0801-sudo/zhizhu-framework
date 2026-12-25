// Makes the .zip of a pack folder for uploading on the plugins page, and prints the file digest the page will show
// after the upload, so the two can be compared. Usage: node scripts/pack-zip.mjs <pack folder> [output.zip]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { digestDirectory } from '../modules/plugins/service.mjs';
import { PACK_ZIP_MAX } from '../modules/plugins/pack-archive.mjs';

const [folder, output] = process.argv.slice(2);
if (!folder) { console.error('用法：node scripts/pack-zip.mjs <扩展包文件夹> [输出.zip]'); process.exit(2); }
const dir = path.resolve(folder);
if (!fs.existsSync(path.join(dir, 'plugin.json'))) { console.error('这个文件夹里没有 plugin.json：' + dir); process.exit(2); }
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
const name = String(manifest.name || path.basename(dir));
const zip = new (createRequire(import.meta.url)('jszip'))();
let files = 0;
(function walk(relative) {
  for (const entry of fs.readdirSync(path.join(dir, relative), { withFileTypes: true })) {
    const at = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) walk(at);
    // A fixed date, so the same files always give the same archive.
    else if (entry.isFile()) { zip.file(name + '/' + at, fs.readFileSync(path.join(dir, at)), { date: new Date('2020-01-01T00:00:00Z') }); files++; }
  }
})('');
const target = path.resolve(output || name + '-' + String(manifest.version || '0.0.0') + '.zip');
const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 }, platform: 'UNIX' });
if (bytes.length > PACK_ZIP_MAX) { console.error('压缩包有 ' + (bytes.length / 1048576).toFixed(1) + ' MB，超过页面上传的 8 MB 上限'); process.exit(1); }
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, bytes);
const digest = digestDirectory(dir);
console.log('扩展包：' + name + ' ' + (manifest.version || ''));
console.log('文件数：' + files + '，压缩包 ' + (bytes.length / 1024).toFixed(0) + ' KB');
console.log('文件指纹：' + digest + '（页面上显示前 12 位：' + digest.slice(0, 12) + '）');
console.log('已生成：' + target);
