// D9: a meeting recording into the documents. The recording is turned into text by a speech-to-text service the
// company sets up — preferably one inside the company (a local Whisper server speaking the OpenAI-compatible
// /audio/transcriptions), or a cloud one — and the text becomes a document of an assistant, marked as a
// transcript of that file. The audio itself is not kept.
//   GET/PUT /api/workspaces/<t>/speech               { mode: local|cloud, baseUrl, model, key? } (administrators; the key is never sent back)
//   POST    /api/workspaces/<t>/assistants/<a>/recordings { name, type, base64, category?, access?, allowCloud? }
import crypto from 'node:crypto';
import { fail, str, now, localDay } from '../core/values.mjs';
import { modelRequest, validateEndpoint } from '../models/provider.mjs';

export const AUDIO_TYPES = Object.freeze(['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg', 'video/mp4']);
const MAX_BYTES = 25 * 1024 * 1024;
// One file as multipart/form-data, the way /audio/transcriptions takes it.
export function multipart(fields, file) {
  const boundary = '----zhizhu' + crypto.randomBytes(12).toString('hex');
  const parts = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name.replace(/["\r\n]/g, '_')}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.bytes, Buffer.from(`\r\n--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: 'multipart/form-data; boundary=' + boundary };
}

export function createAudio(context) {
  const { db, get, run, audit, vault, rate } = context;
  db.exec('CREATE TABLE IF NOT EXISTS speech_settings(tenant TEXT PRIMARY KEY,mode TEXT NOT NULL,base_url TEXT NOT NULL,model TEXT NOT NULL,secret TEXT NOT NULL DEFAULT \'\',updated TEXT NOT NULL,updated_by TEXT NOT NULL)');
  const settings = (t) => get('SELECT * FROM speech_settings WHERE tenant=?', t);
  const view = (s) => (s ? { mode: s.mode, baseUrl: s.base_url, model: s.model, hasKey: !!s.secret, updated: s.updated } : null);
  async function speechRoutes({ t, m, u, method, body = {} }) {
    if (method === 'GET') { if (!['owner', 'editor'].includes(m.role)) fail(403, '需要管理员或编辑者权限'); return { settings: view(settings(t)) }; }
    if (method !== 'PUT') return undefined;
    if (m.role !== 'owner') fail(403, '只有企业管理员可以设置语音转文字服务');
    if (body.remove === true) { run('DELETE FROM speech_settings WHERE tenant=?', t); audit(t, u.id, '删除语音转文字服务设置'); return { settings: null }; }
    const mode = body.mode === 'cloud' ? 'cloud' : 'local';
    const baseUrl = await validateEndpoint({ mode, baseUrl: str(body.baseUrl, 300) });
    const model = str(body.model || 'whisper-1', 80);
    const before = settings(t);
    // A key typed in replaces the stored one; left empty, the stored key is kept.
    const secret = typeof body.key === 'string' && body.key ? vault.seal(str(body.key, 500)) : before?.secret || '';
    run('INSERT INTO speech_settings VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant) DO UPDATE SET mode=excluded.mode,base_url=excluded.base_url,model=excluded.model,secret=excluded.secret,updated=excluded.updated,updated_by=excluded.updated_by', t, mode, baseUrl, model, secret, now(), u.id);
    audit(t, u.id, '设置语音转文字服务（' + (mode === 'local' ? '内网' : '云端') + '）');
    return { settings: view(settings(t)) };
  }
  async function recordingRoutes({ t, m, u, aid, method, body = {} }) {
    if (!['owner', 'editor'].includes(m.role)) fail(403, '需要管理员或编辑者权限');
    if (method !== 'POST') return undefined;
    const s = settings(t) || fail(409, '还没有设置语音转文字服务（设置 → 语音转文字）');
    if (s.mode === 'cloud' && body.allowCloud !== true) fail(409, '语音转文字服务在云端：录音会发送到外部服务，请确认后再上传');
    const type = String(body.type || '').toLowerCase();
    if (!AUDIO_TYPES.includes(type)) fail(400, '只支持 mp3、m4a、wav、webm、ogg、mp4 录音');
    const bytes = Buffer.from(String(body.base64 || ''), 'base64');
    if (!bytes.length) fail(400, '录音文件是空的');
    if (bytes.length > MAX_BYTES) fail(413, '录音不能超过 25MB，请分段上传');
    const name = str(body.name, 100);
    rate('speech:' + t, 10);
    const form = multipart({ model: s.model, response_format: 'json' }, { name, type, bytes });
    const r = await modelRequest({ mode: s.mode, baseUrl: s.base_url }, s.secret ? vault.open(s.secret) : '', '/audio/transcriptions', {}, { model: true, raw: form.body, contentType: form.contentType, timeout: 600000 });
    const text = String(r?.text || '').trim();
    if (text.length < 5) fail(502, '转写服务没有返回文字，请检查录音或服务设置');
    const title = name.replace(/\.[a-z0-9]{2,4}$/i, '');
    const made = await context.knowledgeCreate(t, u, m, aid, { name: (title + '（录音转写）').slice(0, 100), text: text + '\n\n（会议录音转写：' + name + '，' + localDay() + '，由 ' + (u.name || '') + ' 上传。转写可能有误，以录音为准。）', category: str(String(body.category || '会议记录'), 40), access: body.access === 'admin' ? 'admin' : 'all' });
    audit(t, u.id, '录音转写入库：' + name + '（' + Math.round(bytes.length / 1024) + ' KB，' + text.length + ' 字）');
    return { id: made.id, chars: text.length };
  }
  return { speechRoutes, recordingRoutes };
}
