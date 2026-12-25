// Reads an uploaded pack (a .zip of one plugin folder) into memory, without writing anything and without running
// anything. Everything a zip can carry that a plugin folder may not is refused here: paths that leave the folder,
// links, more files or bytes than a plugin may have, and archives that grow far beyond their size when unpacked.
import { createRequire } from 'node:module';
import { fail } from '../core/values.mjs';

const require = createRequire(import.meta.url);

// The archive itself. As base64 inside the request it has to stay under the API's body limit (13 MB).
export const PACK_ZIP_MAX = 8 * 1024 * 1024;
// What an operating system adds to an archive by itself; not part of the pack.
const NOISE = (name) => name.startsWith('__MACOSX/') || /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/.test(name);
// One path inside the pack: plain segments, nothing that could point outside the folder or mean something else on Windows.
function cleanName(raw) {
  const name = String(raw).replace(/\\/g, '/');
  if (!name || name.length > 240 || name.startsWith('/') || /[\u0000-\u001f\u007f:*?"<>|]/.test(name)) fail(400, '压缩包里有不允许的文件路径');
  // Also the names Windows keeps for devices (CON, NUL, COM1…): a file of that name cannot be written there.
  for (const part of name.split('/')) if (!part || part === '.' || part === '..' || part.endsWith('.') || part.endsWith(' ') || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)) fail(400, '压缩包里有不允许的文件路径');
  return name;
}
// Unpacks one entry, stopping as soon as it has given more than is left of the allowance.
function unpack(entry, left) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, done = false;
    const stream = entry.internalStream('nodebuffer');
    const end = (error, value) => { if (done) return; done = true; if (error) { try { stream.pause(); } catch { /* already stopped */ } reject(error); } else resolve(value); };
    stream
      .on('data', (chunk) => {
        if (done) return;
        size += chunk.length;
        if (size > left) { end(Object.assign(Error('扩展包解开后的体积超过上限'), { status: 413 })); return; }
        chunks.push(chunk);
      })
      .on('error', () => end(Object.assign(Error('压缩包已损坏，无法读取'), { status: 400 })))
      .on('end', () => end(null, Buffer.concat(chunks)));
    stream.resume();
  });
}

// → { files: [{ name, content }], bytes }, names relative to the plugin folder (the one holding plugin.json).
export async function readPackArchive(buffer, { maxFiles, maxBytes }) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) fail(400, '请选择扩展包的压缩包（.zip）');
  if (buffer.length > PACK_ZIP_MAX) fail(413, '压缩包超过 8 MB');
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) fail(400, '请选择扩展包的压缩包（.zip）');
  let zip;
  try { zip = await require('jszip').loadAsync(buffer, { createFolders: false }); }
  catch { fail(400, '压缩包已损坏，无法读取'); }
  const entries = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    // A link stored in the archive (Unix file type "symbolic link").
    if (entry.unixPermissions && (entry.unixPermissions & 0o170000) === 0o120000) fail(400, '压缩包里不能有符号链接');
    const name = cleanName(entry.unsafeOriginalName ?? entry.name);
    if (NOISE(name)) continue;
    entries.push({ name, entry });
    if (entries.length > maxFiles) fail(413, '扩展包的文件数量超过上限');
  }
  if (!entries.length) fail(400, '压缩包是空的');
  // Either the plugin's files are at the top of the archive, or the archive holds the one plugin folder.
  let prefix = '';
  if (!entries.some((e) => e.name === 'plugin.json')) {
    const top = new Set(entries.map((e) => e.name.split('/')[0]));
    if (top.size !== 1 || !entries.some((e) => e.name === [...top][0] + '/plugin.json')) fail(400, '压缩包里没有找到 plugin.json：请压缩扩展包的那一个文件夹');
    prefix = [...top][0] + '/';
  }
  const seen = new Set(), files = [];
  let bytes = 0;
  for (const { name, entry } of entries) {
    const relative = name.slice(prefix.length), key = relative.toLowerCase();
    // Two names that differ only in case would be one file on Windows and macOS.
    if (seen.has(key)) fail(400, '压缩包里有重名的文件');
    seen.add(key);
    let content;
    try { content = await unpack(entry, maxBytes - bytes); }
    catch (error) { fail(error.status || 400, error.message); }
    bytes += content.length;
    files.push({ name: relative, content });
  }
  return { files, bytes };
}
