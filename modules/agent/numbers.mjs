// Numbers in a tool-use answer, checked against what this run actually looked up (G1).
//
// The model writes the answer; the numbers in it should come from the tool results of the same run (or the
// question). A number counts as found when it equals a number in that evidence, a total of one field over a
// list, the number of items in a list, or the sum, difference, product or ratio of two evidence numbers,
// allowing for rounding as written. Everything else is reported as not found, with the step it would have
// come from left empty. This is a deterministic check: it says nothing about whether the reasoning is right,
// only whether the figures were invented.
//
// Left out on purpose (written as small integers, dates or labels, they are not quantities):
// integers 0–10, years, dates and times, list numbering ("1." at the start of a line, 第 3), and digits that are
// part of a code (SO-001, M-1001, Φ25, T1234567890123).

const MAX_EVIDENCE = 400;

// "1,234.5" → 1234.5; full-width digits and separators too.
const plain = (raw) => Number(String(raw).replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).replace(/[,，]/g, '').replace(/．/g, '.'));

// Numbers written in an answer, with what to skip.
// One amount written in steps, the way Japanese and Chinese business text writes it: "1億2,045万円",
// "1亿2000万", "1万2,000円". It is one number, not two.
const DIGITS = '[0-9０-９]+(?:[,，][0-9０-９]{3})*';
const STEPPED = new RegExp(`(?<![A-Za-z_#\\-/Φφ0-9０-９.．,，])(?:(${DIGITS})[亿億](?:(${DIGITS})万)?(${DIGITS})?|(${DIGITS})万(${DIGITS}))(?![0-9０-９.．万亿億])`, 'g');

export function answerNumbers(text) {
  const out = [];
  let source = String(text || '');
  // Stepped amounts first; their place is blanked so the parts are not read again as separate numbers.
  source = source.replace(STEPPED, (raw, oku, man, rest, onlyMan, restMan) => {
    if (oku !== undefined && man === undefined && rest === undefined) return raw; // "1.2億" / "3億": a plain scaled number, below
    const value = oku !== undefined ? plain(oku) * 1e8 + (man ? plain(man) * 1e4 : 0) + (rest ? plain(rest) : 0) : plain(onlyMan) * 1e4 + plain(restMan);
    if (!Number.isFinite(value)) return raw;
    // Ending on 万 it is a figure in 万: "約1億2,045万円" may stand for 120,453,210.
    const inMan = oku !== undefined && man !== undefined && rest === undefined;
    out.push({ raw, value: inMan ? value / 1e4 : value, scale: inMan ? 1e4 : 1, decimals: 0, percent: false });
    return ' '.repeat(raw.length);
  });
  const re = /[0-9０-９]+(?:[,，][0-9０-９]{3})*(?:[.．][0-9０-９]+)?/g;
  let m;
  while ((m = re.exec(source))) {
    const raw = m[0], start = m.index, end = start + raw.length;
    const before = source.slice(Math.max(0, start - 2), start), after = source.slice(end, end + 2);
    const prev = source[start - 1] || '', next = source[end] || '';
    // Part of a code or identifier: a letter, hyphen, slash, underscore or # touching it.
    if (/[A-Za-z_#\-/Φφ]/.test(prev) || /[A-Za-z_\-/]/.test(next)) continue;
    // Dates, times, years: 2026-12-15, 12/15, 14:20, 12月, 15日, 2026年, 3点. A colon makes a time only between
    // digits: the figure after a label ("合計：1,280,000 円", "total: 470") is exactly what has to be checked.
    if (/^[年月日号点时時分秒]/.test(after) || /[0-9０-９][:：]$/.test(before) || /^[:：][0-9０-９]/.test(after)) continue;
    // Ordinals and list numbering.
    if (source.slice(0, start).trimEnd().endsWith('第') || (/^[.、)）]/.test(after) && /(^|\n)\s*$/.test(source.slice(0, start)))) continue;
    const value = plain(raw);
    if (!Number.isFinite(value)) continue;
    const decimals = (raw.split(/[.．]/)[1] || '').length;
    // 万 / 亿 / 億 written after a number scale it; % is checked as written and as a share.
    const scale = after.startsWith('万') ? 1e4 : /^[亿億]/.test(after) ? 1e8 : 1;
    // Small whole numbers are counts and labels, not figures to trace; "5万" and "1億" are figures.
    if (scale === 1 && Number.isInteger(value) && value <= 10 && !/[.．]/.test(raw)) continue;
    out.push({ raw: raw + (scale > 1 ? after[0] : '') + (after.startsWith('%') || after.startsWith('％') ? '%' : ''), value, scale, decimals, percent: /^[%％]/.test(after) });
  }
  return out;
}

// Codes written in an answer — order numbers, part numbers, serial numbers ("SO-26101", "AB51-24-0012") — that
// stand nowhere in `known` (the question, the instructions). They are not figures and the number check leaves
// them alone; an answer that names one without having looked anything up has made it up, though.
// A code here: starts with a letter, letters and digits in groups joined by hyphens, at least two digits.
export function unknownCodes(text, known = []) {
  const seen = known.map((k) => String(k || '').normalize('NFKC').toUpperCase()).join('\n');
  const out = [];
  for (const m of String(text || '').normalize('NFKC').matchAll(/(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*(?![A-Za-z0-9])/g)) {
    const code = m[0];
    if (code.length < 4 || (code.match(/\d/g) || []).length < 2) continue;
    if (!seen.includes(code.toUpperCase()) && !out.includes(code)) out.push(code);
  }
  return out;
}

// Numbers in a piece of evidence (a parsed tool result or text), plus list totals and counts.
function collect(value, into, key = '') {
  if (into.length > MAX_EVIDENCE * 4) return;
  if (typeof value === 'number' && Number.isFinite(value)) into.push(value);
  else if (typeof value === 'string') {
    for (const n of value.match(/-?\d+(?:,\d{3})*(?:\.\d+)?/g) || []) {
      const v = plain(n);
      if (Number.isFinite(v)) into.push(v);
    }
    // A text that writes "税抜50万円" holds 500,000 too, the way the answer's "50万" is read; amounts in steps
    // ("1億2,000万円") the same way as in the answer.
    for (const w of answerNumbers(value)) if (w.scale > 1 || /[万亿億]/.test(w.raw)) into.push(w.value * w.scale);
  } else if (Array.isArray(value)) {
    into.push(value.length);
    const sums = new Map();
    for (const item of value) {
      if (typeof item === 'number') sums.set('', (sums.get('') || 0) + item);
      else if (item && typeof item === 'object')
        for (const [k, v] of Object.entries(item)) if (typeof v === 'number' && Number.isFinite(v)) sums.set(k, (sums.get(k) || 0) + v);
      collect(item, into, key);
    }
    for (const total of sums.values()) into.push(total);
  } else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) collect(v, into, k);
}

export function evidenceNumbers(pieces) {
  const all = [];
  for (const piece of pieces) {
    let parsed = piece;
    if (typeof piece === 'string') { try { parsed = JSON.parse(piece); } catch { parsed = piece; } }
    collect(parsed, all);
  }
  return [...new Set(all.map((n) => Math.round(n * 1e6) / 1e6))].slice(0, MAX_EVIDENCE);
}

// Equal as written: the answer may round to its own number of decimals.
const sameAs = (written, decimals, candidate) => {
  if (!Number.isFinite(candidate)) return false;
  if (Math.abs(written - candidate) < 1e-9) return true;
  const f = 10 ** decimals;
  return Math.round(Math.abs(candidate) * f) / f === Math.abs(written) && Math.sign(candidate || 1) >= 0;
};

// Which numbers of the answer the evidence accounts for. `sources` (parallel to `pieces`) names where each
// piece came from, so a found number can point at its step.
export function checkNumbers(answer, pieces, labels = []) {
  const written = answerNumbers(answer);
  if (!written.length) return { checked: 0, found: [], missing: [] };
  const perPiece = pieces.map((piece) => evidenceNumbers([piece]));
  const flat = evidenceNumbers(pieces);
  const found = [], missing = [];
  for (const w of written) {
    // Compared in the unit it is written in: 1.2万 against 12,345 → 1.2345 万; 61.0% against 0.61 or 61.
    const matches = (c) => sameAs(w.value, w.decimals, c / w.scale) || (w.percent && sameAs(w.value, w.decimals, c * 100));
    let from = -1;
    // Direct: which piece holds it.
    for (let i = 0; i < perPiece.length && from < 0; i++)
      if (perPiece[i].some(matches)) from = i;
    let derived = false;
    if (from < 0) {
      // Worked out from two numbers of the evidence.
      outer: for (let i = 0; i < flat.length; i++)
        for (let j = 0; j < flat.length; j++) {
          const a = flat[i], b = flat[j];
          for (const c of [a + b, a - b, a * b, b ? a / b : NaN, b ? (a / b) * 100 : NaN])
            if (matches(c)) { derived = true; break outer; }
        }
    }
    if (from >= 0) found.push({ number: w.raw, from: labels[from] ?? from });
    else if (derived) found.push({ number: w.raw, from: null, derived: true });
    else missing.push(w.raw);
  }
  return { checked: written.length, found, missing: [...new Set(missing)] };
}

// A count and the list written right after it must agree: "残り3件（SO-26095、SO-26103、SO-26105、SO-26106）" says
// three and names four. Both numbers can be in the data, so the check above passes it; this one counts the list.
// Only a list of codes is judged (order numbers, part numbers, model names: letters with digits, or three digits
// and more), so a remark in brackets ("3 件（税込、送料別）") is not mistaken for one. A list that says it is partial
// (上位、うち、など、等、ほか、including, e.g.) is left alone, and so is one cut short with "…".
const COUNTED = '件|個|个|条|條|项|項|张|張|台|種|种|類|类|社|家|名|人|点|點|本|枚|笔|筆|单|單|品目|orders?|items?|parts?|records?|machines?|units?';
const COUNT_LIST = new RegExp('(\\d+)\\s*(' + COUNTED + ')([^\\n()。.!?\\d]{0,8})\\(([^()\\n]{3,400})\\)', 'giu');
const PARTIAL = /上位|うち|など|等|ほか|その他|他\s*\d|抜粋|一部|例|含む|including|such as|e\.g\.|among|top\s*\d|…|\.\.\./iu;
const CODE = /[A-Za-z][A-Za-z-]*[-‐]?\d|\d{3,}/u;
export function countMismatches(answer) {
  const text = String(answer || '').normalize('NFKC'), out = [];
  for (const m of text.matchAll(COUNT_LIST)) {
    const stated = Number(m[1]), inside = m[4];
    // "8 件のうち主なもの（A、B、C）": the words between the count and the list can say it is partial too.
    if (PARTIAL.test(inside) || PARTIAL.test(m[3])) continue;
    const items = inside.split(/[、,;／/]|\s+(?:と|および|and)\s+/u).map((x) => x.trim()).filter(Boolean);
    if (items.length < 2 || !items.every((x) => x.length <= 40 && CODE.test(x))) continue;
    if (items.length !== stated) out.push({ stated, counted: items.length, text: (m[1] + m[2] + '(' + inside + ')').slice(0, 160) });
    if (out.length >= 5) break;
  }
  return out;
}
