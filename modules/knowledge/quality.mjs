import { fail, str } from '../core/values.mjs';
// One assistant's terms: 40 lines. The company's shared list (companyGlossary) takes 500.
export function glossary(value = '', max = 40) {
  const text = str(value, max * 100, false),
    lines = text
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
  if (lines.length > max) fail(400, '最多设置 ' + max + ' 行术语');
  for (const line of lines) {
    const parts = line.split('=');
    if (
      parts.length !== 2 ||
      parts[1].split('|').length > 5 ||
      [parts[0], ...parts[1].split('|')].some((x) => !x.trim() || x.length > 80)
    )
      fail(400, '术语格式为 中文=日本語|别名，每项最多80字符');
  }
  return text;
}
export function expandTerms(question, text = '') {
  let expanded = question;
  for (const line of text.split('\n').filter(Boolean)) {
    const terms = line
      .split(/[=|]/)
      .map((x) => x.trim())
      .filter(Boolean);
    for (const alias of terms.slice(1).sort((a, b) => b.length - a.length))
      expanded = expanded.replace(
        new RegExp(alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'),
        () => terms[0],
      );
  }
  return expanded;
}
export function expiry(value) {
  if (value === '' || value == null) return '';
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    fail(400, '有效期须为 YYYY-MM-DD');
  return value;
}
// The company's shared glossary (every assistant uses it), then the assistant's own terms.
export const companyGlossary = (value) => glossary(value, 500);
export function termsFor(get, t, own = '') {
  const shared = get('SELECT text FROM company_glossary WHERE tenant=?', t)?.text || '';
  return [shared, own].filter(Boolean).join('\n');
}
