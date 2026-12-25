const entries = [
  {
    id: 'product',
    version: '1.0.0',
    name: { 'zh-CN': '产品咨询', ja: '製品案内' },
    description: {
      'zh-CN': '介绍产品、规格、保修与购买咨询。',
      ja: '製品の仕様、保証、ご購入に関するご案内。',
    },
    scene: '销售顾问',
    mission:
      '依据获准产品资料回答，不编造价格、库存或承诺；缺少依据时联系人工。\n承認された製品資料に基づき回答し、価格・在庫・保証を推測せず、不明な場合は担当者へ案内してください。',
    checklist: {
      'zh-CN': ['公司介绍', '产品与规格', '价格说明', '保修政策', '联系方式'],
      ja: ['会社紹介', '製品と仕様', '価格に関する説明', '保証規定', 'お問い合わせ先'],
    },
    demo: {
      title: '虚构产品资料 / 架空の製品資料',
      text: '【虚构演示资料 / 架空のデモ資料】\n知筑演示灯 L1 的保修期为 12 个月。\nデモライト L1 の保証期間は 12 か月です。\n知筑演示灯 L1 的额定功率为 8 W。\nデモライト L1 の定格消費電力は 8 W です。\n价格及库存请联系演示客服；不存在真实售卖。価格・在庫はデモ窓口へ。実際の販売はありません。',
      questions: [
        ['产品保修期是多少？', '12'],
        ['製品の保証期間は何か月ですか？', '12'],
      ],
    },
  },
  {
    id: 'employee',
    version: '1.0.0',
    name: { 'zh-CN': '员工知识助手', ja: '社内ナレッジ' },
    description: {
      'zh-CN': '查询制度、入职流程与常见内部问题。',
      ja: '社内規定、入社手続き、よくある質問を確認できます。',
    },
    scene: '员工助手',
    mission:
      '只依据获准内部制度回答，缺少依据时联系对应负责人，不披露未授权资料。\n閲覧権限のある社内規定に基づいて回答し、不明な場合は担当部署に確認してください。',
    checklist: {
      'zh-CN': ['公司介绍', '入职流程', '差旅制度', '常见问题', '部门联系方式'],
      ja: ['会社紹介', '入社手続き', '出張規定', 'よくある質問', '部署の連絡先'],
    },
    demo: {
      title: '虚构差旅制度 / 架空の出張規定',
      text: '【虚构演示资料 / 架空のデモ資料】\n演示公司的出差住宿标准为每晚 500 元。此金额仅用于测试，不代表真实公司政策。\n架空のデモ会社の宿泊費上限は 1 泊 500 元です。テスト用の規定であり、実在する会社の制度ではありません。',
      questions: [
        ['出差住宿标准是多少？', '500'],
        ['宿泊費の上限はいくらですか？', '500'],
      ],
    },
  },
  {
    id: 'support',
    version: '1.0.0',
    name: { 'zh-CN': '售后客服', ja: 'アフターサポート' },
    description: {
      'zh-CN': '说明服务流程、材料要求与人工联系方式。',
      ja: 'サポートの手順、必要書類、担当窓口をご案内します。',
    },
    scene: '客户客服',
    mission:
      '根据获准售后政策解释流程，不声称已经退款、维修或修改订单。需要操作时转交人工。\n承認されたサポート規定をご案内し、返金・修理・注文変更を実行したと主張しないでください。',
    checklist: {
      'zh-CN': ['服务政策', '申请材料', '处理时效', '常见故障', '人工联系方式'],
      ja: ['サービス規定', '申請に必要な書類', '対応期間', 'よくある不具合', '担当窓口'],
    },
    demo: {
      title: '虚构售后说明 / 架空のサポート案内',
      text: '【虚构演示资料 / 架空のデモ資料】\n演示售后申请将在 2 个工作日内由人工联系，需提供产品型号和问题描述。此流程不执行真实业务。\nデモのお問い合わせには 2 営業日以内に担当者からご連絡します。製品型番と状況をご用意ください。実際の業務処理は行いません。',
      questions: [
        ['售后申请多久联系？', '2'],
        ['お問い合わせへの連絡は何営業日以内ですか？', '2'],
      ],
    },
  },
];
export function listTemplates() {
  return entries.map(({ demo, mission, ...entry }) => structuredClone(entry));
}
export function instantiateTemplate(templateId, mode, locale = 'zh-CN') {
  const entry = entries.find((e) => e.id === templateId);
  if (!entry) throw Object.assign(new Error('模板不存在'), { status: 400 });
  if (!['demo', 'blank'].includes(mode))
    throw Object.assign(new Error('请选择演示或空白模式'), { status: 400 });
  if (!['zh-CN', 'ja'].includes(locale))
    throw Object.assign(new Error('语言选项无效'), { status: 400 });
  const brand = { defaultLanguage: locale };
  if (mode === 'demo')
    Object.assign(brand, {
      company: { 'zh-CN': '知筑演示公司（虚构）', ja: '知築デモ株式会社（架空）' },
      tagline: { 'zh-CN': '仅供产品演示', ja: '製品デモ専用' },
      introduction: {
        'zh-CN': '这是一家虚构公司，所有产品和制度均为演示数据。',
        ja: '架空の会社です。製品と規定はすべてデモ用のデータです。',
      },
      welcome: {
        'zh-CN': '你好！欢迎体验虚构企业 AI 演示。',
        ja: 'こんにちは。架空の企業 AI デモへようこそ。',
      },
      contact: {
        'zh-CN': '演示联系地址：demo@example.test（不可投递）',
        ja: 'デモ連絡先：demo@example.test（送信不可）',
      },
      questions: { 'zh-CN': [entry.demo.questions[0][0]], ja: [entry.demo.questions[1][0]] },
    });
  return {
    config: {
      name: entry.name[locale],
      scene: entry.scene,
      mission: entry.mission,
      tone: '专业、礼貌 / 丁寧でわかりやすく',
      welcome: locale === 'ja' ? 'こんにちは。ご質問をどうぞ。' : '你好，请问有什么可以帮你？',
      grounded: true,
      answerLanguage: 'auto',
      brand,
      template: { id: entry.id, version: entry.version, startingMode: mode },
    },
    docs:
      mode === 'demo'
        ? [
            {
              name: entry.demo.title,
              category: '演示 / デモ',
              access: 'all',
              text: entry.demo.text,
            },
          ]
        : [],
    tests:
      mode === 'demo'
        ? entry.demo.questions.map(([question, expected]) => ({ question, expected }))
        : [],
  };
}
