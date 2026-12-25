// C1 + G6: reading a receipt, an invoice or a delivery note (the text OCR got from a photo), and a sentence typed in
// chat ("领了 20 根钢管"), into the fields of an entry a person then checks. Rules only, no model: the same text always
// gives the same fields, and every field the rules could not find is left empty and said so, never guessed.

const num = (s) => Number(String(s).replace(/[,，\s]/g, '').replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)));
const pad = (n) => String(n).padStart(2, '0');
const valid = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d && y >= 2000 && y <= 2100; };
// Full-width digits and punctuation become ordinary ones first: receipts mix both.
// OCR puts spaces between CJK characters ("上 海 永 固"); they are taken out between two such characters.
const CJK = '[\u3040-\u30ff\u3400-\u9fff\uff01-\uff60%％]';
export const normal = (text) => String(text || '').replace(new RegExp('(' + CJK + ')[ \t]+(?=' + CJK + ')', 'g'), '$1').replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[，]/g, ',').replace(/[．]/g, '.').replace(/[：]/g, ':').replace(/[￥]/g, '¥').replace(/\r/g, '');

// 2026年12月15日 · 2026/12/15 · 2026-12-15 · 2026.12.15 · 令和8年12月15日 · R8.12.15
export function findDate(text) {
  const t = normal(text);
  let m = t.match(/(?:令和|R)\s*(\d{1,2})\s*[年.\/-]\s*(\d{1,2})\s*[月.\/-]\s*(\d{1,2})/);
  if (m && valid(2018 + +m[1], +m[2], +m[3])) return 2018 + +m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
  for (m of t.matchAll(/(20\d{2})\s*[年.\/-]\s*(\d{1,2})\s*[月.\/-]\s*(\d{1,2})/g)) if (valid(+m[1], +m[2], +m[3])) return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
  return '';
}
const MONEY = /[¥$]?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(?:円|元|圆)?/;
// The total: on a line naming it, the last amount on that line; otherwise nothing (the largest number on a receipt
// is often a phone number or a card number).
export function findTotal(text) {
  const lines = normal(text).split('\n');
  const words = [/价税合计|價稅合計/, /税込合計|お買上げ?合計|ご請求金額|請求金額|お支払(?:い)?金額|合計金額/, /总计|總計|合计|合計|总金额|应付|実付|实付|total/i];
  for (const word of words)
    for (const line of lines) {
      if (!word.test(line) || /小计|小計|税抜|不含税/.test(line) && !/合计|合計/.test(line.replace(/小计|小計/g, ''))) continue;
      const amounts = [...line.slice(line.search(word)).matchAll(new RegExp(MONEY.source, 'g'))].map((x) => num(x[1])).filter((n) => n > 0);
      // 价税合计 lines often carry the amount in Chinese capitals first and in figures after (小写): the figures win.
      if (amounts.length) return amounts[amounts.length - 1];
    }
  return null;
}
// Tax rate: a percentage next to 税 / 税率 / 消費税 / 增值税, or "10%対象" on Japanese receipts.
export function findRate(text) {
  const t = normal(text);
  const m = t.match(/(?:税率|消費税|增值税|税)[^\n%]{0,12}?(\d{1,2}(?:\.\d)?)\s*%/) || t.match(/(\d{1,2})\s*%\s*(?:対象|税)/);
  return m ? Number(m[1]) : null;
}
// Japan: the qualified invoice issuer number, T + 13 digits. China: the 18-character unified credit code of the seller.
export function findTaxId(text) {
  const t = normal(text);
  const jp = t.match(/T\s?-?(\d{4}\s?-?\d{4}\s?-?\d{5}|\d{13})/);
  if (jp) return 'T' + jp[1].replace(/[\s-]/g, '');
  const seller = t.split(/购买方|購買方/).slice(-1)[0];
  const cn = (t.includes('销售方') ? t.slice(t.indexOf('销售方')) : seller).match(/(?:纳税人识别号|統一社會信用代碼|统一社会信用代码)[^\n:]*:?\s*([0-9A-Z]{18})/);
  return cn ? cn[1] : '';
}
export function findInvoiceNo(text) {
  const m = normal(text).match(/(?:发票号码|發票號碼|請求書番号|インボイス番号|伝票番号|No\.?)\s*:?\s*([A-Z0-9-]{6,24})/i);
  return m ? m[1] : '';
}
// The other party: the seller on a Chinese invoice; a line with 株式会社 / 有限会社 / 商店 / 店 on a Japanese receipt.
export function findParty(text) {
  const t = normal(text);
  const cn = t.match(/销售方[\s\S]{0,40}?名\s*称\s*:?\s*([^\n]{2,40})/);
  if (cn) return cn[1].trim();
  const line = t.split('\n').map((l) => l.trim()).find((l) => /株式会社|有限会社|合同会社|商店|公司|商行|ストア|店$/.test(l) && l.length <= 40 && !/御中|様$/.test(l));
  // A label in front of the name on the same line ("销售方：…", "收款单位：…", "発行元：…") is not part of it.
  return (line || '').replace(/^(?:销售方|销方|收款单位|收款方|开票方|供应商|发货单位|発行元|発行者|販売者|請求元|仕入先)\s*(?:名称)?\s*[:：]\s*/, '');
}
export function docType(text) {
  const t = normal(text);
  if (/送货单|送貨單|納品書|出荷伝票|入库单|入庫/.test(t)) return 'delivery';
  if (/发票|發票|請求書|インボイス|invoice/i.test(t)) return 'invoice';
  return 'receipt';
}

// A receipt or invoice → an expense (or income, if it is addressed by us to a customer: 請求書 with 御中 / 様).
// A delivery note → stock coming in: the lines that name one of our product codes, with the quantity after it.
export function readDocument(text, { products = [], country = '' } = {}) {
  const type = docType(text);
  const fields = { type, day: findDate(text), party: findParty(text) };
  if (type === 'delivery') {
    const items = [];
    for (const line of normal(text).split('\n')) {
      const p = products.find((x) => x.code && new RegExp('(^|[^A-Za-z0-9-])' + x.code.replace(/[-]/g, '\\-') + '($|[^A-Za-z0-9-])', 'i').test(line));
      if (!p) continue;
      const after = line.slice(line.toUpperCase().indexOf(p.code.toUpperCase()) + p.code.length).replace(p.name || '\u0000', ' ');
      const q = [...after.matchAll(/(\d+(?:\.\d+)?)\s*(?:个|個|根|本|张|枚|米|m|kg|件|台|箱|pcs|PCS|セット|套)?/g)].map((x) => Number(x[1])).filter((n) => n > 0);
      if (q.length && !items.some((i) => i.code === p.code)) items.push({ code: p.code, name: p.name, unit: p.unit || '', qty: q[q.length - 1] > 0 && q.length > 1 && /单价|単価/.test(line) ? q[0] : q[q.length - 1] });
    }
    return { kind: 'receive', ...fields, items, missing: [...(fields.day ? [] : ['day']), ...(items.length ? [] : ['items'])] };
  }
  const amount = findTotal(text), rate = findRate(text), taxId = findTaxId(text), invoiceNo = findInvoiceNo(text);
  const income = type === 'invoice' && /御中|様\s*$/m.test(normal(text)) && !/領収/.test(text);
  const out = { kind: income ? 'income' : 'expense', ...fields, amount, tax: { rate, included: true, invoiceNo, partyTaxId: taxId } };
  // Japan's invoice rule: without the issuer number the input tax credit is reduced; worth saying before booking.
  const missing = ['day', 'amount', 'party'].filter((k) => !out[k]);
  if (country && rate === null) missing.push('rate');
  if (country === 'JP' && !taxId) missing.push('partyTaxId');
  return { ...out, missing };
}

// G6: one sentence in chat. Returns null when it is not a stock entry, so the message goes to the assistant as usual.
const OUT = /领了|领用|领取|领走|拿了|拿走|用了|用掉|出库|出了|発送|出庫|持ち出|使った|使用した|払い出/;
const IN = /到了|到货|收到|入库|进了|进货|入荷|入庫|届いた|受け取/;
const BACK = /退回|退货|返品|戻し/;
const UNIT = '(个|個|根|本|张|枚|米|m|kg|公斤|件|台|箱|套|pcs|セット|袋|卷|巻|リットル|L)';
export function readSentence(text, products = []) {
  const t = normal(text).trim();
  if (!t || t.length > 120 || /[?？吗か]$/.test(t)) return null;
  const direction = BACK.test(t) ? 'return' : OUT.test(t) ? 'out' : IN.test(t) ? 'in' : '';
  if (!direction) return null;
  // The product: its code, else the longest product name the sentence contains (or that contains a word of it).
  const lower = t.toLowerCase();
  let product = products.find((p) => p.code && lower.includes(p.code.toLowerCase()));
  if (!product) {
    const scored = products.map((p) => {
      const name = String(p.name || '').replace(/（[^）]*）|\([^)]*\)/g, '').trim();
      const core = name.split(/\s+/)[0];
      return { p, score: name && t.includes(name) ? name.length + 100 : core && core.length >= 2 && t.includes(core) ? core.length : 0 };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
    if (scored.length && (scored.length === 1 || scored[0].score > scored[1].score)) product = scored[0].p;
  }
  // The quantity, once the product's own code and name are taken out ("螺丝 M6 5000 个" is 5000, not 6); a number
  // with a unit after it wins over a bare one.
  let rest = t;
  if (product) for (const part of [product.code, String(product.name || '').replace(/（[^）]*）|\([^)]*\)/g, '').trim()]) if (part) rest = rest.split(part).join(' ');
  const withUnit = rest.match(new RegExp('(\\d+(?:\\.\\d+)?)\\s*' + UNIT)), bare = rest.match(/(?:^|[^A-Za-z0-9.])(\d+(?:\.\d+)?)(?![A-Za-z0-9])/);
  const qm = withUnit || (bare && [bare[0], bare[1]]);
  if (!qm || !(Number(qm[1]) > 0)) return null;
  if (!product) return { unknown: true, qty: Number(qm[1]), direction };
  return {
    kind: 'movement', product: product.id, code: product.code, name: product.name, unit: product.unit || qm[2] || '', qty: Number(qm[1]),
    move: direction === 'out' ? 'out' : 'in', reason: direction === 'out' ? (/发|出荷|発送|卖|売/.test(t) ? 'sale' : 'production') : direction === 'return' ? 'return' : 'purchase',
  };
}
