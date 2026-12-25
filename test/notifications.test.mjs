// Notifications: the bell, email through the company's own mail server, web push and webhooks. Everything
// runs on this machine: a fake mail server, a fake push service and a fake webhook receiver, all on 127.0.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { createNotifications, encryptPush, makeVapidKeys, vapidHeader } from '../modules/notifications/service.mjs';
import { queries } from '../modules/storage/sqlite.mjs';
import { title, writePlugin, harness, until } from './helpers/agent.mjs';

// A mail server that takes every message without TLS or login and keeps it.
async function fakeSmtp(t) {
  const mails = [];
  const server = net.createServer((socket) => {
    let data = false, buffer = '', current = { to: [] };
    socket.write('220 fake ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (true) {
        if (data) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          current.raw = buffer.slice(0, end);
          mails.push(current);
          current = { to: [] };
          buffer = buffer.slice(end + 5);
          data = false;
          socket.write('250 queued\r\n');
          continue;
        }
        const at = buffer.indexOf('\r\n');
        if (at < 0) return;
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO' || verb === 'HELO') socket.write('250-fake\r\n250 8BITMIME\r\n');
        else if (verb === 'MAIL') { current.from = line; socket.write('250 ok\r\n'); }
        else if (verb === 'RCPT') { current.to.push(line); socket.write('250 ok\r\n'); }
        else if (verb === 'DATA') { data = true; socket.write('354 go\r\n'); }
        else if (verb === 'QUIT') { socket.end('221 bye\r\n'); return; }
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return { port: server.address().port, mails };
}
// Something that takes POSTs (a push service or a webhook) and keeps them; `status` decides the answer per path.
async function receiver(t, status = () => 201) {
  const got = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    got.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
    res.writeHead(status(req.url));
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return { url: 'http://127.0.0.1:' + server.address().port, got };
}
// A browser's side of a push subscription, and how it reads a message (RFC 8291).
function browserKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  const pub = ecdh.generateKeys(), auth = crypto.randomBytes(16);
  return { ecdh, keys: { p256dh: pub.toString('base64url'), auth: auth.toString('base64url') }, auth, pub };
}
function decryptPush(body, browser) {
  const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), cipher = body.subarray(21 + idlen);
  const secret = browser.ecdh.computeSecret(asPublic);
  const ikm = hmac(hmac(browser.auth, secret), Buffer.concat([Buffer.from('WebPush: info\0'), browser.pub, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  assert.equal(plain.at(-1), 2);
  return JSON.parse(plain.subarray(0, -1).toString('utf8'));
}

test('推送加密和 VAPID 签名：浏览器能解开，推送服务能验签', () => {
  const browser = browserKeys();
  const message = { title: '测试', body: '内容', link: '/tasks' };
  assert.deepEqual(decryptPush(encryptPush(JSON.stringify(message), browser.keys.p256dh, browser.keys.auth), browser), message);
  const vapid = makeVapidKeys();
  const header = vapidHeader('https://push.example/abc', vapid, 'mailto:a@b.test');
  const [, jwt, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, vapid.publicKey);
  const [h, c, s] = jwt.split('.');
  const pub = Buffer.from(k, 'base64url');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
  assert(crypto.verify('sha256', Buffer.from(h + '.' + c), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://push.example');
});

test('通知：插件事件进铃铛，按各人的选择发邮件和推送，企业 Webhook；设置只有负责人能改，密码加密保存', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePlugin(dir, 'fixture-alarm', { manifest: 1, name: 'fixture-alarm', version: '1.0.0', engine: '>=0.26.0 <1.0.0', type: 'feature', title: { 'zh-CN': '库存报警', ja: '在庫アラーム' }, resources: ['alarm'],
    events: [{ name: 'stock_low', urgent: true, title: { 'zh-CN': '库存低于安全线', ja: '在庫が安全在庫を下回りました' } }] },
  "export function install(ctx){return {routes:{alarm:(request)=>request.method==='POST'?{started:ctx.events.emit(request.tenant,'stock_low')}:undefined}}}");
  const h = await harness(t, { pluginDirs: [dir], app: { notifyLoopback: true } });
  await h.stop();
  pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', 'fixture-alarm');
  await h.restart([dir]);
  await h.call('owner', h.base + '/plugins/fixture-alarm', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/notifications';
  const smtp = await fakeSmtp(t), push = await receiver(t, (p) => (p === '/gone' ? 410 : 201)), hook = await receiver(t, () => 200);

  assert.deepEqual(await h.call('owner', at), { items: [], unread: 0 });
  const defaults = await h.call('member', at + '/settings');
  assert.deepEqual([defaults.settings.email, defaults.email.ready, defaults.owner, defaults.push.publicKey.length > 80], [['approval', 'alert'], false, false, true]);

  // Company settings: the owner's alone; only TLS ports outside this machine; https webhooks.
  await h.call('member', at + '/company', 'GET', undefined, 403);
  const empty = await h.call('owner', at + '/company');
  await h.call('owner', at + '/company', 'PUT', { revision: empty.revision, mail: { enabled: true, host: 'smtp.example.test', port: 25, from: 'a@example.test' } }, 400);
  await h.call('owner', at + '/company', 'PUT', { revision: empty.revision, webhooks: [{ name: 'x', url: 'http://hooks.example.test/a', kinds: ['plugin'] }] }, 400);
  await h.call('owner', at + '/company', 'PUT', { revision: empty.revision, mail: { enabled: true, host: 'smtp.example.test', port: 587, user: 'notice', password: 'pw-for-test-only', from: 'notice@example.test' } });
  const stored = h.db().prepare('SELECT mail FROM notify_company WHERE tenant=?').get(h.tenant).mail;
  assert.equal(stored.includes('pw-for-test-only'), false);
  let view = await h.call('owner', at + '/company');
  assert.deepEqual([view.mail.passwordSet, JSON.stringify(view).includes('pw-for-test-only'), view.mail.ready], [true, false, true]);
  // An empty password keeps the old one; the local fake server takes mail without TLS or login.
  await h.call('owner', at + '/company', 'PUT', { revision: view.revision - 1, mail: { enabled: false } }, 409);
  view = await h.call('owner', at + '/company', 'PUT', { revision: view.revision, mail: { enabled: true, host: '127.0.0.1', port: smtp.port, security: 'none', user: '', from: '知筑 <notice@example.test>', clearPassword: true }, webhooks: [{ name: '生产群', url: hook.url + '/hook', format: 'text', kinds: ['plugin'], lang: 'ja' }] });
  assert.deepEqual([view.mail.passwordSet, view.webhooks[0].url.endsWith('/…'), view.webhooks[0].kinds], [false, true, ['plugin']]);
  await h.call('owner', at + '/company/test-mail', 'POST', {});
  await until(() => smtp.mails.length === 1);
  assert.match(smtp.mails[0].to[0], /owner@agent\.test/);

  // The owner wants plugin notices by email and push, in Japanese, on two devices; one of them has gone away.
  await h.call('owner', at + '/settings', 'PUT', { email: ['plugin'], push: ['plugin'], lang: 'ja' });
  const phone = browserKeys(), old = browserKeys();
  await h.call('owner', at + '/push/subscribe', 'POST', { endpoint: 'https://evil.example.test/x', keys: phone.keys }, 400);
  await h.call('owner', at + '/push/subscribe', 'POST', { endpoint: push.url + '/phone', keys: phone.keys, label: 'iPhone · Safari' });
  await h.call('owner', at + '/push/subscribe', 'POST', { endpoint: push.url + '/gone', keys: old.keys, label: 'old' });
  assert.equal((await h.call('owner', at + '/settings')).push.devices.length, 2);

  // The plugin signals: owners and editors hear of it; an ordinary member does not.
  assert.deepEqual(await h.call('member', h.base + '/alarm', 'POST', {}), { started: 0 });
  const bell = await h.call('owner', at);
  assert.deepEqual([bell.unread, bell.items[0].kind, bell.items[0].title.ja, bell.items[0].link], [1, 'plugin', '在庫が安全在庫を下回りました', '/plugins']);
  assert.equal((await h.call('member', at)).unread, 0);
  await until(() => smtp.mails.length === 2 && push.got.length === 2 && hook.got.length === 1);
  assert.match(smtp.mails[1].raw, /Subject: =\?UTF-8\?/);
  const delivered = push.got.find((g) => g.path === '/phone');
  assert.equal(delivered.headers['content-encoding'], 'aes128gcm');
  assert.match(delivered.headers.authorization, /^vapid t=.+, k=/);
  assert.deepEqual(decryptPush(delivered.body, phone), { title: '在庫が安全在庫を下回りました', body: '在庫アラーム', link: '/plugins', tag: 'plugin' });
  // Under the title is the plugin's own name in the reader's language, not its internal name.
  assert.deepEqual(bell.items[0].body, { 'zh-CN': '库存报警', ja: '在庫アラーム' });
  assert.deepEqual(JSON.parse(hook.got[0].body.toString()), { text: '在庫が安全在庫を下回りました\n在庫アラーム' });
  // The push service said the old subscription is gone: it is removed.
  await until(async () => (await h.call('owner', at + '/settings')).push.devices.length === 1);

  // Reading: one or all. The delivery log shows what went out.
  assert.deepEqual(await h.call('owner', at + '/read', 'POST', { ids: [bell.items[0].id] }), { unread: 0 });
  assert.equal((await h.call('owner', at + '/count')).unread, 0);
  const log = (await h.call('owner', at + '/company')).deliveries;
  assert(['email', 'push', 'webhook'].every((c) => log.some((d) => d.channel === c && d.state === 'ok')));
  assert(log.some((d) => d.channel === 'push' && d.state === 'gone'));
  await h.call('owner', at + '/company/test-webhook', 'POST', { id: view.webhooks[0].id });
  await h.call('owner', at + '/push/test', 'POST', {});
  await until(() => hook.got.length === 2 && push.got.length === 3);
  assert.equal(decryptPush(push.got.at(-1).body, phone).title, '知筑のテスト通知');
  // The pages: the bell script, the settings page and the service worker are served.
  for (const route of ['/notifications', '/notifications.js', '/sw.js', '/ui/bell.js', '/ui/reveal.js', '/ui/fit-tables.js']) assert.equal((await fetch(h.url(route))).status, 200, route);
});

test('晨报：不紧急的插件提醒先进铃铛，邮件和群消息等早上汇总一次；同一件事未读时不重复', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-digest-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePlugin(dir, 'fixture-due', { manifest: 1, name: 'fixture-due', version: '1.0.0', engine: '>=0.26.0 <1.0.0', type: 'feature', title: title('到期提醒'), resources: ['due'],
    events: [{ name: 'due_soon', title: { 'zh-CN': '有订单快到交期' } }, { name: 'due_other', title: { 'zh-CN': '有设备快到保养日' } }] },
  "export function install(ctx){return {routes:{due:(request)=>request.method==='POST'?{started:ctx.events.emit(request.tenant,request.body.event)}:undefined}}}");
  const h = await harness(t, { pluginDirs: [dir], app: { notifyLoopback: true } });
  await h.stop();
  pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', 'fixture-due');
  await h.restart([dir]);
  await h.call('owner', h.base + '/plugins/fixture-due', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/notifications', hook = await receiver(t, () => 200);
  let view = await h.call('owner', at + '/company');
  assert.deepEqual([view.digest.enabled, view.digest.time, view.digest.held], [true, '08:30', 0]);
  view = await h.call('owner', at + '/company', 'PUT', { revision: view.revision, webhooks: [{ name: '车间群', url: hook.url + '/hook', format: 'text', kinds: ['plugin'] }] });
  await h.call('owner', at + '/company/digest', 'PUT', { enabled: true, time: '25:00' }, 400);
  await h.call('member', at + '/company/digest', 'PUT', { enabled: true, time: '08:30' }, 403);

  // Two matters: both in the bell at once, nothing to the group yet.
  await h.call('owner', h.base + '/due', 'POST', { event: 'due_soon' });
  await h.call('owner', h.base + '/due', 'POST', { event: 'due_other' });
  assert.equal((await h.call('owner', at)).unread, 2);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(hook.got.length, 0);
  assert.equal((await h.call('owner', at + '/company')).digest.held, 2);

  // The digest time comes (here: right after a start, with the time set to midnight): one message with both.
  await h.call('owner', at + '/company/digest', 'PUT', { enabled: true, time: '00:00' });
  await h.restart([dir]);
  await until(() => hook.got.length === 1, 8000);
  const text = JSON.parse(hook.got[0].body.toString()).text;
  assert.match(text, /晨报：2 条提醒/);
  assert.match(text, /有订单快到交期/);
  assert.match(text, /有设备快到保养日/);
  // Sent once a day: another start sends nothing more.
  await h.restart([dir]);
  await new Promise((r) => setTimeout(r, 2600));
  assert.equal(hook.got.length, 1);
  // The same matter again while still unread (a new start lets the event through again): no second entry.
  const count = (await h.call('owner', at)).items.length;
  await h.call('owner', h.base + '/due', 'POST', { event: 'due_soon' });
  assert.equal((await h.call('owner', at)).items.length, count);
  assert.equal((await h.call('owner', at + '/company')).digest.held, 0);
  // Switched off: once read, the next notice goes out at once.
  await h.call('owner', at + '/company/digest', 'PUT', { enabled: false, time: '08:30' });
  await h.call('owner', at + '/read', 'POST', { all: true });
  await h.call('owner', h.base + '/due', 'POST', { event: 'due_other' });
  await until(() => hook.got.length === 2, 5000);
  assert.match(JSON.parse(hook.got[1].body.toString()).text, /有设备快到保养日/);
});

test('通知正文可以是三种语言：铃铛和通知页按阅读者的语言显示；自己写句子的提醒都带中日英', () => {
  // The page side: both the bell and the notices page pick the reader's language from a body map.
  for (const [file, call] of [['public/ui/bell.js', 'esc(pick(n.body))'], ['public/notifications.js', 'esc(text(n.body).slice(0,300))']])
    assert(fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8').includes(call), file);
  // The senders that write their own sentences pass all three languages.
  const src = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  for (const [file, ja] of [['modules/evaluation/operations.mjs', '有効期限は'], ['modules/followups/service.mjs', 'フォロー完了：'], ['modules/knowledge/bilingual.mjs', '訳文の更新が必要です'],
    ['modules/wiki/weekly.mjs', 'Wiki の週次チェック'], ['modules/knowledge/upkeep.mjs', '置き換え済み'], ['modules/conversations/feedback.mjs', '利用状況とフィードバック'],
    ['modules/start/effect.mjs', '従業員の質問'], ['modules/approvals/service.mjs', 'AI に任せる範囲'], ['modules/knowledge/folders.mjs', 'アーカイブ済み'],
    ['plugins/tables/plugin.mjs', ' 日後）'], ['plugins/finance/plugin.mjs', '税理士にも確認']]) assert(src(file).includes(ja), file);
});

test('通知：同一件事没读之前只有一条，记提醒次数；审批办完后“待审批”自动已读；旧数据里的重复合并一次', async (t) => {
  const h = await harness(t);
  // The service as the modules inside use it, on the running program's database.
  const n = createNotifications({ db: h.db(), ...queries(h.db()), vault: {}, audit() {}, rate() {} }), tenant = h.tenant, at = h.base + '/notifications';
  t.after(() => n.close());
  const owner = h.db().prepare("SELECT user FROM members WHERE tenant=? AND role='owner'").get(tenant).user, L3 = (x) => ({ 'zh-CN': x, ja: x, en: x });
  const list = async () => (await h.call('owner', at)).items.filter((x) => !x.read);
  // The words change (how many items are low), the matter does not: one entry, the newest words, counted.
  n.notify(tenant, [owner], { kind: 'plugin', matter: 'low', title: L3('3 个物料低于安全库存'), body: 'A' });
  n.notify(tenant, [owner], { kind: 'plugin', matter: 'low', title: L3('5 个物料低于安全库存'), body: 'B' });
  let items = await list();
  assert.deepEqual(items.map((x) => [x.title.ja, x.body, x.count]), [['5 个物料低于安全库存', 'B', 2]]);
  // The very same words within 12 hours are not even counted.
  n.notify(tenant, [owner], { kind: 'plugin', matter: 'low', title: L3('5 个物料低于安全库存'), body: 'B' });
  assert.equal((await list())[0].count, 2);
  // Read once, the matter is told anew.
  await h.call('owner', at + '/read', 'POST', { ids: [items[0].id] });
  n.notify(tenant, [owner], { kind: 'plugin', matter: 'low', title: L3('6 个物料低于安全库存'), body: 'C' });
  assert.deepEqual((await list()).map((x) => x.count), [1]);
  // Without a matter, other words are another matter: two requests of two people stay two entries.
  n.notify(tenant, [owner], { kind: 'alert', title: L3('有回答被标为有误'), body: '问题一' });
  n.notify(tenant, [owner], { kind: 'alert', title: L3('有回答被标为有误'), body: '问题二' });
  assert.equal((await list()).length, 3);
  // A decided request needs nobody's attention any more; another one still does.
  n.notify(tenant, [owner], { kind: 'approval', matter: 'approval:x1', title: L3('待审批：调拨') });
  n.notify(tenant, [owner], { kind: 'approval', matter: 'approval:x2', title: L3('待审批：调拨') });
  assert.equal((await list()).length, 5);
  assert.equal(n.settle(tenant, 'approval:x1'), 1);
  assert.equal((await list()).length, 4);
  assert.equal((await h.call('owner', h.base + '/my-day')).notices[0].count, 1);

  // An older database without the two columns: the repeats become one on the next start, nothing is deleted.
  await h.call('owner', at + '/read', 'POST', { all: true });
  const db = h.db(), put = (id, kind, title, body, day) => db.prepare('INSERT INTO notifications(id,tenant,user,kind,title,body,link,created) VALUES(?,?,?,?,?,?,?,?)').run(id, tenant, owner, kind, JSON.stringify(L3(title)), body, '', '2026-12-' + day + 'T00:00:00.000Z');
  db.exec('ALTER TABLE notifications DROP COLUMN matter; ALTER TABLE notifications DROP COLUMN count');
  for (const day of [10, 11, 12]) { put('low' + day, 'plugin', day + ' 个物料低于安全库存', 'x' + day, day); put('task' + day, 'task', day === 11 ? '定时任务没有完成：早报' : '定时任务完成：早报', 'r' + day, day); put('late' + day, 'plugin', '有采购单晚于需要日期到货', day === 10 ? 'bakery' : JSON.stringify(L3('烘焙')), day); put('wait' + day, 'task', '还在等：回复交期', JSON.stringify(L3('已等 ' + day + ' 天')), day); put('due' + day, 'plugin', '数据表提醒：订单（1 条）', JSON.stringify(L3('#1 SO-' + day)), day); }
  put('two1', 'alert', '有回答被标为有误', '问题一', 10); put('two2', 'alert', '有回答被标为有误', '问题二', 11); put('gone', 'approval', '待审批：调拨', '佐藤', 12);
  const total = db.prepare('SELECT COUNT(*) n FROM notifications').get().n;
  await h.restart();
  items = await list();
  assert.deepEqual(items.map((x) => [x.id, x.count]).sort(), [['due10', 1], ['due11', 1], ['due12', 1], ['late12', 3], ['low12', 3], ['task12', 3], ['two1', 1], ['two2', 1], ['wait12', 3]]);
  assert.equal(h.db().prepare('SELECT COUNT(*) n FROM notifications').get().n, total);
});
