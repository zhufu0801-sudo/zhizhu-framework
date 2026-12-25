// How an answer read the company's knowledge, in words people can check: which way, and why.
// Used under answers, in acceptance results and on the diagnosis page.
const pick = (locale, zh, ja, en) => (locale === 'ja' ? ja : locale === 'en' ? en : zh);

export function routeName(mode, locale = 'zh-CN') {
  const names = {
    rag: ['查原文', '原文を検索', 'Original text'],
    wiki: ['查 Wiki 概要', 'Wiki の要約を検索', 'Wiki overview'],
    combined: ['查概念和关系，再查原文', '概念と関係を確認し原文も検索', 'Concepts and relations, with the text'],
    business: ['查业务数据（库存、订单、BOM）', '業務データ（在庫・注文・BOM）を照会', 'Business data (stock, orders, BOM)'],
    graphrag: ['查关系和原文', '関係と原文を検索', 'Relations and text'],
    ontology: ['统一术语后查原文', '用語をそろえて原文を検索', 'Terms, then text'],
    standard: ['标准问答', '標準回答', 'Standard answer'],
    data: ['数据查询', 'データ照会', 'Data query'],
    split: ['分开查', '分けて検索', 'Read in parts'],
  }[mode];
  return names ? pick(locale, ...names) : mode || '';
}

function reasonText(route, locale) {
  const reasons = {
    concept: ['问题里有已审核的业务概念', '質問に確認済みの業務概念が含まれる', 'the question names a reviewed concept'],
    relation: ['问的是东西之间的关系或影响范围', '物事の関係や影響範囲を聞いている', 'it asks how things relate or what is affected'],
    summary: ['问的是概要，且有已审核的 Wiki', '概要を聞いており、確認済みの Wiki がある', 'it asks for an overview and reviewed Wiki pages exist'],
    business: ['问的是库存、订单等实际数据，助手能查', '在庫・注文など実データの質問で、アシスタントが照会できる', 'it asks for live stock or orders, which the assistant can look up'],
    tools: ['助手直接用工具查了业务数据', 'アシスタントがツールで業務データを照会した', 'the assistant looked up business data with its tools'],
    only_raw: ['只有原文可查', '検索できるのは原文のみ', 'only the original text is prepared'],
    plain: ['普通问题，直接查原文', '一般的な質問のため原文を検索', 'an ordinary question, read from the text'],
    unsure: ['规则拿不准，按原文查', 'ルールで判断できず原文を検索', 'the rules were unsure, so the text was read'],
    model: ['规则拿不准，由模型判断', 'ルールで判断できず、モデルが判断', 'the rules were unsure; the model chose'],
    setting: ['助手设定为固定方式', 'アシスタントの設定で固定', 'fixed in the assistant settings'],
    standard: ['和标准问答完全一致', '標準回答と一致', 'it matches a standard answer'],
    data: ['属于已配置的数据查询', '設定済みのデータ照会に該当', 'it matches a configured data query'],
    split: ['一句里有几个问题', '1 つの文に複数の質問', 'several questions in one'],
  }[route.reason];
  return reasons ? pick(locale, ...reasons) : '';
}

// When the answer is "not enough evidence": which documents were read, so the reply is not just a fixed sentence.
function abstainText(route, locale) {
  if (!route?.abstained) return '';
  const q = (n) => pick(locale, '《', '『', '"') + n + pick(locale, '》', '』', '"');
  const looked = (route.looked || []).map(q).join(pick(locale, '、', '、', ', '));
  // Stock, an order, a BOM: the documents do not hold them, the assistant's tools do.
  if (route.tryTools) return pick(locale, '这像是在问库存、订单这类实际数据，资料里不会有。请把提问框旁边的方式换成“查数据（工具）”再问一次。', '在庫・受注などの実データについての質問のようです。資料には載っていないため、質問欄の横で「データ照会（ツール）」を選んで、もう一度お尋ねください。', 'This looks like a question about live data such as stock or orders, which the documents do not hold. Choose "Query data (tools)" next to the question box and ask again.');
  return looked
    ? pick(locale, '查过' + looked + '，里面没有写到这件事，所以没有回答，而不是猜。', looked + 'を確認しましたが、この件の記載がないため、推測で答えていません。', 'Checked ' + looked + '; they do not cover this, so no guess was made.')
    : pick(locale, '没有找到和这个问题有关的资料，所以没有回答，而不是猜。', 'この質問に関係する資料が見つからないため、推測で答えていません。', 'No document covers this question, so no guess was made.');
}

export function routeText(route, locale = 'zh-CN') {
  const abstain = abstainText(route, locale);
  const base = routeLine(route, locale);
  return base && abstain ? base + pick(locale, '。', '。', '. ') + abstain : base || abstain;
}

function routeLine(route, locale) {
  if (!route?.mode) return '';
  // Two or three questions in one message: each part and how it was read.
  if (route.mode === 'split' && Array.isArray(route.parts)) {
    const marks = ['①', '②', '③'];
    return pick(locale, '本次分成 ' + route.parts.length + ' 个问题查：', '今回は ' + route.parts.length + ' つの質問に分けて検索：', 'Read as ' + route.parts.length + ' questions: ')
      + route.parts.map((p, i) => marks[i] + pick(locale, '“', '「', '"') + p.question + pick(locale, '”', '」', '"') + ' ' + routeName(p.mode, locale)).join(pick(locale, '；', '、', '; '));
  }
  const why = reasonText(route, locale);
  let text = pick(locale, '本次读取方式：', '今回の読み取り方法：', 'How this was read: ') + routeName(route.mode, locale) + (why ? pick(locale, '（', '（', ' (') + why + pick(locale, '）', '）', ')') : '');
  if (route.asked) text += pick(locale, '。按补全后的问题“', '。補った質問「', '. Searched as "') + route.asked + pick(locale, '”查的', '」で検索', '"');
  if (route.fallback === 'wiki_empty') text += pick(locale, '。Wiki 里没有找到，改查原文', '。Wiki に該当がなく原文を検索', '. Nothing in the Wiki, so the text was read');
  if (route.fallback === 'no_structure') text += pick(locale, '。没有对上已审核的概念或关系，按原文回答', '。確認済みの概念・関係に該当がなく原文で回答', '. No reviewed concept or relation matched, so the text was used');
  return text;
}

// The choices for an acceptance question ('' = not checked).
export function routeChoices(locale = 'zh-CN') {
  return [
    ['', pick(locale, '不检查', 'チェックしない', 'Not checked')],
    ...['rag', 'wiki', 'combined', 'business'].map((mode) => [mode, routeName(mode, locale)]),
  ];
}
