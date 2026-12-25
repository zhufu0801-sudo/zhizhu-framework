import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
import { embed } from '../modules/rag/embeddings.mjs';
const sleep = () => new Promise((r) => setTimeout(r, 20));
test('向量RAG：版本同步、角色与企业隔离、跨语言和并发失效', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-test-'));
  let app = createApp({ dataDir: dir }),
    release,
    heldResolve,
    holdQuestion = '',
    bad = false,
    wrongDimension = false;
  const requests = [];
  const model = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const b = JSON.parse(raw);
    requests.push({ path: req.url, inputs: b.input, auth: req.headers.authorization });
    if (holdQuestion && b.input.some((x) => x === holdQuestion)) {
      holdQuestion = '';
      heldResolve?.();
      await new Promise((r) => (release = r));
    }
    let vectors = b.input.map((s) =>
      bad
        ? [null, 1]
        : s === 'AX-701库存是多少？' || s === 'AX-709库存是多少？'
          ? [0, 1, 0]
        : /报销|経費/.test(s)
          ? [1, 0, 0]
          : /休假|有給/.test(s)
            ? [0, 1, 0]
            : [0, 0, 1],
    );
    if (wrongDimension) vectors = vectors.map((v) => v.slice(0, 2));
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify(
        req.url === '/api/embed'
          ? { embeddings: vectors }
          : { data: vectors.map((embedding, index) => ({ embedding, index })).reverse() },
      ),
    );
  });
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  async function start() {
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    return 'http://127.0.0.1:' + app.server.address().port;
  }
  let origin = await start();
  const cookies = {};
  async function call(user, p, method = 'GET', body, status = 200) {
    const r = await fetch(origin + '/api' + p, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookies[user] || '' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (r.headers.get('set-cookie')) cookies[user] = r.headers.get('set-cookie').split(';')[0];
    const data = await r.json();
    assert.equal(r.status, status, JSON.stringify(data));
    return data;
  }
  let w, ap, tenant;
  async function wait(state = 'ready') {
    for (let i = 0; i < 500; i++) {
      const s = await call('owner', ap + '/index');
      if (s.state === state) return s;
      if (s.state === 'failed' && state !== 'failed') throw Error(s.error);
      await sleep();
    }
    throw Error('index timeout');
  }
  const query = (q, user = 'owner', draft = true, status = 200) =>
    call(user, ap + '/chat', 'POST', { question: q, mode: 'retrieval', draft }, status);
  try {
    for (const u of ['owner', 'other'])
      await call(u, '/register', 'POST', {
        email: u + '@rag.test',
        password: 'test-rag-password',
        name: u,
        company: u,
      });
    tenant = (await call('owner', '/me')).workspaces[0].id;
    w = '/workspaces/' + tenant;
    const aid = (
      await call('owner', w + '/assistants', 'POST', {
        name: 'RAG测试',
        mission: '根据资料回答',
        modelPolicy: 'local-only',
      })
    ).id;
    ap = w + '/assistants/' + aid;
    const expense = (
      await call('owner', ap + '/docs', 'POST', {
        name: '报销',
        access: 'all',
        text: '报销住宿标准是 500 元。',
      })
    ).id;
    const leave = (
      await call('owner', ap + '/docs', 'POST', {
        name: '有給休暇',
        access: 'all',
        text: '有給休暇は年間 20 日です。',
      })
    ).id;
    await call('owner', ap + '/docs', 'POST', {
      name: '机密',
      access: 'admin',
      text: '机密采购代号 SECRET。',
    });
    await call('owner', ap + '/tests', 'POST', { question: '报销标准', expected: '住宿标准' });
    await call('owner', ap + '/evaluate', 'POST', { mode: 'retrieval' });
    await call('owner', ap + '/publish', 'POST', {});
    const inv = await call('owner', w + '/invites', 'POST', { role: 'member' });
    await call('member', '/register', 'POST', {
      email: 'member@rag.test',
      password: 'test-rag-password',
      name: 'member',
      invite: inv.token,
    });
    const settings = {
      enabled: true,
      mode: 'local',
      protocol: 'ollama',
      baseUrl: 'http://127.0.0.1:' + model.address().port,
      model: 'fixture',
      minScore: 0.5,
      apiKey: 'fixture-key',
      revision: '',
    };
    await t.test('配置仅所有者可写，密钥不返回；索引持久化', async () => {
      await call('member', w + '/embedding', 'GET', undefined, 403);
      await call('other', ap + '/index', 'GET', undefined, 403);
      await call('owner', w + '/embedding', 'PUT', settings);
      const state = await wait();
      assert.equal(state.dimensions, 3);
      assert.equal(state.chunks, 3);
      const c = await call('owner', w + '/embedding');
      assert.equal(c.hasKey, true);
      assert(!JSON.stringify(c).includes('fixture-key'));
      assert.equal(requests[0].auth, 'Bearer fixture-key');
    });
    await t.test('中文、日文及跨语言召回；普通成员不召回管理员资料', async () => {
      assert.equal((await query('报销标准')).sources[0].id, expense);
      assert.equal((await query('経費の上限は？')).sources[0].id, expense);
      assert.equal((await query('有給は何日ですか')).sources[0].id, leave);
      assert.equal((await query('休假有多少天')).sources[0].id, leave);
      const secret = await query('机密采购', 'member', false);
      assert.equal(secret.sources.length, 0);
      assert(!secret.answer.includes('SECRET'));
      await call('member', ap + '/index', 'GET', undefined, 403);
    });
    await t.test('其他企业相同主题资料不进入本企业排名', async () => {
      const tw = '/workspaces/' + (await call('other', '/me')).workspaces[0].id;
      const oa = (
        await call('other', tw + '/assistants', 'POST', { name: 'other', mission: 'other' })
      ).id;
      await call('other', tw + '/assistants/' + oa + '/docs', 'POST', {
        name: '报销',
        access: 'all',
        text: '报销绝密 OTHER-TENANT',
      });
      assert(!(await query('报销')).answer.includes('OTHER-TENANT'));
      assert(!requests.some((r) => r.inputs.some((x) => x.includes('OTHER-TENANT'))));
    });
    await t.test('更新自动同步；草稿与已发布版本分离', async () => {
      const entered=new Promise(r=>heldResolve=r);
      holdQuestion='报销住宿标准是 600 元。';
      await call('owner', ap + '/docs/' + expense, 'PUT', {
        name: '报销',
        access: 'all',
        text: '报销住宿标准是 600 元。',
        version: 1,
      });
      assert.notEqual((await call('owner', ap + '/index')).state, 'ready');
      await entered;
      assert((await query('経費','member',false)).answer.includes('500'));
      await query('报销标准','owner',true,409);
      release();
      await wait();
      assert((await query('报销标准')).answer.includes('600'));
      assert((await query('経費', 'member', false)).answer.includes('500'));
    });
    await t.test('重建失败保留有效发布索引，草稿仍须等待匹配版本',async()=>{
      const extra=(await call('owner',ap+'/docs','POST',{name:'待同步',text:'新的独立草稿',access:'all'})).id;
      bad=true;await wait('failed');bad=false;
      assert((await query('経費','member',false)).answer.includes('500'));
      await query('报销标准','owner',true,409);
      await call('owner',ap+'/docs/'+extra,'DELETE',{});await wait();
    });
    await t.test('关键词独立命中不能被低向量分数丢弃；未知型号不借用相近库存', async () => {
      const d=(await call('owner',ap+'/docs','POST',{name:'虚构库存表',access:'all',text:'AX-701库存为0件。\n\nAX-7010库存为99件。'})).id;
      await wait();
      const hit=await query('AX-701库存是多少？');
      assert.equal(hit.sources.length,1);assert.equal(hit.sources[0].id,d);assert.match(hit.answer,/0件/);assert(!hit.answer.includes('99件'));
      assert.equal((await query('AX-709库存是多少？')).sources.length,0);
      await call('owner',ap+'/docs/'+d,'DELETE',{});await wait();
    });
    await t.test('权限收紧立即失效并阻断并发旧答案', async () => {
      const entered = new Promise((r) => (heldResolve = r));
      holdQuestion = '报销并发';
      const pending = query(holdQuestion, 'member', false, 409);
      await entered;
      await call('owner', ap + '/docs/' + expense, 'PUT', {
        name: '报销',
        access: 'admin',
        text: '报销住宿标准是 600 元。',
        version: 2,
      });
      assert.equal(
        app.db.prepare('SELECT count(*) AS n FROM vector_chunks WHERE doc=?').get(expense).n,
        0,
      );
      release();
      await pending;
      await wait();
      assert.equal((await query('报销标准', 'member', false)).sources.length, 0);
    });
    await t.test('删除立即移除向量，历史快照不能重新建回', async () => {
      await call('owner', ap + '/docs/' + leave, 'DELETE', {});
      assert.equal(
        app.db.prepare('SELECT count(*) AS n FROM vector_chunks WHERE doc=?').get(leave).n,
        0,
      );
      await wait();
      assert.equal((await query('休假', 'member', false)).sources.length, 0);
      assert.equal(
        app.db.prepare('SELECT count(*) AS n FROM vector_chunks WHERE doc=?').get(leave).n,
        0,
      );
    });
    await t.test('构建途中删除资料，晚到向量不能复活；同企业助手隔离', async () => {
      const entered = new Promise((r) => (heldResolve = r));
      holdQuestion = '报销临时并发构建';
      const doc = (
        await call('owner', ap + '/docs', 'POST', {
          name: 'temporary',
          access: 'all',
          text: holdQuestion,
        })
      ).id;
      await entered;
      await call('owner', ap + '/docs/' + doc, 'DELETE', {});
      release();
      await wait();
      assert.equal(
        app.db.prepare('SELECT count(*) AS n FROM vector_chunks WHERE doc=?').get(doc).n,
        0,
      );
      assert(!(await query('报销')).sources.some((x) => x.id === doc));
      const a2 = (
        await call('owner', w + '/assistants', 'POST', { name: '隔离助手', mission: '测试' })
      ).id;
      await call('owner', w + '/assistants/' + a2 + '/docs', 'POST', {
        name: '报销',
        access: 'all',
        text: '报销 OTHER-ASSISTANT',
      });
      assert(!(await query('报销')).answer.includes('OTHER-ASSISTANT'));
    });
    await t.test('错误向量失败关闭；兼容接口按 index 重排', async () => {
      bad = true;
      await query('报销', 'owner', true, 502);
      bad = false;
      wrongDimension = true;
      await query('报销', 'owner', true, 502);
      wrongDimension = false;
      const c = await call('owner', w + '/embedding');
      await call('owner', w + '/embedding', 'PUT', {
        ...c,
        ...settings,
        protocol: 'compatible',
        baseUrl: settings.baseUrl + '/v1',
        revision: c.revision,
      });
      await wait();
      assert((await query('経費')).answer.includes('600'));
      assert(requests.some((x) => x.path === '/v1/embeddings'));
    });
    await t.test('索引重建使验收失效，重启保留索引与资料', async () => {
      await call('owner', ap + '/evaluate', 'POST', { mode: 'retrieval' });
      await call('owner', ap + '/publish', 'POST', {});
      await call('owner', ap + '/index', 'POST', {});
      await call('owner', ap + '/publish', 'POST', {}, 409);
      await wait();
      const before = await call('owner', ap + '/docs'),
        s = await call('owner', ap + '/index');
      await app.close();
      app = createApp({ dataDir: dir });
      origin = await start();
      assert.deepEqual(await call('owner', ap + '/docs'), before);
      assert.equal((await call('owner', ap + '/index')).generation, s.generation);
      assert((await query('报销')).answer.includes('600'));
    });
    await t.test('内网限制也约束嵌入，不向被禁止的云端发送', async () => {
      const c = app.db.prepare('SELECT config FROM embedding_configs WHERE tenant=?').get(tenant);
      const config = JSON.parse(c.config);
      config.mode = 'cloud';
      config.baseUrl = 'https://example.test';
      app.db
        .prepare('UPDATE embedding_configs SET config=? WHERE tenant=?')
        .run(JSON.stringify(config), tenant);
      const count = requests.length;
      await query('报销', 'owner', true, 403);
      assert.equal(requests.length, count);
      await call('owner', ap + '/index', 'POST', {});
      assert.equal((await wait('failed')).state, 'failed');
      assert.equal(requests.length, count);
    });
    await t.test('显式关闭向量检索清理向量和密钥，保留资料与关键词能力', async () => {
      const c = await call('owner', w + '/embedding');
      const before = await call('owner', ap + '/docs');
      await call('owner', w + '/embedding', 'PUT', {
        revision: c.revision,
        enabled: false,
        clearKey: true,
      });
      const status = await call('owner', ap + '/index');
      assert.equal(status.enabled, false);
      assert.equal(status.chunks, 0);
      assert.equal((await call('owner', w + '/embedding')).hasKey, false);
      assert.equal(
        app.db.prepare('SELECT count(*) AS n FROM vector_chunks WHERE tenant=?').get(tenant).n,
        0,
      );
      assert.deepEqual(await call('owner', ap + '/docs'), before);
      assert((await query('报销标准')).answer.includes('600'));
    });
  } finally {
    release?.();
    await app.close();
    await new Promise((r) => model.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
