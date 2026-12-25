// An eye button beside every password or key field, to see what was typed before saving. A value already
// saved is never sent back to the page, so the eye shows only what is in the field now.
// Pages get it through back-nav.js; the workspace (index) and the ask page import it themselves.
const TEXT = {
  'zh-CN': ['显示', '隐藏'],
  ja: ['表示', '非表示'],
  en: ['Show', 'Hide'],
};
const words = () => {
  const lang = document.documentElement.lang || localStorage.getItem('zz_locale') || 'zh-CN';
  return TEXT[lang.startsWith('ja') ? 'ja' : lang.startsWith('en') ? 'en' : 'zh-CN'];
};
const EYE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="m2 2 20 20"/></svg>';

if (!document.getElementById('zz-reveal-style')) {
  const style = document.createElement('style');
  style.id = 'zz-reveal-style';
  style.textContent = `
.zz-reveal{position:relative;display:block}
.zz-reveal>input{width:100%;box-sizing:border-box;padding-right:40px}
.zz-reveal>button{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:32px;height:32px;display:inline-flex;align-items:center;justify-content:center;padding:0;margin:0;border:0;border-radius:8px;background:transparent;color:#6e6e73;cursor:pointer;min-width:0;box-shadow:none}
.zz-reveal>button:hover{background:rgba(0,0,0,.06);color:#1d1d1f}
.zz-reveal>button:focus-visible{outline:2px solid #0071e3;outline-offset:1px}`;
  document.head.appendChild(style);
}

function attach(input) {
  if (input.dataset.zzReveal || input.closest('.zz-reveal')) return;
  input.dataset.zzReveal = '1';
  const wrap = document.createElement('span');
  wrap.className = 'zz-reveal';
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  const button = document.createElement('button');
  button.type = 'button';
  const draw = () => {
    const shown = input.type === 'text', [show, hide] = words();
    button.innerHTML = shown ? EYE_OFF : EYE;
    button.setAttribute('aria-label', shown ? hide : show);
    button.title = shown ? hide : show;
    button.setAttribute('aria-pressed', String(shown));
  };
  button.addEventListener('click', () => {
    input.type = input.type === 'password' ? 'text' : 'password';
    draw();
    input.focus();
  });
  draw();
  wrap.appendChild(button);
  // Hidden again when the form is sent, so a revealed key does not stay on screen.
  input.form?.addEventListener('submit', () => { if (input.type === 'text') { input.type = 'password'; draw(); } });
}
const scan = (root) => root.querySelectorAll?.('input[type="password"]:not([data-zz-reveal])').forEach(attach);
scan(document);
new MutationObserver((records) => {
  for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) { if (n.matches?.('input[type="password"]')) attach(n); else scan(n); }
}).observe(document.documentElement, { childList: true, subtree: true });
