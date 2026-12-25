// G1: what the number check of a tool-use answer found, shown under the answer (modules/agent/numbers.mjs).
// `check` = { checked, found: [{ number, from, derived }], missing: [...], retried, reminded }; `from` is a step index or 'question'.
import { esc } from './primitives.js';

const WORDS = {
  ok: ['数字已核对', '数値を照合済み', 'Numbers checked'],
  warn: ['个数字未核实', '件の数値は未確認', 'not verified'],
  from: ['来自', '出典：', 'from'],
  derived: ['由查到的数字算出', '照会した数値から計算', 'worked out from looked-up numbers'],
  question: ['问题里给出', '質問に記載', 'given in the question'],
  missing: ['没在这次查到的数据里找到', '今回照会したデータに見当たりません', 'not found in the data looked up'],
  reminded: ['模型一开始没有查数据就写了数字，系统提醒后才重新作答。', 'モデルは最初、データを照会せずに数値を書きました。システムの指摘後に答え直しています。', 'The model first wrote figures without looking anything up; it answered again after the system pointed this out.'],
  note: ['只核对数字是否来自查到的数据，不判断推理是否正确。', '数値が照会データ由来かのみを確認し、推論の正しさは判断しません。', 'Only checks that figures come from the data looked up, not whether the reasoning is right.'],
};
const say = (lang, key) => WORDS[key][lang === 'ja' ? 1 : lang === 'en' ? 2 : 0];

// The one-line summary, for a pill or a heading.
export function checkSummary(check, lang) {
  if (!check?.checked) return '';
  const missing = check.missing?.length || 0;
  return missing ? (lang === 'en' ? missing + ' numbers ' + say(lang, 'warn') : missing + ' ' + say(lang, 'warn')) : say(lang, 'ok') + ' (' + check.checked + ')';
}

// Each number with where it came from; `stepName(i)` names step i of the run.
export function checkDetails(check, lang, stepName) {
  if (!check?.checked) return '';
  const rows = (check.found || []).map((f) => `<li><span class="ok">✓</span> <b>${esc(f.number)}</b> · ${f.from === 'question' ? say(lang, 'question') : f.derived || f.from === null ? say(lang, 'derived') : say(lang, 'from') + ' ' + esc(stepName(f.from) || '#' + (Number(f.from) + 1))}</li>`)
    .concat((check.missing || []).map((n) => `<li><span class="no">✕</span> <b>${esc(n)}</b> · ${say(lang, 'missing')}</li>`));
  return `<ul class="number-check">${rows.join('')}</ul>${check.reminded ? `<p class="muted small">${say(lang, 'reminded')}</p>` : ''}<p class="muted small">${say(lang, 'note')}</p>`;
}
