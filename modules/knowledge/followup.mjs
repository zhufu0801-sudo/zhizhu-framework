// A follow-up question ("那 AB-36 呢", "それは？", "what about the second one?") is turned into a question that stands
// on its own before the company's knowledge is searched. The answer is still written for the conversation as it was
// asked; only the search uses the rewritten question. Without a model, or when the model cannot help, the previous
// question is put in front of this one, as before.

// Short questions and questions that point back ("那…", "それ…", "what about…") are the ones that need it.
export function looksLikeFollowUp(question) {
  const q = String(question || '').trim();
  if (!q) return false;
  if (q.replace(/\s/g, '').length <= 12) return true;
  return /^(?:那|那么|那它|它|这个|那个|这|还有|再|其他的|另一个|そ(?:れ|の|ちら|っち)|では|じゃあ|あれ|これ|ほかの|他の|what about|how about|and\b|also\b|it\b|that\b|this\b)/i.test(q)
    || /(?:呢|吗呢|は|って|のほうは)[？?]?$/.test(q);
}

// What the model is told: the previous turns (questions and the start of their answers) and the new question;
// it writes one question back, in the language of the new one. It does not answer.
export function rewritePrompt(history, question) {
  return [
    { role: 'system', content: '你在帮企业知识库理解员工的追问。根据之前的对话，把员工最新的追问改写成一句不看上文也能懂的完整问题，用追问本身的语言（日语就写日语）。不要回答问题，不要加上文里没有的条件。只回答一行 JSON：{"question":"改写后的问题"}。' },
    { role: 'user', content: JSON.stringify({ previous: history.slice(-2).map((h) => ({ question: String(h.question || '').slice(0, 300), answer: String(h.answer || '').slice(0, 300) })), followUp: String(question).slice(0, 500) }) },
  ];
}

// The first JSON object of the reply; a question of 2 to 300 characters that is not the same as the one asked.
export function readRewrite(reply, question) {
  const s = String(reply || '').replace(/<think>[\s\S]*?<\/think>/g, '');
  const m = s.match(/\{[\s\S]*?\}/);
  if (!m) return '';
  try {
    const v = JSON.parse(m[0]);
    const q = typeof v.question === 'string' ? v.question.trim() : '';
    if (q.length < 2 || q.length > 300 || q === String(question).trim()) return '';
    return q;
  } catch { return ''; }
}
