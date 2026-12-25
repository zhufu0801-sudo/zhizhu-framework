// Confirm and prompt boxes drawn in the page, in place of the browser's own confirm() and prompt().
// The browser's boxes put the site address above the message and look different everywhere; an embedded browser
// (the one inside a desktop assistant app, some in-app web views) answers them "cancel" without showing anything,
// so a button that asks first silently did nothing there. These behave the same in every browser.
//   await confirmBox('删除这条记录？')            → true | false
//   await promptBox('不采用的原因（可空）：', '')   → the text | null when cancelled
const words = () => {
  const lang = document.documentElement.lang || localStorage.getItem('zz_portal_locale') || localStorage.getItem('zz_locale') || 'zh-CN';
  return { ja: ['OK', 'キャンセル'], en: ['OK', 'Cancel'] }[lang] || ['确定', '取消'];
};
let styled = false;
function style() {
  if (styled) return;
  styled = true;
  const sheet = document.createElement('style');
  sheet.textContent = `dialog.zz-ask{border:0;border-radius:14px;padding:22px;max-width:440px;width:calc(100% - 32px);box-sizing:border-box;color:var(--ink,#1d1d1f);background:var(--surface,#fff);box-shadow:0 24px 70px rgba(0,0,0,.22),0 0 0 .5px rgba(0,0,0,.12);font:inherit;text-align:left}
dialog.zz-ask::backdrop{background:rgba(0,0,0,.28)}
dialog.zz-ask p{margin:0 0 18px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6;font-size:15px}
dialog.zz-ask input{display:block;width:100%;box-sizing:border-box;margin:0 0 18px;padding:10px;border:1px solid #c7c7cc;border-radius:8px;font:inherit;font-size:16px;color:inherit;background:transparent}
dialog.zz-ask .zz-ask-actions{display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap}
dialog.zz-ask button{min-height:44px;min-width:88px;padding:0 18px;border-radius:10px;border:1px solid #c7c7cc;background:transparent;color:inherit;font:inherit;font-size:15px;cursor:pointer}
dialog.zz-ask button.zz-ask-ok{background:#0071e3;border-color:#0071e3;color:#fff}
dialog.zz-ask button:focus-visible,dialog.zz-ask input:focus-visible{outline:2px solid #0071e3;outline-offset:2px}`;
  document.head.append(sheet);
}
function ask(message, value) {
  style();
  const asksText = value !== undefined;
  return new Promise((resolve) => {
    const [okWord, cancelWord] = words();
    const before = document.activeElement;
    const box = document.createElement('dialog');
    box.className = 'zz-ask';
    box.setAttribute('role', 'alertdialog');
    const text = document.createElement('p');
    text.id = 'zz-ask-' + Math.random().toString(36).slice(2);
    text.textContent = String(message ?? '');
    box.setAttribute('aria-labelledby', text.id);
    const field = asksText ? Object.assign(document.createElement('input'), { type: 'text', value: String(value ?? ''), maxLength: 500 }) : null;
    if (field) field.setAttribute('aria-labelledby', text.id);
    const actions = Object.assign(document.createElement('div'), { className: 'zz-ask-actions' });
    const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: cancelWord });
    const ok = Object.assign(document.createElement('button'), { type: 'button', textContent: okWord, className: 'zz-ask-ok' });
    actions.append(cancel, ok);
    box.append(text, ...(field ? [field] : []), actions);
    let settled = false;
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      if (box.open && typeof box.close === 'function') box.close();
      box.remove();
      if (before && typeof before.focus === 'function' && document.contains(before)) before.focus();
      resolve(answer);
    };
    const yes = () => finish(asksText ? field.value : true), no = () => finish(asksText ? null : false);
    ok.addEventListener('click', yes);
    cancel.addEventListener('click', no);
    // Esc, and a click on the dimmed page behind the box, are "cancel".
    box.addEventListener('cancel', (event) => { event.preventDefault(); no(); });
    box.addEventListener('click', (event) => { if (event.target === box) no(); });
    if (field) field.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); yes(); } });
    // The page's own listeners (most pages handle every click and key on the document) never see what happens here.
    for (const type of ['click', 'keydown', 'keyup', 'input', 'change', 'submit']) box.addEventListener(type, (event) => event.stopPropagation());
    document.body.append(box);
    if (typeof box.showModal === 'function') box.showModal(); else box.setAttribute('open', '');
    (field || ok).focus();
    if (field) field.select();
  });
}
export const confirmBox = (message) => ask(message);
export const promptBox = (message, value = '') => ask(message, value);
