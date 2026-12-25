import { AsyncLocalStorage } from 'node:async_hooks';
export const traceContext = new AsyncLocalStorage();
export async function timed(stage, work) {
  const start = Date.now();
  try { return await work(); }
  finally {
    const timings = traceContext.getStore()?.timings;
    if (timings) timings[stage + 'Ms'] = (timings[stage + 'Ms'] || 0) + Date.now() - start;
  }
}
export function firstToken(start) {
  const timings = traceContext.getStore()?.timings;
  if (timings && timings.firstTokenMs === undefined) timings.firstTokenMs = Date.now() - start;
}
const reasons = new Set([
  'MODEL_TIMEOUT','MODEL_CONNECT','MODEL_HTTP','MODEL_JSON','MODEL_STREAM',
  'MODEL_RESPONSE_LIMIT','MODEL_OUTPUT_LIMIT','MODEL_EMPTY','REQUEST_CANCELLED',
  ...'FORMAT EMPTY CLAIM QUOTE LOCATOR_NOT_EVIDENCE CLIPPED_NEGATION NUMBER ALTERNATIVE QUOTE_VALUE CONFLICT CONFLICT_VALUE IDENTICAL_CONFLICT MIXED_STATUS LANGUAGE'.split(' ').map(x=>'GROUNDED_'+x),
]);
export function reasonCode(error) {
  const code = error?.reasonCode || error?.code;
  if (reasons.has(code) || /^HTTP_[45][0-9]{2}$/.test(code)) return code;
  const status = error?.status;
  return Number.isInteger(status) && status >= 400 && status <= 599 ? 'HTTP_' + status : 'INTERNAL_ERROR';
}
export function diagnostic(error) {
  return {reasonCode:reasonCode(error), ...(typeof error?.traceId === 'string' && /^[a-f0-9-]{36}$/.test(error.traceId) ? {traceId:error.traceId} : {})};
}
