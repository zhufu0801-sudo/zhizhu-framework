// Somebody opens a page their role does not cover (a link from a colleague, an old bookmark). The server refuses the
// data anyway; this says it once and the same way everywhere, with who can help and the way on.
const TEXT = {
  'zh-CN': { owner: '这个页面只有企业管理员能用', editor: '这个页面只有企业管理员和编辑者能用', ask: '需要的话，请企业管理员帮你看，或者请他在“企业成员”里调整你的角色。', home: '回到首页' },
  ja: { owner: 'このページを使えるのは企業管理者だけです', editor: 'このページを使えるのは企業管理者と編集者だけです', ask: '必要なときは、企業管理者に確認を頼むか、「企業メンバー」で役割の変更を依頼してください。', home: 'ホームへ' },
  en: { owner: 'Only company administrators can use this page', editor: 'Only administrators and editors can use this page', ask: 'If you need it, ask a company administrator to look for you, or to change your role under Members.', home: 'Go to the start page' },
};
// need: 'owner' or 'editor', as in the menu's page list. The words are fixed: nothing from data goes in here.
export function noAccessHtml(lang, need) {
  const t = TEXT[lang] || TEXT['zh-CN'];
  return `<section class="zz-closed" role="status" style="max-width:560px;margin:48px auto;padding:28px 30px;box-sizing:border-box;border-radius:18px;background:var(--surface,#fff);width:calc(100% - 32px)"><h1 style="font-size:21px;line-height:1.4;margin:0 0 10px">${t[need === 'editor' ? 'editor' : 'owner']}</h1><p style="margin:0 0 20px;line-height:1.7;color:var(--muted,#6e6e73)">${t.ask}</p><a class="button primary" href="/">${t.home}</a></section>`;
}
