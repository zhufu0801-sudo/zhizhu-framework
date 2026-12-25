import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
import {groundedFixture} from './helpers/grounded-model.mjs';
import { parseRequirements } from '../modules/onboarding/requirements.mjs';
const pack = {
  schemaVersion: 1,
  name: '入职助手',
  templateId: 'employee',
  language: 'zh-CN',
  audience: '员工',
  mission: '根据公司制度回答',
  materials: ['报销制度'],
  tests: [{ question: '报销凭证', expected: '发票' }],
};
test('需求格式严格验证：不接收凭据、权限、任意字段、超大包和空预期', () => {
  for (const value of [
    { ...pack, apiKey: 'secret' },
    { ...pack, modelPolicy: 'configured' },
    { ...pack, tests: [{ question: 'q', expected: '||' }] },
    { ...pack, schemaVersion: 2 },
    null,
    [],
  ])
    assert.throws(() => parseRequirements(value), { status: 400 });
  assert.throws(() => parseRequirements({ ...pack, mission: '字'.repeat(65536) }), { status: 413 });
  const p = parseRequirements(pack);
  assert.equal(p.config.modelPolicy, 'local-only');
  assert.equal(p.config.template.startingMode, 'blank');
  assert.equal(p.docs.length, 0);
});
test('需求导入、就绪状态、数据去向及旧发布限制', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onboarding-')),
    app = createApp({ dataDir: dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + app.server.address().port,
    cookies = {};
  let modelRequests = 0;
  const model = http.createServer(async (req, res) => {
    let raw='';for await (const c of req)raw+=c;
    modelRequests++;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({ message: { content: groundedFixture(JSON.parse(raw),'需要发票 [1]。') }, prompt_eval_count: 1, eval_count: 1 }),
    );
  });
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  async function call(w, p, method = 'GET', body, status = 200) {
    const r = await fetch(origin + '/api' + p, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookies[w] || '' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (r.headers.get('set-cookie')) cookies[w] = r.headers.get('set-cookie').split(';')[0];
    const data = await r.json();
    assert.equal(r.status, status, JSON.stringify(data));
    return data;
  }
  try {
    for (const w of ['a', 'b'])
      await call(w, '/register', 'POST', {
        email: w + '@onboard.test',
        password: 'onboarding-test-password',
        name: w,
        company: w,
      });
    const tenant = (await call('a', '/me')).workspaces[0].id,
      base = '/workspaces/' + tenant;
    let id;
    await t.test('预览无写入；非法导入无半成品；创建保留清单和测试', async () => {
      const before = await call('a', base + '/assistants');
      await call('a', base + '/requirements', 'POST', pack);
      assert.deepEqual(await call('a', base + '/assistants'), before);
      await call(
        'a',
        base + '/assistants',
        'POST',
        { requirementPackage: { ...pack, password: 'no' } },
        400,
      );
      assert.deepEqual(await call('a', base + '/assistants'), before);
      id = (await call('a', base + '/assistants', 'POST', { requirementPackage: pack })).id;
      const a = await call('a', base + '/assistants/' + id);
      assert.equal(a.docs.length, 0);
      assert.equal(a.release, null);
      assert.deepEqual(a.config.requirements.materials, ['报销制度']);
      assert.equal((await call('a', base + '/assistants/' + id + '/tests')).length, 1);
    });
    const ap = base + '/assistants/' + id;
    await t.test('隔离其他企业；无资料和模型时明确未就绪', async () => {
      await call('b', base + '/requirements', 'POST', pack, 403);
      await call('b', ap + '/readiness', 'GET', undefined, 403);
      const r = await call('a', ap + '/readiness');
      assert.equal(r.readyForModelTrial, false);
      assert.equal(r.checks.find((x) => x.key === 'policy').ok, true);
      const refusal = await call('a', ap + '/chat', 'POST', {
        question: '报销凭证',
        mode: 'model',
        draft: true,
      });
      assert.equal(refusal.sources.length, 0);
      assert.equal(modelRequests, 0);
      assert.equal(r.checks.find((x) => x.key === 'documents').ok, false);
      assert.equal(r.checks.find((x) => x.key === 'model').ok, false);
      await call('a', ap + '/docs', 'POST', {
        name: '制度',
        access: 'all',
        text: '报销凭证需要发票。',
      });
      await call('a', ap + '/evaluate', 'POST', { mode: 'retrieval' });
      await call('a', ap + '/publish', 'POST', {}, 409);
    });
    await t.test('真实模型回归后就绪；旧发布也受当前限制约束', async () => {
      await call('a', base + '/model', 'PUT', {
        mode: 'local',
        protocol: 'ollama',
        baseUrl: 'http://127.0.0.1:' + model.address().port,
        model: 'fixture',
      });
      let a = await call('a', ap);
      await call('a', ap, 'PUT', { ...a.config, revision: a.revision, modelPolicy: 'configured' });
      await call('a', ap + '/evaluate', 'POST', { mode: 'model' });
      assert.equal((await call('a', ap + '/readiness')).readyForModelTrial, true);
      await call('a', ap + '/publish', 'POST', {});
      a = await call('a', ap);
      await call('a', ap, 'PUT', { ...a.config, revision: a.revision, modelPolicy: 'local-only' });
      // Simulate a stored cloud configuration without contacting an external service.
      app.db
        .prepare('UPDATE tenants SET model=? WHERE id=?')
        .run(
          JSON.stringify({
            mode: 'cloud',
            protocol: 'ollama',
            baseUrl: 'https://example.test',
            model: 'fixture',
          }),
          tenant,
        );
      const prior = modelRequests;
      await call('a', ap + '/chat', 'POST', { question: '报销凭证', mode: 'model' }, 403);
      assert.equal(modelRequests, prior);
      assert.equal((await call('a', ap + '/chats')).length, 1);
      assert.equal((await call('a', ap + '/readiness')).readyForModelTrial, false);
      await call('a', ap + '/publish', 'POST', {}, 409);
    });
    await t.test('普通成员不能导入或看就绪清单，发布配置不暴露清单', async () => {
      const invite = await call('a', base + '/invites', 'POST', { role: 'member' });
      await call('m', '/register', 'POST', {
        email: 'member@onboard.test',
        password: 'onboarding-test-password',
        name: '成员',
        invite: invite.token,
      });
      await call('m', base + '/requirements', 'POST', pack, 403);
      await call('m', base + '/assistants', 'POST', { requirementPackage: pack }, 403);
      await call('m', ap + '/readiness', 'GET', undefined, 403);
      assert.equal((await call('m', ap)).config.requirements, undefined);
    });
    await t.test('旧数据读取不自动修改，更新也不能删除现有需求清单', async () => {
      const a = await call('a', ap);
      await call('a', ap, 'PUT', {
        ...a.config,
        requirements: { materials: ['tampered'] },
        revision: a.revision,
      });
      assert.deepEqual((await call('a', ap)).config.requirements.materials, ['报销制度']);
      await call(
        'a',
        ap,
        'PUT',
        { ...a.config, modelPolicy: 'invalid', revision: a.revision + 1 },
        400,
      );
    });
  } finally {
    await app.close();
    await new Promise((r) => model.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
