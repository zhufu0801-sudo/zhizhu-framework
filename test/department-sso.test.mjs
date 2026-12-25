import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
import { sourceStamp } from '../modules/wiki/sources.mjs';
import { oidcProvider } from './helpers/oidc-provider.mjs';
const wait = () => new Promise((r) => setTimeout(r, 25));
async function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dept-sso-')),
    app = createApp({ dataDir: dir }),
    cookies = {};
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  async function api(user, p, method = 'GET', body, status = 200) {
    const res = await fetch(origin + '/api' + p, {
      method,
      headers: { Origin: origin, Cookie: cookies[user] || '', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.headers.get('set-cookie')) cookies[user] = res.headers.get('set-cookie').split(';')[0];
    const b = await res.json();
    assert.equal(res.status, status, JSON.stringify(b));
    return b;
  }
  await api('owner', '/register', 'POST', {
    email: 'owner@department.test',
    name: '管理员',
    company: '虚构企业',
    password: 'fixture-password',
  });
  const me = await api('owner', '/me'),
    tenant = me.workspaces[0].id,
    base = '/workspaces/' + tenant;
  for (const user of ['alice', 'bob']) {
    const inv = await api('owner', base + '/invites', 'POST', { role: 'member' });
    await api(user, '/register', 'POST', {
      email: user + '@department.test',
      name: user,
      password: 'fixture-password',
      invite: inv.token,
    });
  }
  const alice = (await api('alice', '/me')).user.id,
    bob = (await api('bob', '/me')).user.id;
  return { app, dir, cookies, origin, api, tenant, base, alice, bob };
}
test('部门资料权限：关键词/向量/Wiki/历史及即时撤销', async (t) => {
  const { app, api, base, tenant, alice, bob } = await fixture();
  let model, releaseQuery, queryEntered;
  try {
    const a = await api('owner', base + '/assistants', 'POST', {
        name: '部门助手',
        mission: '依据资料回答',
        modelPolicy: 'local-only',
      }),
      ap = base + '/assistants/' + a.id;
    const doc = await api('owner', ap + '/docs', 'POST', {
      name: '财务住宿',
      text: '住宿报销上限500元。宿泊上限500元。',
      access: 'all',
    });
    const dep = await api('owner', base + '/departments', 'POST', { name: '财务部' }),
      otherDep = await api('owner', base + '/departments', 'POST', { name: '研发部' });
    await api('owner', base + '/departments/' + dep.id, 'PUT', { revision: 1, users: [alice] });
    await api('owner', base + '/departments/' + otherDep.id, 'PUT', { revision: 1, users: [bob] });
    await api('owner', base + '/departments/documents', 'PUT', {
      assistant: a.id,
      doc: doc.id,
      version: 1,
      restricted: true,
      departments: [dep.id],
    });
    assert.equal((await api('owner', ap)).docs[0].departmentRestricted, true);
    const d = (await api('owner', ap + '/docs'))[0],
      stamp = sourceStamp(d),
      wiki = {
        id: 'wiki:deptwiki',
        name: '住宿指南',
        text: '住宿报销500元 [1]',
        access: 'all',
        version: 1,
        deps: [stamp],
      };
    app.db
      .prepare(
        'INSERT INTO wiki_pages(id,tenant,assistant,title,body,deps,published,updated) VALUES(?,?,?,?,?,?,1,?)',
      )
      .run(
        'deptwiki',
        tenant,
        a.id,
        wiki.name,
        wiki.text,
        JSON.stringify(wiki.deps),
        new Date().toISOString(),
      );
    app.db
      .prepare(
        'INSERT INTO wiki_versions(page,tenant,assistant,version,snapshot,created) VALUES(?,?,?,1,?,?)',
      )
      .run('deptwiki', tenant, a.id, JSON.stringify(wiki), new Date().toISOString());
    await api('owner', ap + '/tests', 'POST', { question: '住宿', expected: '500' });
    await api('owner', ap + '/evaluate', 'POST', { mode: 'retrieval' });
    await api('owner', ap + '/publish', 'POST', { note: 'fixture' });
    await t.test('同企业跨部门隔离，Wiki及原文一致', async () => {
      const r = await api('alice', ap + '/chat', 'POST', { question: '住宿', mode: 'retrieval' });
      assert(r.sources.some((s) => s.id === doc.id));
      assert.equal(
        (await api('bob', ap + '/chat', 'POST', { question: '住宿', mode: 'retrieval' })).sources
          .length,
        0,
      );
      assert.equal((await api('alice', ap + '/wiki')).length, 1);
      assert.equal((await api('bob', ap + '/wiki')).length, 0);
      await api('bob', ap + '/wiki/deptwiki', 'GET', undefined, 404);
    });
    await t.test('部门管理仅owner、版本冲突及跨租户引用阻断', async () => {
      await api('alice', base + '/departments', 'GET', undefined, 403);
      await api('owner', base + '/departments/' + dep.id, 'PUT', { revision: 1, users: [] }, 409);
      await api('foreign', '/register', 'POST', {
        email: 'foreign@department.test',
        name: 'foreign',
        company: 'foreign',
        password: 'fixture-password',
      });
      const fb = '/workspaces/' + (await api('foreign', '/me')).workspaces[0].id,
        fd = await api('foreign', fb + '/departments', 'POST', { name: 'outside' });
      await api(
        'owner',
        base + '/departments/documents',
        'PUT',
        { assistant: a.id, doc: doc.id, version: 2, restricted: true, departments: [fd.id] },
        400,
      );
      await api('foreign', base + '/departments', 'GET', undefined, 403);
    });
    await t.test('向量候选过滤及成员撤销隐藏历史、阻断上文', async () => {
      model = http.createServer(async (q, r) => {
        let raw = '';
        for await (const b of q) raw += b;
        const input = JSON.parse(raw).input;
        if (input.includes('并发住宿')) {
          queryEntered();
          await new Promise((resolve) => (releaseQuery = resolve));
        }
        r.setHeader('Content-Type', 'application/json');
        r.end(JSON.stringify({ embeddings: input.map(() => [1, 0, 0]) }));
      });
      await new Promise((r) => model.listen(0, '127.0.0.1', r));
      await api('owner', base + '/embedding', 'PUT', {
        enabled: true,
        mode: 'local',
        protocol: 'ollama',
        baseUrl: 'http://127.0.0.1:' + model.address().port,
        model: 'fixture',
        dimensions: 3,
        minScore: 0,
      });
      for (let i = 0; i < 300; i++) {
        if ((await api('owner', ap + '/index')).state === 'ready') break;
        await wait();
      }
      const before = await api('alice', ap + '/chat', 'POST', {
        question: '宿泊',
        mode: 'retrieval',
      });
      assert(before.sources.length);
      assert.equal(
        (await api('bob', ap + '/chat', 'POST', { question: '宿泊', mode: 'retrieval' })).sources
          .length,
        0,
      );
      const entered = new Promise((resolve) => (queryEntered = resolve)),
        racing = api('alice', ap + '/chat', 'POST', { question: '并发住宿', mode: 'retrieval' });
      await entered;
      await api('owner', base + '/departments/' + dep.id, 'PUT', { revision: 2, users: [] });
      releaseQuery();
      assert.equal((await racing).sources.length, 0);
      assert.equal(
        (await api('alice', ap + '/chat', 'POST', { question: '住宿', mode: 'retrieval' })).sources
          .length,
        0,
      );
      const history = await api('alice', base + '/portal/' + a.id + '/chats');
      assert(history.find((x) => x.id === before.id).answer.includes('隐藏'));
      await api(
        'alice',
        ap + '/chat',
        'POST',
        { question: '住宿', mode: 'retrieval', parentId: before.id },
        409,
      );
      assert.equal((await api('alice', ap + '/wiki')).length, 0);
    });
    await t.test('停用部门和内容恢复不会扩大权限', async () => {
      await api('owner', base + '/departments/' + dep.id, 'DELETE', { revision: 3 });
      const backup = await api('owner', base + '/backup');
      await api('owner', base + '/restore', 'POST', backup);
      const restored = (await api('owner', base + '/assistants')).find((x) => x.id !== a.id),
        rd = (await api('owner', base + '/assistants/' + restored.id + '/docs'))[0];
      assert.equal(rd.departmentRestricted, true);
      assert.deepEqual(rd.departments, []);
    });
  } finally {
    await app.close();
    if (model) await new Promise((r) => model.close(r));
  }
});
test('部门、SSO设置与绑定在服务重启后保留', async () => {
  const f = await fixture(),
    idp = await oidcProvider();
  let next,
    closed = false;
  try {
    const dep = await f.api('owner', f.base + '/departments', 'POST', { name: '持久部门' });
    await f.api('owner', f.base + '/departments/' + dep.id, 'PUT', {
      revision: 1,
      users: [f.alice],
    });
    await f.api('owner', f.base + '/sso', 'PUT', {
      revision: 0,
      enabled: true,
      ...idp.config,
      clientSecret: 'fixture-encrypted-secret',
    });
    await f.api('owner', f.base + '/sso/bindings', 'POST', {
      subject: 'employee-001',
      user: f.alice,
    });
    assert(
      !f.app.db
        .prepare('SELECT config FROM sso_config')
        .get()
        .config.includes('fixture-encrypted-secret'),
    );
    assert.equal((await f.api('owner', f.base + '/sso')).config.secret, undefined);
    await f.app.close();
    closed = true;
    next = createApp({ dataDir: f.dir });
    await new Promise((r) => next.server.listen(0, '127.0.0.1', r));
    const read = async (p) => {
      const r = await fetch('http://127.0.0.1:' + next.server.address().port + '/api' + p, {
        headers: { Cookie: f.cookies.owner },
      });
      assert.equal(r.status, 200);
      return r.json();
    };
    const d = await read(f.base + '/departments'),
      s = await read(f.base + '/sso');
    assert.equal(d.departments[0].name, '持久部门');
    assert.equal(d.assignments[0].user, f.alice);
    assert.equal(s.enabled, true);
    assert.equal(s.bindings[0].subject, 'employee-001');
    assert.equal(s.config.hasSecret, true);
  } finally {
    if (!closed) await f.app.close();
    await next?.close();
    await idp.close();
  }
});
test('真实OIDC协议：PKCE、浏览器绑定、JWT校验与撤销', async (t) => {
  const f = await fixture(),
    { app, api, base, tenant, alice, origin } = f,
    idp = await oidcProvider();
  const start = async () => {
    const res = await fetch(origin + '/api/sso/start', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenant }),
    });
    assert.equal(res.status, 200);
    const { url } = await res.json(),
      cookie = res.headers.get('set-cookie').split(';')[0],
      html = await (await fetch(url)).text();
    const callback = html.match(/href="([^"]+)"/)[1].replaceAll('&amp;', '&');
    return { url, callback, cookie };
  };
  const finish = (flow, cookie = flow.cookie) =>
    fetch(flow.callback, { headers: { Cookie: cookie }, redirect: 'manual' });
  try {
    await api('outside', '/register', 'POST', {
      email: 'outside@sso.test',
      name: 'outside',
      company: 'outside',
      password: 'fixture-password',
    });
    const otherBase = '/workspaces/' + (await api('outside', '/me')).workspaces[0].id,
      otherInvite = await api('outside', otherBase + '/invites', 'POST', { role: 'member' });
    await api('alice', '/join', 'POST', { invite: otherInvite.token });
    assert.equal((await api('alice', '/me')).workspaces.length, 2);
    await api('owner', base + '/sso', 'PUT', { revision: 0, enabled: true, ...idp.config });
    await api('owner', base + '/sso/bindings', 'POST', { subject: 'employee-001', user: alice });
    await t.test('PKCE正常登录和重放拒绝，不自动按邮箱建用户', async () => {
      const flow = await start();
      assert.equal(new URL(flow.url).searchParams.get('code_challenge_method'), 'S256');
      const r = await finish(flow);
      assert.equal(r.status, 303);
      const cookie = r.headers
        .getSetCookie()
        .find((x) => x.startsWith('zz_session='))
        .split(';')[0];
      f.cookies.sso = cookie;
      assert.equal((await api('sso', '/me')).user.id, alice);
      assert.equal((await finish(flow)).status, 400);
      assert.equal((await api('sso', '/me')).workspaces.length, 1);
      await api('sso', otherBase + '/portal', 'GET', undefined, 403);
    });
    await t.test('缺失浏览器cookie、nonce/aud/签名/有效期错误及未绑定身份拒绝', async () => {
      const f1 = await start();
      assert.equal((await finish(f1, '')).status, 400);
      for (const key of ['badNonce', 'badAudience', 'expired', 'badSignature']) {
        idp.state[key] = true;
        assert.equal((await finish(await start())).status, 400, key);
        idp.state[key] = false;
      }
      idp.state.subject = 'unbound';
      assert.equal((await finish(await start())).status, 403);
      idp.state.subject = 'employee-001';
    });
    await t.test('绑定撤销使已发会话立即无效，重新绑定不复活旧会话', async () => {
      await api('owner', base + '/sso/bindings', 'DELETE', { subject: 'employee-001' });
      await api('sso', '/me', 'GET', undefined, 401);
      await api('owner', base + '/sso/bindings', 'POST', { subject: 'employee-001', user: alice });
      await api('sso', '/me', 'GET', undefined, 401);
    });
    await t.test('设置角色、配置变更、状态过期与禁用检查', async () => {
      await api('bob', base + '/sso', 'GET', undefined, 403);
      const flow = await start();
      app.db.prepare('UPDATE sso_states SET expires=0').run();
      assert.equal((await finish(flow)).status, 400);
      const changed = await start();
      await api('owner', base + '/sso', 'PUT', { revision: 1, enabled: false });
      assert.equal((await finish(changed)).status, 400);
      await api('owner', '/sso/start', 'POST', { tenant }, 404);
    });
  } finally {
    await app.close();
    await idp.close();
  }
});
