import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fail } from '../../core/values.mjs';
// Parse untrusted files without inheriting service credentials or Node preload hooks.
// fork uses process.execPath; OCR models and workers resolve from installed modules.
export function parserEnvironment(tempRoot, parent = process.env) {
  // Windows may restore PATH when it is absent; an explicit empty value blocks that fallback.
  const env = { PATH: '', TEMP: tempRoot, TMP: tempRoot, TMPDIR: tempRoot, ZHIZHU_OCR_TEMP_DIR: tempRoot };
  for (const key of ['SystemRoot', 'WINDIR']) {
    const actual = Object.keys(parent).find(k => k.toLowerCase() === key.toLowerCase());
    if (actual && parent[actual]) env[key] = parent[actual];
  }
  return env;
}
export async function parseIsolated(name, buffer, { signal, forceOcr = false, encoding = 'utf-8', roster = false, dataFile = false, workbook = false, noOcr = false } = {}) {
  if (signal?.aborted) fail(400, '解析已取消');
  // A workbook for the data tables may be a little larger (see WORKBOOK_LIMITS).
  if (buffer.length > (workbook ? 10 : 8) * 1024 * 1024) fail(413, workbook ? '表格文件不能超过 10 MB' : '文件不能超过 8 MB');
  return new Promise((resolve, reject) => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zhizhu-parse-'));
    const worker = fork(new URL('./parse-worker.mjs', import.meta.url), [], {
      execArgv: ['--max-old-space-size=512'],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true,
      env: parserEnvironment(tempRoot),
    });
    let done = false;
    const abort = () => finish(Object.assign(Error('解析已取消'), { status: 400 }));
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.kill();
      err ? reject(err) : resolve(value);
    };
    const timer = setTimeout(
      () => finish(Object.assign(Error('文件解析超时，请拆分文档'), { status: 400 })),
      /\.(pdf|png|jpe?g)$/i.test(name) ? 120000 : 30000,
    );
    signal?.addEventListener('abort', abort, { once: true });
    worker.on('message', (m) =>
      finish(m.error ? Object.assign(Error(m.error), { status: m.status }) : null, m.text),
    );
    worker.on('error', () =>
      finish(Object.assign(Error('文件过于复杂或解析失败'), { status: 400 })),
    );
    worker.on('exit', () => {
      if (
        path.dirname(tempRoot) === os.tmpdir() &&
        path.basename(tempRoot).startsWith('zhizhu-parse-')
      )
        fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      if (!done) finish(Object.assign(Error('解析进程提前结束'), { status: 400 }));
    });
    worker.send({ name, forceOcr, encoding, roster, dataFile, workbook, noOcr, base64: buffer.toString('base64') });
  });
}
