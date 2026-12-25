import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseIsolated, parserEnvironment } from '../modules/knowledge/parsers/parse-service.mjs';

test('解析子进程不继承服务凭据、代理、PATH和Node注入配置', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parse-env-test-'));
  try {
    const env = parserEnvironment(dir, { ...process.env, ZHIZHU_SMTP_PASSWORD:'test-secret',
      ZHIZHU_BACKUP_PASSWORD:'test-secret', OPENAI_API_KEY:'test-secret', HTTP_PROXY:'test-proxy',
      NODE_OPTIONS:'--require=missing-preload', NODE_PATH:'test-path', PATH:'test-path' });
    const {stdout} = await promisify(execFile)(process.execPath, ['-e', 'console.log(JSON.stringify({keys:Object.keys(process.env),path:process.env.PATH}))'], {env, windowsHide:true});
    const received = JSON.parse(stdout), keys = received.keys.map(k => k.toUpperCase());
    assert(!received.path);
    for (const key of ['ZHIZHU_SMTP_PASSWORD','ZHIZHU_BACKUP_PASSWORD','OPENAI_API_KEY','HTTP_PROXY','NODE_OPTIONS','NODE_PATH'])
      assert(!keys.includes(key), key);
    assert.equal(env.TEMP,dir);
    assert.equal(env.ZHIZHU_OCR_TEMP_DIR,dir);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('真实解析调用不执行父进程NODE_OPTIONS中的预加载代码', async () => {
  const prior = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = '--require=zhizhu-deliberately-missing-preload';
  try { assert.equal(await parseIsolated('隔离.txt',Buffer.from('隔离后的正常正文')), '隔离后的正常正文'); }
  finally { if(prior===undefined)delete process.env.NODE_OPTIONS;else process.env.NODE_OPTIONS=prior; }
});
