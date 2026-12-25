// Notifications: a bell in the app, and the same notice by email and as a push message on a phone or desktop.
//
// What is notified comes from the places that already tell people things: a scheduled task finished,
// an approval was requested or decided, a system alert, an event of an enabled plugin. Each becomes a
// row for the person it concerns (the bell), and then goes out by the ways that person chose:
//   - email, through the company's own mail server (SMTP). The company owner enters the server and the
//     password; the password is kept sealed with the master key and never shown again.
//   - web push (the standard of browsers and of an app added to the home screen). Keys are made here
//     (VAPID); the message is encrypted for the subscription (RFC 8291), so the push service cannot read it.
//     Browsers allow it only on https or on this computer, so a fixed https address is needed for phones.
// A company can also send notices of chosen kinds to an incoming webhook (a group in a chat app that has
// one, or any system that takes JSON).
//
// Sending never holds up the work that caused it: it runs in the background and a failure is logged.
// Email and push carry a title, a short text and a link; the full answer of a task stays in 知筑 unless
// the person asked for it by email.
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { id, now, fail } from '../core/values.mjs';

export const KINDS = Object.freeze(['task', 'approval', 'alert', 'plugin']);
export const LIMITS = Object.freeze({ keep: 500, days: 90, webhooks: 5, subscriptions: 10, body: 3000, pushBody: 160 });
const FORMATS = ['text', 'discord', 'json'];
const LANGS = ['zh-CN', 'ja', 'en'];
const DEFAULTS = Object.freeze({ email: ['approval', 'alert'], push: ['task', 'approval', 'alert', 'plugin'], lang: 'zh-CN' });
// Push services of the browsers in use; a subscription pointing anywhere else is refused (the server would post to it).
const PUSH_HOSTS = ['googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function installNotificationSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,user TEXT NOT NULL,kind TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL DEFAULT '',link TEXT NOT NULL DEFAULT '',created TEXT NOT NULL,read_at TEXT);
    CREATE INDEX IF NOT EXISTS notifications_user ON notifications(tenant,user,created);
    CREATE TABLE IF NOT EXISTS notify_prefs(tenant TEXT NOT NULL,user TEXT NOT NULL,settings TEXT NOT NULL,PRIMARY KEY(tenant,user));
    CREATE TABLE IF NOT EXISTS notify_digest(tenant TEXT PRIMARY KEY,enabled INTEGER NOT NULL,time TEXT NOT NULL,last_day TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS notify_held(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,user TEXT NOT NULL,kind TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,link TEXT NOT NULL,created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notify_company(tenant TEXT PRIMARY KEY,mail TEXT NOT NULL DEFAULT '{}',webhooks TEXT NOT NULL DEFAULT '[]',revision INTEGER NOT NULL DEFAULT 0,updated TEXT NOT NULL,updated_by TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_subscriptions(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,user TEXT NOT NULL,endpoint TEXT NOT NULL,p256dh TEXT NOT NULL,auth TEXT NOT NULL,label TEXT NOT NULL DEFAULT '',created TEXT NOT NULL,last_ok TEXT,failures INTEGER NOT NULL DEFAULT 0);
    CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint ON push_subscriptions(tenant,endpoint);
    CREATE TABLE IF NOT EXISTS push_keys(id TEXT PRIMARY KEY,public TEXT NOT NULL,private TEXT NOT NULL,created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notify_deliveries(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,channel TEXT NOT NULL,target TEXT NOT NULL,kind TEXT NOT NULL,state TEXT NOT NULL,error TEXT NOT NULL DEFAULT '',created TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS notify_deliveries_tenant ON notify_deliveries(tenant,created);
    CREATE TRIGGER IF NOT EXISTS notifications_member_removed AFTER DELETE ON members BEGIN
      DELETE FROM notifications WHERE tenant=OLD.tenant AND user=OLD.user;
      DELETE FROM notify_prefs WHERE tenant=OLD.tenant AND user=OLD.user;
      DELETE FROM push_subscriptions WHERE tenant=OLD.tenant AND user=OLD.user; END;`);
  if (!db.prepare('PRAGMA table_info(notifications)').all().some((c) => c.name === 'matter')) {
    db.exec("ALTER TABLE notifications ADD COLUMN matter TEXT NOT NULL DEFAULT '';ALTER TABLE notifications ADD COLUMN count INTEGER NOT NULL DEFAULT 1");
    mergeOld(db);
  }
}
// Once, when an older database is opened: before matters were kept, the same reminder came as a new entry every day.
// The unread ones about one matter become one (the newest, with how often it came); the others are marked read,
// nothing is deleted. Requests for approval that nobody can decide any more are marked read as well.
function mergeOld(db) {
  const at = new Date().toISOString(), rows = db.prepare('SELECT rowid,tenant,user,kind,title,body,link FROM notifications WHERE read_at IS NULL ORDER BY created DESC,rowid DESC').all();
  const read = db.prepare('UPDATE notifications SET read_at=? WHERE rowid=?'), keep = db.prepare('UPDATE notifications SET count=? WHERE rowid=?');
  const approvals = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='approvals'").get();
  const pending = new Set(approvals ? db.prepare("SELECT DISTINCT tenant FROM approvals WHERE state='pending'").all().map((r) => r.tenant) : []);
  // Under a plugin event stood the plugin's internal name, later its name in three languages: the same event.
  const names = (body) => /^[a-z][a-z0-9-]*$/.test(body) || (() => { try { const v = Object.values(JSON.parse(body)); return v.length > 1 && v.every((x) => typeof x === 'string' && x.length <= 40 && !/\d/.test(x)); } catch { return false; } })();
  const groups = new Map();
  for (const row of rows) {
    let title = row.title;
    try { title = JSON.parse(row.title)['zh-CN'] || row.title; } catch { /* kept as it is */ }
    if (approvals && row.kind === 'approval' && title.startsWith('待审批：') && !pending.has(row.tenant)) { read.run(at, row.rowid); continue; }
    // A task's result and the stock warning say something new each time about the same matter.
    const task = row.kind === 'task' && /^定时任务(没有)?完成：/.test(title), low = / 个物料低于安全库存$/.test(title);
    const again = task || low || (row.kind === 'task' && title.startsWith('还在等：')) || (row.kind === 'plugin' && names(row.body));
    const key = JSON.stringify([row.tenant, row.user, row.kind, row.link, task ? title.replace(/^定时任务(没有)?完成：/, '') : low ? title.replace(/\d+ 个物料/, '个物料') : title, again ? '' : row.body]);
    if (groups.has(key)) { groups.get(key).n++; read.run(at, row.rowid); } else groups.set(key, { rowid: row.rowid, n: 1 });
  }
  for (const { rowid, n } of groups.values()) if (n > 1) keep.run(n, rowid);
}

// ---- web push: VAPID (RFC 8292) and message encryption (RFC 8291, aes128gcm) ----
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (text) => Buffer.from(String(text), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
function publicRaw(jwk) { return Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]); }
export function makeVapidKeys() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  return { publicKey: b64u(publicRaw(jwk)), jwk };
}
export function vapidHeader(endpoint, keys, subject) {
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const key = crypto.createPrivateKey({ key: keys.jwk, format: 'jwk' });
  const signature = crypto.sign('sha256', Buffer.from(head + '.' + claims), { key, dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + head + '.' + claims + '.' + b64u(signature) + ', k=' + keys.publicKey;
}
export function encryptPush(payload, p256dh, authSecret) {
  const uaPublic = unb64u(p256dh), auth = unb64u(authSecret);
  if (uaPublic.length !== 65 || auth.length !== 16) throw Error('bad subscription keys');
  const ecdh = crypto.createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const secret = ecdh.computeSecret(uaPublic);
  const ikm = hmac(hmac(auth, secret), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([65]), asPublic, body]);
}

export function createNotifications(context, { allowLoopback = false } = {}) {
  const { db, get, all, run, vault, audit, rate } = context;
  installNotificationSchema(db);
  const origin = () => context.publicOrigin || '';
  const later = (work) => { Promise.resolve().then(work).catch((error) => console.error(JSON.stringify({ event: 'notify_failed', error: String(error?.message || error).slice(0, 300) }))); };
  const json = (text, fallback) => { try { return text ? JSON.parse(text) : fallback; } catch { return fallback; } };
  const text = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, max);
  // A notice's body is text, or { 'zh-CN', ja, en } when 知筑 itself wrote the sentence (a reminder, a report): each
  // reader then gets it in their own language. A map is kept in the body column as JSON; text stays as it is.
  const bodyOf = (stored) => {
    if (typeof stored !== 'string' || !stored.startsWith('{"')) return stored || '';
    try { const v = JSON.parse(stored), keys = Object.keys(v); return keys.length && keys.every((k) => LANGS.includes(k)) && keys.every((k) => typeof v[k] === 'string') ? v : stored; } catch { return stored; }
  };
  const pick = (title, lang) => (typeof title === 'string' ? title : title?.[lang] || title?.['zh-CN'] || Object.values(title || {})[0] || '');
  const owners = (t) => all("SELECT user FROM members WHERE tenant=? AND role='owner'", t).map((r) => r.user);
  const admins = (t) => all("SELECT user FROM members WHERE tenant=? AND role IN ('owner','editor')", t).map((r) => r.user);

  // ---- personal settings ----
  function prefs(t, userId) {
    const s = json(get('SELECT settings FROM notify_prefs WHERE tenant=? AND user=?', t, userId)?.settings, {});
    return { email: Array.isArray(s.email) ? s.email.filter((k) => KINDS.includes(k)) : [...DEFAULTS.email], push: Array.isArray(s.push) ? s.push.filter((k) => KINDS.includes(k)) : [...DEFAULTS.push], lang: LANGS.includes(s.lang) ? s.lang : DEFAULTS.lang };
  }
  // ---- company settings: the mail server and the webhooks ----
  function company(t) {
    const row = get('SELECT mail,webhooks,revision,updated,updated_by FROM notify_company WHERE tenant=?', t);
    return { mail: json(row?.mail, {}), webhooks: json(row?.webhooks, []), revision: row?.revision || 0, updated: row?.updated || '', updatedBy: row?.updated_by || '' };
  }
  const mailReady = (mail) => !!(mail.enabled && mail.host && mail.from);
  const loopbackHost = (host) => LOOPBACK.has(String(host || '').toLowerCase());
  function transportFor(mail) {
    const local = loopbackHost(mail.host);
    const security = local && mail.security === 'none' ? 'none' : mail.port === 465 ? 'tls' : 'starttls';
    return nodemailer.createTransport({
      host: mail.host, port: mail.port, secure: security === 'tls', requireTLS: security === 'starttls', ignoreTLS: security === 'none',
      ...(mail.user ? { auth: { user: mail.user, pass: vault.open(mail.password || '') } } : {}),
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' }, disableFileAccess: true, disableUrlAccess: true, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    });
  }
  function delivered(t, channel, target, kind, state, error = '') {
    run('INSERT INTO notify_deliveries(id,tenant,channel,target,kind,state,error,created) VALUES(?,?,?,?,?,?,?,?)', id(), t, channel, text(target, 120), kind, state, text(error, 300), now());
    if (Math.random() < 0.05) run('DELETE FROM notify_deliveries WHERE tenant=? AND id NOT IN (SELECT id FROM notify_deliveries WHERE tenant=? ORDER BY created DESC LIMIT 200)', t, t);
  }
  const absolute = (link) => (link && origin() ? origin() + link : '');

  async function sendMail(t, to, subject, body, kind = 'test', mail = company(t).mail) {
    if (!mailReady(mail)) fail(409, '还没有设置企业邮箱服务器');
    try {
      await transportFor(mail).sendMail({ from: mail.from, to, subject: text(subject, 200), text: body });
      delivered(t, 'email', to, kind, 'ok');
    } catch (error) {
      delivered(t, 'email', to, kind, 'failed', error?.message || String(error));
      throw error;
    }
  }

  // ---- push keys, made once per installation ----
  function pushKeys() {
    let row = get("SELECT public,private FROM push_keys WHERE id='vapid'");
    if (!row) {
      const made = makeVapidKeys();
      run("INSERT OR IGNORE INTO push_keys(id,public,private,created) VALUES('vapid',?,?,?)", made.publicKey, vault.seal(JSON.stringify(made.jwk)), now());
      row = get("SELECT public,private FROM push_keys WHERE id='vapid'");
    }
    return { publicKey: row.public, jwk: JSON.parse(vault.open(row.private)) };
  }
  function pushAllowed(endpoint) {
    let url;
    try { url = new URL(endpoint); } catch { return false; }
    if (allowLoopback && loopbackHost(url.hostname) && (url.protocol === 'http:' || url.protocol === 'https:')) return true;
    return url.protocol === 'https:' && !url.port && PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h));
  }
  async function pushTo(t, sub, message, kind) {
    const keys = pushKeys();
    const body = encryptPush(JSON.stringify(message), sub.p256dh, sub.auth);
    let response;
    try {
      response = await fetch(sub.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { Authorization: vapidHeader(sub.endpoint, keys, origin() || 'mailto:admin@localhost'), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' }, body });
    } catch (error) {
      run('UPDATE push_subscriptions SET failures=failures+1 WHERE id=?', sub.id);
      delivered(t, 'push', sub.label || 'push', kind, 'failed', error?.message || String(error));
      return false;
    }
    // Gone: the browser dropped the subscription. It is removed, as the standard asks.
    if (response.status === 404 || response.status === 410) { run('DELETE FROM push_subscriptions WHERE id=?', sub.id); delivered(t, 'push', sub.label || 'push', kind, 'gone', String(response.status)); return false; }
    if (!response.ok) { run('UPDATE push_subscriptions SET failures=failures+1 WHERE id=?', sub.id); delivered(t, 'push', sub.label || 'push', kind, 'failed', 'HTTP ' + response.status); return false; }
    run('UPDATE push_subscriptions SET last_ok=?,failures=0 WHERE id=?', now(), sub.id);
    delivered(t, 'push', sub.label || 'push', kind, 'ok');
    return true;
  }

  async function webhook(t, hook, notice) {
    const url = vault.open(hook.url || '');
    const lang = hook.lang || 'zh-CN';
    const line = pick(notice.title, lang) + (pick(notice.body, lang) ? '\n' + pick(notice.body, lang).slice(0, 1000) : '') + (absolute(notice.link) ? '\n' + absolute(notice.link) : '');
    const payload = hook.format === 'discord' ? { content: line.slice(0, 1900) } : hook.format === 'json' ? { kind: notice.kind, title: pick(notice.title, lang), body: pick(notice.body, lang), link: absolute(notice.link), created: notice.created } : { text: line };
    const raw = JSON.stringify(payload);
    const headers = { 'Content-Type': 'application/json' };
    if (hook.format === 'json' && hook.secret) headers['X-Zhizhu-Signature'] = 'sha256=' + hmac(vault.open(hook.secret), raw).toString('hex');
    try {
      const r = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers, body: raw });
      delivered(t, 'webhook', hook.name, notice.kind, r.ok ? 'ok' : 'failed', r.ok ? '' : 'HTTP ' + r.status);
      return r.ok;
    } catch (error) {
      delivered(t, 'webhook', hook.name, notice.kind, 'failed', error?.message || String(error));
      return false;
    }
  }

  // ---- the morning digest (晨报): non-urgent plugin notices go to the bell at once, but by email, push and
  // webhook only once a day, all together, at the company's time (default 08:30, on by default) ----
  const digestOf = (t) => { const row = get('SELECT enabled,time,last_day FROM notify_digest WHERE tenant=?', t); return { enabled: row ? !!row.enabled : true, time: row?.time || '08:30', lastDay: row?.last_day || '' }; };
  const localDay = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const localTime = (d = new Date()) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  async function sendDigests(at = new Date()) {
    for (const { tenant: t } of all('SELECT DISTINCT tenant FROM notify_held')) {
      const d = digestOf(t), day = localDay(at);
      if (d.enabled && (localTime(at) < d.time || d.lastDay === day)) continue;
      run('INSERT INTO notify_digest(tenant,enabled,time,last_day) VALUES(?,?,?,?) ON CONFLICT(tenant) DO UPDATE SET last_day=excluded.last_day', t, d.enabled ? 1 : 0, d.time, day);
      const held = all('SELECT * FROM notify_held WHERE tenant=? ORDER BY created', t);
      run('DELETE FROM notify_held WHERE tenant=? AND id IN (' + held.map(() => '?').join(',') + ')', t, ...held.map((h) => h.id));
      const settings = company(t);
      const lines = (rows, lang) => rows.map((h) => '· ' + pick(json(h.title, {}), lang) + (h.body ? '：' + pick(bodyOf(h.body), lang).split('\n')[0].slice(0, 120) : '')).join('\n');
      const heading = (n, lang) => pick(L3('晨报：' + n + ' 条提醒', '朝のまとめ：お知らせ ' + n + ' 件', 'Morning digest: ' + n + ' notices'), lang);
      for (const user of [...new Set(held.filter((h) => h.user).map((h) => h.user))]) {
        const mine = held.filter((h) => h.user === user), p = prefs(t, user);
        if (p.email.includes('plugin') && mailReady(settings.mail)) {
          const to = get('SELECT email FROM users WHERE id=?', user)?.email;
          if (to) await sendMail(t, to, '[知筑] ' + heading(mine.length, p.lang), lines(mine, p.lang) + '\n\n' + absolute('/notifications'), 'plugin', settings.mail).catch(() => {});
        }
        if (p.push.includes('plugin'))
          for (const sub of all('SELECT * FROM push_subscriptions WHERE tenant=? AND user=?', t, user)) await pushTo(t, sub, { title: heading(mine.length, p.lang), body: lines(mine, p.lang).slice(0, LIMITS.pushBody), link: '/notifications', tag: 'digest' }, 'plugin');
      }
      const company_ = held.filter((h) => !h.user);
      if (company_.length) for (const hook of settings.webhooks) if (hook.enabled && hook.kinds?.includes('plugin'))
        await webhook(t, hook, { kind: 'plugin', title: L3(heading(company_.length, 'zh-CN'), heading(company_.length, 'ja'), heading(company_.length, 'en')), body: lines(company_, hook.lang), link: '/notifications', created: now() });
    }
  }
  let digesting = false;
  const digestTimer = setInterval(() => { if (digesting) return; digesting = true; sendDigests().catch(() => {}).finally(() => { digesting = false; }); }, 30000);
  digestTimer.unref?.();
  setTimeout(() => sendDigests().catch(() => {}), 2000).unref?.();

  // ---- the one way in: a notice for some people of a company ----
  // title and body: text, or { 'zh-CN', ja, en }. emailBody: what the email carries, when more than `body` (a task's answer).
  // urgent: false holds a plugin notice's email, push and webhook for the morning digest (the bell gets it at once).
  // matter: what the notice is about ('event:erp:low', 'task:<id>'); without one, a notice with the same words is the
  // same matter. While somebody has not read a notice, the next one about its matter replaces it and counts up,
  // so the bell holds one entry per matter however often it is said. The very same words within 12 hours are
  // dropped altogether: no entry, no email, no push.
  function notify(t, users, { kind, title, body = '', link = '', emailBody, urgent, matter }) {
    if (!KINDS.includes(kind)) throw Error('unknown notification kind');
    const at = now(), titleJson = JSON.stringify(typeof title === 'string' ? { 'zh-CN': title } : title);
    const stored = body && typeof body === 'object'
      ? JSON.stringify(Object.fromEntries(LANGS.filter((l) => typeof body[l] === 'string' && body[l]).map((l) => [l, text(body[l], LIMITS.body)])))
      : text(body, LIMITS.body);
    const notice = { kind, title: json(titleJson, {}), body: bodyOf(stored), link: text(link, 300), created: at };
    const since = new Date(Date.now() - 12 * 3600000).toISOString();
    const about = matter ? text(matter, 200) : '=' + crypto.createHash('sha256').update(JSON.stringify([kind, titleJson, stored, notice.link])).digest('hex').slice(0, 32);
    const people = [...new Set(users)].filter((u) => get('SELECT 1 FROM members WHERE tenant=? AND user=? AND role<>?', t, u, 'implementer'))
      .filter((u) => !get('SELECT 1 FROM notifications WHERE tenant=? AND user=? AND kind=? AND title=? AND body=? AND matter IN (?,?) AND read_at IS NULL AND created>?', t, u, kind, titleJson, stored, about, '', since));
    for (const user of people) {
      const open = get("SELECT id FROM notifications WHERE tenant=? AND user=? AND read_at IS NULL AND (matter=? OR (matter='' AND kind=? AND title=? AND link=?)) ORDER BY created DESC LIMIT 1", t, user, about, kind, titleJson, notice.link);
      if (open) run('UPDATE notifications SET title=?,body=?,link=?,created=?,matter=?,count=count+1 WHERE id=?', titleJson, stored, notice.link, at, about, open.id);
      else run('INSERT INTO notifications(id,tenant,user,kind,title,body,link,created,matter) VALUES(?,?,?,?,?,?,?,?,?)', id(), t, user, kind, titleJson, stored, notice.link, at, about);
    }
    if (Math.random() < 0.02) prune(t);
    if (!people.length) return 0;
    if (kind === 'plugin' && urgent !== true && digestOf(t).enabled) {
      for (const user of people) run('INSERT INTO notify_held VALUES(?,?,?,?,?,?,?,?)', id(), t, user, kind, titleJson, stored, notice.link, at);
      run('INSERT INTO notify_held VALUES(?,?,?,?,?,?,?,?)', id(), t, '', kind, titleJson, stored, notice.link, at);
      return people.length;
    }
    later(async () => {
      const settings = company(t);
      for (const user of people) {
        const p = prefs(t, user);
        if (p.email.includes(kind) && mailReady(settings.mail)) {
          const to = get('SELECT email FROM users WHERE id=?', user)?.email;
          const subject = '[知筑] ' + pick(notice.title, p.lang);
          const content = [pick(notice.title, p.lang), '', emailBody ?? pick(notice.body, p.lang), absolute(notice.link)].filter((x, i) => x || i === 1).join('\n');
          if (to) await sendMail(t, to, subject, content, kind, settings.mail).catch(() => {});
        }
        if (p.push.includes(kind)) {
          const message = { title: pick(notice.title, p.lang), body: pick(notice.body, p.lang).slice(0, LIMITS.pushBody), link: notice.link || '/', tag: kind };
          for (const sub of all('SELECT * FROM push_subscriptions WHERE tenant=? AND user=?', t, user)) await pushTo(t, sub, message, kind);
        }
      }
      for (const hook of settings.webhooks) if (hook.enabled && hook.kinds?.includes(kind)) await webhook(t, hook, notice);
    });
    return people.length;
  }
  // The matter is closed (the request was decided, withdrawn or ran out): nobody has to look at its notice any more.
  const settle = (t, matter) => run('UPDATE notifications SET read_at=? WHERE tenant=? AND matter=? AND read_at IS NULL', now(), t, String(matter)).changes;
  function prune(t) {
    run('DELETE FROM notifications WHERE tenant=? AND created<?', t, new Date(Date.now() - LIMITS.days * 86400000).toISOString());
    for (const { user } of all('SELECT user FROM notifications WHERE tenant=? GROUP BY user HAVING COUNT(*)>?', t, LIMITS.keep))
      run('DELETE FROM notifications WHERE tenant=? AND user=? AND id NOT IN (SELECT id FROM notifications WHERE tenant=? AND user=? ORDER BY created DESC LIMIT ?)', t, user, t, user, LIMITS.keep);
  }

  // ---- what causes notices: hooked onto what already tells chat apps, and onto plugin events ----
  const L3 = (zh, ja, en) => ({ 'zh-CN': zh, ja, en });
  const ALERTS = {
    budget_exhausted: L3('今日模型用量预算已用完', '本日のモデル利用予算を使い切りました', 'Today’s model budget is used up'),
    backup_failed: L3('自动备份失败', '自動バックアップに失敗しました', 'Automatic backup failed'),
    index_failed: L3('资料索引失败', '資料の索引作成に失敗しました', 'Indexing failed'),
    import_failed: L3('资料导入失败', '資料の取り込みに失敗しました', 'Import failed'),
    source_sync_failed: L3('资料同步失败', '資料の同期に失敗しました', 'Source sync failed'),
    scheduled_evaluation_failed: L3('定时验收失败', '定期の受け入れテストに失敗しました', 'Scheduled acceptance test failed'),
  };
  const hooks = {
    taskFinished(task, { state, answer, error }) {
      const done = state === 'done', kept = state === 'kept_back';
      notify(task.tenant, [task.user], {
        kind: 'task', link: '/tasks', matter: 'task:' + task.id,
        title: done || kept ? L3('定时任务完成：' + task.name, '定期タスク完了：' + task.name, 'Scheduled task done: ' + task.name) : L3('定时任务没有完成：' + task.name, '定期タスクが完了しませんでした：' + task.name, 'Scheduled task not done: ' + task.name),
        body: done ? String(answer || '').slice(0, 300) : kept ? '' : String(error || state).slice(0, 300),
        emailBody: done ? String(answer || '').slice(0, LIMITS.body) : undefined,
      });
    },
    approvalRequested(t, approval, deciders) {
      const tool = approval.toolTitle?.['zh-CN'] || approval.tool;
      // A flow's approval is filed in the name of the flow's owner, who did not ask for anything: when the owner is
      // the one who decides (often the only administrator), they still have to hear of it.
      const flow = approval.plugin === '@flow';
      notify(t, [...owners(t), ...deciders].filter((u) => flow || u !== approval.requester?.id), {
        kind: 'approval', link: '/approvals', matter: 'approval:' + approval.id,
        title: L3('待审批：' + tool, '承認待ち：' + (approval.toolTitle?.ja || tool), 'Approval needed: ' + (approval.toolTitle?.en || tool)),
        body: (approval.requester?.name || '') + (approval.question ? '：' + String(approval.question).slice(0, 200) : ''),
      });
    },
    approvalDecided(t, approval) {
      const label = { executed: L3('已批准并执行', '承認され実行されました', 'approved and done'), rejected: L3('已驳回', '却下されました', 'rejected'), failed: L3('已批准，但执行失败', '承認されましたが実行に失敗しました', 'approved, but it failed'), unknown: L3('已批准，结果需要核对', '承認されました（結果の確認が必要）', 'approved; check the result') }[approval.state];
      if (!label || !approval.requester?.id) return;
      const tool = approval.toolTitle?.['zh-CN'] || approval.tool;
      notify(t, [approval.requester.id], { kind: 'approval', link: '/approvals', matter: 'decided:' + approval.id, title: L3('申请' + label['zh-CN'] + '：' + tool, '申請が' + label.ja + '：' + (approval.toolTitle?.ja || tool), 'Request ' + label.en + ': ' + (approval.toolTitle?.en || tool)), body: approval.note || '' });
    },
    systemAlert(t, kind) {
      if (!ALERTS[kind]) return;
      notify(t, owners(t), { kind: 'alert', link: '/status', matter: 'alert:' + kind, title: ALERTS[kind] });
    },
  };
  // Chat apps keep doing what they did; the bell, email and push come along.
  function attach(channels) {
    for (const name of Object.keys(hooks)) {
      const original = channels[name];
      channels[name] = (...args) => {
        try { hooks[name](...args); } catch (error) { console.error(JSON.stringify({ event: 'notify_hook_failed', hook: name, error: String(error?.message || error).slice(0, 300) })); }
        return original?.(...args);
      };
    }
  }
  // An enabled plugin signalled an event: the company's owners and editors hear of it.
  // Under the title: which plugin it came from, by its name in the reader's language (its internal name when it has none).
  function pluginEvent(t, plugin, event, title, page, urgent, pluginTitle) {
    const from = pluginTitle && typeof pluginTitle === 'object' && pluginTitle['zh-CN'] ? pluginTitle : plugin;
    try { notify(t, admins(t), { kind: 'plugin', matter: 'event:' + plugin + ':' + event, title: title && Object.keys(title).length ? title : event, body: from, link: page || '/plugins', urgent: urgent === true }); }
    catch (error) { console.error(JSON.stringify({ event: 'notify_plugin_failed', error: String(error?.message || error).slice(0, 300) })); }
  }

  // ---- the routes: /workspaces/:t/notifications/... ----
  const view = (row) => ({ id: row.id, kind: row.kind, title: json(row.title, {}), body: bodyOf(row.body), link: row.link, created: row.created, count: row.count, read: !!row.read_at });
  const unread = (t, u) => get('SELECT COUNT(*) n FROM notifications WHERE tenant=? AND user=? AND read_at IS NULL', t, u.id).n;
  function cleanMail(input, before) {
    const mail = { enabled: !!input.enabled, host: text(input.host, 200).trim(), port: Math.round(Number(input.port) || 0), security: ['tls', 'starttls', 'none'].includes(input.security) ? input.security : 'starttls', user: text(input.user, 200).trim(), from: text(input.from, 200).trim() };
    if (mail.enabled || mail.host) {
      if (!/^[A-Za-z0-9.-]{1,200}$/.test(mail.host) && !loopbackHost(mail.host)) fail(400, '邮箱服务器地址无效');
      const local = loopbackHost(mail.host);
      if (!local && ![465, 587].includes(mail.port)) fail(400, '邮箱服务器只允许 465（TLS）或 587（STARTTLS）端口');
      if (local && !(mail.port > 0 && mail.port < 65536)) fail(400, '邮箱服务器端口无效');
      if (!local) mail.security = mail.port === 465 ? 'tls' : 'starttls';
      if (!/^[^\s@<>]+@[^\s@<>]+$/.test(mail.from) && !/<[^\s@<>]+@[^\s@<>]+>$/.test(mail.from)) fail(400, '发件人地址无效');
    }
    // The password: a new one replaces the old; empty keeps it; `clearPassword` removes it.
    mail.password = input.clearPassword ? '' : input.password ? vault.seal(String(input.password).slice(0, 500)) : before.password || '';
    return mail;
  }
  function cleanHooks(list, before) {
    if (!Array.isArray(list) || list.length > LIMITS.webhooks) fail(400, '最多 ' + LIMITS.webhooks + ' 个 Webhook');
    return list.map((h, i) => {
      const old = before.find((x) => x.id === h.id);
      const name = text(h.name, 40).trim() || 'Webhook ' + (i + 1);
      let url = old?.url || '';
      if (h.url) {
        let parsed;
        try { parsed = new URL(String(h.url)); } catch { fail(400, 'Webhook 地址无效：' + name); }
        const local = allowLoopback && loopbackHost(parsed.hostname);
        if (parsed.protocol !== 'https:' && !local) fail(400, 'Webhook 地址必须是 https：' + name);
        url = vault.seal(parsed.href);
      }
      if (!url) fail(400, 'Webhook 地址无效：' + name);
      const kinds = (Array.isArray(h.kinds) ? h.kinds : []).filter((k) => KINDS.includes(k));
      return { id: old?.id || id(), name, url, format: FORMATS.includes(h.format) ? h.format : 'text', kinds, enabled: h.enabled !== false, lang: LANGS.includes(h.lang) ? h.lang : 'zh-CN', secret: h.clearSecret ? '' : h.secret ? vault.seal(String(h.secret).slice(0, 200)) : old?.secret || '' };
    });
  }
  const maskUrl = (sealed) => { try { const u = new URL(vault.open(sealed)); return u.protocol + '//' + u.host + '/…'; } catch { return ''; } };
  function companyView(t) {
    const c = company(t);
    return {
      revision: c.revision, updated: c.updated, updatedBy: c.updatedBy,
      mail: { enabled: !!c.mail.enabled, host: c.mail.host || '', port: c.mail.port || 587, security: c.mail.security || 'starttls', user: c.mail.user || '', from: c.mail.from || '', passwordSet: !!c.mail.password, ready: mailReady(c.mail) },
      webhooks: c.webhooks.map((h) => ({ id: h.id, name: h.name, url: maskUrl(h.url), format: h.format, kinds: h.kinds, enabled: h.enabled, lang: h.lang, secretSet: !!h.secret })),
      deliveries: all('SELECT channel,target,kind,state,error,created FROM notify_deliveries WHERE tenant=? ORDER BY created DESC LIMIT 50', t),
      digest: { ...(({ lastDay, ...d }) => d)(digestOf(t)), held: get("SELECT COUNT(*) n FROM notify_held WHERE tenant=? AND user=''", t).n },
    };
  }

  async function routes({ t, m, u, method, p, body: b, url }) {
    const [, , , , section, action] = p;
    if (m.role === 'implementer') fail(403, '实施维护账号没有通知');
    if (!section && method === 'GET') {
      const onlyUnread = url.searchParams.get('unread') === '1';
      const rows = all('SELECT * FROM notifications WHERE tenant=? AND user=?' + (onlyUnread ? ' AND read_at IS NULL' : '') + ' ORDER BY created DESC LIMIT 50', t, u.id);
      return { items: rows.map(view), unread: unread(t, u) };
    }
    if (section === 'count' && method === 'GET') return { unread: unread(t, u) };
    if (section === 'read' && method === 'POST') {
      if (b.all) run('UPDATE notifications SET read_at=? WHERE tenant=? AND user=? AND read_at IS NULL', now(), t, u.id);
      else for (const x of (Array.isArray(b.ids) ? b.ids : []).slice(0, 200)) run('UPDATE notifications SET read_at=? WHERE id=? AND tenant=? AND user=? AND read_at IS NULL', now(), String(x), t, u.id);
      return { unread: unread(t, u) };
    }
    if (section === 'settings') {
      if (method === 'PUT') {
        const pickKinds = (v) => (Array.isArray(v) ? [...new Set(v)].filter((k) => KINDS.includes(k)) : []);
        const next = { email: pickKinds(b.email), push: pickKinds(b.push), lang: LANGS.includes(b.lang) ? b.lang : DEFAULTS.lang };
        run('INSERT INTO notify_prefs(tenant,user,settings) VALUES(?,?,?) ON CONFLICT(tenant,user) DO UPDATE SET settings=excluded.settings', t, u.id, JSON.stringify(next));
      } else if (method !== 'GET') fail(404, '接口不存在');
      const c = company(t);
      return { settings: prefs(t, u.id), kinds: KINDS, email: { address: get('SELECT email FROM users WHERE id=?', u.id)?.email || '', ready: mailReady(c.mail) }, push: { publicKey: pushKeys().publicKey, devices: all('SELECT id,label,created,last_ok,failures FROM push_subscriptions WHERE tenant=? AND user=? ORDER BY created DESC', t, u.id) }, owner: m.role === 'owner' };
    }
    if (section === 'push') {
      if (action === 'subscribe' && method === 'POST') {
        rate('push-subscribe:' + u.id, 10);
        const endpoint = text(b.endpoint, 1000);
        if (!pushAllowed(endpoint)) fail(400, '这个推送地址不受支持（只接受浏览器的推送服务）');
        const p256dh = text(b.keys?.p256dh, 200), auth = text(b.keys?.auth, 100);
        if (unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) fail(400, '推送订阅的密钥无效');
        if (get('SELECT COUNT(*) n FROM push_subscriptions WHERE tenant=? AND user=?', t, u.id).n >= LIMITS.subscriptions && !get('SELECT 1 FROM push_subscriptions WHERE tenant=? AND endpoint=?', t, endpoint)) fail(409, '每人最多 ' + LIMITS.subscriptions + ' 台设备接收推送');
        run('DELETE FROM push_subscriptions WHERE tenant=? AND endpoint=?', t, endpoint);
        run('INSERT INTO push_subscriptions(id,tenant,user,endpoint,p256dh,auth,label,created) VALUES(?,?,?,?,?,?,?,?)', id(), t, u.id, endpoint, p256dh, auth, text(b.label, 60), now());
        return { subscribed: true };
      }
      if (action === 'unsubscribe' && method === 'POST') {
        if (b.id) run('DELETE FROM push_subscriptions WHERE id=? AND tenant=? AND user=?', String(b.id), t, u.id);
        else run('DELETE FROM push_subscriptions WHERE tenant=? AND user=? AND endpoint=?', t, u.id, text(b.endpoint, 1000));
        return { unsubscribed: true };
      }
      if (action === 'test' && method === 'POST') {
        rate('push-test:' + u.id, 5);
        let sent = 0;
        const lang = prefs(t, u.id).lang;
        for (const sub of all('SELECT * FROM push_subscriptions WHERE tenant=? AND user=?', t, u.id)) if (await pushTo(t, sub, { title: pick(L3('知筑测试通知', '知筑のテスト通知', '知筑 test notice'), lang), body: pick(L3('能看到这条，说明推送已经接通。', 'これが見えればプッシュ通知は届いています。', 'If you see this, push works.'), lang), link: '/', tag: 'test' }, 'test')) sent++;
        return { sent };
      }
    }
    // The company's mail server and webhooks: the owner's business.
    if (section === 'company') {
      context.owner(m);
      if (!action && method === 'GET') return companyView(t);
      if (!action && method === 'PUT') {
        const before = company(t);
        if (b.revision !== before.revision) fail(409, '设置已被他人修改，请刷新后重试');
        const mail = b.mail === undefined ? before.mail : cleanMail(b.mail || {}, before.mail);
        const webhooks = b.webhooks === undefined ? before.webhooks : cleanHooks(b.webhooks, before.webhooks);
        run('INSERT INTO notify_company(tenant,mail,webhooks,revision,updated,updated_by) VALUES(?,?,?,1,?,?) ON CONFLICT(tenant) DO UPDATE SET mail=excluded.mail,webhooks=excluded.webhooks,revision=notify_company.revision+1,updated=excluded.updated,updated_by=excluded.updated_by', t, JSON.stringify(mail), JSON.stringify(webhooks), now(), u.id);
        audit(t, u.id, '修改通知设置：邮箱服务器 ' + (mail.enabled ? mail.host + ':' + mail.port : '未启用') + '，Webhook ' + webhooks.length + ' 个');
        return companyView(t);
      }
      if (action === 'digest' && method === 'PUT') {
        const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(b.time || '') ? b.time : fail(400, '晨报时间无效');
        run('INSERT INTO notify_digest(tenant,enabled,time) VALUES(?,?,?) ON CONFLICT(tenant) DO UPDATE SET enabled=excluded.enabled,time=excluded.time', t, b.enabled === false ? 0 : 1, time);
        audit(t, u.id, '修改晨报：' + (b.enabled === false ? '关闭，插件提醒随时发' : '每天 ' + time + ' 汇总发不紧急的插件提醒'));
        if (b.enabled === false) later(() => sendDigests());
        return companyView(t);
      }
      if (action === 'test-mail' && method === 'POST') {
        rate('notify-test-mail:' + t, 5);
        const to = get('SELECT email FROM users WHERE id=?', u.id)?.email;
        try { await sendMail(t, to, '知筑测试邮件 / テストメール', '这是知筑的测试邮件，能收到说明邮箱服务器设置正确。\nこれは知筑のテストメールです。届いていれば設定は正しく動いています。'); }
        catch (error) { if (error?.status) throw error; fail(502, '测试邮件发送失败：' + text(error?.message || error, 200)); }
        return { sent: to };
      }
      if (action === 'test-webhook' && method === 'POST') {
        rate('notify-test-hook:' + t, 10);
        const hook = company(t).webhooks.find((h) => h.id === b.id) || fail(404, '没有这个 Webhook');
        const ok = await webhook(t, hook, { kind: 'alert', title: L3('知筑测试通知', '知筑のテスト通知', '知筑 test notice'), body: '', link: '/', created: now() });
        if (!ok) fail(502, 'Webhook 没有收下测试消息，请看下面的发送记录');
        return { sent: true };
      }
    }
    fail(404, '接口不存在');
  }

  return { notify, settle, attach, pluginEvent, routes, prefs, pushKeys, sendDigests, close: () => clearInterval(digestTimer) };
}
