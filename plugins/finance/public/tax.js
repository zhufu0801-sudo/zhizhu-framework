// Tax for the simple books: China (增值税) and Japan (消費税), chosen per company like the currency.
// Everything here is plain arithmetic on what was recorded, done by the program, never by the model. It is an
// estimate to talk over with the company's accountant or 税理士, not a tax return: special schemes (简易计税的
// 差额征税, 簡易課税, 2割特例/3割特例, 免税项目) are named but not worked out.
// Rules as of December 2026, checked against official sources (see docs/TAX.md for each one and where it is from).

export const COUNTRIES = Object.freeze(['CN', 'JP']);
export const TYPES = Object.freeze({
  CN: ['general', 'small'], // 一般纳税人 / 小规模纳税人
  JP: ['taxable', 'exempt'], // 課税事業者（本則課税）/ 免税事業者
});
export const ENTITIES = Object.freeze(['company', 'individual']); // 法人 / 個人事業主・个体工商户
// The rates a line can carry. CN: 13/9/6 for general taxpayers, 3 and 1 (3% reduced to 1% until 2027-12-31) for
// small-scale ones, 0 for exports and exempt sales. JP: 10 standard, 8 reduced (food, newspapers), 0 for exports.
export const RATES = Object.freeze({ CN: [13, 9, 6, 3, 1, 0], JP: [10, 8, 0] });
export const DEFAULT_RATE = Object.freeze({ CN: { general: 13, small: 1 }, JP: { taxable: 10, exempt: 10 } });

// A purchase from someone who is not a registered invoice issuer (適格請求書発行事業者): the share of its tax that
// may still be deducted, by the day of the purchase (令和8年度税制改正: 80 → 70 → 50 → 30 → 0).
export function jpTransitionalShare(day) {
  if (day <= '2026-09-30') return 80;
  if (day <= '2028-09-30') return 70;
  if (day <= '2030-09-30') return 50;
  if (day <= '2031-09-30') return 30;
  return 0;
}

// The tax in one line. included: the amount already contains the tax (税込/含税). JP rounds down to the yen (one
// rounding per invoice and rate, as most invoices do); CN to the fen.
export function lineTax(country, amount, rate, included = true) {
  if (!(amount > 0) || !(rate > 0)) return { net: round2(amount || 0), tax: 0, gross: round2(amount || 0) };
  if (country === 'JP') {
    const tax = included ? Math.floor((amount * rate) / (100 + rate)) : Math.floor((amount * rate) / 100);
    const gross = included ? amount : amount + tax;
    return { net: gross - tax, tax, gross };
  }
  const tax = round2(included ? (amount * rate) / (100 + rate) : (amount * rate) / 100);
  const gross = round2(included ? amount : amount + tax);
  return { net: round2(gross - tax), tax, gross };
}
const round2 = (n) => Math.round(n * 100) / 100;

// Registration numbers: JP 登録番号 is "T" and 13 digits; CN 统一社会信用代码 is 18 characters from its own alphabet.
const CN_CODE = /^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/;
export function taxIdProblem(country, value) {
  const v = String(value || '').trim().toUpperCase();
  if (!v) return '';
  if (country === 'JP') return /^T\d{13}$/.test(v) ? '' : 'jp_format';
  if (country === 'CN') return CN_CODE.test(v) ? '' : 'cn_format';
  return '';
}
export const normalTaxId = (value) => String(value || '').trim().toUpperCase().replace(/\s+/g, '');

// One month (or quarter) of recorded entries → what the tax would roughly be. entries: [{ kind, day, amount, tax:
// { rate, included, invoiceNo, partyTaxId, deductible } }], each income or expense; transfers are left out.
export function periodSummary(settings, entries, from, to) {
  const { country, type } = settings;
  const inPeriod = entries.filter((e) => e.kind !== 'transfer' && e.day >= from && e.day <= to);
  let sales = 0, salesTax = 0, purchases = 0, inputTax = 0, deductible = 0;
  const byRate = new Map(), problems = [];
  for (const e of inPeriod) {
    const t = e.tax || {}, rate = Number(t.rate) || 0, line = lineTax(country, e.amount, rate, t.included !== false);
    const key = e.kind + ':' + rate;
    const slot = byRate.get(key) || { kind: e.kind, rate, net: 0, tax: 0 };
    slot.net += line.net; slot.tax += line.tax; byRate.set(key, slot);
    if (e.kind === 'income') { sales += line.net; salesTax += line.tax; continue; }
    purchases += line.net; inputTax += line.tax;
    if (!line.tax) continue;
    if (country === 'CN') {
      // Input VAT counts only with a deductible invoice (增值税专用发票 or a 数电票 that allows deduction).
      if (t.invoiceNo && t.deductible !== false) deductible += line.tax;
      else problems.push({ id: e.id, day: e.day, code: t.invoiceNo ? 'cn_not_deductible' : 'cn_no_invoice', tax: line.tax });
    } else {
      if (t.partyTaxId && !taxIdProblem('JP', t.partyTaxId)) deductible += line.tax;
      else {
        const share = jpTransitionalShare(e.day);
        deductible += Math.floor((line.tax * share) / 100);
        problems.push({ id: e.id, day: e.day, code: 'jp_not_registered', share, tax: line.tax });
      }
    }
  }
  for (const e of inPeriod) {
    const id = e.tax?.partyTaxId;
    if (id && taxIdProblem(country, id)) problems.push({ id: e.id, day: e.day, code: taxIdProblem(country, id) });
  }
  const out = {
    country, type, from, to,
    sales: round2(sales), salesTax: round2(salesTax), purchases: round2(purchases), inputTax: round2(inputTax), deductible: round2(country === 'JP' ? Math.floor(deductible) : deductible),
    rates: [...byRate.values()].map((s) => ({ ...s, net: round2(s.net), tax: round2(s.tax) })).sort((a, b) => a.kind.localeCompare(b.kind) || b.rate - a.rate),
    problems,
    notes: [],
  };
  if (country === 'CN' && type === 'small') {
    // 小规模纳税人: tax on sales at the levy rate, no input deduction; at most 100,000 a month (300,000 a quarter)
    // of sales is exempt until 2027-12-31 (财政部 税务总局公告2026年第10号).
    const months = monthsBetween(from, to), threshold = (months >= 3 ? 300000 : 100000);
    out.estimate = sales <= threshold && to <= '2027-12-31' ? 0 : round2(salesTax);
    out.notes.push(sales <= threshold && to <= '2027-12-31' ? 'cn_small_exempt' : 'cn_small_due');
  } else if (country === 'JP' && type === 'exempt') {
    out.estimate = 0;
    out.notes.push('jp_exempt');
  } else {
    const due = salesTax - out.deductible;
    out.estimate = country === 'JP' ? Math.floor(due) : round2(due);
    out.notes.push(country === 'JP' ? 'jp_general' : 'cn_general');
    if (due < 0) out.notes.push(country === 'JP' ? 'jp_refund' : 'cn_carry');
  }
  return out;
}
function monthsBetween(from, to) {
  const [fy, fm] = from.split('-').map(Number), [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
}

// The filing and payment dates coming up, from today, for the company's settings. Each { day, code, period }:
// code names the tax (the page and the reminder put it in words). Dates are the legal ones; JP moves a date that
// falls on a weekend to the Monday (national holidays are not known here); CN moves dates for holidays by the
// local tax bureau's calendar, so the page says so.
export function deadlines(settings, today, days = 120) {
  const { country, type, entity = 'company', fiscalEnd = 12, payroll = false, withholdingSpecial = false, period = 'month' } = settings;
  const out = [];
  const until = addDays(today, days);
  const add = (day, code, periodLabel) => { if (day >= today && day <= until) out.push({ day: country === 'JP' ? weekday(day) : day, nominal: day, code, period: periodLabel }); };
  const months = [];
  for (let i = -14; i <= Math.ceil(days / 28) + 2; i++) months.push(shiftMonth(today.slice(0, 7), i));
  if (country === 'CN') {
    for (const m of months) {
      const [y, mm] = m.split('-').map(Number), prev = shiftMonth(m, -1);
      const quarterly = type === 'small' && period === 'quarter';
      if (!quarterly) add(m + '-15', 'cn_vat', prev);
      else if ([1, 4, 7, 10].includes(mm)) add(m + '-15', 'cn_vat_q', quarterOf(prev));
      // A company prepays corporate income tax each quarter and settles by May 31; a sole proprietor (个体工商户)
      // prepays the business-income tax each quarter and settles by March 31.
      if ([1, 4, 7, 10].includes(mm)) add(m + '-15', entity === 'company' ? 'cn_cit_q' : 'cn_iit_business_q', quarterOf(prev));
      if (payroll) add(m + '-15', 'cn_iit', prev);
      if (entity === 'company' && mm === 5) add(y + '-05-31', 'cn_cit_year', String(y - 1));
      if (entity === 'individual' && mm === 3) add(y + '-03-31', 'cn_iit_business', String(y - 1));
    }
  } else if (country === 'JP') {
    for (const m of months) {
      const [y, mm] = m.split('-').map(Number), prev = shiftMonth(m, -1);
      if (payroll && !withholdingSpecial) add(m + '-10', 'jp_withholding', prev);
      if (payroll && withholdingSpecial && mm === 7) add(y + '-07-10', 'jp_withholding_half', y + '-01〜06');
      if (payroll && withholdingSpecial && mm === 1) add(y + '-01-20', 'jp_withholding_half', (y - 1) + '-07〜12');
      if (entity === 'company') {
        // The business year ends in fiscalEnd; returns are due two months after (end of that month).
        if (mm === ((fiscalEnd + 1) % 12 || 12)) {
          const endYear = fiscalEnd === 12 ? y - 1 : mm > fiscalEnd ? y : y - 1;
          const due = endOfMonth(shiftMonth(endYear + '-' + String(fiscalEnd).padStart(2, '0'), 2));
          add(due, 'jp_corporate', endYear + '-' + String(fiscalEnd).padStart(2, '0'));
          if (type === 'taxable') add(due, 'jp_consumption', endYear + '-' + String(fiscalEnd).padStart(2, '0'));
        }
      } else if (mm === 3) {
        add(y + '-03-15', 'jp_income', String(y - 1));
        if (type === 'taxable') add(y + '-03-31', 'jp_consumption_individual', String(y - 1));
      }
    }
  }
  const seen = new Set();
  return out.filter((d) => { const k = d.day + d.code + d.period; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.day.localeCompare(b.day) || a.code.localeCompare(b.code));
}
const pad = (n) => String(n).padStart(2, '0');
function shiftMonth(ym, n) { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1); }
function endOfMonth(ym) { const [y, m] = ym.split('-').map(Number); return ym + '-' + pad(new Date(Date.UTC(y, m, 0)).getUTCDate()); }
function addDays(day, n) { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
// A Japanese tax deadline on a non-working day moves to the next working day (国税通則法10条2項): weekends, national
// holidays (祝日法, incl. 振替休日 and 国民の休日) and December 29 – January 3.
function weekday(day) { let d = day; while (!jpWorkday(d)) d = addDays(d, 1); return d; }
export function jpWorkday(day) {
  const w = new Date(day + 'T00:00:00Z').getUTCDay(), md = day.slice(5);
  if (w === 0 || w === 6) return false;
  if (md >= '12-29' || md <= '01-03') return false;
  return !jpHoliday(day);
}
const nthMonday = (y, m, n) => { const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); return 1 + ((8 - first) % 7) + (n - 1) * 7; };
function jpBaseHoliday(day) {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7)), d = Number(day.slice(8, 10));
  const fixed = ['01-01', '02-11', '02-23', '04-29', '05-03', '05-04', '05-05', '08-11', '11-03', '11-23'];
  if (fixed.includes(day.slice(5))) return true;
  if ((m === 1 && d === nthMonday(y, 1, 2)) || (m === 7 && d === nthMonday(y, 7, 3)) || (m === 9 && d === nthMonday(y, 9, 3)) || (m === 10 && d === nthMonday(y, 10, 2))) return true;
  // Equinox days by the usual approximation (valid for 1980–2099; the Cabinet announces them each February).
  const spring = Math.floor(20.8431 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4)), autumn = Math.floor(23.2488 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
  return (m === 3 && d === spring) || (m === 9 && d === autumn);
}
export function jpHoliday(day) {
  if (jpBaseHoliday(day)) return true;
  // 振替休日: the first non-holiday after a holiday on Sunday.
  for (let back = 1; back <= 7; back++) {
    const prev = addDays(day, -back);
    if (!jpBaseHoliday(prev)) break;
    if (new Date(prev + 'T00:00:00Z').getUTCDay() === 0) return true;
  }
  // 国民の休日: an ordinary day between two holidays.
  return jpBaseHoliday(addDays(day, -1)) && jpBaseHoliday(addDays(day, 1)) && new Date(day + 'T00:00:00Z').getUTCDay() !== 0;
}
function quarterOf(ym) { const [y, m] = ym.split('-').map(Number); return y + '-Q' + Math.ceil(m / 3); }

// What each code means, for the page, the reminders and the assistant. Kept short; the docs say where each rule is from.
export const TEXT = Object.freeze({
  cn_vat: { 'zh-CN': '增值税及附加税费申报缴纳（上月）', ja: '増値税・付加税の申告納付（前月分）', en: 'VAT and surcharges, last month' },
  cn_vat_q: { 'zh-CN': '增值税及附加税费申报缴纳（上季度）', ja: '増値税・付加税の申告納付（前四半期分）', en: 'VAT and surcharges, last quarter' },
  cn_cit_q: { 'zh-CN': '企业所得税季度预缴申报', ja: '企業所得税の四半期予定申告', en: 'Corporate income tax, quarterly prepayment' },
  cn_cit_year: { 'zh-CN': '企业所得税年度汇算清缴', ja: '企業所得税の年度確定申告', en: 'Corporate income tax, annual settlement' },
  cn_iit: { 'zh-CN': '个人所得税代扣代缴申报（上月工资）', ja: '個人所得税の源泉徴収申告（前月の給与）', en: 'Individual income tax withheld, last month' },
  cn_iit_business_q: { 'zh-CN': '经营所得个人所得税季度预缴', ja: '事業所得の個人所得税・四半期予定納付', en: 'Business income tax, quarterly prepayment' },
  cn_iit_business: { 'zh-CN': '经营所得个人所得税汇算清缴', ja: '事業所得の個人所得税確定申告', en: 'Business income tax, annual settlement' },
  jp_withholding: { 'zh-CN': '源泉所得税缴纳（上月支付部分）', ja: '源泉所得税の納付（前月支払分）', en: 'Withholding income tax, last month' },
  jp_withholding_half: { 'zh-CN': '源泉所得税缴纳（纳期特例，半年部分）', ja: '源泉所得税の納付（納期の特例・半年分）', en: 'Withholding income tax, half year (special rule)' },
  jp_corporate: { 'zh-CN': '法人税等确定申报和缴纳', ja: '法人税等の確定申告・納付', en: 'Corporate tax return and payment' },
  jp_consumption: { 'zh-CN': '消费税确定申报和缴纳', ja: '消費税の確定申告・納付', en: 'Consumption tax return and payment' },
  jp_income: { 'zh-CN': '所得税确定申报（个人事业主）', ja: '所得税の確定申告（個人事業主）', en: 'Income tax return (sole proprietor)' },
  jp_consumption_individual: { 'zh-CN': '消费税确定申报和缴纳（个人事业主）', ja: '消費税の確定申告・納付（個人事業主）', en: 'Consumption tax return and payment (sole proprietor)' },
  cn_no_invoice: { 'zh-CN': '这笔支出有进项税，但没有发票号，不能抵扣', ja: '仕入税額がありますが発票番号がないため控除できません', en: 'Input tax without an invoice number cannot be deducted' },
  cn_not_deductible: { 'zh-CN': '这张发票标为不可抵扣（例如普通发票）', ja: 'この発票は控除不可（普通発票など）としています', en: 'This invoice is marked as not deductible' },
  jp_not_registered: { 'zh-CN': '对方没有合格发票登记号，进项税只能按过渡措置的比例抵扣', ja: '相手先の登録番号がないため、経過措置の割合でしか控除できません', en: 'No invoice registration number: only the transitional share of the tax can be deducted' },
  jp_format: { 'zh-CN': '合格发票登记号应为 T 加 13 位数字', ja: '登録番号は T と 13 桁の数字です', en: 'A registration number is T followed by 13 digits' },
  cn_format: { 'zh-CN': '统一社会信用代码应为 18 位（数字和大写字母）', ja: '統一社会信用コードは 18 桁（数字と英大文字）です', en: 'A unified social credit code has 18 characters' },
  cn_small_exempt: { 'zh-CN': '小规模纳税人：本期销售额未超过起征点（月 10 万元、季度 30 万元，至 2027 年底），按规定免征增值税', ja: '小規模納税者：今期の売上が起徴点（月10万元・四半期30万元、2027年末まで）以下のため増値税は免除', en: 'Small-scale taxpayer: sales are under the threshold (100,000 a month, 300,000 a quarter, until the end of 2027), so no VAT' },
  cn_small_due: { 'zh-CN': '小规模纳税人：按征收率计算，不抵扣进项（3% 减按 1% 至 2027 年底）', ja: '小規模納税者：徴収率で計算し、仕入税額は控除しません（3%を1%に軽減、2027年末まで）', en: 'Small-scale taxpayer: levy rate on sales, no input deduction (3% reduced to 1% until the end of 2027)' },
  cn_general: { 'zh-CN': '一般纳税人：销项税额减去可抵扣的进项税额（估算）', ja: '一般納税者：売上税額から控除できる仕入税額を差し引いた概算', en: 'General taxpayer: output tax less deductible input tax (estimate)' },
  cn_carry: { 'zh-CN': '进项大于销项：差额留到下期抵扣（或按规定申请留抵退税）', ja: '仕入税額が多いため、差額は翌期に繰り越し（または還付申請）', en: 'Input exceeds output: carried forward (or refunded as the rules allow)' },
  jp_general: { 'zh-CN': '本则课税：销售消费税减去可扣除的进项消费税（估算，未算简易课税和 2割/3割特例）', ja: '本則課税：売上税額から控除できる仕入税額を差し引いた概算（簡易課税・2割/3割特例は計算していません）', en: 'General method: output less deductible input tax (estimate; simplified method and the 20%/30% special rules are not worked out)' },
  jp_refund: { 'zh-CN': '进项大于销项：可能退税（还付）', ja: '仕入税額が多いため還付になる可能性があります', en: 'Input exceeds output: may be refunded' },
  jp_exempt: { 'zh-CN': '免税事业者：不缴纳消费税，也不能开具合格发票', ja: '免税事業者：消費税の納付はなく、インボイスも発行できません', en: 'Exempt business: no consumption tax to pay, and no qualified invoices' },
});
export const textOf = (code, lang = 'zh-CN') => TEXT[code]?.[lang] || TEXT[code]?.['zh-CN'] || code;
