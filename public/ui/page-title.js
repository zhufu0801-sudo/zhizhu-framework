// The browser tab's title in the reader's language.
// A page's HTML carries its title as "中文 / 日本語 / English" (or "中文 / 日本語"), so the tab has a name before any
// script runs. Pages that set their own title are left alone: this only replaces a title that is still in that
// written form, or one this module set itself (so it follows a change of language).
export function pickTitle(full, lang) {
  const parts = String(full || '').split(' / ').map((x) => x.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((x) => !x)) return '';
  const own = lang === 'ja' ? parts[1] : lang === 'en' ? parts[2] || parts[0] : parts[0];
  return own + ' · 知筑';
}
if (typeof document !== 'undefined') {
  const written = document.title;
  let mine = '';
  // <html lang> says what is written in the file until the page's own script has chosen: until then, the reader's choice.
  const first = document.documentElement.lang, chosen = () => { try { return localStorage.getItem('zz_portal_locale') || localStorage.getItem('zz_locale'); } catch { return ''; } };
  const language = () => {
    const now = document.documentElement.lang, lang = (now !== first && now) || chosen() || now || 'zh-CN';
    return lang.startsWith('ja') ? 'ja' : lang.startsWith('en') ? 'en' : 'zh-CN';
  };
  const apply = () => {
    if (document.title !== written && document.title !== mine) return; // the page named itself
    const next = pickTitle(written, language());
    if (next) { mine = next; document.title = next; }
  };
  apply();
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
}
