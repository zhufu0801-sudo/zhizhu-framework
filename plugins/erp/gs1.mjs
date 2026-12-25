// GS1 barcodes that carry more than an item number: GS1-128, GS1 DataMatrix and GS1 QR codes hold
// "application identifiers" such as (01) the trade item number, (10) the lot, (17) the expiry date and
// (30)/(37) a quantity. A scanner sends them in one of three forms:
//   - written out with brackets: (01)04912345678904(17)271231(10)LOT-7
//   - raw, with a symbology prefix such as ]C1, ]d2 or ]Q3, and the group separator (ASCII 29) after a
//     field of variable length;
//   - raw without the prefix but starting with (01) and long enough to hold more than the item number.
// Scanners in keyboard mode often cannot type ASCII 29; they can usually be set to send another character
// instead, so a space, |, ~ or ^ is also taken as the separator (none of them may occur inside GS1 data).

// Fixed lengths of the identifiers used in logistics; every other one runs to the next separator.
const FIXED = {
  '00': 18, '01': 14, '02': 14, '03': 14, '04': 16, '11': 6, '12': 6, '13': 6, '15': 6, '16': 6, '17': 6, '20': 2,
  '31': 6, '32': 6, '33': 6, '34': 6, '35': 6, '36': 6, '41': 13,
};
// Identifiers whose length depends on the first two digits; 31xx-36xx have 4 digits, 41x has 3.
const aiLength = (s) => (/^(31|32|33|34|35|36)\d{2}/.test(s) ? 4 : /^(23|24|25|39|40|41|42|70|71|72|80|81|82|90|91|92|93|94|95|96|97|98|99)\d/.test(s) ? (/^(39|41|70|71|72|80|81|82)/.test(s) ? 4 : 3) : 2);
const SEPARATOR = /[\u001d |~^]/;
const PREFIX = /^\](?:C1|e0|d2|Q3|J1)/;

export function isGs1(text) {
  const s = String(text || '');
  return /^\(\d{2,4}\)/.test(s) || PREFIX.test(s) || (/^01\d{14}/.test(s) && s.length > 16);
}

// The identifiers of one barcode as { ai: value }, or null when it is not a GS1 barcode or cannot be read.
export function parseGs1(text) {
  let s = String(text || '').trim();
  if (!isGs1(s)) return null;
  const out = {};
  if (s.startsWith('(')) {
    const re = /\((\d{2,4})\)([^(]*)/g;
    let m, seen = 0;
    while ((m = re.exec(s))) { out[m[1]] = m[2].replace(SEPARATOR, '').trim(); seen += m[0].length; }
    return seen === s.length && Object.keys(out).length ? out : null;
  }
  s = s.replace(PREFIX, '');
  while (s.length) {
    while (SEPARATOR.test(s[0] || '')) s = s.slice(1);
    if (!s) break;
    const head = s.slice(0, 4),
      len = /^\d{2}/.test(head) ? aiLength(head) : 0;
    if (!len || s.length <= len) return null;
    const ai = s.slice(0, len);
    s = s.slice(len);
    const fixed = FIXED[ai.slice(0, 2)] && (ai.length === 2 || /^3[1-6]/.test(ai) || ai.startsWith('41')) ? FIXED[ai.slice(0, 2)] : 0;
    let value;
    if (fixed) { value = s.slice(0, fixed); s = s.slice(fixed); if (value.length !== fixed) return null; }
    else { const end = s.search(SEPARATOR); value = end < 0 ? s : s.slice(0, end); s = end < 0 ? '' : s.slice(end); }
    if (!value) return null;
    out[ai] = value;
  }
  return Object.keys(out).length ? out : null;
}

// 271231 -> 2027-12-31; day 00 means the last day of the month.
export function gs1Date(value) {
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(String(value || ''));
  if (!m) return '';
  const year = 2000 + Number(m[1]), month = Number(m[2]);
  if (month < 1 || month > 12) return '';
  const day = m[3] === '00' ? new Date(Date.UTC(year, month, 0)).getUTCDate() : Number(m[3]);
  if (day < 1 || day > 31) return '';
  return year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

// What a scan needs from a GS1 barcode: the codes to look the item up by (the 14-digit number and, for a
// number that starts with 0, the 13-digit JAN/EAN people usually write down), a count, lot, expiry, serial.
export function gs1Scan(text) {
  const ai = parseGs1(text);
  if (!ai) return null;
  const gtin = ai['01'] || ai['02'] || '';
  const keys = gtin ? [gtin, ...(gtin.startsWith('0') ? [gtin.slice(1)] : [])] : [];
  const count = Number(ai['30'] || ai['37'] || '');
  return {
    ai, gtin, keys,
    qty: Number.isFinite(count) && count > 0 ? count : null,
    lot: (ai['10'] || '').slice(0, 40),
    expiry: gs1Date(ai['17'] || ai['15'] || ''),
    serial: (ai['21'] || '').slice(0, 40),
  };
}
