// The interface language goes with the company. Somebody who works in a Chinese and in a Japanese company used to
// see one company's data under the other's language, because a browser kept a single choice for both. Now each
// company keeps the language it was last used in (in this browser), and changing the company changes the page to it.
// A company nobody chose a language for keeps the one on screen.
const KEY = 'zz_lang_by_company', LANGS = ['zh-CN', 'ja', 'en'];
const isCompany = (el) => ['tenant', 'workspace', 'zz-company'].includes(el.id) || el.dataset?.act === 'workspace';
const isLanguage = (el) => ['language', 'locale', 'ui-language', 'zz-lang'].includes(el.id) || el.dataset?.act === 'language';

// The stored choices, safe to use whatever is in the browser's storage.
export function readChoices(text) {
  try { const v = JSON.parse(text || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, l]) => LANGS.includes(l))) : {}; } catch { return {}; }
}
// The language to change to when this company is chosen ('' : stay).
export const languageFor = (choices, company, now) => (Object.hasOwn(choices, company) && choices[company] !== now ? choices[company] : '');

if (typeof document !== 'undefined') {
  const now = () => localStorage.getItem('zz_portal_locale') || localStorage.getItem('zz_locale') || 'zh-CN';
  const remember = (company, lang) => { if (company && LANGS.includes(lang)) localStorage.setItem(KEY, JSON.stringify({ ...readChoices(localStorage.getItem(KEY)), [company]: lang })); };
  // Before the page's own handler, which stores the new company and loads it.
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el?.tagName !== 'SELECT') return;
    try {
      if (isLanguage(el)) return remember(localStorage.getItem('zz_workspace'), el.value);
      if (!isCompany(el) || !el.value) return;
      const lang = now(), next = languageFor(readChoices(localStorage.getItem(KEY)), el.value, lang);
      // The company being left keeps the language it is shown in.
      remember(localStorage.getItem('zz_workspace'), lang);
      if (!next) return;
      e.stopImmediatePropagation();
      localStorage.setItem('zz_workspace', el.value);
      localStorage.setItem('zz_locale', next);
      localStorage.setItem('zz_portal_locale', next);
      location.reload();
    } catch { /* storage is off: one language for all, as before */ }
  }, true);
}
