// How one argument of a tool call is shown to the person who decides on it (the approvals page).
// A choice from a fixed list is named in the reader's language where the word is a common one; a list of lines sent
// as JSON text (an order's lines) becomes a small table in place of raw JSON. Anything else is shown as it was sent.
// No DOM and no imports, so the same code is checked in tests as it runs in the page.
const WORDS = {
  purchase: ['采购', '仕入', 'Purchase'], sale: ['销售', '販売', 'Sale'], in: ['入库', '入庫', 'In'], out: ['出库', '出庫', 'Out'],
  income: ['收入', '収入', 'Income'], expense: ['支出', '支出', 'Expense'],
  code: ['编码', 'コード', 'Code'], qty: ['数量', '数量', 'Quantity'], price: ['单价', '単価', 'Unit price'], name: ['名称', '名称', 'Name'],
  unit: ['单位', '単位', 'Unit'], amount: ['金额', '金額', 'Amount'], note: ['备注', '備考', 'Note'], quantity: ['数量', '数量', 'Quantity'],
};
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const word = (key, lang) => (Object.hasOwn(WORDS, key) ? WORDS[key][lang === 'ja' ? 1 : lang === 'en' ? 2 : 0] : key);
const simple = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);

// What an argument is called: the tool's own description of it, else the common word for its name, else the name.
// How it is written ("JSON list: …") matters to the model, not to the person who approves.
export const argumentName = (name, property, lang = 'zh-CN', translate = (x) => x) => (property?.description ? translate(property.description).replace(/^JSON (数组|配列|list)[：:]\s*/, '') : word(name, lang));
// value: what was sent. property: its entry in the tool's input schema. translate: for words the page already knows.
export function argumentValueHtml(value, property, lang = 'zh-CN', translate = (x) => x) {
  if (typeof value === 'boolean') return lang === 'ja' ? (value ? 'はい' : 'いいえ') : lang === 'en' ? (value ? 'Yes' : 'No') : (value ? '是' : '否');
  if (typeof value === 'string' && Array.isArray(property?.enum) && property.enum.includes(value)) return esc(Object.hasOwn(WORDS, value) ? word(value, lang) : translate(value));
  if (typeof value === 'string' && value.startsWith('[{')) {
    try {
      const rows = JSON.parse(value);
      const flat = Array.isArray(rows) && rows.length && rows.length <= 50 && rows.every((r) => r && typeof r === 'object' && !Array.isArray(r) && Object.values(r).every(simple));
      const keys = flat ? [...new Set(rows.flatMap((r) => Object.keys(r)))] : [];
      if (flat && keys.length && keys.length <= 6)
        return `<table class="lines"><thead><tr>${keys.map((k) => `<th>${esc(word(k, lang))}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${keys.map((k) => `<td>${esc(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    } catch { /* not JSON after all: shown as sent */ }
  }
  return esc(value);
}
