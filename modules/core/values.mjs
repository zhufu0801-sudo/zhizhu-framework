import crypto from 'node:crypto';
export const id = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
// The company's day is the server's local day (a server in Japan: Japan). now() is UTC, so its first ten letters are
// still yesterday until nine in the morning there: never use them for "today", a deadline or a daily limit.
export function localDay(offset = 0, from = new Date()) {
  const d = new Date(from);
  d.setDate(d.getDate() + offset);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
// "2026-12-25 08:30", for a time written into a sentence.
export function localTime(at = new Date()) {
  const d = new Date(at);
  return localDay(0, d) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
export function fail(status, message, reasonCode) {
  throw Object.assign(new Error(message), { status, ...(reasonCode ? {reasonCode} : {}) });
}
export function str(v, max = 200, required = true) {
  if (typeof v !== 'string' || v.length > max || (required && !v.trim()))
    fail(400, '字段为空或长度超限');
  return v.trim();
}
export function enumOf(v, values) {
  if (!values.includes(v)) fail(400, '字段选项无效');
  return v;
}
export function hash(v) {
  return crypto.createHash('sha256').update(v).digest('hex');
}
