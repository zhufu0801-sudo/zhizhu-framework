// Chat apps as a way in and out: linking accounts with one-time codes, answering as the linked
// person, group-chat refusal, pushes for task results, approvals and test messages, and the
// three bundled channel plugins against local stand-ins for 企业微信, 钉钉 and 微信.
// Everything is fictional and runs against temporary databases and local servers.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { fakeModel, harness, isToolUse, factoryAnswer, until } from './helpers/agent.mjs';
import { wsServer } from './helpers/ws-server.mjs';
import { command, languageOf, plain, split, untable } from '../modules/channels/service.mjs';
import { readXml, signatureOf } from '../plugins/wechat-mp/plugin.mjs';

const question = '出差住宿标准是多少？';

// A local HTTP server that records requests and answers with `reply(path, body)`.
async function httpStub(t, reply = () => ({ errcode: 0 })) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body = raw;
    try { body = JSON.parse(raw); } catch {}
    const call = { method: req.method, url: req.url, headers: req.headers, body };
    calls.push(call);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(await reply(call)));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }));
  return { calls, url: 'http://127.0.0.1:' + server.address().port, wait: (match) => until(() => calls.find(match)) };
}

// A company with a published assistant (`agent`: tool use on or off) and the given chat-app endpoints.
async function company(t, { endpoints = {}, agent = false } = {}) {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false, app: { taskIntervalMs: 30, channelEndpoints: { allowLocal: true, ...endpoints } } });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '差旅制度', text: '国内出差住宿标准为每晚600元。', category: '人事', access: 'all' });
  await h.call('owner', h.as + '/tests', 'POST', { question, expected: '600' });
  model.reset((request) => (isToolUse(request) ? factoryAnswer(request) : { content: '住宿标准为每晚600元。' }));
  if (agent) {
    await h.call('owner', h.base + '/plugins/demo-factory', 'PUT', { revision: 0, enabled: true });
    await h.call('owner', h.as + '/agent/tests', 'POST', { question: '折叠椅 A1 还能生产多少？', expected: '120' });
    await h.configure({ enabled: true, tools: ['plugin:demo-factory:factory_list_materials', 'plugin:demo-factory:factory_get_bom', 'plugin:demo-factory:factory_create_purchase_request'], maxSteps: 6 });
  }
  await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
  if (agent) await h.evaluate();
  await h.call('owner', h.as + '/publish', 'POST', { note: '聊天软件测试' });
  return { h, model };
}
const enable = (h, name, config, secrets) => h.call('owner', h.base + '/plugins/' + name, 'PUT', { revision: 0, enabled: true, config, secrets });

test('渠道：命令、语言、纯文本和分段', () => {
  assert.deepEqual(command('绑定 ab12-cd34'), { kind: 'bind', code: 'AB12CD34' });
  assert.deepEqual(command('@知筑 bind: K7P29QX4'), { kind: 'bind', code: 'K7P29QX4' });
  assert.deepEqual(command('連携解除'), { kind: 'unbind' });
  assert.deepEqual(command('新话题'), { kind: 'reset' });
  assert.equal(command('绑定一下供应商'), null);
  assert.equal(command(question), null);
  assert.deepEqual([languageOf('在庫はいくつ？'), languageOf('库存还有多少'), languageOf('how many left')], ['ja', 'zh-CN', 'en']);
  assert.equal(plain('## 标题\n**粗体** 和 `代码`\n- 一\n- 二\n[链接](https://example.com)'), '标题\n粗体 和 代码\n· 一\n· 二\n链接 https://example.com');
  const parts = split('甲'.repeat(500) + '\n\n' + '乙'.repeat(500), 600);
  assert.deepEqual(parts.map((p) => p.length), [500, 500]);
  assert(split('丙'.repeat(1300), 600).every((p) => p.length <= 600));
});

test('企业微信：长连接验证凭据，绑定后按本人权限回答，群聊默认不答，推送到本人和群', async (t) => {
  const group = await httpStub(t);
  let bot;
  const server = await wsServer(t, async (socket) => {
    const auth = await socket.next((m) => m.cmd === 'aibot_subscribe');
    // Wrong secret: refused, as WeCom does.
    if (auth.body.secret !== 'bot-secret') { socket.send({ headers: { req_id: auth.headers.req_id }, errcode: 40001, errmsg: 'invalid secret' }); socket.close(); return; }
    socket.send({ headers: { req_id: auth.headers.req_id }, errcode: 0, errmsg: 'ok' });
    bot = socket;
  });
  const { h } = await company(t, { endpoints: { wecom: server.url } });
  // A message from the app and the final part of the streamed answer.
  async function ask(text, { userid = 'zhangsan', chattype = 'single' } = {}) {
    const reqId = 'aibot_msg_callback_' + crypto.randomUUID();
    bot.send({ cmd: 'aibot_msg_callback', headers: { req_id: reqId }, body: { msgid: crypto.randomUUID(), aibotid: 'bot', chattype, ...(chattype === 'group' ? { chatid: 'group-1' } : {}), from: { userid }, msgtype: 'text', text: { content: text } } });
    const first = await bot.next((m) => m.cmd === 'aibot_respond_msg' && m.headers.req_id === reqId);
    const last = first.body.stream.finish ? first : await bot.next((m) => m.cmd === 'aibot_respond_msg' && m.headers.req_id === reqId && m.body.stream.finish, 10000);
    assert.equal(last.body.stream.id, first.body.stream.id);
    return last.body.stream.content;
  }
  // Not enabled: nothing listed, nothing connected.
  assert.deepEqual((await h.call('member', h.base + '/channels')).channels, []);
  await enable(h, 'wecom', { botId: 'bot' }, { botSecret: 'wrong' });
  await until(async () => /拒绝/.test((await h.call('owner', h.base + '/channels')).channels[0]?.message || ''));
  const current = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'wecom');
  await h.call('owner', h.base + '/plugins/wecom', 'PUT', { revision: current.revision, enabled: true, secrets: { botSecret: 'bot-secret', groupWebhook: group.url + '/cgi-bin/webhook/send?key=fixture' } });
  await until(() => bot);
  const listed = await h.call('owner', h.base + '/channels');
  assert.deepEqual(listed.channels.map((c) => [c.name, c.connected, c.hasGroup, c.assistant, c.groupChat]), [['wecom', true, true, '', false]]);
  assert.deepEqual(listed.assistants.map((a) => a.id), [h.aid]);

  // Someone not linked gets instructions only, and no answer.
  assert.match(await ask(question), /绑定/);
  // A code is created by the person, signed in; guessing does not link.
  assert.match(await ask('绑定 AAAA-BBBB'), /不对或已过期/);
  const { code, minutes } = await h.call('member', h.base + '/channels/code', 'POST', {});
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(minutes, 10);
  assert.match(await ask('绑定 ' + code, { chattype: 'group' }), /单聊/);
  assert.match(await ask('绑定 ' + code), /已绑定到 member/);
  assert.match(await ask('绑定 ' + code, { userid: 'lisi' }), /不对或已过期/, 'a code works once');
  assert.deepEqual((await h.call('member', h.base + '/channels')).channels[0].linked !== null, true);

  // Linked, but no assistant chosen yet.
  assert.match(await ask(question), /还没有为这个聊天软件指定助手/);
  await h.call('member', h.base + '/channels/config/wecom', 'PUT', { assistant: h.aid, groupChat: false }, 403);
  await h.call('owner', h.base + '/channels/config/wecom', 'PUT', { assistant: h.aid, groupChat: false });
  const answer = await ask(question);
  assert.match(answer, /600/);
  assert.match(answer, /来源：差旅制度/);
  // Asked as that person: the conversation is theirs in the portal history.
  const history = await h.call('member', h.portal + '/chats');
  assert.equal((history.items || history).filter((c) => c.question === question).length, 1);
  // Group chats: refused until the administrator allows them.
  assert.match(await ask(question, { chattype: 'group' }), /群里的回答所有人都看得到/);
  await h.call('owner', h.base + '/channels/config/wecom', 'PUT', { assistant: h.aid, groupChat: true });
  assert.match(await ask(question, { chattype: 'group' }), /600/);
  assert.match(await ask('新话题'), /新的话题/);

  // Pushes: a test message to oneself and to the group.
  await h.call('member', h.base + '/channels/test/wecom', 'POST', { target: 'me' });
  const pushed = await bot.next((m) => m.cmd === 'aibot_send_msg');
  assert.equal(pushed.body.chatid, 'zhangsan');
  assert.match(pushed.body.markdown.content, /知筑测试消息/);
  await h.call('owner', h.base + '/channels/test/wecom', 'POST', { target: 'me' }, 409);
  await h.call('owner', h.base + '/channels/test/wecom', 'POST', { target: 'group' });
  const posted = await group.wait((c) => c.url.startsWith('/cgi-bin/webhook/send'));
  assert.equal(posted.body.msgtype, 'markdown');

  // The administrator sees every link and can remove one; the person can remove their own.
  const links = (await h.call('owner', h.base + '/channels')).links;
  assert.deepEqual(links.map((l) => [l.channel, l.name]), [['wecom', 'member']]);
  assert.match(await ask('解绑'), /已解除绑定/);
  assert.equal((await h.call('member', h.base + '/channels')).channels[0].linked, null);
  assert.match(await ask(question), /绑定/);
  const audit = (await h.call('owner', h.base + '/audit')).map((x) => x.action).join('\n');
  assert.match(audit, /绑定聊天软件账号：wecom/);
  assert.match(audit, /解除聊天软件绑定：wecom/);
  assert.match(audit, /设置聊天软件 wecom/);

  // Disabling the plugin closes the connection and stops answering.
  const latest = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'wecom');
  await h.call('owner', h.base + '/plugins/wecom', 'PUT', { revision: latest.revision, enabled: false });
  await until(() => server.sockets.size === 0);
});

test('钉钉：Stream 连接先应答再回复到 sessionWebhook；推送用机器人单聊接口和加签的群机器人', async (t) => {
  let stream;
  const server = await wsServer(t, (socket) => { stream = socket; });
  const api = await httpStub(t, (call) => {
    if (call.url === '/v1.0/gateway/connections/open') return call.body.clientSecret === 'dt-secret' ? { endpoint: server.url + '/connect', ticket: 'ticket-1' } : { code: 'invalidClientSecret', message: 'bad secret' };
    if (call.url.startsWith('/gettoken')) return { errcode: 0, access_token: 'token-1', expires_in: 7200 };
    return { errcode: 0 };
  });
  const { h } = await company(t, { endpoints: { dingtalkApi: api.url, dingtalkOapi: api.url } });
  await enable(h, 'dingtalk', { clientId: 'ding-app' }, { clientSecret: 'dt-secret', groupWebhook: api.url + '/robot/send?access_token=group', groupSecret: 'SECfixture' });
  await until(() => stream);
  assert.equal(stream.request.url, '/connect?ticket=ticket-1');
  const opened = api.calls.find((c) => c.url === '/v1.0/gateway/connections/open');
  assert.deepEqual(opened.body.subscriptions, [{ type: 'CALLBACK', topic: '/v1.0/im/bot/messages/get' }]);
  // System ping is echoed.
  stream.send({ specVersion: '1.0', type: 'SYSTEM', headers: { topic: 'ping', messageId: 'p1' }, data: '{"opaque":"x"}' });
  assert.equal((await stream.next((m) => m.headers?.messageId === 'p1')).data, '{"opaque":"x"}');
  await h.call('owner', h.base + '/channels/config/dingtalk', 'PUT', { assistant: h.aid, groupChat: false });
  const send = (messageId, text, extra = {}) => stream.send({ specVersion: '1.0', type: 'CALLBACK', headers: { topic: '/v1.0/im/bot/messages/get', messageId }, data: JSON.stringify({ msgtype: 'text', text: { content: text }, senderStaffId: 'staff-1', senderNick: '王五', conversationType: '1', sessionWebhook: api.url + '/session/' + messageId, ...extra }) });
  async function ask(messageId, text, extra) {
    send(messageId, text, extra);
    const ack = await stream.next((m) => m.headers?.messageId === messageId);
    assert.equal(ack.code, 200);
    const reply = await api.wait((c) => c.url === '/session/' + messageId);
    assert.equal(reply.headers['x-acs-dingtalk-access-token'], 'token-1');
    return reply.body.markdown.text;
  }
  assert.match(await ask('m1', question), /绑定/);
  const { code } = await h.call('member', h.base + '/channels/code', 'POST', {});
  assert.match(await ask('m2', '绑定 ' + code), /已绑定/);
  assert.match(await ask('m3', question), /600/);
  // Pushes.
  await h.call('member', h.base + '/channels/test/dingtalk', 'POST', { target: 'me' });
  const direct = await api.wait((c) => c.url === '/v1.0/robot/oToMessages/batchSend');
  assert.deepEqual([direct.body.robotCode, direct.body.userIds, direct.body.msgKey], ['ding-app', ['staff-1'], 'sampleMarkdown']);
  await h.call('owner', h.base + '/channels/test/dingtalk', 'POST', { target: 'group' });
  const posted = await api.wait((c) => c.url.startsWith('/robot/send'));
  const url = new URL(posted.url, api.url),
    expected = crypto.createHmac('sha256', 'SECfixture').update(url.searchParams.get('timestamp') + '\nSECfixture').digest('base64');
  assert.equal(url.searchParams.get('sign'), expected);
});

test('微信公众号：校验签名，立即回复 success，答案用客服消息发出；没有公网地址时提示', async (t) => {
  const api = await httpStub(t, (call) => (call.url.startsWith('/cgi-bin/token') ? { access_token: 'wx-token', expires_in: 7200 } : { errcode: 0, errmsg: 'ok' }));
  const { h } = await company(t, { endpoints: { wechatApi: api.url } });
  await enable(h, 'wechat-mp', { appId: 'wx-app' }, { appSecret: 'wx-secret', token: 'wx-token-setting' });
  assert.match((await h.call('owner', h.base + '/channels')).channels[0].message, /公网 HTTPS/);
  await h.call('owner', h.base + '/channels/config/wechat-mp', 'PUT', { assistant: h.aid, groupChat: false });
  const hook = async (method, query, body, expectStatus = 200) => {
    const r = await fetch(h.url('/hooks/wechat-mp/' + h.tenant) + '?' + new URLSearchParams(query), { method, body, headers: body ? { 'Content-Type': 'text/xml' } : {} });
    assert.equal(r.status, expectStatus);
    return r.text();
  };
  const timestamp = String(Math.floor(Date.now() / 1000)),
    nonce = 'n1',
    signature = signatureOf('wx-token-setting', timestamp, nonce);
  assert.equal(await hook('GET', { signature, timestamp, nonce, echostr: 'echo-123' }), 'echo-123');
  await hook('GET', { signature: 'a'.repeat(40), timestamp, nonce, echostr: 'x' }, undefined, 403);
  const xml = (content, id) => `<xml><ToUserName><![CDATA[gh_1]]></ToUserName><FromUserName><![CDATA[openid-1]]></FromUserName><CreateTime>${timestamp}</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${content}]]></Content><MsgId>${id}</MsgId></xml>`;
  assert.deepEqual(readXml(xml('你好', 7)), { ToUserName: 'gh_1', FromUserName: 'openid-1', CreateTime: timestamp, MsgType: 'text', Content: '你好', MsgId: '7' });
  const { code } = await h.call('member', h.base + '/channels/code', 'POST', {});
  assert.equal(await hook('POST', { signature, timestamp, nonce }, xml('绑定 ' + code, 1)), 'success');
  const bound = await api.wait((c) => c.url.startsWith('/cgi-bin/message/custom/send') && /已绑定/.test(c.body.text?.content));
  assert.equal(bound.body.touser, 'openid-1');
  assert.equal(await hook('POST', { signature, timestamp, nonce }, xml(question, 2)), 'success');
  // WeChat repeats a message when it thinks it was not received: answered once.
  assert.equal(await hook('POST', { signature, timestamp, nonce }, xml(question, 2)), 'success');
  await api.wait((c) => /600/.test(c.body.text?.content || ''));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(api.calls.filter((c) => /600/.test(c.body.text?.content || '')).length, 1);
  await hook('POST', { signature: 'b'.repeat(40), timestamp, nonce }, xml(question, 3), 403);
});

test('主动提醒：定时任务结果推送给本人和群，审批申请推送给审批人，结果通知申请人', async (t) => {
  const group = await httpStub(t);
  let bot;
  const server = await wsServer(t, async (socket) => {
    const auth = await socket.next((m) => m.cmd === 'aibot_subscribe');
    socket.send({ headers: { req_id: auth.headers.req_id }, errcode: 0 });
    bot = socket;
  });
  const { h, model } = await company(t, { endpoints: { wecom: server.url }, agent: true });
  await enable(h, 'wecom', { botId: 'bot' }, { botSecret: 'bot-secret', groupWebhook: group.url + '/cgi-bin/webhook/send?key=fixture' });
  await until(() => bot);
  await h.call('owner', h.base + '/channels/config/wecom', 'PUT', { assistant: h.aid, groupChat: false });
  // Owner and member link their accounts.
  async function link(who, userid) {
    const { code } = await h.call(who, h.base + '/channels/code', 'POST', {});
    const reqId = 'aibot_msg_callback_' + crypto.randomUUID();
    bot.send({ cmd: 'aibot_msg_callback', headers: { req_id: reqId }, body: { msgid: reqId, chattype: 'single', from: { userid }, msgtype: 'text', text: { content: '绑定 ' + code } } });
    await bot.next((m) => m.cmd === 'aibot_respond_msg' && m.headers.req_id === reqId && m.body.stream.finish);
  }
  await link('owner', 'boss');
  await link('member', 'clerk');

  // A task result goes to its owner and, when the administrator asks for it, to the group.
  const at = h.base + '/tasks';
  await h.call('member', h.base + '/tasks/settings', 'PUT', { memberTasks: true }, 403);
  const task = await h.call('owner', at, 'POST', { assistant: h.aid, name: '低库存检查', question: '检查库存，折叠椅 A1 还能生产多少件？', kind: 'daily', schedule: { time: '08:00', days: [1, 2, 3, 4, 5, 6, 7], timeZone: 'Asia/Tokyo' }, notify: { me: true, groups: ['wecom'] } });
  assert.deepEqual(task.notify, { me: true, groups: ['wecom'] });
  await h.call('owner', at, 'POST', { assistant: h.aid, name: 'x', question: 'y', kind: 'interval', schedule: { hours: 2 }, notify: { groups: ['dingtalk'] } }, 400);
  await h.call('owner', at + '/' + task.id + '/run', 'POST', {});
  const result = await bot.next((m) => m.cmd === 'aibot_send_msg' && m.body.chatid === 'boss', 10000);
  assert.match(result.body.markdown.content, /低库存检查[\s\S]*最多还能生产 120 件/);
  const posted = await group.wait((c) => /低库存检查/.test(c.body.markdown?.content || ''));
  assert.match(posted.body.markdown.content, /120 件/);

  // An approval request reaches the administrator; the decision reaches the requester.
  model.reset((request) => {
    if (!isToolUse(request)) return { content: '住宿标准为每晚600元。' };
    if (!request.messages.some((m) => m.role === 'tool')) return { calls: [['factory_create_purchase_request', { materialCode: 'M-001', quantity: 50, reason: '库存不足' }]] };
    return { content: '已提交采购申请，等待审批。' };
  });
  const reqId = 'aibot_msg_callback_' + crypto.randomUUID();
  bot.send({ cmd: 'aibot_msg_callback', headers: { req_id: reqId }, body: { msgid: reqId, chattype: 'single', from: { userid: 'clerk' }, msgtype: 'text', text: { content: '帮我申请采购 50 个 M-001' } } });
  const answered = await bot.next((m) => m.cmd === 'aibot_respond_msg' && m.headers.req_id === reqId && m.body.stream.finish, 10000);
  assert.match(answered.body.stream.content, /已提交 1 个申请/);
  const notice = await bot.next((m) => m.cmd === 'aibot_send_msg' && m.body.chatid === 'boss', 10000);
  assert.match(notice.body.markdown.content, /待审批[\s\S]*提交人：member/);
  const pending = (await h.call('owner', h.base + '/approvals')).items.find((a) => a.state === 'pending');
  await h.call('owner', h.base + '/approvals/' + pending.id + '/reject', 'POST', { note: '本月不采购' });
  const decided = await bot.next((m) => m.cmd === 'aibot_send_msg' && m.body.chatid === 'clerk', 10000);
  assert.match(decided.body.markdown.content, /已驳回[\s\S]*本月不采购/);
});

test('聊天软件里的表格：每行变成一行文字，第一列加粗，其余写成“列名：值”', () => {
  const md = '有 2 种物料：\n\n| 编码 | 名称 | 现有库存 | 安全库存 |\n|---|---|---:|:---:|\n| M-1001 | 钢管 | 120 | 200 |\n| M-1003 | 座布 |  | 300 |\n\n合计 2 种。';
  assert.equal(untable(md), '有 2 种物料：\n\n- **M-1001**　名称：钢管，现有库存：120，安全库存：200\n- **M-1003**　名称：座布，安全库存：300\n\n合计 2 种。');
  assert(!/\|/.test(plain(md)));
  // Not a table: a line with pipes but no rule line under it stays as it is.
  assert.equal(untable('a | b\nc'), 'a | b\nc');
});

test('聊天里一句话登记（G6）：领了 20 根钢管 → 待确认，回复“确认”才登记；认不出的物料不登记；提问照常交给助手', async (t) => {
  const api = await httpStub(t, (call) => (call.url.startsWith('/cgi-bin/token') ? { access_token: 'wx-token', expires_in: 7200 } : { errcode: 0, errmsg: 'ok' }));
  const { h } = await company(t, { endpoints: { wechatApi: api.url } });
  await enable(h, 'wechat-mp', { appId: 'wx-app' }, { appSecret: 'wx-secret', token: 'wx-token-setting' });
  await h.call('owner', h.base + '/channels/config/wechat-mp', 'PUT', { assistant: h.aid, groupChat: false });
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/inventory/products', 'POST', { code: 'M-1001', name: '钢管 Φ25（架空）', unit: '根', opening: 100 });
  const timestamp = String(Math.floor(Date.now() / 1000)), nonce = 'n1', signature = signatureOf('wx-token-setting', timestamp, nonce);
  let n = 10;
  const say = async (content) => {
    const before = api.calls.length;
    const r = await fetch(h.url('/hooks/wechat-mp/' + h.tenant) + '?' + new URLSearchParams({ signature, timestamp, nonce }), { method: 'POST', headers: { 'Content-Type': 'text/xml' }, body: `<xml><ToUserName><![CDATA[gh_1]]></ToUserName><FromUserName><![CDATA[openid-9]]></FromUserName><CreateTime>${timestamp}</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${content}]]></Content><MsgId>${n++}</MsgId></xml>` });
    assert.equal(r.status, 200);
    return (await api.wait((c) => api.calls.indexOf(c) >= before && c.url.startsWith('/cgi-bin/message/custom/send'))).body.text.content;
  };
  const stock = async () => (await h.call('owner', h.base + '/inventory')).products[0].stock;
  const { code } = await h.call('member', h.base + '/channels/code', 'POST', {});
  assert.match(await say('绑定 ' + code), /已绑定/);
  assert.match(await say('领了 20 根钢管'), /要登记：出库 M-1001 钢管 Φ25（架空） 20 根。回复“确认”登记/);
  assert.equal(await stock(), 100, 'nothing before 确认');
  assert.match(await say('确认'), /已登记。现在库存 80。/);
  assert.equal(await stock(), 80);
  assert.match(await say('确认'), /住宿|600|没/, 'a second 确认 is not booked again');
  assert.equal(await stock(), 80);
  // Cancel, an item nobody has, and an ordinary question still answered by the assistant.
  assert.match(await say('退回 3 根钢管'), /退回入库 M-1001/);
  assert.match(await say('取消'), /作废/);
  assert.match(await say('领了 5 个轴承'), /没找到这个物料，没有登记/);
  assert.match(await say(question), /600/);
  assert.equal(await stock(), 80);
  const list = await h.call('owner', h.base + '/captures?state=done');
  assert.deepEqual(list.items.map((c) => [c.source, c.kind, c.fields.qty, c.result.stock]), [['chat', 'movement', 20, 80]]);
});
