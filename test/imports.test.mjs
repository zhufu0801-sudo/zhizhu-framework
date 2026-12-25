import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';
const pause = () => new Promise((r) => setTimeout(r, 10));
test('持久化导入：预检、幂等、权限、重试、取消及重启恢复', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-jobs-'));
  let release,
    hold = false,
    failNext = false;
  let app = createApp({
    dataDir: dir,
    parseImport: async (name, bytes) => {
      if (hold) {
        hold = false;
        await new Promise((r) => (release = r));
      }
      if (failNext) {
        failNext = false;
        throw Error('secret diagnostic');
      }
      return bytes.toString();
    },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  let origin = 'http://127.0.0.1:' + app.server.address().port;
  const cookies = {};
  async function call(user, p, method = 'GET', body, status = 200) {
    const r = await fetch(origin + '/api' + p, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookies[user] || '' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (r.headers.get('set-cookie')) cookies[user] = r.headers.get('set-cookie').split(';')[0];
    const x = await r.json();
    assert.equal(r.status, status, JSON.stringify(x));
    return x;
  }
  const payload = (name, text, key = crypto.randomUUID()) => ({
    name,
    base64: Buffer.from(text).toString('base64'),
    requestKey: key,
  });
  let base, aid, api;
  async function wait(id, state) {
    for (let i = 0; i < 300; i++) {
      const j = await call('owner', api + '/' + id);
      if (j.state === state) return j;
      await pause();
    }
    throw Error('task timeout ' + state);
  }
  try {
    await call('owner', '/register', 'POST', {
      email: 'import-owner@example.test',
      password: 'import-password-123',
      name: 'owner',
      company: 'imports',
    });
    const tenant = (await call('owner', '/me')).workspaces[0].id;
    base = '/workspaces/' + tenant;
    aid = (
      await call('owner', base + '/assistants', 'POST', {
        templateId: 'employee',
        startingMode: 'blank',
      })
    ).id;
    const ap = base + '/assistants/' + aid;
    api = ap + '/imports';
    await t.test('格式、编码、大小和空文件预检；无副作用', async () => {
      for (const b of [
        payload('bad.json', 'not-json'),
        payload('bad.exe', 'x'),
        payload('empty.txt', ''),
        { ...payload('bad.txt', 'x'), base64: '%%%' },
      ])
        await call('owner', api, 'POST', b, 400);
      await call(
        'owner',
        api,
        'POST',
        { ...payload('large.txt', 'x'), base64: 'A'.repeat(11184816) },
        413,
      );
      assert.equal((await call('owner', api)).length, 0);
    });
    await t.test('重复提交返回同一任务；预览后并发确认只保存一次', async () => {
      const b = payload('policy.txt', '报销需要发票。');
      const j = await call('owner', api, 'POST', b);
      assert.equal((await call('owner', api, 'POST', b)).id, j.id);
      await call(
        'owner',
        api,
        'POST',
        { ...b, base64: Buffer.from('different').toString('base64') },
        409,
      );
      const preview = await wait(j.id, 'review');
      assert.equal(preview.text, '报销需要发票。');
      assert.equal((await call('owner', ap + '/docs')).length, 0);
      const results = await Promise.all(
        [1, 2].map(() => call('owner', api + '/' + j.id + '/commit', 'POST', { access: 'admin' })),
      );
      assert.equal(results[0].id, results[1].id);
      assert.equal((await call('owner', ap + '/docs')).length, 1);
      const stored = app.db.prepare('SELECT payload,text FROM import_jobs WHERE id=?').get(j.id);
      assert.equal(stored.payload, null);
      assert.equal(stored.text, '');
    });
    await t.test('正文重复和同名冲突都阻止静默覆盖；保存时重新检查', async () => {
      const duplicate = await call('owner', api, 'POST', payload('copy.txt', '报销需要发票。'));
      assert.equal((await wait(duplicate.id, 'review')).duplicate, true);
      await call('owner', api + '/' + duplicate.id + '/commit', 'POST', { access: 'all' }, 409);
      await call('owner', api + '/' + duplicate.id + '/cancel', 'POST', {});
      const conflict = await call('owner', api, 'POST', payload('policy.txt', '新版制度内容'));
      assert.equal((await wait(conflict.id, 'review')).sameName, true);
      await call('owner', api + '/' + conflict.id + '/commit', 'POST', { access: 'all' }, 409);
      await call('owner', api + '/' + conflict.id + '/commit', 'POST', {
        access: 'admin',
        name: '新版制度.txt',
      });
      assert.equal((await call('owner', ap + '/docs')).length, 2);
    });
    await t.test('失败错误脱敏；重试成功；取消解析中任务不产生资料', async () => {
      failNext = true;
      const j = await call('owner', api, 'POST', payload('retry.txt', '重试资料'));
      const failed = await wait(j.id, 'failed');
      assert(!failed.error.includes('secret'));
      await call('owner', api + '/' + j.id + '/retry', 'POST', {});
      assert.equal((await wait(j.id, 'review')).attempts, 2);
      await call('owner', api + '/' + j.id + '/cancel', 'POST', {});
      hold = true;
      const c = await call('owner', api, 'POST', payload('cancel.txt', '取消内容'));
      await wait(c.id, 'processing');
      await call('owner', api + '/' + c.id + '/cancel', 'POST', {});
      release();
      await pause();
      assert.equal((await call('owner', api + '/' + c.id)).state, 'cancelled');
      await call('owner', api + '/' + c.id + '/commit', 'POST', { access: 'all' }, 409);
      assert.equal((await call('owner', ap + '/docs')).length, 2);
    });
    await t.test('企业、助手及成员隔离任务正文与操作', async () => {
      await call('other', '/register', 'POST', {
        email: 'import-other@example.test',
        password: 'import-password-123',
        name: 'other',
        company: 'other',
      });
      await call('other', api, 'GET', undefined, 403);
      const invite = await call('owner', base + '/invites', 'POST', { role: 'member' });
      await call('member', '/register', 'POST', {
        email: 'import-member@example.test',
        password: 'import-password-123',
        name: 'member',
        invite: invite.token,
      });
      await call('member', api, 'GET', undefined, 403);
      await call('member', api, 'POST', payload('member.txt', 'no'), 403);
      const otherAid = (
        await call('owner', base + '/assistants', 'POST', {
          templateId: 'employee',
          startingMode: 'blank',
        })
      ).id;
      const j = (await call('owner', api))[0];
      await call(
        'owner',
        base + '/assistants/' + otherAid + '/imports/' + j.id,
        'GET',
        undefined,
        404,
      );
    });
    await t.test('解析期间撤权不提供正文；未处理任务阻止发布', async () => {
      const invite = await call('owner', base + '/invites', 'POST', { role: 'editor' });
      await call('editor', '/register', 'POST', {
        email: 'import-editor@example.test',
        password: 'import-password-123',
        name: 'editor',
        invite: invite.token,
      });
      hold = true;
      const j = await call('editor', api, 'POST', payload('revoke.txt', '不应提供的正文'));
      await wait(j.id, 'processing');
      const uid = (await call('editor', '/me')).user.id;
      await call('owner', base + '/members/' + uid, 'DELETE', {});
      release();
      const failed = await wait(j.id, 'failed');
      assert.equal(failed.text, undefined);
      await call('editor', api + '/' + j.id, 'GET', undefined, 403);
      const readiness = await call('owner', ap + '/readiness');
      assert.equal(readiness.checks.find((x) => x.key === 'imports').ok, false);
      await call('owner', ap + '/publish', 'POST', {}, 409);
      await call('owner', api + '/' + j.id + '/cancel', 'POST', {});
      assert.equal(
        (await call('owner', ap + '/readiness')).checks.find((x) => x.key === 'imports').ok,
        true,
      );
    });
    await t.test('启动恢复遗留 processing 记录，保留原任务标识和资料', async () => {
      // Persist the exact row shape left by a process interrupted during parsing.
      const j = await call('owner', api, 'POST', payload('restart.txt', '重启后处理'));
      await wait(j.id, 'review');
      app.db
        .prepare("UPDATE import_jobs SET state='processing',payload=?,text='' WHERE id=?")
        .run(Buffer.from('重启后处理'), j.id);
      const before = await call('owner', ap + '/docs');
      await app.close();
      app = createApp({ dataDir: dir });
      await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
      origin = 'http://127.0.0.1:' + app.server.address().port;
      const restored = await wait(j.id, 'review');
      assert.equal(restored.text, '重启后处理');
      assert.equal(restored.attempts, 2);
      assert.deepEqual(await call('owner', ap + '/docs'), before);
      await call('owner', api + '/' + j.id + '/commit', 'POST', { access: 'admin' });
      assert.equal((await call('owner', ap + '/docs')).length, 3);
    });
    await t.test('积压任务配额；空正文失败不写知识库', async () => {
      await call('quota', '/register', 'POST', {
        email: 'import-quota@example.test',
        password: 'import-password-123',
        name: 'quota',
        company: 'quota',
      });
      const qt = (await call('quota', '/me')).workspaces[0].id,
        qb = '/workspaces/' + qt;
      const qa = (
          await call('quota', qb + '/assistants', 'POST', {
            templateId: 'employee',
            startingMode: 'blank',
          })
        ).id,
        qp = qb + '/assistants/' + qa;
      for (let n = 0; n < 10; n++)
        await call('quota', qp + '/imports', 'POST', payload('empty' + n + '.txt', '   '));
      await call('quota', qp + '/imports', 'POST', payload('extra.txt', 'extra'), 429);
      for (let n = 0; n < 300; n++) {
        if ((await call('quota', qp + '/imports')).every((j) => j.state === 'failed')) break;
        await pause();
      }
      assert((await call('quota', qp + '/imports')).every((j) => j.state === 'failed'));
      assert.equal((await call('quota', qp + '/docs')).length, 0);
    });
  } finally {
    release?.();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
import { parseIsolated } from '../modules/knowledge/parsers/parse-service.mjs';
test('取消信号终止隔离解析，不等待 30 秒超时', async () => {
  const controller = new AbortController();
  const pending = parseIsolated('abort.txt', Buffer.from('test'), { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /取消/);
});
