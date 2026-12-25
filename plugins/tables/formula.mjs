// Formula fields of the data tables: a small expression language worked out on every read, never stored.
//
//   {单价} * {数量}            fields by name in braces
//   DAYS({交期}, TODAY())       days from the second date to the first
//   {开始} + 30                 a date plus days is a date; a date minus a date is days
//   IF({库存} < {安全库存}, "补货", "")      comparisons: = <> < <= > >=
//   {姓} & {名}                 & joins text
// Functions: TODAY, DAYS, ROUND, ABS, MIN, MAX, IF, AND, OR, NOT, CONCAT, LEN, YEAR, MONTH, DAY.
// Nothing is evaluated as JavaScript: the text is parsed here, and a formula that cannot be worked out for a
// record (an empty field, text where a number is needed) is simply empty for that record.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FUNCTIONS = { TODAY: [0, 0], DAYS: [2, 2], ROUND: [1, 2], ABS: [1, 1], MIN: [1, 20], MAX: [1, 20], IF: [2, 3], AND: [1, 20], OR: [1, 20], NOT: [1, 1], CONCAT: [1, 20], LEN: [1, 1], YEAR: [1, 1], MONTH: [1, 1], DAY: [1, 1] };
export class FormulaError extends Error {}
const bad = (message) => { throw new FormulaError(message); };

function tokens(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/\d/.test(c) || (c === '.' && /\d/.test(text[i + 1] || ''))) {
      const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(text.slice(i)) || /^\d+\.?/.exec(text.slice(i));
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (c === '{') {
      const end = text.indexOf('}', i);
      if (end < 0) bad('字段名缺少右括号 }');
      out.push({ t: 'ref', v: text.slice(i + 1, end).trim() });
      i = end + 1;
      continue;
    }
    if (c === '"' || c === "'" || c === '「' || c === '“') {
      const close = { '"': '"', "'": "'", '「': '」', '“': '”' }[c], end = text.indexOf(close, i + 1);
      if (end < 0) bad('文字缺少结束的引号');
      out.push({ t: 'str', v: text.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    const two = text.slice(i, i + 2);
    if (['<=', '>=', '<>', '!='].includes(two)) { out.push({ t: 'op', v: two === '!=' ? '<>' : two }); i += 2; continue; }
    if ('+-*/&()=<>,'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    if (c === '，') { out.push({ t: 'op', v: ',' }); i++; continue; }
    const m = /^[A-Za-z_]+/.exec(text.slice(i));
    if (m) { out.push({ t: 'name', v: m[0].toUpperCase() }); i += m[0].length; continue; }
    bad('无法识别的字符：' + c);
  }
  return out;
}

// Parses to a tree: { k: 'num'|'str'|'ref'|'call'|'bin'|'neg', ... }.
function parse(text) {
  const list = tokens(text);
  let p = 0;
  const peek = () => list[p], take = () => list[p++];
  const isOp = (v) => peek()?.t === 'op' && peek().v === v;
  const expect = (v) => (isOp(v) ? take() : bad('缺少 ' + v));
  function primary() {
    const tok = take();
    if (!tok) bad('公式不完整');
    if (tok.t === 'num') return { k: 'num', v: tok.v };
    if (tok.t === 'str') return { k: 'str', v: tok.v };
    if (tok.t === 'ref') return { k: 'ref', v: tok.v };
    if (tok.t === 'name') {
      if (tok.v === 'TRUE' || tok.v === 'FALSE') return { k: 'bool', v: tok.v === 'TRUE' };
      const arity = FUNCTIONS[tok.v] || bad('没有这个函数：' + tok.v);
      expect('(');
      const args = [];
      if (!isOp(')')) { args.push(compare()); while (isOp(',')) { take(); args.push(compare()); } }
      expect(')');
      if (args.length < arity[0] || args.length > arity[1]) bad(tok.v + ' 的参数个数不对');
      return { k: 'call', f: tok.v, args };
    }
    if (tok.t === 'op' && tok.v === '(') { const inner = compare(); expect(')'); return inner; }
    if (tok.t === 'op' && tok.v === '-') return { k: 'neg', a: primary() };
    bad('公式写法有误');
  }
  const level = (next, ops) => () => {
    let left = next();
    while (peek()?.t === 'op' && ops.includes(peek().v)) left = { k: 'bin', op: take().v, a: left, b: next() };
    return left;
  };
  const term = level(primary, ['*', '/']), sum = level(term, ['+', '-']), join = level(sum, ['&']);
  function compare() {
    const left = join();
    if (peek()?.t === 'op' && ['=', '<>', '<', '<=', '>', '>='].includes(peek().v)) return { k: 'bin', op: take().v, a: left, b: join() };
    return left;
  }
  if (!list.length) bad('公式是空的');
  const tree = compare();
  if (p < list.length) bad('公式写法有误');
  return tree;
}

const dayNumber = (d) => Date.parse(d + 'T00:00:00Z') / 86400000;
const fromDay = (n) => new Date(Math.round(n) * 86400000).toISOString().slice(0, 10);
const isDate = (v) => typeof v === 'string' && DATE.test(v);
const num = (v) => (typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : NaN);
const text = (v) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join('、') : v === true ? 'true' : v === false ? 'false' : String(v));
const truthy = (v) => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : !!text(v));
const Empty = Symbol('empty');
const need = (v) => { if (v === null || v === undefined || v === '' || Number.isNaN(v)) throw Empty; return v; };

function run(node, values, today) {
  const ev = (n) => run(n, values, today);
  switch (node.k) {
    case 'num': case 'str': case 'bool': return node.v;
    case 'ref': return values(node.v);
    case 'neg': return -num(need(ev(node.a)));
    case 'bin': {
      const a = ev(node.a), b = ev(node.b);
      if (node.op === '&') return text(a) + text(b);
      if (['=', '<>', '<', '<=', '>', '>='].includes(node.op)) {
        const x = typeof a === 'number' && typeof b === 'number' ? a : text(a), y = typeof a === 'number' && typeof b === 'number' ? b : text(b);
        return { '=': x === y, '<>': x !== y, '<': x < y, '<=': x <= y, '>': x > y, '>=': x >= y }[node.op];
      }
      need(a); need(b);
      if (node.op === '-' && isDate(a) && isDate(b)) return dayNumber(a) - dayNumber(b);
      if ((node.op === '+' || node.op === '-') && isDate(a) && typeof b === 'number') return fromDay(dayNumber(a) + (node.op === '+' ? b : -b));
      if (node.op === '+' && typeof a === 'number' && isDate(b)) return fromDay(dayNumber(b) + a);
      const x = num(a), y = num(b);
      if (Number.isNaN(x) || Number.isNaN(y)) throw Empty;
      if (node.op === '/' && y === 0) throw Empty;
      return { '+': x + y, '-': x - y, '*': x * y, '/': x / y }[node.op];
    }
    case 'call': {
      const args = () => node.args.map(ev);
      switch (node.f) {
        case 'TODAY': return today;
        case 'DAYS': { const [a, b] = args(); if (!isDate(a) || !isDate(b)) throw Empty; return dayNumber(a) - dayNumber(b); }
        case 'ROUND': { const [a, d = 0] = args(); const n = num(need(a)), k = Math.max(0, Math.min(6, Math.round(num(d) || 0))); return Math.round(n * 10 ** k) / 10 ** k; }
        case 'ABS': return Math.abs(num(need(args()[0])));
        case 'MIN': case 'MAX': { const list = args().filter((v) => typeof v === 'number'); if (!list.length) throw Empty; return Math[node.f.toLowerCase()](...list); }
        case 'IF': return truthy(ev(node.args[0])) ? ev(node.args[1]) : node.args[2] ? ev(node.args[2]) : '';
        case 'AND': return args().every(truthy);
        case 'OR': return args().some(truthy);
        case 'NOT': return !truthy(args()[0]);
        case 'CONCAT': return args().map(text).join('');
        case 'LEN': return text(args()[0]).length;
        case 'YEAR': case 'MONTH': case 'DAY': { const d = args()[0]; if (!isDate(d)) throw Empty; return Number(d.slice(...{ YEAR: [0, 4], MONTH: [5, 7], DAY: [8, 10] }[node.f])); }
      }
    }
  }
  return null;
}

function refsOf(node, out = new Set()) {
  if (node.k === 'ref') out.add(node.v);
  for (const child of [node.a, node.b, ...(node.args || [])]) if (child) refsOf(child, out);
  return out;
}

// Checks a formula against the fields it may use (by name; not other formulas) and returns it ready to run.
// The result of run(): a number (rounded to 6 places), a date YYYY-MM-DD, text, true/false, or undefined.
export function compileFormula(expr, fields) {
  if (typeof expr !== 'string' || !expr.trim() || expr.length > 300) bad('公式应为 1–300 个字');
  const tree = parse(expr.normalize('NFKC').replace(/｛/g, '{').replace(/｝/g, '}'));
  const byName = new Map(fields.map((f) => [f.name.normalize('NFKC').trim().toLowerCase(), f]));
  for (const name of refsOf(tree)) {
    const f = byName.get(name.toLowerCase()) || bad('公式里的字段不存在：' + name);
    if (f.type === 'formula') bad('公式不能引用另一个公式字段：' + name);
  }
  return {
    run(values, today) {
      try {
        const out = run(tree, (name) => { const f = byName.get(name.toLowerCase()); const v = values[f.id]; return v === undefined ? null : v; }, today);
        if (typeof out === 'number') return Number.isFinite(out) ? Math.round(out * 1e6) / 1e6 : undefined;
        if (out === '' || out === null) return undefined;
        return out;
      } catch (error) {
        if (error === Empty) return undefined;
        throw error;
      }
    },
  };
}
