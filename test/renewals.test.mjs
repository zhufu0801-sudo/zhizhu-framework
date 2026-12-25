// 到期与更新 (docs/RENEWALS.md): the model quota, things with an end date, content that has to be checked again.
// Temporary database; the provider's balance and the site certificate are stand-ins handed to the service.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { harness, fakeModel } from './helpers/agent.mjs';
import { dueOf, stageFor, levelOf, daysBetween, localDay } from '../modules/renewals/service.mjs';

const day = (n) => new Date(Date.parse(localDay() + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const notices = (h, tenant = h.tenant) => h.db().prepare("SELECT title,body FROM notifications WHERE tenant=? AND link='/renewals' ORDER BY rowid").all(tenant).map((n) => [JSON.parse(n.title)['zh-CN'], n.body]);

test('规则：到期日怎么算、到了哪一档提醒、按剩余天数分级', () => {
  assert.equal(dueOf({ kind: 'expiry', due: '2027-01-31' }), '2027-01-31');
  assert.equal(dueOf({ kind: 'refresh', checked: '2026-12-15', everyDays: 90 }), '2027-03-15');
  assert.equal(dueOf({ kind: 'refresh', checked: '', everyDays: 90 }), '');
  assert.equal(daysBetween('2026-12-16', '2027-01-15'), 30);
  // The nearest lead time reached; nothing before the first; 0 on the day; -1 once over.
  assert.deepEqual([45, 30, 29, 8, 7, 2, 1, 0, -1, -40].map((n) => stageFor(n, [30, 7, 1])), [null, 30, 30, 30, 7, 7, 1, 0, -1, -1]);
  assert.deepEqual([null, -1, 0, 7, 8, 30, 31].map(levelOf), ['unknown', 'overdue', 'soon', 'soon', 'near', 'near', 'ok']);
});

test('登记到期日和要更新的内容：到了提醒的那一档通知管理员一次；续期或核对后按新的日期重新算', async (t) => {
  const h = await harness(t, { grounded: false });
  const R = h.base + '/renewals';
  const empty = await h.call('owner', R);
  assert.deepEqual([empty.items, empty.budget.enabled, empty.balance.state, empty.settings.budgetWarnPercent, empty.today], [[], false, 'no_model', 80, localDay()]);

  const key = (await h.call('owner', R, 'POST', { kind: 'expiry', category: 'api_key', name: 'DeepSeek API 密钥', note: '在服务商后台重新生成', due: day(5) })).id;
  const server = (await h.call('owner', R, 'POST', { kind: 'expiry', category: 'server', name: '云服务器', due: day(200) })).id;
  const trial = (await h.call('owner', R, 'POST', { kind: 'expiry', category: 'subscription', name: 'ERP 试用', due: day(-2), leads: [3] })).id;
  const prices = (await h.call('owner', R, 'POST', { kind: 'refresh', category: 'data', name: '供应商价格表', checked: day(-80), everyDays: 90 })).id;
  let view = await h.call('owner', R);
  // Sorted by what is nearest; each says when it is next due and how far that is.
  assert.deepEqual(view.items.map((i) => [i.name, i.nextDue, i.daysLeft, i.level]), [['ERP 试用', day(-2), -2, 'overdue'], ['DeepSeek API 密钥', day(5), 5, 'soon'], ['供应商价格表', day(10), 10, 'near'], ['云服务器', day(200), 200, 'ok']]);
  assert.deepEqual(notices(h), []);

  // The check sends what is due: the expired trial, the key (7-day notice), the price list (30-day notice). Not the server.
  await h.call('owner', R + '/check', 'POST', {});
  assert.deepEqual(notices(h), [['已过期：ERP 试用', day(-2)], ['还有 5 天到期：DeepSeek API 密钥', day(5)], ['还有 10 天该更新：供应商价格表', day(10)]]);
  // Asked again, nothing is repeated.
  await h.call('owner', R + '/check', 'POST', {});
  assert.equal(notices(h).length, 3);
  // The status page lists what is within a week or over.
  const issues = (await h.call('owner', h.base + '/start')).issues.filter((i) => i.code === 'renewal_due');
  assert.deepEqual(issues.map((i) => [i.level, i.params.name, i.params.days, i.params.refresh, i.link]), [['bad', 'ERP 试用', -2, false, '/renewals'], ['warn', 'DeepSeek API 密钥', 5, false, '/renewals']]);

  // Renewed: the new date has to be later; the count starts again from it.
  await h.call('owner', R + '/' + key + '/done', 'POST', { due: day(5) }, 400);
  await h.call('owner', R + '/' + key + '/done', 'POST', {}, 400);
  await h.call('owner', R + '/' + key + '/done', 'POST', { due: day(365) });
  // Checked again today: the next update is a full interval away.
  await h.call('owner', R + '/' + prices + '/done', 'POST', {});
  await h.call('owner', R + '/' + trial, 'DELETE');
  view = await h.call('owner', R);
  assert.deepEqual(view.items.map((i) => [i.name, i.daysLeft]), [['供应商价格表', 90], ['云服务器', 200], ['DeepSeek API 密钥', 365]]);
  assert.equal(view.items[0].checked, localDay());
  await h.call('owner', R + '/check', 'POST', {});
  assert.equal(notices(h).length, 3);
  // An item brought close again (its date edited) is announced for its new date.
  const row = view.items.find((i) => i.id === server);
  await h.call('owner', R + '/' + server, 'PUT', { revision: row.revision, kind: 'expiry', category: 'server', name: '云服务器', due: day(1) });
  await h.call('owner', R + '/' + server, 'PUT', { revision: row.revision, kind: 'expiry', category: 'server', name: '云服务器', due: day(1) }, 409);
  await h.call('owner', R + '/check', 'POST', {});
  assert.deepEqual(notices(h).at(-1), ['还有 1 天到期：云服务器', day(1)]);

  const audit = h.db().prepare("SELECT action FROM audits WHERE tenant=? AND (action LIKE '%到期与更新%' OR action LIKE '已续期%' OR action LIKE '已更新%') ORDER BY rowid").all(h.tenant).map((x) => x.action);
  assert.ok(audit.includes('登记到期与更新项目：DeepSeek API 密钥（到期日 ' + day(5) + '）'));
  assert.ok(audit.includes('已续期：DeepSeek API 密钥（' + day(5) + ' → ' + day(365) + '）'));
  assert.ok(audit.some((a) => a.startsWith('已更新：供应商价格表')) && audit.includes('删除到期与更新项目：ERP 试用'));
});

test('额度：预算用到设定的比例提前提醒一次；能查余额的服务商显示余额，低于提醒线或不能调用时通知；查不了的照实说', async (t) => {
  const model = await fakeModel(t);
  const asked = [];
  let answer = { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }] };
  const h = await harness(t, { grounded: false, app: { renewalOptions: { fetchBalance: async (host, key) => { asked.push([host, key]); if (answer instanceof Error) throw answer; return answer; } } } });
  const R = h.base + '/renewals';
  // A model whose provider cannot be asked: said plainly, nothing is called.
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'compatible', baseUrl: model.url, model: 'fixture', apiKey: 'fixture-key-123' });
  assert.equal((await h.call('owner', R)).balance.state, 'unsupported');
  assert.deepEqual(asked, []);

  // The daily budget: 85% used with the notice at 80% → one notice today, and the status page says so.
  const budget = await h.call('owner', h.base + '/budget');
  await h.call('owner', h.base + '/budget', 'PUT', { revision: budget.settings.revision, enabled: true, dailyTokens: 100000, reserveTokens: 6000, dailyMicros: 10000000, microsPerThousand: 1000 });
  h.db().prepare("INSERT INTO budget_holds VALUES('hold-1',?,?,?,?,'settled')").run(h.tenant, localDay(), 85000, 85000);
  const seen = await h.call('owner', R + '/check', 'POST', {});
  assert.deepEqual([seen.budget.enabled, seen.budget.percent, seen.budget.usedTokens, seen.budget.dailyTokens], [true, 85, 85000, 100000]);
  assert.deepEqual(notices(h).map((n) => n[0]), ['今天的模型用量预算已用到 85%']);
  await h.call('owner', R + '/check', 'POST', {});
  assert.equal(notices(h).length, 1);
  assert.deepEqual((await h.call('owner', h.base + '/start')).issues.filter((i) => i.code === 'budget_near').map((i) => i.params.percent), [85]);
  // With the notice switched off (0) nothing more is said about the budget.
  const s = (await h.call('owner', R)).settings;
  await h.call('owner', R + '/settings', 'PUT', { revision: s.revision, budgetWarnPercent: 120, balanceWarn: null }, 400);
  await h.call('owner', R + '/settings', 'PUT', { revision: s.revision, budgetWarnPercent: 0, balanceWarn: 50, balanceCurrency: 'cny' });
  await h.call('owner', R + '/settings', 'PUT', { revision: s.revision, budgetWarnPercent: 0, balanceWarn: 50 }, 409);
  assert.deepEqual((await h.call('owner', h.base + '/start')).issues.filter((i) => i.code === 'budget_near'), []);

  // DeepSeek: asked at its own address with the company's key; the balance is shown; above the line nobody is told.
  const stored = JSON.parse(h.db().prepare('SELECT model FROM tenants WHERE id=?').get(h.tenant).model);
  h.db().prepare('UPDATE tenants SET model=? WHERE id=?').run(JSON.stringify({ ...stored, mode: 'cloud', baseUrl: 'https://api.deepseek.com/v1' }), h.tenant);
  let view = await h.call('owner', R + '/check', 'POST', {});
  assert.deepEqual(asked, [['api.deepseek.com', 'fixture-key-123']]);
  assert.deepEqual([view.balance.state, view.balance.available, view.balance.balances], ['ok', true, [{ currency: 'CNY', total: 110 }]]);
  assert.equal(notices(h).length, 1);
  // The page read again within the hour does not ask the provider again.
  await h.call('owner', R);
  assert.equal(asked.length, 1);
  // Below the line: one notice for the day. The key is in no answer and no notice.
  answer = { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '12.50' }] };
  view = await h.call('owner', R + '/check', 'POST', {});
  await h.call('owner', R + '/check', 'POST', {});
  assert.deepEqual(notices(h).slice(1).map((n) => n[0]), ['模型服务商的账户余额低于提醒线：12.5 CNY']);
  assert.deepEqual((await h.call('owner', h.base + '/start')).issues.filter((i) => i.code === 'balance_low').map((i) => [i.level, i.params.kind, i.params.total]), [['bad', 'low', 12.5]]);
  assert.equal(JSON.stringify(view).includes('fixture-key-123'), false);
  // The account can no longer make calls: said once, urgently.
  answer = { is_available: false, balance_infos: [{ currency: 'CNY', total_balance: '0.00' }] };
  await h.call('owner', R + '/check', 'POST', {});
  assert.equal(notices(h).at(-1)[0], '模型服务商的账户余额不足，已不能调用');
  // The provider cannot be reached, or refuses the key: shown as not read, with the status only; no notice.
  const before = notices(h).length;
  answer = Object.assign(Error('HTTP 401'));
  view = await h.call('owner', R + '/check', 'POST', {});
  assert.deepEqual([view.balance.state, view.balance.problem], ['failed', 'HTTP 401']);
  answer = Error('getaddrinfo ENOTFOUND sk-should-not-leak');
  view = await h.call('owner', R + '/check', 'POST', {});
  assert.deepEqual([view.balance.state, view.balance.problem], ['failed', 'unreachable']);
  assert.equal(notices(h).length, before);
});

test('余额提醒的默认：没有自己设提醒线时，余额用掉 80% 提醒；充值或换了账户后从新的数额重新算；自己设了线就按线；设成 0 不提醒', async (t) => {
  const model = await fakeModel(t);
  let answer;
  const balance = (cny, more = []) => { answer = { is_available: true, balance_infos: [...more, { currency: 'CNY', total_balance: String(cny) }] }; };
  const h = await harness(t, { grounded: false, app: { renewalOptions: { fetchBalance: async () => answer } } });
  const R = h.base + '/renewals', check = () => h.call('owner', R + '/check', 'POST', {});
  const deepseek = async (apiKey) => {
    await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'compatible', baseUrl: model.url, model: 'fixture', apiKey });
    const stored = JSON.parse(h.db().prepare('SELECT model FROM tenants WHERE id=?').get(h.tenant).model);
    h.db().prepare('UPDATE tenants SET model=? WHERE id=?').run(JSON.stringify({ ...stored, mode: 'cloud', baseUrl: 'https://api.deepseek.com/v1' }), h.tenant);
  };
  const low = async () => (await h.call('owner', h.base + '/start')).issues.filter((i) => i.code === 'balance_low').map((i) => i.params.total);
  await deepseek('fixture-key-123');

  // Normal: a new company sets nothing. The first amount read is where "used" is counted from; the provider lists
  // an empty balance in another currency first, and that one is not the one that counts.
  balance(100, [{ currency: 'USD', total_balance: '0.00' }]);
  let view = await check();
  assert.deepEqual([view.settings.balanceWarn, view.settings.balanceWarnPercent], [null, 80]);
  assert.deepEqual([view.balanceLine.mode, view.balanceLine.currency, view.balanceLine.reference, view.balanceLine.line, view.balanceLine.percent], ['percent', 'CNY', 100, 20, 80]);
  // Edge: just above the line nothing is said; on the line (80% used) one notice, and the status page shows it.
  balance(20.01);
  await check();
  assert.deepEqual([notices(h).length, await low()], [0, []]);
  balance(20);
  await check();
  await check();
  assert.deepEqual(notices(h).map((n) => n[0]), ['模型服务商的账户余额已用掉 80%：还剩 20 CNY（从 100 起算）']);
  assert.deepEqual(await low(), [20]);
  // A top-up: counted again from the new amount, so nothing is low any more; 80% of the new amount is.
  balance(220);
  view = await check();
  assert.deepEqual([view.balanceLine.reference, view.balanceLine.line, await low()], [220, 44, []]);
  balance(60);
  view = await check();
  assert.deepEqual([view.balanceLine.reference, await low()], [220, []]);
  balance(44);
  await check();
  assert.deepEqual(await low(), [44]);
  // Another key (another account) with less in it: that is not "used"; counting starts from what it holds.
  await deepseek('fixture-key-456');
  balance(30);
  view = await check();
  assert.deepEqual([view.balanceLine.reference, view.balanceLine.line, await low()], [30, 6, []]);

  // The company's own line wins over the share; taking it away brings the share back.
  let s = view.settings;
  s = await h.call('owner', R + '/settings', 'PUT', { revision: s.revision, budgetWarnPercent: 80, balanceWarn: 50, balanceCurrency: 'CNY' });
  view = await h.call('owner', R);
  assert.deepEqual([view.balanceLine.mode, view.balanceLine.line, s.balanceWarnPercent, await low()], ['line', 50, 80, [30]]);
  s = await h.call('owner', R + '/settings', 'PUT', { revision: s.revision, budgetWarnPercent: 80, balanceWarn: null, balanceWarnPercent: 50 });
  view = await h.call('owner', R);
  assert.deepEqual([view.balanceLine.mode, view.balanceLine.line, await low()], ['percent', 15, []]);
  // Switched off: no line at all. The account that can no longer make calls is still said.
  s = await h.call('owner', R + '/settings', 'PUT', { revision: s.revision, budgetWarnPercent: 80, balanceWarn: null, balanceWarnPercent: 0 });
  balance(0.5);
  view = await check();
  assert.deepEqual([view.balanceLine.mode, await low()], ['off', []]);
  answer = { is_available: false, balance_infos: [{ currency: 'CNY', total_balance: '0.00' }] };
  await check();
  assert.equal(notices(h).at(-1)[0], '模型服务商的账户余额不足，已不能调用');
  // Refused: a share outside 0–99 or not a whole number; anyone but an owner.
  for (const balanceWarnPercent of [100, -1, 12.5, '80']) await h.call('owner', R + '/settings', 'PUT', { revision: s.revision, budgetWarnPercent: 80, balanceWarn: null, balanceWarnPercent }, 400);
  await h.call('member', R + '/settings', 'PUT', { revision: s.revision, budgetWarnPercent: 80, balanceWarn: null, balanceWarnPercent: 10 }, 403);
});

test('自动的项目：网站证书的到期日自己读；扩展登记的内容出现在同一张表里，扩展停用就没有了；扩展给的内容不合格的不收', async (t) => {
  const packs = fs.mkdtempSync(path.join(os.tmpdir(), 'renew-packs-'));
  t.after(() => fs.rmSync(packs, { recursive: true, force: true }));
  const dir = path.join(packs, 'fixture-stale');
  fs.mkdirSync(path.join(dir, 'public'), { recursive: true });
  const T = (x) => ({ 'zh-CN': x, ja: x, en: x });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ manifest: 1, name: 'fixture-stale', version: '1.0.0', engine: '>=0.19.0 <1.0.0', type: 'feature', title: T('示例价目扩展'), description: T('测试用'), resources: ['fixturestale'], assets: ['index.html'], pages: [{ asset: 'index.html', audience: 'member', title: T('页') }], tools: [] }));
  fs.writeFileSync(path.join(dir, 'public', 'index.html'), '<!doctype html><title>x</title>');
  fs.writeFileSync(path.join(dir, 'plugin.mjs'), `export function install() { return { routes: { fixturestale: () => ({}) },
    renewals: ({ tenant }) => [
      { id: 'prices', title: { 'zh-CN': '公开价格（示例）', ja: '公開価格（サンプル）', en: 'Published prices (sample)' }, checked: '${day(-100)}', everyDays: 90, note: '从网店抄的', link: '/plugins/fixture-stale/index.html' },
      { id: 'profile', title: '公司概要（示例）', checked: '${day(-10)}', everyDays: 180 },
      { id: 'Bad Id', title: 'x', checked: '${day(-1)}', everyDays: 30 },
      { id: 'nodate', title: 'x', checked: 'yesterday', everyDays: 30 },
      { id: 'never', title: 'x', checked: '${day(-1)}', everyDays: 0 },
      { id: 'evil', title: 'x', checked: '${day(-1)}', everyDays: 30, link: 'https://example.com/' },
      null,
    ] }; }`);
  let cert = day(20), certCalls = 0;
  const h = await harness(t, { grounded: false, app: { packsDir: packs, renewalOptions: { origin: 'https://zhizhu.example', certificate: async (host, port) => { certCalls++; if (cert instanceof Error) throw cert; assert.deepEqual([host, port], ['zhizhu.example', 443]); return cert; } } } });
  const R = h.base + '/renewals', P = h.base + '/plugins/packs';
  // The certificate is there without anyone adding it.
  let view = await h.call('owner', R);
  assert.deepEqual(view.items.map((i) => [i.id, i.source, i.nextDue, i.daysLeft, i.leads]), [['auto:certificate', 'auto', day(20), 20, [14, 7, 1]]]);
  await h.call('owner', R);
  assert.equal(certCalls, 1, 'read at most once an hour');
  // A later read that fails keeps the date read before and says so; it is not shown as expired.
  cert = Error('timeout');
  view = await h.call('owner', R + '/check', 'POST', {});
  assert.deepEqual([view.items[0].nextDue, view.items[0].problem], [day(20), 'timeout']);
  // It can be neither changed nor removed.
  await h.call('owner', R + '/auto:certificate', 'DELETE', undefined, 404);
  await h.call('owner', R + '/auto:certificate/done', 'POST', { due: day(400) }, 404);

  // The pack is plugged in but not switched on for this company: its items are not listed.
  const found = (await h.call('owner', P + '/scan', 'POST', {})).packs[0];
  await h.call('owner', P + '/fixture-stale/plug', 'POST', { digest: found.digest });
  assert.equal((await h.call('owner', R)).items.length, 1);
  await h.call('owner', h.base + '/plugins/fixture-stale', 'PUT', { revision: 0, enabled: true });
  view = await h.call('owner', R + '/check', 'POST', {});
  // Two well-formed items; the four malformed ones and the null are left out; the outside link is dropped.
  const mine = view.items.filter((i) => i.source === 'plugin');
  assert.deepEqual(mine.map((i) => [i.id, i.name.ja, i.checked, i.everyDays, i.daysLeft, i.level, i.link, i.plugin]), [
    ['plugin:fixture-stale:prices', '公開価格（サンプル）', day(-100), 90, -10, 'overdue', '/plugins/fixture-stale/index.html', 'fixture-stale'],
    ['plugin:fixture-stale:evil', 'x', day(-1), 30, 29, 'near', '', 'fixture-stale'],
    ['plugin:fixture-stale:profile', '公司概要（示例）', day(-10), 180, 170, 'ok', '', 'fixture-stale'],
  ]);
  assert.ok(notices(h).some((n) => n[0] === '该更新了：公开价格（示例）'));
  // "Checked today" is remembered for this company; the pack's own files are not touched.
  await h.call('owner', R + '/plugin:fixture-stale:prices/done', 'POST', {});
  assert.deepEqual((await h.call('owner', R)).items.find((i) => i.id === 'plugin:fixture-stale:prices').daysLeft, 90);
  await h.call('owner', R + '/plugin:fixture-stale:nothing/done', 'POST', {}, 404);
  // Switched off for the company (or taken out): its items leave the list.
  await h.call('owner', P + '/fixture-stale/unplug', 'POST', { confirm: 'fixture-stale' });
  assert.deepEqual((await h.call('owner', R)).items.map((i) => i.source), ['auto']);
});

test('权限和输入检查：只有管理员能看和改；别的企业看不到也改不了；日期、间隔、提前天数不对的不收', async (t) => {
  const h = await harness(t, { grounded: false });
  const R = h.base + '/renewals';
  const made = (await h.call('owner', R, 'POST', { kind: 'expiry', category: 'domain', name: '域名', due: day(40) })).id;
  for (const [method, route, body] of [['GET', R], ['POST', R, { kind: 'expiry', category: 'domain', name: 'x', due: day(3) }], ['DELETE', R + '/' + made], ['POST', R + '/check', {}], ['PUT', R + '/settings', { revision: 0, budgetWarnPercent: 50, balanceWarn: null }]])
    await h.call('member', route, method, body, 403);
  // Another company on the same server: its own empty list; the first company's item is not there to change.
  await h.call('other', '/register', 'POST', { email: 'other@agent.test', password: 'test-password-123', name: 'other', company: 'second company' });
  const second = '/workspaces/' + (await h.call('other', '/me')).workspaces[0].id + '/renewals';
  assert.deepEqual((await h.call('other', second)).items, []);
  await h.call('other', second + '/' + made, 'DELETE', undefined, 404);
  await h.call('other', second + '/' + made + '/done', 'POST', { due: day(400) }, 404);
  await h.call('other', R, 'GET', undefined, 403);
  assert.equal((await h.call('owner', R)).items.length, 1);

  const bad = (body, pattern) => h.call('owner', R, 'POST', body, 400).then((r) => assert.match(r.error, pattern));
  await bad({ kind: 'expiry', category: 'domain', name: '域名', due: '2027-02-30' }, /到期日/);
  await bad({ kind: 'expiry', category: 'domain', name: '域名', due: '明年' }, /到期日/);
  await bad({ kind: 'expiry', category: 'secret', name: '域名', due: day(3) }, /类别/);
  await bad({ kind: 'lease', category: 'domain', name: '域名', due: day(3) }, /类型/);
  await bad({ kind: 'expiry', category: 'domain', name: '', due: day(3) }, /./);
  await bad({ kind: 'refresh', category: 'data', name: '价格', checked: day(3), everyDays: 30 }, /不能晚于今天/);
  await bad({ kind: 'refresh', category: 'data', name: '价格', checked: day(-3), everyDays: 0 }, /更新间隔/);
  await bad({ kind: 'expiry', category: 'domain', name: '域名', due: day(3), leads: [0, 7] }, /提前几天/);
  await bad({ kind: 'expiry', category: 'domain', name: '域名', due: day(3), leads: [7, 7] }, /提前几天/);
  // An expiry already in the past may be entered (it is simply shown as over).
  await h.call('owner', R, 'POST', { kind: 'expiry', category: 'subscription', name: '旧试用', due: day(-30), leads: [14, 3] });
  assert.deepEqual((await h.call('owner', R)).items.map((i) => [i.name, i.level, i.leads]), [['旧试用', 'overdue', [14, 3]], ['域名', 'ok', [30, 7, 1]]]);
});
