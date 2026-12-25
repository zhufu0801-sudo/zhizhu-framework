// Japanese chat apps and business systems: the hook-only public address, LINE WORKS, Chatwork,
// Slack (Socket Mode), Microsoft Teams, freee, Money Forward and kintone, each against local
// stand-ins for the real services. Everything is fictional and runs on temporary databases.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fakeModel, harness, until } from './helpers/agent.mjs';
import { wsServer } from './helpers/ws-server.mjs';
import { signRs256, verifyRs256, normalizePem } from '../modules/channels/jwt.mjs';
import { signatureOf as worksSignature } from '../plugins/line-works/plugin.mjs';
import { signatureOf as chatworkSignature, clean } from '../plugins/chatwork/plugin.mjs';
import { mrkdwn, unmention as slackUnmention } from '../plugins/slack/plugin.mjs';
import { unmention as teamsUnmention } from '../plugins/teams/plugin.mjs';
import { chatText, serviceAccountOf } from '../plugins/google-chat/plugin.mjs';
import { plainRecord } from '../plugins/kintone/plugin.mjs';
import { tunnelConfig } from '../scripts/setup-company.mjs';

const question = '出張の宿泊基準はいくらですか？',
  HOOKS = 'https://hooks.example.test';

async function httpStub(t, reply = () => ({})) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body = raw;
    try { body = JSON.parse(raw); } catch { if (/application\/x-www-form-urlencoded/.test(req.headers['content-type'] || '')) body = Object.fromEntries(new URLSearchParams(raw)); }
    const call = { method: req.method, url: req.url, headers: req.headers, body };
    calls.push(call);
    const out = await reply(call);
    res.statusCode = out?.status || 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(out?.json ?? out ?? {}));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }));
  return { calls, url: 'http://127.0.0.1:' + server.address().port, wait: (match) => until(() => calls.find(match)) };
}
async function company(t, endpoints = {}, app = {}) {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false, app: { taskIntervalMs: 30, hookOrigin: HOOKS, ...app, channelEndpoints: { allowLocal: true, ...endpoints } } });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '出張規程', text: '国内出張の宿泊基準は1泊9000円です。', category: '人事', access: 'all' });
  await h.call('owner', h.as + '/tests', 'POST', { question, expected: '9000' });
  model.reset(() => ({ content: '宿泊基準は1泊9000円です。' }));
  await h.call('owner', h.as + '/evaluate', 'POST', { mode: 'model' });
  await h.call('owner', h.as + '/publish', 'POST', { note: 'チャットアプリのテスト' });
  return h;
}
const revisionOf = async (h, name) => (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === name).revision;
const enable = (h, name, config, secrets) => h.call('owner', h.base + '/plugins/' + name, 'PUT', { revision: 0, enabled: true, config, secrets });
const keyPair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
// A raw request with any Host header (fetch does not allow setting it).
function raw(url, host, path) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, path, method: 'GET', headers: { Host: host } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end();
  });
}

test('部品：JWT の署名と検証、改行の消えた秘密鍵、各アプリの文字整形、トンネル設定', () => {
  const { publicKey, privateKey } = keyPair();
  const oneLine = privateKey.replace(/\n/g, '');
  assert.equal(normalizePem(oneLine), privateKey);
  const token = signRs256({ iss: 'a', aud: 'b', exp: Math.floor(Date.now() / 1000) + 60 }, oneLine);
  const jwk = { ...crypto.createPublicKey(publicKey).export({ format: 'jwk' }), kid: 'k1' };
  const withKid = (() => { const [, body, ] = token.split('.'); const head = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'k1' })).toString('base64url'); const sig = crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), privateKey).toString('base64url'); return head + '.' + body + '.' + sig; })();
  assert.equal(verifyRs256(withKid, [jwk], { issuer: 'a', audience: 'b' }).iss, 'a');
  assert.throws(() => verifyRs256(withKid, [jwk], { issuer: 'a', audience: 'other' }), /接收方/);
  assert.throws(() => verifyRs256(withKid.slice(0, -4) + 'AAAA', [jwk], { issuer: 'a', audience: 'b' }), /签名/);
  assert.equal(clean('[To:1]山田 太郎さん\n有給は何日？'), '有給は何日？');
  assert.equal(clean('[To:1]田中さんの有給は？'), '田中さんの有給は？');
  assert.equal(mrkdwn('## 見出し\n**太字** [リンク](https://example.com)\n- 項目'), '*見出し*\n*太字* <https://example.com|リンク>\n• 項目');
  assert.equal(slackUnmention('<@U123> 在庫は？'), '在庫は？');
  assert.equal(teamsUnmention('<at>知筑</at> 在庫は？'), '在庫は？');
  assert.deepEqual(plainRecord({ 会社名: { type: 'SINGLE_LINE_TEXT', value: 'A社' }, 担当: { type: 'USER_SELECT', value: [{ code: 'u1', name: '佐藤' }] }, 添付: { type: 'FILE', value: [] } }), { 会社名: 'A社', 担当: ['佐藤'] });
  const yml = tunnelConfig('https://hooks.example.com', '4321');
  assert.match(yml, /hostname: hooks\.example\.com\r\n    path: \^\/hooks\/\r\n    service: http:\/\/127\.0\.0\.1:4321/);
  assert.match(yml, /httpHostHeader: hooks\.example\.com/);
  assert.match(yml, /- service: http_status:404/);
});

test('チャットアプリ専用アドレス：/hooks/ だけに届き、管理画面や API には届かない', async (t) => {
  const h = await harness(t, { grounded: false, app: { hookOrigin: HOOKS } });
  const origin = h.url('');
  assert.equal(await raw(origin, 'hooks.example.test', '/api/me'), 404);
  assert.equal(await raw(origin, 'hooks.example.test', '/'), 404);
  assert.equal(await raw(origin, 'hooks.example.test', '/hooks/line-works/' + h.tenant), 404);
  assert.equal(await raw(origin, 'evil.example.test', '/hooks/line-works/' + h.tenant), 403);
  assert.equal(await raw(origin, new URL(origin).host, '/'), 200);
});

test('LINE WORKS：サービスアカウントでトークン取得、署名検証、連携後に本人として回答、プッシュ', async (t) => {
  const { publicKey, privateKey } = keyPair();
  const auth = await httpStub(t, (call) => {
    const claims = verifyRs256(call.body.assertion, [{ ...crypto.createPublicKey(publicKey).export({ format: 'jwk' }), kid: undefined }].map((k) => ({ ...k, kid: JSON.parse(Buffer.from(call.body.assertion.split('.')[0], 'base64url')).kid })), { issuer: 'client-1' });
    assert.equal(claims.sub, 'sa@example');
    assert.equal(call.body.scope, 'bot.message');
    return { access_token: 'works-token', expires_in: 86400 };
  });
  const api = await httpStub(t, () => ({ status: 201, json: {} }));
  const h = await company(t, { lineworksAuth: auth.url, lineworksApi: api.url });
  await enable(h, 'line-works', { clientId: 'client-1', serviceAccount: 'sa@example', botId: '2001' }, { clientSecret: 'cs', privateKey: privateKey.replace(/\n/g, ''), botSecret: 'bot-secret' });
  assert.match((await h.call('owner', h.base + '/plugins/line-works/test', 'POST', {})).message, /hooks\.example\.test\/hooks\/line-works\//);
  assert.match((await h.call('owner', h.base + '/channels')).channels.find((c) => c.name === 'line-works').message, /Callback URL/);
  await h.call('owner', h.base + '/channels/config/line-works', 'PUT', { assistant: h.aid, groupChat: false });
  const hook = async (event, secret = 'bot-secret') => {
    const body = JSON.stringify(event);
    const r = await fetch(h.url('/hooks/line-works/' + h.tenant), { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-WORKS-Signature': worksSignature(secret, body), 'X-WORKS-BotId': '2001' } });
    return r.status;
  };
  const message = (text, channelId) => ({ type: 'message', source: { userId: 'user-1', domainId: 1, ...(channelId ? { channelId } : {}) }, issuedTime: new Date().toISOString() + Math.random(), content: { type: 'text', text } });
  assert.equal(await hook(message('hello'), 'wrong'), 403);
  const { code } = await h.call('member', h.base + '/channels/code', 'POST', {});
  assert.equal(await hook(message('連携 ' + code)), 200);
  const bound = await api.wait((c) => c.url === '/bots/2001/users/user-1/messages' && /連携|绑定|linked/i.test(c.body.content?.text || ''));
  assert.equal(bound.headers.authorization, 'Bearer works-token');
  assert.equal(await hook(message(question)), 200);
  await api.wait((c) => c.url === '/bots/2001/users/user-1/messages' && /9000/.test(c.body.content?.text || ''));
  // A group answer is visible to everyone: off unless the administrator turns it on.
  assert.equal(await hook(message(question, 'room-9')), 200);
  const refused = await api.wait((c) => c.url === '/bots/2001/channels/room-9/messages');
  assert.doesNotMatch(refused.body.content.text, /9000/);
  await h.call('member', h.base + '/channels/test/line-works', 'POST', { target: 'me' });
  await api.wait((c) => c.url === '/bots/2001/users/user-1/messages' && /测试|テスト|test/i.test(c.body.content?.text || ''));
});

test('Chatwork：署名検証、TO で呼ばれた質問に回答、グループでは本人に TO を付けて返信、ダイレクトチャットへプッシュ', async (t) => {
  const token = Buffer.from('webhook-secret-bytes').toString('base64');
  const api = await httpStub(t, (call) => {
    if (call.url === '/me') return { account_id: 999, name: '知筑ボット' };
    if (call.url === '/rooms/555') return { room_id: 555, type: 'direct' };
    if (call.url === '/rooms/777') return { room_id: 777, type: 'group' };
    if (call.url === '/contacts') return [{ account_id: 123, room_id: 555, name: '佐藤' }];
    return { message_id: '1' };
  });
  const h = await company(t, { chatworkApi: api.url });
  await enable(h, 'chatwork', {}, { apiToken: 'cw-token', webhookToken: token });
  assert.match((await h.call('owner', h.base + '/plugins/chatwork/test', 'POST', {})).message, /知筑ボット（999）/);
  await h.call('owner', h.base + '/channels/config/chatwork', 'PUT', { assistant: h.aid, groupChat: true });
  let n = 0;
  const hook = async (room, body, sign = token) => {
    const raw = JSON.stringify({ webhook_setting_id: '1', webhook_event_type: 'mention_to_me', webhook_event_time: 1, webhook_event: { from_account_id: 123, to_account_id: 999, room_id: room, message_id: String(++n), body, send_time: 1, update_time: 0 } });
    return (await fetch(h.url('/hooks/chatwork/' + h.tenant), { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'x-chatworkwebhooksignature': chatworkSignature(sign, raw) } })).status;
  };
  assert.equal(await hook(555, '[To:999]知筑ボットさん\nhello', Buffer.from('other').toString('base64')), 403);
  const { code } = await h.call('member', h.base + '/channels/code', 'POST', {});
  assert.equal(await hook(555, '[To:999]知筑ボットさん\n連携 ' + code), 200);
  await api.wait((c) => c.url === '/rooms/555/messages' && c.method === 'POST' && /連携|绑定/.test(c.body.body));
  assert.equal(await hook(555, '[To:999]知筑ボットさん\n' + question), 200);
  const answer = await api.wait((c) => c.url === '/rooms/555/messages' && /9000/.test(c.body.body || ''));
  assert.equal(answer.headers['x-chatworktoken'], 'cw-token');
  assert.equal(await hook(777, '[To:999]知筑ボットさん\n' + question), 200);
  const group = await api.wait((c) => c.url === '/rooms/777/messages' && /9000/.test(c.body.body || ''));
  assert.match(group.body.body, /^\[To:123\]/);
  await h.call('member', h.base + '/channels/test/chatwork', 'POST', { target: 'me' });
  await until(() => api.calls.filter((c) => c.url === '/rooms/555/messages').length >= 3);
});

test('Slack：Socket Mode で接続し、受信を即時に確認応答、DM に回答、同じイベントは一度だけ、DM へプッシュ', async (t) => {
  let socket;
  const ws = await wsServer(t, async (s) => { socket = s; s.send({ type: 'hello' }); });
  const api = await httpStub(t, (call) => {
    if (call.url === '/apps.connections.open') { assert.equal(call.headers.authorization, 'Bearer xapp-1'); return { ok: true, url: ws.url }; }
    if (call.url === '/auth.test') return { ok: true, team: 'Fixture', user: 'zhizhu' };
    if (call.url === '/conversations.open') return { ok: true, channel: { id: 'D-push' } };
    return { ok: true };
  });
  const h = await company(t, { slackApi: api.url });
  await enable(h, 'slack', {}, { appToken: 'xapp-1', botToken: 'xoxb-1' });
  await until(() => socket);
  assert.match((await h.call('owner', h.base + '/plugins/slack/test', 'POST', {})).message, /Fixture/);
  await h.call('owner', h.base + '/channels/config/slack', 'PUT', { assistant: h.aid, groupChat: false });
  const event = (id, text) => ({ envelope_id: 'env-' + id, type: 'events_api', accepts_response_payload: false, payload: { event_id: 'Ev' + id, event: { type: 'message', channel_type: 'im', user: 'U1', text, channel: 'D1', ts: '1.' + id } } });
  const { code } = await h.call('member', h.base + '/channels/code', 'POST', {});
  socket.send(event(1, 'bind ' + code));
  await socket.next((m) => m.envelope_id === 'env-1');
  await api.wait((c) => c.url === '/chat.postMessage' && c.body.channel === 'D1');
  socket.send(event(2, question));
  socket.send(event(2, question));
  await api.wait((c) => c.url === '/chat.postMessage' && /9000/.test(c.body.text));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(api.calls.filter((c) => c.url === '/chat.postMessage' && /9000/.test(c.body.text)).length, 1);
  assert.equal(api.calls.find((c) => c.url === '/chat.postMessage').headers.authorization, 'Bearer xoxb-1');
  await h.call('member', h.base + '/channels/test/slack', 'POST', { target: 'me' });
  await api.wait((c) => c.url === '/chat.postMessage' && c.body.channel === 'D-push');
});

test('Teams：Bot Framework の署名を検証、個人チャットに回答、会話の宛先を覚えてプッシュ', async (t) => {
  const { publicKey, privateKey } = keyPair();
  const jwk = { ...crypto.createPublicKey(publicKey).export({ format: 'jwk' }), kid: 'bf-key' };
  const keys = await httpStub(t, (call) => (call.url === '/openid' ? { issuer: 'https://api.botframework.com', jwks_uri: keys.url + '/keys' } : { keys: [jwk] }));
  const login = await httpStub(t, (call) => { assert.equal(call.body.scope, 'https://api.botframework.com/.default'); assert.equal(call.url, '/tenant-1/oauth2/v2.0/token'); return { access_token: 'bot-token', expires_in: 3600 }; });
  const service = await httpStub(t, () => ({ id: 'reply' }));
  const h = await company(t, { teamsOpenId: keys.url + '/openid', teamsLogin: login.url });
  await enable(h, 'teams', { appId: 'app-1', tenantId: 'tenant-1' }, { appPassword: 'pw' });
  assert.match((await h.call('owner', h.base + '/plugins/teams/test', 'POST', {})).message, /hooks\.example\.test\/hooks\/teams\//);
  await h.call('owner', h.base + '/channels/config/teams', 'PUT', { assistant: h.aid, groupChat: false });
  const sign = (claims) => {
    const head = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'bf-key' })).toString('base64url'),
      body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return head + '.' + body + '.' + crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), privateKey).toString('base64url');
  };
  let n = 0;
  const post = async (text, claims = {}) => {
    const activity = { type: 'message', id: 'a' + ++n, text, serviceUrl: service.url, from: { id: '29:user-1', name: '佐藤' }, conversation: { id: 'conv-1', conversationType: 'personal' }, recipient: { id: '28:app-1' } };
    const token = sign({ iss: 'https://api.botframework.com', aud: 'app-1', exp: Math.floor(Date.now() / 1000) + 600, serviceUrl: service.url, ...claims });
    return (await fetch(h.url('/hooks/teams/' + h.tenant), { method: 'POST', body: JSON.stringify(activity), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } })).status;
  };
  assert.equal(await post('hello', { aud: 'someone-else' }), 401);
  assert.equal(await post('hello', { serviceUrl: 'https://evil.example' }), 401);
  const { code } = await h.call('member', h.base + '/channels/code', 'POST', {});
  assert.equal(await post('連携 ' + code), 200);
  await service.wait((c) => c.url === '/v3/conversations/conv-1/activities');
  assert.equal(await post(question), 200);
  const answer = await service.wait((c) => /9000/.test(c.body.text || ''));
  assert.equal(answer.headers.authorization, 'Bearer bot-token');
  assert.equal(answer.body.textFormat, 'markdown');
  await h.call('member', h.base + '/channels/test/teams', 'POST', { target: 'me' });
  await until(() => service.calls.length >= 3);
});

test('Google Chat：Google の署名を検証、DM に回答、スペースではスレッドに返信、DM へプッシュ、Webhook へ投稿', async (t) => {
  const google = keyPair(), account = keyPair();
  const jwk = { ...crypto.createPublicKey(google.publicKey).export({ format: 'jwk' }), kid: 'g-key', alg: 'RS256', use: 'sig' };
  const keys = await httpStub(t, () => ({ keys: [jwk] }));
  const tokenStub = await httpStub(t, (call) => {
    assert.equal(call.body.grant_type, 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    const claims = verifyRs256(call.body.assertion, [crypto.createPublicKey(account.publicKey).export({ format: 'jwk' })], {});
    assert.equal(claims.scope, 'https://www.googleapis.com/auth/chat.bot');
    assert.equal(claims.iss, 'bot@demo-project.iam.gserviceaccount.com');
    return { access_token: 'chat-token', expires_in: 3600 };
  });
  const api = await httpStub(t, () => ({ name: 'spaces/x/messages/y' }));
  const hook = await httpStub(t, () => ({}));
  const h = await company(t, { googleChatKeys: keys.url, googleChatToken: tokenStub.url + '/token', googleChatApi: api.url });
  const serviceAccount = JSON.stringify({ type: 'service_account', client_email: 'bot@demo-project.iam.gserviceaccount.com', private_key: account.privateKey, token_uri: 'https://oauth2.googleapis.com/token' });
  await enable(h, 'google-chat', { projectNumber: '123456789012' }, { serviceAccount: '{broken' });
  await assert.rejects(h.call('owner', h.base + '/plugins/google-chat/test', 'POST', {}), /JSON/);
  await h.call('owner', h.base + '/plugins/google-chat', 'PUT', { revision: await revisionOf(h, 'google-chat'), enabled: true, config: { projectNumber: '123456789012' }, secrets: { serviceAccount, groupWebhook: hook.url + '/v1/spaces/AAA/messages?key=k&token=t' } });
  assert.match((await h.call('owner', h.base + '/plugins/google-chat/test', 'POST', {})).message, /hooks\.example\.test\/hooks\/google-chat\//);
  await h.call('owner', h.base + '/channels/config/google-chat', 'PUT', { assistant: h.aid, groupChat: true });
  const sign = (claims) => {
    const head = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'g-key' })).toString('base64url'),
      body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return head + '.' + body + '.' + crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), google.privateKey).toString('base64url');
  };
  let n = 0;
  const post = async (text, { claims = {}, space = { name: 'spaces/DM1', spaceType: 'DIRECT_MESSAGE', type: 'DM' }, thread } = {}) => {
    const event = { type: 'MESSAGE', eventTime: new Date().toISOString(), user: { name: 'users/111', displayName: '佐藤', type: 'HUMAN' }, space, message: { name: space.name + '/messages/m' + ++n, text, argumentText: text, ...(thread ? { thread: { name: thread } } : {}) } };
    const token = sign({ iss: 'chat@system.gserviceaccount.com', aud: '123456789012', exp: Math.floor(Date.now() / 1000) + 600, ...claims });
    return fetch(h.url('/hooks/google-chat/' + h.tenant), { method: 'POST', body: JSON.stringify(event), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } });
  };
  assert.equal((await post('hello', { claims: { aud: '999' } })).status, 401);
  assert.equal((await post('hello', { claims: { iss: 'someone@example.com' } })).status, 401);
  const { code } = await h.call('member', h.base + '/channels/code', 'POST', {});
  const linked = await post('連携 ' + code);
  assert.equal(linked.status, 200);
  assert.deepEqual(await linked.json(), {});
  await api.wait((c) => c.url === '/v1/spaces/DM1/messages');
  await post(question);
  const answer = await api.wait((c) => c.url === '/v1/spaces/DM1/messages' && /9000/.test(c.body.text || ''));
  assert.equal(answer.headers.authorization, 'Bearer chat-token');
  assert.equal(tokenStub.calls.length, 1, 'トークンは使い回す');
  await post('@知筑 ' + question, { space: { name: 'spaces/ROOM1', spaceType: 'SPACE', type: 'ROOM' }, thread: 'spaces/ROOM1/threads/T1' });
  const inThread = await api.wait((c) => c.url.startsWith('/v1/spaces/ROOM1/messages') && /9000/.test(c.body.text || ''));
  assert.match(inThread.url, /messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD/);
  assert.equal(inThread.body.thread.name, 'spaces/ROOM1/threads/T1');
  const before = api.calls.length;
  await h.call('member', h.base + '/channels/test/google-chat', 'POST', { target: 'me' });
  await until(() => api.calls.length > before && api.calls.at(-1).url === '/v1/spaces/DM1/messages');
  await h.call('owner', h.base + '/channels/test/google-chat', 'POST', { target: 'group' });
  const group = await hook.wait((c) => c.url === '/v1/spaces/AAA/messages?key=k&token=t');
  assert.equal(typeof group.body.text, 'string');
});

test('Google Chat の部品：書式の変換と服务账号の読み取り', () => {
  assert.equal(chatText('## 見出し\n**太字** と [資料](https://example.com/a)\n- 項目'), '*見出し*\n*太字* と <https://example.com/a|資料>\n• 項目');
  assert.equal(serviceAccountOf('{"type":"service_account"}'), null);
  assert.equal(serviceAccountOf('not json'), null);
  assert.equal(serviceAccountOf(JSON.stringify({ type: 'service_account', client_email: 'a@b.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nX\n-----END PRIVATE KEY-----\n' })).email, 'a@b.iam.gserviceaccount.com');
});

test('Teams の模擬器モード（デモのみ）：Bot Framework Emulator はトークンなしで話せるが、外部アドレスや他チャネルは拒否', async (t) => {
  const service = await httpStub(t, () => ({ id: 'reply' }));
  const h = await company(t, {}, { teamsEmulatorPort: 4330 });
  await h.call('owner', h.base + '/plugins/teams', 'PUT', { revision: 0, enabled: true });
  assert.match((await h.call('owner', h.base + '/plugins/teams/test', 'POST', {})).message, /模拟器模式[\s\S]*127\.0\.0\.1:4330\/hooks\/teams\//);
  await h.call('owner', h.base + '/channels/config/teams', 'PUT', { assistant: h.aid, groupChat: false });
  let n = 0;
  const activity = (text, extra = {}) => JSON.stringify({ type: 'message', id: 'e' + ++n, channelId: 'emulator', text, serviceUrl: service.url.replace('127.0.0.1', 'localhost'), from: { id: 'emu-user' }, conversation: { id: 'emu-conv' }, ...extra });
  const post = (body, headers = {}) => fetch(h.url('/hooks/teams/' + h.tenant), { method: 'POST', body, headers: { 'Content-Type': 'application/json', ...headers } }).then((r) => r.status);
  // Through the public hook address: refused even though it claims to be the emulator.
  const viaHook = await new Promise((resolve, reject) => {
    const u = new URL(h.url(''));
    const req = http.request({ host: u.hostname, port: u.port, path: '/hooks/teams/' + h.tenant, method: 'POST', headers: { Host: 'hooks.example.test', 'Content-Type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end(activity('hello'));
  });
  assert.equal(viaHook, 401);
  assert.equal(await post(activity('hello', { channelId: 'msteams' })), 401);
  assert.equal(await post(activity('hello', { serviceUrl: 'https://smba.trafficmanager.net/jp/' })), 401);
  const { code } = await h.call('member', h.base + '/channels/code', 'POST', {});
  assert.equal(await post(activity('連携 ' + code)), 200);
  await service.wait((c) => c.url === '/v3/conversations/emu-conv/activities');
  assert.equal(await post(activity(question)), 200);
  const answer = await service.wait((c) => /9000/.test(c.body.text || ''));
  assert.equal(answer.headers.authorization, undefined);
});

test('freee：認可コードの交換、リフレッシュトークンの更新、取引と試算表の読み取り', async (t) => {
  let refreshes = 0;
  const accounts = await httpStub(t, (call) => {
    if (call.body.grant_type === 'authorization_code') { assert.equal(call.body.code, 'code-1'); assert.equal(call.body.redirect_uri, 'urn:ietf:wg:oauth:2.0:oob'); return { access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 1, company_id: 42 }; }
    assert.equal(call.body.refresh_token, 'ref-' + (refreshes + 1));
    refreshes++;
    return { access_token: 'acc-' + (refreshes + 1), refresh_token: 'ref-' + (refreshes + 1), expires_in: 21600 };
  });
  const api = await httpStub(t, (call) => {
    const u = new URL(call.url, 'http://x');
    assert.equal(u.searchParams.get('company_id'), u.pathname.startsWith('/api/1/companies/') ? null : '42');
    if (u.pathname === '/api/1/companies/42') return { company: { id: 42, display_name: '架空商事' } };
    if (u.pathname === '/api/1/partners') return { partners: [{ id: 7, name: '東京部品', code: 'T1' }, { id: 8, name: '大阪物産' }] };
    if (u.pathname === '/api/1/account_items') return { account_items: [{ id: 101, name: '売上高' }] };
    if (u.pathname === '/api/1/deals') return { deals: [{ id: 1, issue_date: '2026-11-02', due_date: '2026-12-31', amount: 330000, due_amount: 330000, type: 'income', status: 'unsettled', partner_id: 7, details: [{ account_item_id: 101, amount: 330000, description: '部品販売' }] }], meta: { total_count: 1 } };
    if (u.pathname === '/api/1/reports/trial_pl') return { trial_pl: { fiscal_year: 2026, start_month: 4, end_month: 11, balances: [{ account_item_name: '売上高', account_category_name: '売上高', hierarchy_level: 3, closing_balance: 5000000 }, { account_item_name: '雑収入', closing_balance: 0 }] } };
    return { status: 404, json: {} };
  });
  const h = await harness(t, { grounded: false, app: { channelEndpoints: { allowLocal: true, freeeAccounts: accounts.url, freeeApi: api.url } } });
  await enable(h, 'freee', { clientId: 'cid' }, { clientSecret: 'cs' });
  const first = await h.call('owner', h.base + '/plugins/freee/test', 'POST', {});
  assert.match(first.message, /public_api\/authorize\?client_id=cid&redirect_uri=urn%3Aietf%3Awg%3Aoauth%3A2\.0%3Aoob&response_type=code&prompt=select_company/);
  await h.call('owner', h.base + '/plugins/freee/tools/freee_partners', 'POST', { arguments: { keyword: '東京' } }, 409);
  await h.call('owner', h.base + '/plugins/freee', 'PUT', { revision: await revisionOf(h, 'freee'), enabled: true, config: { clientId: 'cid' }, secrets: { authCode: 'code-1' } });
  // The first access token expires at once: the next call refreshes it, once, and keeps the new refresh token.
  assert.match((await h.call('owner', h.base + '/plugins/freee/test', 'POST', {})).message, /架空商事/);
  const deals = (await h.call('owner', h.base + '/plugins/freee/tools/freee_deals', 'POST', { arguments: { type: 'income', status: 'unsettled', partner: '東京' } })).result;
  assert.deepEqual(deals.deals[0], { issueDate: '2026-11-02', dueDate: '2026-12-31', type: 'income', status: 'unsettled', amount: 330000, unpaid: 330000, partner: '東京部品', ref: '', lines: [{ account: '売上高', amount: 330000, description: '部品販売' }] });
  const pl = (await h.call('owner', h.base + '/plugins/freee/tools/freee_trial_balance', 'POST', { arguments: { kind: 'pl', fiscalYear: 2026 } })).result;
  assert.deepEqual(pl.rows.map((r) => [r.account, r.closing]), [['売上高', 5000000]]);
  assert.equal(refreshes, 1);
  assert(api.calls.every((c) => /^Bearer acc-/.test(c.headers.authorization)));
  // Contract: every request uses only parameters that freee's published schema documents, with
  // allowed values, and every field the plugin reads exists in the documented responses.
  const schema = JSON.parse(fs.readFileSync(new URL('./fixtures/freee-api-excerpt.json', import.meta.url), 'utf8')).paths;
  for (const call of api.calls) {
    const u = new URL(call.url, 'http://x'),
      spec = schema[u.pathname] || schema[u.pathname.replace(/\/\d+$/, '/{id}')];
    assert(spec, 'undocumented path ' + u.pathname);
    for (const [name, value] of u.searchParams) {
      const p = spec.params[name];
      assert(p && p.in === 'query', u.pathname + ': undocumented parameter ' + name);
      if (p.enum) assert(p.enum.includes(value), name + '=' + value);
      if (p.maximum) assert(Number(value) <= p.maximum, name + '=' + value);
    }
    for (const [name, p] of Object.entries(spec.params)) if (p.required && p.in === 'query') assert(u.searchParams.has(name), u.pathname + ': missing ' + name);
  }
  const fields = (path, key) => schema[path].fields[key];
  for (const f of ['issue_date', 'due_date', 'type', 'status', 'amount', 'due_amount', 'partner_id', 'ref_number', 'details']) assert(fields('/api/1/deals', 'deals').includes(f), f);
  for (const f of ['account_item_id', 'amount', 'description']) assert(fields('/api/1/deals', 'deals.details').includes(f), f);
  assert(fields('/api/1/deals', 'meta').includes('total_count'));
  for (const f of ['account_item_name', 'account_category_name', 'hierarchy_level', 'opening_balance', 'debit_amount', 'credit_amount', 'closing_balance', 'total_line']) assert(fields('/api/1/reports/trial_pl', 'trial_pl.balances').includes(f), f);
  for (const f of ['id', 'name', 'code', 'shortcut1']) assert(fields('/api/1/partners', 'partners').includes(f), f);
  for (const f of ['id', 'name']) assert(fields('/api/1/account_items', 'account_items').includes(f), f);
  for (const f of ['display_name', 'name']) assert(fields('/api/1/companies/{id}', 'company').includes(f), f);
  await h.call('member', h.base + '/plugins/freee/tools/freee_partners', 'POST', { arguments: { keyword: '東京' } }, 403);
  await h.call('owner', h.base + '/plugins/freee/tools/freee_deals', 'POST', { arguments: { from: '2026/11/01' } }, 400);
});

test('マネーフォワード：API キーを交換し、事業者を確認、仕訳と試算表を読み取る', async (t) => {
  const auth = await httpStub(t, (call) => { assert.equal(call.headers.authorization, 'Bearer mf-key'); return { access_token: 'mf-jwt', expires_in: 3600 }; });
  const api = await httpStub(t, (call) => {
    const u = new URL(call.url, 'http://x');
    assert.equal(call.headers.authorization, 'Bearer mf-jwt');
    if (u.pathname === '/api/v3/accessible_offices') return { accessible_offices: [{ code: '1234-5678', name: '架空商事', type: 'corporate' }] };
    assert.equal(u.searchParams.get('office_code'), '1234-5678');
    if (u.pathname === '/api/v3/journals') return { journals: [{ id: 'j%2B1', transaction_date: '2026-11-05', number: 12, branches: [{ remark: '部品代', debitor: { account_name: '売掛金', value: 330000 }, creditor: { account_name: '売上高', value: 330000 } }, { remark: '交通費', debitor: { account_name: '旅費交通費', value: 1200 }, creditor: { account_name: '現金', value: 1200 } }] }], metadata: { total_pages: 1 } };
    if (u.pathname === '/api/v3/reports/trial_balance_pl') return { fiscal_year: 2026, rows: [{ name: '売上高', closing_balance: 5000000 }, { name: '仕入高', closing_balance: 2000000 }] };
    return { status: 404, json: {} };
  });
  const h = await harness(t, { grounded: false, app: { channelEndpoints: { allowLocal: true, moneyforwardAuth: auth.url, moneyforwardApi: api.url } } });
  await enable(h, 'moneyforward', {}, { apiKey: 'mf-key' });
  assert.match((await h.call('owner', h.base + '/plugins/moneyforward/test', 'POST', {})).message, /架空商事（1234-5678）/);
  await h.call('owner', h.base + '/plugins/moneyforward', 'PUT', { revision: await revisionOf(h, 'moneyforward'), enabled: true, config: { officeCode: '9999-0000' } });
  await h.call('owner', h.base + '/plugins/moneyforward/test', 'POST', {}, 400);
  await h.call('owner', h.base + '/plugins/moneyforward', 'PUT', { revision: await revisionOf(h, 'moneyforward'), enabled: true, config: { officeCode: '1234-5678' } });
  assert.match((await h.call('owner', h.base + '/plugins/moneyforward/test', 'POST', {})).message, /已连接/);
  const journals = (await h.call('owner', h.base + '/plugins/moneyforward/tools/mf_journals', 'POST', { arguments: { from: '2026-11-01', to: '2026-11-30', account: '売上' } })).result;
  assert.deepEqual(journals.rows, [{ date: '2026-11-05', number: 12, remark: '部品代', debit: { account: '売掛金', sub: '', amount: 330000, tax: '' }, credit: { account: '売上高', sub: '', amount: 330000, tax: '' } }]);
  const pl = (await h.call('owner', h.base + '/plugins/moneyforward/tools/mf_trial_balance', 'POST', { arguments: { kind: 'pl' } })).result;
  assert.deepEqual(pl.rows.map((r) => r.name), ['売上高', '仕入高']);
  await h.call('owner', h.base + '/plugins/moneyforward/tools/mf_journals', 'POST', { arguments: { from: '2026-01-01', to: '2026-11-30' } }, 400);
});

test('kintone：許可したアプリだけ、API トークンでレコードを読み取る', async (t) => {
  const api = await httpStub(t, (call) => {
    const u = new URL(call.url, 'http://x');
    assert.equal(call.headers['x-cybozu-api-token'], 'tok-a,tok-b');
    if (u.pathname === '/k/v1/app.json') return { appId: u.searchParams.get('id'), name: u.searchParams.get('id') === '12' ? '案件管理' : '顧客' };
    if (u.pathname === '/k/v1/app/form/fields.json') return { properties: { 会社名: { type: 'SINGLE_LINE_TEXT', code: '会社名', label: '会社名' }, 金額: { type: 'NUMBER', code: '金額', label: '金額' } } };
    if (u.pathname === '/k/v1/records.json') { assert.equal(u.searchParams.get('query'), '金額 > 100000 limit 5'); return { totalCount: '1', records: [{ 会社名: { type: 'SINGLE_LINE_TEXT', value: 'A社' }, 金額: { type: 'NUMBER', value: '250000' } }] }; }
    return { status: 404, json: {} };
  });
  const h = await harness(t, { grounded: false, app: { channelEndpoints: { allowLocal: true } } });
  await enable(h, 'kintone', { baseUrl: api.url, apps: '12, 15' }, { apiTokens: 'tok-a, tok-b' });
  assert.match((await h.call('owner', h.base + '/plugins/kintone/test', 'POST', {})).message, /案件管理（12）、顧客（15）/);
  const apps = (await h.call('owner', h.base + '/plugins/kintone/tools/kintone_apps', 'POST', { arguments: {} })).result;
  assert.deepEqual(apps.apps[0].fields.map((f) => f.code), ['会社名', '金額']);
  const records = (await h.call('owner', h.base + '/plugins/kintone/tools/kintone_records', 'POST', { arguments: { app: 12, query: '金額 > 100000', limit: 5 } })).result;
  assert.deepEqual(records, { total: 1, count: 1, records: [{ 会社名: 'A社', 金額: '250000' }] });
  await h.call('owner', h.base + '/plugins/kintone/tools/kintone_records', 'POST', { arguments: { app: 99 } }, 403);
  await h.call('owner', h.base + '/plugins/kintone/tools/kintone_records', 'POST', { arguments: { app: 12, query: 'limit 500' } }, 400);
});
