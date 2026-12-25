// Tax for the simple books (China VAT, Japan consumption tax): the program's arithmetic, the filing dates, the
// page's API, the assistant's tool and the reminders. Fictional data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lineTax, jpTransitionalShare, taxIdProblem, periodSummary, deadlines, textOf, jpHoliday } from '../plugins/finance/public/tax.js';
import { harness, until } from './helpers/agent.mjs';

test('税额计算：日本含税/不含税取整到日元，中国到分；インボイス过渡措置的抵扣比例按日期', () => {
  assert.deepEqual(lineTax('JP', 11000, 10, true), { net: 10000, tax: 1000, gross: 11000 });
  assert.deepEqual(lineTax('JP', 1080, 8, true), { net: 1000, tax: 80, gross: 1080 });
  assert.deepEqual(lineTax('JP', 999, 10, false), { net: 999, tax: 99, gross: 1098 });
  assert.deepEqual(lineTax('CN', 11300, 13, true), { net: 10000, tax: 1300, gross: 11300 });
  assert.deepEqual(lineTax('CN', 100, 6, true), { net: 94.34, tax: 5.66, gross: 100 });
  assert.deepEqual(lineTax('CN', 500, 0, true), { net: 500, tax: 0, gross: 500 });
  assert.deepEqual(['2026-09-30', '2026-10-01', '2028-09-30', '2028-10-01', '2030-10-01', '2031-10-01'].map(jpTransitionalShare), [80, 70, 70, 50, 30, 0]);
  assert.deepEqual([taxIdProblem('JP', 'T1234567890123'), taxIdProblem('JP', '1234567890123'), taxIdProblem('JP', 't1234567890123')], ['', 'jp_format', '']);
  assert.deepEqual([taxIdProblem('CN', '91350100M000100Y43'), taxIdProblem('CN', '91350100M000100Y4'), taxIdProblem('CN', '91350100I000100Y43')], ['', 'cn_format', 'cn_format']);
});

test('按期汇总：中国一般纳税人/小规模（起征点），日本本则课税（未登录的对方按过渡比例）/免税', () => {
  const e = (id, kind, day, amount, tax) => ({ id, kind, day, amount, tax });
  const cn = [
    e('a', 'income', '2026-12-02', 113000, { rate: 13 }),
    e('b', 'expense', '2026-12-05', 56500, { rate: 13, invoiceNo: '26112000000000000001' }),
    e('c', 'expense', '2026-12-06', 10600, { rate: 6 }),
    e('d', 'expense', '2026-12-07', 1130, { rate: 13, invoiceNo: 'P-1', deductible: false }),
    e('x', 'income', '2026-11-30', 999999, { rate: 13 }),
  ];
  const g = periodSummary({ country: 'CN', type: 'general' }, cn, '2026-12-01', '2026-12-31');
  assert.deepEqual([g.sales, g.salesTax, g.inputTax, g.deductible, g.estimate], [100000, 13000, 7230, 6500, 6500]);
  assert.deepEqual(g.problems.map((p) => [p.id, p.code]), [['c', 'cn_no_invoice'], ['d', 'cn_not_deductible']]);
  assert.deepEqual(g.notes, ['cn_general']);
  const small = (amount) => periodSummary({ country: 'CN', type: 'small' }, [e('s', 'income', '2026-12-10', amount, { rate: 1 })], '2026-12-01', '2026-12-31');
  assert.deepEqual([small(50500).estimate, small(50500).notes], [0, ['cn_small_exempt']]);
  assert.deepEqual([small(151500).estimate, small(151500).notes], [1500, ['cn_small_due']]);
  const q = periodSummary({ country: 'CN', type: 'small' }, [e('s', 'income', '2026-11-10', 252500, { rate: 1 })], '2026-10-01', '2026-12-31');
  assert.equal(q.estimate, 0); // 250,000 in a quarter is under 300,000
  const jp = [
    e('a', 'income', '2026-12-01', 1100000, { rate: 10 }),
    e('b', 'expense', '2026-12-02', 550000, { rate: 10, partyTaxId: 'T1234567890123' }),
    e('c', 'expense', '2026-12-03', 110000, { rate: 10 }),
    e('d', 'expense', '2026-12-04', 10800, { rate: 8, partyTaxId: 'T12345' }),
  ];
  const j = periodSummary({ country: 'JP', type: 'taxable' }, jp, '2026-12-01', '2026-12-31');
  assert.deepEqual([j.salesTax, j.inputTax, j.deductible, j.estimate], [100000, 60800, 50000 + 7000 + 560, 100000 - 57560]);
  assert.deepEqual(j.problems.map((p) => [p.id, p.code, p.share]), [['c', 'jp_not_registered', 70], ['d', 'jp_not_registered', 70], ['d', 'jp_format', undefined]]);
  assert.deepEqual(periodSummary({ country: 'JP', type: 'exempt' }, jp, '2026-12-01', '2026-12-31').estimate, 0);
});

test('申报期限：中国按月/季度、公司和个体户不同；日本法人决算后两个月、源泉每月或半年一次、周末顺延到周一', () => {
  const pick = (list) => list.map((d) => [d.day, d.code, d.period]);
  assert.deepEqual(pick(deadlines({ country: 'CN', type: 'general', payroll: true }, '2026-12-13', 40)), [['2026-12-15', 'cn_iit', '2026-11'], ['2026-12-15', 'cn_vat', '2026-11'], ['2027-01-15', 'cn_cit_q', '2026-Q4'], ['2027-01-15', 'cn_iit', '2026-12'], ['2027-01-15', 'cn_vat', '2026-12']]);
  assert.deepEqual(pick(deadlines({ country: 'CN', type: 'small', period: 'quarter', entity: 'individual' }, '2026-12-13', 120)), [['2027-01-15', 'cn_iit_business_q', '2026-Q4'], ['2027-01-15', 'cn_vat_q', '2026-Q4'], ['2027-03-31', 'cn_iit_business', '2026']]);
  assert.ok(pick(deadlines({ country: 'CN', type: 'general' }, '2027-05-01', 40)).some(([day, code]) => day === '2027-05-31' && code === 'cn_cit_year'));
  const jp = deadlines({ country: 'JP', type: 'taxable', entity: 'company', fiscalEnd: 3, payroll: true }, '2027-03-01', 100);
  assert.deepEqual(pick(jp), [['2027-03-10', 'jp_withholding', '2027-02'], ['2027-04-12', 'jp_withholding', '2027-03'], ['2027-05-10', 'jp_withholding', '2027-04'], ['2027-05-31', 'jp_consumption', '2027-03'], ['2027-05-31', 'jp_corporate', '2027-03']]);
  assert.equal(jp[1].nominal, '2027-04-10'); // a Saturday
  assert.deepEqual(pick(deadlines({ country: 'JP', type: 'exempt', entity: 'company', fiscalEnd: 12 }, '2026-12-13', 90)), [['2027-03-01', 'jp_corporate', '2026-12']]); // Feb 28 2027 is a Sunday
  assert.deepEqual(pick(deadlines({ country: 'JP', type: 'taxable', entity: 'individual', payroll: true, withholdingSpecial: true }, '2026-12-13', 120)), [['2027-01-20', 'jp_withholding_half', '2026-07〜12'], ['2027-03-15', 'jp_income', '2026'], ['2027-03-31', 'jp_consumption_individual', '2026']]);
  assert.match(textOf('jp_consumption', 'ja'), /消費税/);
  // Holidays: Coming-of-Age Day 2027 is Monday January 11, so the January 10 (Sunday) deadline moves to the 12th.
  assert.deepEqual(pick(deadlines({ country: 'JP', type: 'taxable', payroll: true, fiscalEnd: 3 }, '2026-12-13', 40)), [['2027-01-12', 'jp_withholding', '2026-12']]);
  assert.deepEqual(['2026-05-06', '2026-09-22', '2027-03-22', '2026-12-29', '2027-01-04'].map(jpHoliday), [true, true, true, false, false]);
});

test('记账里的税务：设置、记税、按期汇总、导出、助手工具、只给能看账的人、申报提醒只发一次', async (t) => {
  const h = await harness(t, { grounded: false, app: { timing: { financeRemindMs: 100 } } });
  await h.call('owner', h.base + '/plugins/finance', 'PUT', { revision: 0, enabled: true });
  const at = h.base + '/finance';
  const [cash] = await h.call('owner', at + '/accounts', 'POST', { name: '现金', kind: 'cash' });
  // Off by default: entries take no tax.
  assert.deepEqual((await h.call('owner', at)).settings.tax, { country: '' });
  await h.call('owner', at + '/settings', 'PUT', { tax: { country: 'XX' } }, 400);
  await h.call('owner', at + '/settings', 'PUT', { tax: { country: 'JP', type: 'general' } }, 400);
  const set = await h.call('owner', at + '/settings', 'PUT', { currency: 'JPY', tax: { country: 'JP', type: 'taxable', fiscalEnd: 3, payroll: true, remindDays: 7 } });
  assert.deepEqual(set.tax, { country: 'JP', type: 'taxable', entity: 'company', fiscalEnd: 3, payroll: true, withholdingSpecial: false, period: 'month', remindDays: 7 });
  const day = new Date().toLocaleDateString('sv-SE'), month = day.slice(0, 7);
  const sale = await h.call('owner', at + '/entries', 'POST', { kind: 'income', amount: 110000, category: '销售收入', account: cash.id, party: '虚构商事', day, tax: { rate: 10, invoiceNo: 'INV-001' } });
  assert.deepEqual([sale.tax.rate, sale.tax.tax, sale.tax.net, sale.tax.included], [10, 10000, 100000, true]);
  await h.call('owner', at + '/entries', 'POST', { kind: 'expense', amount: 55000, category: '采购', account: cash.id, party: '登録済み仕入先', day, tax: { rate: 10, partyTaxId: 't1234567890123' } });
  await h.call('owner', at + '/entries', 'POST', { kind: 'expense', amount: 11000, category: '采购', account: cash.id, party: '免税の外注先', day, tax: { rate: 10 } });
  await h.call('owner', at + '/entries', 'POST', { kind: 'expense', amount: 3000, category: '办公', account: cash.id, day });
  await h.call('owner', at + '/entries', 'POST', { kind: 'expense', amount: 100, category: '办公', account: cash.id, day, tax: { rate: 13 } }, 400);
  await h.call('owner', at + '/entries', 'POST', { kind: 'expense', amount: 100, category: '办公', account: cash.id, day, tax: { rate: 10, partyTaxId: 'T99' } }, 400);
  const v = await h.call('owner', at + '/tax?period=' + month);
  const share = day <= '2028-09-30' ? 70 : 50;
  assert.deepEqual([v.summary.salesTax, v.summary.inputTax, v.summary.deductible, v.summary.untaxed], [10000, 6000, 5000 + Math.floor(1000 * share / 100), 1]);
  assert.equal(v.summary.problems[0].party, '免税の外注先');
  assert.ok(v.deadlines.length > 0 && v.deadlines.every((d) => d.day >= day));
  await h.call('owner', at + '/tax?period=2026-13', 'GET', undefined, 400);
  assert.equal((await h.call('owner', at + '/tax?period=' + day.slice(0, 4) + '-Q' + Math.ceil(Number(day.slice(5, 7)) / 3))).summary.salesTax, 10000);
  const csv = (await h.call('owner', at + '/export?month=' + month)).csv;
  assert.match(csv.split('\r\n')[0], /税率%,税额,不含税金额,含税,发票号,对方税号\/登记号/);
  assert.match(csv, /T1234567890123/);
  // Only who may see the books.
  await h.call('member', at + '/tax?period=' + month, 'GET', undefined, 403);
  // The assistant's tool: the program's numbers and a caution.
  const tool = (await h.call('owner', h.base + '/plugins/finance/tools/finance_tax', 'POST', { arguments: { period: month } })).result;
  assert.deepEqual([tool.enabled, tool.country, tool.outputTax, tool.estimatedTaxDue], [true, 'JP', 10000, 10000 - tool.deductibleInputTax]);
  assert.match(tool.caution, /不是纳税申报表/);
  // Reminders: within a week of a date, once per date and stage, to the owner (checked every 100 ms here).
  const soon = deadlines(set, day, 7);
  const told = async () => (await h.call('owner', h.base + '/notifications')).items.filter((n) => n.link === '/plugins/finance/index.html#tax');
  if (soon.length) {
    await until(async () => (await told()).length >= 1);
    await new Promise((r) => setTimeout(r, 400));
    const list = await told();
    assert.equal(new Set(list.map((n) => n.title['zh-CN'])).size, list.length);
    assert.ok(list.length <= soon.length * 2);
    assert.deepEqual((await h.call('member', h.base + '/notifications')).items.filter((n) => n.link === '/plugins/finance/index.html#tax'), []);
  } else {
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(await told(), []);
  }
  // Switching tax off keeps what was recorded.
  await h.call('owner', at + '/settings', 'PUT', { tax: { country: '' } });
  assert.equal((await h.call('owner', at + '/tax?period=' + month)).summary, null);
});
