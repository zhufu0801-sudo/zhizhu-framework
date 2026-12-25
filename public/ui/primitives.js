import { t as tr, getLocale } from '../i18n.js';
export const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
export const button = (label, action, cls = 'secondary', extra = '') =>
  `<button class="${cls}" data-action="${action}" ${extra}>${tr(label)}</button>`;
export const field = (label, name, value = '', type = 'text', extra = '') =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
export const sceneLabel = (s) =>
  ['员工助手', '客户客服', '销售顾问', '其他'].includes(s) ? tr(s) : s;
export const time = (s) => new Date(s).toLocaleString(getLocale(), { hour12: false });
