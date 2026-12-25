import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
import {groundedFixture} from './helpers/grounded-model.mjs';
test('企业 Wiki：真实HTTP生成协议、审核发布、RAG、权限失效与任务持久化', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-test-'));
  let app = createApp({ dataDir: dir }),
    hold,
    reached,
    output = '知识摘要：报销额度600元，保留票据 [1]。',
    sent;
  const model = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const b = JSON.parse(raw);
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/embed') {
      res.end(JSON.stringify({ embeddings: b.input.map(() => [1, 0, 0]) }));
      return;
    }
    sent = b;
    if (hold) {
      reached?.();
      await hold;
    }
    res.end(
      JSON.stringify({ message: { content: groundedFixture(b,output) }, prompt_eval_count: 20, eval_count: 10 }),
    );
  });
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  let origin = 'http://127.0.0.1:' + app.server.address().port;
  const cookies = {};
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
  let tenant, aid, doc, secret, pid, privateId;
  const base = () => '/workspaces/' + tenant,
    ap = () => base() + '/assistants/' + aid,
    wiki = () => ap() + '/wiki';
  async function terminal(id, state = 'ready') {
    for (let i = 0; i < 250; i++) {
      const p = await call('owner', wiki() + '/' + id);
      if (p.jobs[0]?.state === state) return p;
      if (p.jobs[0]?.state === 'failed' && state !== 'failed') throw Error(p.jobs[0].error);
      await new Promise((r) => setTimeout(r, 20));
    }
    throw Error('task timeout');
  }
  async function indexReady() {
    for (let i = 0; i < 250; i++) {
      const s = await call('owner', ap() + '/index');
      if (!s.enabled || s.state === 'ready') return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw Error('index timeout');
  }
  async function publishAssistant() {
    await indexReady();
    await call('owner', ap() + '/evaluate', 'POST', { mode: 'model' });
    await call('owner', ap() + '/publish', 'POST', {});
  }
  const approve = async (id) => {
    const p = await call('owner', wiki() + '/' + id);
    await call('owner', wiki() + '/' + id + '/publish', 'POST', {
      revision: p.revision,
      reviewed: true,
    });
  };
  try {
    await call('owner', '/register', 'POST', {
      email: 'owner@wiki.test',
      password: 'fixture-password',
      name: 'owner',
      company: 'fictional',
    });
    tenant = (await call('owner', '/me')).workspaces[0].id;
    aid = (
      await call('owner', base() + '/assistants', 'POST', {
        name: 'Wiki助手',
        mission: '根据资料回答',
        modelPolicy: 'local-only',
      })
    ).id;
    doc = (
      await call('owner', ap() + '/docs', 'POST', {
        name: '报销规定',
        access: 'all',
        text: '报销额度600元，须提供票据。',
      })
    ).id;
    secret = (
      await call('owner', ap() + '/docs', 'POST', {
        name: '内部决策',
        access: 'admin',
        text: '机密审批金额90000元。',
      })
    ).id;
    await call('owner', ap() + '/tests', 'POST', { question: '报销额度', expected: '600' });
    await call('owner', base() + '/model', 'PUT', {
      mode: 'local',
      protocol: 'ollama',
      baseUrl: 'http://127.0.0.1:' + model.address().port,
      model: 'fixture',
    });
    const inv = await call('owner', base() + '/invites', 'POST', { role: 'member' });
    await call('member', '/register', 'POST', {
      email: 'member@wiki.test',
      password: 'fixture-password',
      name: 'member',
      invite: inv.token,
    });
    await call('other', '/register', 'POST', {
      email: 'other@wiki.test',
      password: 'fixture-password',
      name: 'other',
      company: 'other',
    });
    await t.test('生成入口拒绝越权、空来源与跨助手来源；不修改原资料', async () => {
      await call('member', wiki(), 'POST', { title: 'bad', sourceIds: [doc] }, 403);
      await call('other', wiki(), 'GET', undefined, 403);
      await call('owner', wiki(), 'POST', { title: 'bad', sourceIds: [] }, 400);
      await call('owner', wiki(), 'POST', { title: 'bad', sourceIds: ['missing'] }, 409);
      pid = (await call('owner', wiki(), 'POST', { title: '报销知识摘要', sourceIds: [doc] })).id;
      const p = await terminal(pid);
      assert.equal(p.deps[0].version, 1);
      assert(p.body.includes('[1]'));
      assert(sent.messages[0].content.includes('Wiki'));
      assert.equal(sent.options.num_predict, 4096);
      // Assert the real provider payload carries the adopted policy, not model truthfulness.
      for (const rule of ['有来源的事实', '归纳与建议', '未知与冲突', '出典のある事実', '不明点と食い違い', 'Sourced facts', '日语或英语的正文里不夹中文词', '作者宣称', '导入顺序', '生效日期', '型号', '不伪造定位信息']) {
        assert(sent.messages[0].content.includes(rule), `missing Wiki policy: ${rule}`);
      }
      assert.equal((await call('owner', ap() + '/docs')).find((x) => x.id === doc).version, 1);
      assert(!JSON.stringify(await call('owner', base() + '/traces')).includes('须提供票据'));
    });
    await t.test('Wiki 检查只读、隔离企业与助手，并限制管理员或编辑者', async () => {
      await call('member', wiki() + '/lint', 'GET', undefined, 403);
      await call('other', wiki() + '/lint', 'GET', undefined, 403);
      await call('owner', wiki() + '/lint', 'POST', {}, 405);
      const before = app.db.prepare('SELECT * FROM wiki_pages ORDER BY id').all();
      const report = await call('owner', wiki() + '/lint');
      assert.equal(report.checkedPages, 1);
      assert.equal(report.issueCount, 0);
      assert.equal(report.pages[0].id, pid);
      assert(!JSON.stringify(report).includes('600元'), '检查结果里不能带页面正文');
      const another = (await call('owner', base() + '/assistants', 'POST', {name:'隔离助手',mission:'测试',modelPolicy:'local-only'})).id;
      assert.equal((await call('owner', base() + '/assistants/' + another + '/wiki/lint')).checkedPages, 0);
      assert.deepEqual(app.db.prepare('SELECT * FROM wiki_pages ORDER BY id').all(), before);
    });
    await t.test('草稿、来源编号与人工审核门禁；员工仅能读助手已发布页面', async () => {
      assert.equal((await call('member', wiki())).length, 0);
      const p = await call('owner', wiki() + '/' + pid);
      await call(
        'owner',
        wiki() + '/' + pid,
        'PUT',
        { revision: p.revision, title: p.title, body: '无引用' },
        400,
      );
      await call(
        'owner',
        wiki() + '/' + pid,
        'PUT',
        { revision: p.revision, title: p.title, body: '错误引用 [99]' },
        400,
      );
      await call('owner', wiki() + '/' + pid + '/publish', 'POST', { revision: p.revision }, 409);
      await approve(pid);
      assert.equal((await call('member', wiki())).length, 0);
      await publishAssistant();
      const employee = await call('member', wiki() + '/' + pid);
      await call('member', wiki() + '/' + pid + '/versions', 'GET', undefined, 403);
      assert(employee.body.includes('600'));
      assert.equal(employee.sources[0].name, '报销规定');
      assert(!employee.deps && !employee.jobs);
    });
    await t.test('Wiki 进入持久向量索引及混合检索，受限来源整页保持受限', async () => {
      await call('owner', base() + '/embedding', 'PUT', {
        revision: '',
        enabled: true,
        mode: 'local',
        protocol: 'ollama',
        baseUrl: 'http://127.0.0.1:' + model.address().port,
        model: 'fixture-embedding',
        minScore: 0.1,
      });
      await indexReady();
      const answer = await call('member', ap() + '/chat', 'POST', {
        question: '知识摘要',
        mode: 'retrieval',
      });
      assert(answer.sources.some((s) => s.id === 'wiki:' + pid));
      privateId = (
        await call('owner', wiki(), 'POST', { title: '机密知识摘要', sourceIds: [doc, secret] })
      ).id;
      await terminal(privateId);
      await approve(privateId);
      await publishAssistant();
      const pages = await call('member', wiki());
      assert.equal(pages.length, 1);
      assert(!JSON.stringify(pages).includes(privateId));
      await call('member', wiki() + '/' + privateId, 'GET', undefined, 404);
      const again = await call('member', ap() + '/chat', 'POST', {
        question: '知识摘要',
        mode: 'retrieval',
      });
      assert(!again.sources.some((s) => s.id === 'wiki:' + privateId));
    });
    await t.test('来源更新立即阻断页面和历史Wiki答案；旧版本不能绕过', async () => {
      await call('owner', ap() + '/docs/' + doc, 'PUT', {
        name: '报销规定',
        access: 'all',
        text: '报销额度700元，须提供票据。',
        version: 1,
      });
      await call('member', wiki() + '/' + pid, 'GET', undefined, 404);
      assert.equal((await call('owner', wiki() + '/' + pid)).status, 'stale');
      const history = await call('member', ap() + '/chats');
      assert(
        history
          .filter((h) => h.question === '知识摘要')
          .every((h) => !h.answer.includes('知识摘要：')),
      );
      const p = await call('owner', wiki() + '/' + pid);
      await call(
        'owner',
        wiki() + '/' + pid + '/publish',
        'POST',
        { revision: p.revision, reviewed: true },
        409,
      );
      assert.equal((await call('owner', wiki() + '/' + pid + '/versions')).length, 1);
    });
    await t.test('重新生成绑定最新来源；生成期间人工编辑不会被覆盖', async () => {
      let p = await call('owner', wiki() + '/' + pid);
      await call('owner', wiki() + '/' + pid + '/generate', 'POST', {
        revision: p.revision,
        sourceIds: [doc],
      });
      p = await terminal(pid);
      assert.equal(p.deps[0].version, 2);
      let release;
      hold = new Promise((r) => (release = r));
      const started = new Promise((r) => (reached = r));
      await call('owner', wiki() + '/' + pid + '/generate', 'POST', {
        revision: p.revision,
        sourceIds: [doc],
      });
      await started;
      await call('owner', wiki() + '/' + pid, 'PUT', {
        revision: p.revision,
        title: p.title,
        body: '人工核对：报销700元 [1]。',
      });
      release();
      hold = null;
      await terminal(pid, 'failed');
      assert.equal((await call('owner', wiki() + '/' + pid)).body, '人工核对：报销700元 [1]。');
    });
    await t.test('取消或来源撤权时晚到生成结果不落库，失败不泄露模型响应', async () => {
      const p = await call('owner', wiki() + '/' + pid);
      let release;
      hold = new Promise((r) => (release = r));
      let started = new Promise((r) => (reached = r));
      await call('owner', wiki() + '/' + pid + '/generate', 'POST', {
        revision: p.revision,
        sourceIds: [doc],
      });
      await started;
      await call('owner', wiki() + '/' + pid + '/cancel', 'POST', {});
      release();
      hold = null;
      await terminal(pid, 'cancelled');
      let release2;
      hold = new Promise((r) => (release2 = r));
      started = new Promise((r) => (reached = r));
      await call('owner', wiki() + '/' + pid + '/generate', 'POST', {
        revision: p.revision,
        sourceIds: [doc],
      });
      await started;
      await call('owner', ap() + '/docs/' + doc, 'PUT', {
        name: '报销规定',
        access: 'admin',
        text: '报销额度700元',
        version: 2,
      });
      release2();
      hold = null;
      await terminal(pid, 'failed');
      assert.equal((await call('owner', wiki() + '/' + pid)).revision, p.revision);
    });
    await t.test('来源过期和删除均使草稿失效；归档撤销已发布页索引', async () => {
      let p = await call('owner', wiki() + '/' + pid);
      await call('owner', wiki() + '/' + pid + '/generate', 'POST', {
        revision: p.revision,
        sourceIds: [doc],
      });
      await terminal(pid);
      await approve(pid);
      await indexReady();
      assert(
        app.db.prepare('SELECT COUNT(*) n FROM vector_chunks WHERE doc=?').get('wiki:' + pid).n > 0,
      );
      await call('owner', ap() + '/docs/' + doc, 'PUT', {
        name: '报销规定',
        access: 'admin',
        text: '报销额度700元',
        version: 3,
        expires: '2000-01-01',
      });
      assert.equal((await call('owner', wiki() + '/' + pid)).valid, false);
      await call('owner', wiki() + '/' + pid, 'DELETE', {});
      assert.equal(
        app.db.prepare('SELECT COUNT(*) n FROM vector_chunks WHERE doc=?').get('wiki:' + pid).n,
        0,
      );
      await call('owner', ap() + '/docs/' + secret, 'DELETE', {});
      assert.equal((await call('owner', wiki() + '/' + privateId)).valid, false);
    });
    await t.test('可选自动维护只生成新草稿；保留未审核人工编辑且不自动发布', async () => {
      const source = (
        await call('owner', ap() + '/docs', 'POST', {
          name: '自动维护来源',
          access: 'all',
          text: '报销额度600元。',
        })
      ).id;
      const auto = (
        await call('owner', wiki(), 'POST', {
          title: '自动维护页',
          sourceIds: [source],
          autoRefresh: true,
        })
      ).id;
      let p = await terminal(auto);
      await call('owner', ap() + '/docs/' + source, 'PUT', {
        name: '自动维护来源',
        access: 'all',
        text: '报销额度800元。',
        version: 1,
      });
      for (let i = 0; i < 150; i++) {
        p = await call('owner', wiki() + '/' + auto);
        if (p.deps[0]?.version === 2 && p.jobs[0]?.state === 'ready') break;
        await new Promise((r) => setTimeout(r, 30));
      }
      assert.equal(p.deps[0].version, 2);
      assert.equal(p.published, null);
      assert(p.auto_refresh);
      const jobs = p.jobs.length;
      await call('owner', wiki() + '/' + auto, 'PUT', {
        title: p.title,
        body: '人工待审核补充 [1]',
        revision: p.revision,
        autoRefresh: true,
      });
      await call('owner', ap() + '/docs/' + source, 'PUT', {
        name: '自动维护来源',
        access: 'all',
        text: '报销额度900元。',
        version: 2,
      });
      await new Promise((r) => setTimeout(r, 1300));
      p = await call('owner', wiki() + '/' + auto);
      assert.equal(p.jobs.length, jobs);
      assert.equal(p.body, '人工待审核补充 [1]');
      assert.equal(p.status, 'stale');
      const disabled = await call('owner', wiki() + '/' + auto + '/maintenance', 'POST', {
        revision: p.revision,
        autoRefresh: false,
      });
      assert.equal(disabled.auto_refresh, 0);
    });
    await t.test('生成期间撤销编辑者身份，模型结果不能保存或发布', async () => {
      const inv = await call('owner', base() + '/invites', 'POST', { role: 'editor' });
      await call('editor', '/register', 'POST', {
        email: 'editor@wiki.test',
        name: 'editor',
        password: 'fixture-password',
        invite: inv.token,
      });
      const editor = (await call('editor', '/me')).user.id;
      const source = (
        await call('owner', ap() + '/docs', 'POST', {
          name: '撤权测试来源',
          access: 'all',
          text: '报销额度600元。',
        })
      ).id;
      let release;
      hold = new Promise((r) => (release = r));
      const started = new Promise((r) => (reached = r));
      const target = (
        await call('editor', wiki(), 'POST', { title: '撤权生成测试', sourceIds: [source] })
      ).id;
      await started;
      await call('owner', base() + '/members/' + editor, 'DELETE', {});
      release();
      hold = null;
      const p = await terminal(target, 'failed');
      assert.equal(p.body, '');
      await call('editor', wiki() + '/' + target, 'GET', undefined, 403);
    });
    await t.test('内容备份保留 Wiki 草稿，恢复不自动审核发布；完整状态重启保留', async () => {
      const backup = await call('owner', base() + '/backup');
      assert(backup.assistants[0].wiki.length > 0);
      await call('owner', base() + '/restore', 'POST', backup);
      const restored = (await call('owner', base() + '/assistants')).find((x) =>
        x.name.includes('恢复'),
      );
      const restoredPages = await call('owner', base() + '/assistants/' + restored.id + '/wiki');
      assert.equal(restoredPages[0].published, null);
      assert.equal(restoredPages.find(p=>p.title==='机密知识摘要').status, 'stale');
      const count = app.db.prepare('SELECT COUNT(*) n FROM wiki_versions').get().n;
      const interrupted = app.db
        .prepare("SELECT id FROM wiki_jobs WHERE state='ready' LIMIT 1")
        .get().id;
      app.db.prepare("UPDATE wiki_jobs SET state='running' WHERE id=?").run(interrupted);
      await app.close();
      app = createApp({ dataDir: dir });
      await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
      origin = 'http://127.0.0.1:' + app.server.address().port;
      assert.equal(app.db.prepare('SELECT COUNT(*) n FROM wiki_versions').get().n, count);
      assert.equal((await call('owner', wiki() + '/' + privateId)).status, 'stale');
      assert.equal(
        app.db.prepare('SELECT state FROM wiki_jobs WHERE id=?').get(interrupted).state,
        'failed',
      );
    });
  } finally {
    await app.close();
    await new Promise((r) => model.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
