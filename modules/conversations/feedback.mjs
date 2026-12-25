// Feedback on an answer: right, or one of four kinds of wrong, each handled its own way.
//   有误 (wrong)      → the company's administrators and editors are told at once: a wrong answer gets fixed.
//   过期 (outdated)   → the owners of the documents it cited (质量运营 → 资料责任人), else administrators and editors.
//   不全 (incomplete), 无关 (off topic) → counted on the quality page; no notice, so nobody is flooded.
// 需要修改 is the old single "needs changes" value: still accepted, shown as it was.
import { fail } from '../core/values.mjs';

export const FEEDBACK = ['', '正确', '有误', '不全', '过期', '无关', '需要修改'];
export const feedbackValue = (v) => (FEEDBACK.includes(v) ? v : fail(400, '反馈选项无效'));

const TITLE = {
  有误: { 'zh-CN': '有人把一个回答标记为“有误”', ja: '回答が「誤り」と報告されました', en: 'An answer was reported as wrong' },
  过期: { 'zh-CN': '有人把一个回答标记为“过期”', ja: '回答が「古い」と報告されました', en: 'An answer was reported as outdated' },
};

// Who hears about it. `sources` is what the answer cited (JSON text or an array of { id }).
export function feedbackNotice({ get, all, notifications }, t, assistantName, value, sources, question = '') {
  if (!TITLE[value] || !notifications) return 0;
  const editors = all("SELECT user FROM members WHERE tenant=? AND role IN ('owner','editor')", t).map((x) => x.user);
  let to = editors;
  if (value === '过期') {
    let cited = [];
    try { cited = (typeof sources === 'string' ? JSON.parse(sources || '[]') : sources || []).map((s) => s?.id).filter(Boolean); } catch {}
    const owners = [...new Set(cited)].map((doc) => get('SELECT owner FROM doc_reviews WHERE tenant=? AND doc=?', t, doc)?.owner).filter((u) => u && editors.includes(u));
    if (owners.length) to = owners;
  }
  return notifications.notify(t, [...new Set(to)], {
    kind: 'alert', link: '/?page=stats', title: TITLE[value],
    // The question's start: each mark is its own matter (identical notices still unread are merged), and only
    // administrators and editors get it, who see the questions on the usage page anyway.
    body: ((q) => ({
      'zh-CN': (q ? '问题：' + q + '。' : '') + (assistantName ? '助手：' + assistantName + '。' : '') + (value === '过期' ? '请核对它引用的资料是否需要更新。' : '请在“使用与反馈”里查看并修正资料或设置。'),
      ja: (q ? '質問：' + q + '。' : '') + (assistantName ? 'アシスタント：' + assistantName + '。' : '') + (value === '过期' ? '引用された資料の更新が必要か確認してください。' : '「利用状況とフィードバック」で確認し、資料または設定を直してください。'),
      en: (q ? 'Question: ' + q + '. ' : '') + (assistantName ? 'Assistant: ' + assistantName + '. ' : '') + (value === '过期' ? 'Check whether the documents it cites need updating.' : 'Open Usage and feedback, then correct the documents or the settings.'),
    }))(question ? String(question).replace(/\s+/g, ' ').slice(0, 40) : ''),
  });
}
