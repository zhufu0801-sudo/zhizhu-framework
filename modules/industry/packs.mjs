// Industry packs: what a company of one kind gets switched on and filled in when it starts.
// Every pack only uses things that exist anyway (plugins, data tables, an assistant, bookkeeping
// categories, the daily brief, suggested scheduled tasks); nothing here is new behaviour.
// Texts are in Chinese, Japanese and English; table and field names follow the content language.
const T = (zh, ja, en) => ({ 'zh-CN': zh, ja, en });
const field = (name, type, options) => ({ name, type, ...(options ? { options } : {}) });

const STOCK_TOOLS = ['plugin:inventory:inventory_stock', 'plugin:inventory:inventory_movements', 'plugin:inventory:inventory_orders', 'plugin:inventory:inventory_record_movement', 'plugin:inventory:inventory_create_order'];
const MONEY_TOOLS = ['plugin:finance:finance_summary', 'plugin:finance:finance_entries'];
const TABLE_TOOLS = ['plugin:tables:tables_list', 'plugin:tables:tables_query'];

export const PACKS = Object.freeze([
  {
    id: 'manufacturing',
    title: T('制造 · 工厂', '製造・工場', 'Manufacturing'),
    description: T('物料和成品的进销存、生产计划表、按月收支，每天提醒低库存。', '資材と製品の在庫・仕入・販売、生産計画表、月次収支。毎朝在庫不足を通知します。', 'Stock and orders for materials and products, a production plan table, monthly money in and out, and a daily low-stock reminder.'),
    plugins: ['inventory', 'finance', 'dashboard', 'tables'],
    categories: {
      'zh-CN': { income: ['销售收入', '加工费收入', '其他收入'], expense: ['原材料采购', '工资', '房租', '水电', '设备维修', '运费', '税费', '其他支出'] },
      ja: { income: ['売上', '加工賃収入', 'その他収入'], expense: ['原材料仕入', '給与', '家賃', '水道光熱費', '設備修繕', '運送費', '税金', 'その他支出'] },
      en: { income: ['Sales', 'Processing fees', 'Other income'], expense: ['Raw materials', 'Wages', 'Rent', 'Utilities', 'Repairs', 'Freight', 'Taxes', 'Other expenses'] },
    },
    tables: [
      {
        name: T('生产计划', '生産計画', 'Production plan'),
        description: T('每张单子生产什么、多少、哪天完成、谁负责。', '何を・いくつ・いつまでに・誰が作るか。', 'What to make, how many, by when and who is in charge.'),
        fields: {
          'zh-CN': [field('产品', 'text'), field('数量', 'number'), field('计划完成日', 'date'), field('状态', 'select', ['待生产', '生产中', '已完成']), field('负责人', 'text')],
          ja: [field('製品', 'text'), field('数量', 'number'), field('完了予定日', 'date'), field('状態', 'select', ['未着手', '生産中', '完了']), field('担当者', 'text')],
          en: [field('Product', 'text'), field('Quantity', 'number'), field('Due date', 'date'), field('Status', 'select', ['Planned', 'In progress', 'Done']), field('Owner', 'text')],
        },
      },
      {
        name: T('设备保养', '設備保守', 'Equipment maintenance'),
        description: T('设备、上次保养日期和下次保养日期。', '設備、前回と次回の保守日。', 'Machines with the last and next maintenance date.'),
        fields: {
          'zh-CN': [field('设备', 'text'), field('上次保养', 'date'), field('下次保养', 'date'), field('备注', 'text')],
          ja: [field('設備', 'text'), field('前回保守', 'date'), field('次回保守', 'date'), field('備考', 'text')],
          en: [field('Machine', 'text'), field('Last maintenance', 'date'), field('Next maintenance', 'date'), field('Note', 'text')],
        },
      },
    ],
    assistant: {
      name: T('工厂助手', '工場アシスタント', 'Factory assistant'),
      scene: '员工助手',
      mission: T('回答库存、采购、销售、生产计划和公司制度的问题。查数用工具，算数说明依据；库存、安全库存和出入库只用进销存的工具查（inventory_stock 的 lowOnly 可直接列出低于安全库存的商品），数据表只用于客户跟进等表格；要改库存或下单时只提交申请，等审批。', '在庫・仕入・販売・生産計画・社内規定の質問に答えます。数字はツールで調べ、計算の根拠を示します。在庫・安全在庫・入出庫は在庫管理のツールだけで調べ（inventory_stock の lowOnly で安全在庫を下回る商品を一覧できます）、データ表は顧客フォローなどの表にだけ使います。在庫変更や発注は申請のみ行い、承認を待ちます。', 'Answers questions about stock, purchases, sales, the production plan and company rules. Looks numbers up with tools and shows how it calculated; changes to stock or orders are only filed for approval. Stock, safety stock and movements come only from the inventory tools (inventory_stock with lowOnly lists items below safety stock); data tables are only for sheets such as customer follow-up.'),
      welcome: T('你好，可以问我库存、订单、生产计划或公司制度。', 'こんにちは。在庫・注文・生産計画・社内規定について質問できます。', 'Hello, ask me about stock, orders, the production plan or company rules.'),
      tools: ['core:knowledge_search', ...STOCK_TOOLS, ...TABLE_TOOLS],
    },
    tasks: [
      { name: T('每日低库存检查', '毎日の在庫不足チェック', 'Daily low-stock check'), time: '08:30', question: T('列出低于安全库存的物料：编码、名称、现有库存、安全库存，并按缺口给出建议采购数量。没有就说“库存正常”。', '安全在庫を下回る資材を、コード・名称・現在庫・安全在庫とともに挙げ、不足分から推奨発注数を示してください。なければ「在庫は正常」と答えてください。', 'List materials below safety stock with code, name, stock and safety stock, and suggest order quantities from the gap. If none, say “stock is fine”.') },
      { name: T('本周到期的生产计划', '今週期限の生産計画', 'Production due this week'), time: '08:40', days: [1], question: T('查生产计划表，列出本周计划完成但状态还不是“已完成”的单子。', '生産計画表から、今週完了予定で状態が「完了」でないものを挙げてください。', 'From the production plan, list items due this week whose status is not Done.') },
    ],
  },
  {
    id: 'trading',
    title: T('商贸 · 批发零售', '卸売・小売', 'Wholesale and retail'),
    description: T('商品进销存、采购和销售单、客户跟进表、应收账款提醒。', '商品の在庫・仕入・販売、注文、顧客フォロー表、売掛金の通知。', 'Stock, purchase and sales orders, a customer follow-up table, and reminders about receivables.'),
    plugins: ['inventory', 'finance', 'dashboard', 'tables'],
    categories: {
      'zh-CN': { income: ['销售收入', '其他收入'], expense: ['进货', '工资', '房租', '水电', '物流', '平台费用', '税费', '其他支出'] },
      ja: { income: ['売上', 'その他収入'], expense: ['仕入', '給与', '家賃', '水道光熱費', '物流費', 'プラットフォーム手数料', '税金', 'その他支出'] },
      en: { income: ['Sales', 'Other income'], expense: ['Purchases', 'Wages', 'Rent', 'Utilities', 'Logistics', 'Platform fees', 'Taxes', 'Other expenses'] },
    },
    tables: [
      {
        name: T('客户跟进', '顧客フォロー', 'Customer follow-up'),
        description: T('客户、联系人、阶段和下次跟进日期。', '顧客・担当者・段階・次回フォロー日。', 'Customers, contacts, stage and next follow-up date.'),
        fields: {
          'zh-CN': [field('客户', 'text'), field('联系人', 'text'), field('电话', 'text'), field('阶段', 'select', ['意向', '报价', '成交', '流失']), field('下次跟进', 'date'), field('备注', 'text')],
          ja: [field('顧客', 'text'), field('担当者', 'text'), field('電話', 'text'), field('段階', 'select', ['見込み', '見積', '成約', '失注']), field('次回フォロー', 'date'), field('備考', 'text')],
          en: [field('Customer', 'text'), field('Contact', 'text'), field('Phone', 'text'), field('Stage', 'select', ['Lead', 'Quoted', 'Won', 'Lost']), field('Next follow-up', 'date'), field('Note', 'text')],
        },
      },
    ],
    assistant: {
      name: T('门店助手', '店舗アシスタント', 'Store assistant'),
      scene: '员工助手',
      mission: T('回答商品库存、订单、客户跟进和公司制度的问题。查数用工具；库存、安全库存和出入库只用进销存的工具查（inventory_stock 的 lowOnly 可直接列出低于安全库存的商品），数据表只用于客户跟进等表格；要改库存或下单时只提交申请，等审批。', '商品在庫・注文・顧客フォロー・社内規定の質問に答えます。数字はツールで調べ、在庫・安全在庫・入出庫は在庫管理のツールだけで調べ（inventory_stock の lowOnly で安全在庫を下回る商品を一覧できます）、データ表は顧客フォローなどの表にだけ使います。在庫変更や発注は申請のみ行います。', 'Answers questions about stock, orders, customer follow-up and company rules; changes are only filed for approval. Stock, safety stock and movements come only from the inventory tools (inventory_stock with lowOnly lists items below safety stock); data tables are only for sheets such as customer follow-up.'),
      welcome: T('你好，可以问我库存、订单或客户跟进的情况。', 'こんにちは。在庫・注文・顧客フォローについて質問できます。', 'Hello, ask me about stock, orders or customer follow-up.'),
      tools: ['core:knowledge_search', ...STOCK_TOOLS, ...TABLE_TOOLS],
    },
    tasks: [
      { name: T('每日缺货检查', '毎日の欠品チェック', 'Daily out-of-stock check'), time: '08:30', question: T('列出低于安全库存的商品和现有库存，并说明哪些有未完成的采购单。', '安全在庫を下回る商品と現在庫を挙げ、未完了の仕入注文があるものを示してください。', 'List products below safety stock with their stock, and say which have an open purchase order.') },
      { name: T('今天要跟进的客户', '今日フォローする顧客', 'Customers to follow up today'), time: '09:00', question: T('查客户跟进表，列出下次跟进日期是今天或已经过了、阶段还不是成交或流失的客户。', '顧客フォロー表から、次回フォロー日が今日以前で、段階が成約・失注でない顧客を挙げてください。', 'From the follow-up table, list customers whose next follow-up is today or earlier and who are neither won nor lost.') },
    ],
  },
  {
    id: 'restaurant',
    title: T('餐饮', '飲食店', 'Restaurant'),
    description: T('食材库存和采购、每日营业额表、按月收支，每天提醒补货。', '食材の在庫と仕入、日次売上表、月次収支、毎朝の補充通知。', 'Ingredient stock and purchases, a daily takings table, monthly money in and out, and a daily restock reminder.'),
    plugins: ['inventory', 'finance', 'dashboard', 'tables'],
    categories: {
      'zh-CN': { income: ['堂食', '外卖', '其他收入'], expense: ['食材', '酒水', '人工', '房租', '水电燃气', '外卖平台佣金', '其他支出'] },
      ja: { income: ['店内飲食', 'テイクアウト・デリバリー', 'その他収入'], expense: ['食材', '飲料', '人件費', '家賃', '水道光熱費', 'デリバリー手数料', 'その他支出'] },
      en: { income: ['Dine-in', 'Delivery', 'Other income'], expense: ['Ingredients', 'Drinks', 'Staff', 'Rent', 'Utilities', 'Delivery commission', 'Other expenses'] },
    },
    tables: [
      {
        name: T('每日营业', '日次売上', 'Daily takings'),
        description: T('每天的堂食、外卖金额和客数。', '毎日の店内・デリバリー売上と客数。', 'Dine-in and delivery takings and covers per day.'),
        fields: {
          'zh-CN': [field('日期', 'date'), field('堂食', 'number'), field('外卖', 'number'), field('客数', 'number'), field('备注', 'text')],
          ja: [field('日付', 'date'), field('店内', 'number'), field('デリバリー', 'number'), field('客数', 'number'), field('備考', 'text')],
          en: [field('Date', 'date'), field('Dine-in', 'number'), field('Delivery', 'number'), field('Covers', 'number'), field('Note', 'text')],
        },
      },
    ],
    assistant: {
      name: T('店长助手', '店長アシスタント', 'Manager assistant'),
      scene: '员工助手',
      mission: T('回答食材库存、采购、营业额和店里规定的问题。查数用工具；库存、安全库存和出入库只用进销存的工具查（inventory_stock 的 lowOnly 可直接列出低于安全库存的商品），数据表只用于客户跟进等表格；要改库存或下单时只提交申请，等审批。', '食材在庫・仕入・売上・店舗ルールの質問に答えます。数字はツールで調べ、在庫・安全在庫・入出庫は在庫管理のツールだけで調べ（inventory_stock の lowOnly で安全在庫を下回る商品を一覧できます）、データ表は顧客フォローなどの表にだけ使います。在庫変更や発注は申請のみ行います。', 'Answers questions about ingredient stock, purchases, takings and house rules; changes are only filed for approval. Stock, safety stock and movements come only from the inventory tools (inventory_stock with lowOnly lists items below safety stock); data tables are only for sheets such as customer follow-up.'),
      welcome: T('你好，可以问我食材还剩多少、今天该买什么或最近的营业额。', 'こんにちは。食材の残り、今日の仕入、最近の売上について質問できます。', 'Hello, ask me what is left, what to buy today or recent takings.'),
      tools: ['core:knowledge_search', ...STOCK_TOOLS, ...TABLE_TOOLS],
    },
    tasks: [
      { name: T('每日补货清单', '毎日の補充リスト', 'Daily restock list'), time: '07:30', question: T('列出低于安全库存的食材、现有数量和建议采购数量，按供应商分组。', '安全在庫を下回る食材、現在量、推奨仕入数を仕入先ごとに挙げてください。', 'List ingredients below safety stock with current amount and suggested order, grouped by supplier.') },
    ],
  },
  {
    id: 'services',
    title: T('服务 · 办公', 'サービス・事務', 'Services and office'),
    description: T('项目进度表、客户跟进表、收支和应收账款提醒，适合设计、咨询、工程、代理记账等。', 'プロジェクト進捗表、顧客フォロー表、収支と売掛金の通知。設計・コンサル・工事・会計代行などに。', 'A project progress table, customer follow-up, money in and out and receivable reminders, for design, consulting, contracting and similar firms.'),
    plugins: ['finance', 'dashboard', 'tables'],
    categories: {
      'zh-CN': { income: ['服务收入', '项目收入', '其他收入'], expense: ['工资', '房租', '外包', '差旅', '办公', '税费', '其他支出'] },
      ja: { income: ['サービス収入', 'プロジェクト収入', 'その他収入'], expense: ['給与', '家賃', '外注費', '旅費交通費', '事務用品', '税金', 'その他支出'] },
      en: { income: ['Service fees', 'Project income', 'Other income'], expense: ['Wages', 'Rent', 'Subcontracting', 'Travel', 'Office', 'Taxes', 'Other expenses'] },
    },
    tables: [
      {
        name: T('项目进度', 'プロジェクト進捗', 'Projects'),
        description: T('项目、客户、截止日期、状态和负责人。', 'プロジェクト・顧客・期限・状態・担当者。', 'Project, client, deadline, status and owner.'),
        fields: {
          'zh-CN': [field('项目', 'text'), field('客户', 'text'), field('截止日期', 'date'), field('状态', 'select', ['进行中', '待验收', '已完成']), field('负责人', 'text'), field('合同金额', 'number')],
          ja: [field('プロジェクト', 'text'), field('顧客', 'text'), field('期限', 'date'), field('状態', 'select', ['進行中', '検収待ち', '完了']), field('担当者', 'text'), field('契約金額', 'number')],
          en: [field('Project', 'text'), field('Client', 'text'), field('Deadline', 'date'), field('Status', 'select', ['In progress', 'Awaiting sign-off', 'Done']), field('Owner', 'text'), field('Contract value', 'number')],
        },
      },
      {
        name: T('客户跟进', '顧客フォロー', 'Customer follow-up'),
        description: T('客户、联系人、阶段和下次跟进日期。', '顧客・担当者・段階・次回フォロー日。', 'Customers, contacts, stage and next follow-up date.'),
        fields: {
          'zh-CN': [field('客户', 'text'), field('联系人', 'text'), field('阶段', 'select', ['意向', '报价', '签约', '流失']), field('下次跟进', 'date'), field('备注', 'text')],
          ja: [field('顧客', 'text'), field('担当者', 'text'), field('段階', 'select', ['見込み', '見積', '契約', '失注']), field('次回フォロー', 'date'), field('備考', 'text')],
          en: [field('Customer', 'text'), field('Contact', 'text'), field('Stage', 'select', ['Lead', 'Quoted', 'Signed', 'Lost']), field('Next follow-up', 'date'), field('Note', 'text')],
        },
      },
    ],
    assistant: {
      name: T('办公助手', 'オフィスアシスタント', 'Office assistant'),
      scene: '员工助手',
      mission: T('回答项目进度、客户跟进、收款情况和公司制度的问题。查数用工具，不编造日期和金额。', 'プロジェクト進捗・顧客フォロー・入金状況・社内規定の質問に答えます。数字はツールで調べ、日付や金額を推測しません。', 'Answers questions about projects, customer follow-up, payments and company rules; never guesses dates or amounts.'),
      welcome: T('你好，可以问我项目进度、要跟进的客户或公司制度。', 'こんにちは。プロジェクト進捗、フォローする顧客、社内規定について質問できます。', 'Hello, ask me about projects, customers to follow up or company rules.'),
      tools: ['core:knowledge_search', ...TABLE_TOOLS, ...MONEY_TOOLS],
    },
    tasks: [
      { name: T('本周到期的项目', '今週期限のプロジェクト', 'Projects due this week'), time: '08:30', days: [1], question: T('查项目进度表，列出本周截止且状态不是“已完成”的项目和负责人。', 'プロジェクト進捗表から、今週期限で状態が「完了」でないものと担当者を挙げてください。', 'From the projects table, list projects due this week that are not done, with their owner.') },
      { name: T('逾期应收提醒', '期限超過の売掛金', 'Overdue receivables'), time: '09:00', question: T('列出所有已经过了到期日还没收到的款项：客户、金额、到期日。', '期日を過ぎて未回収の入金を、顧客・金額・期日とともに挙げてください。', 'List every receivable past its due date: client, amount, due date.') },
    ],
  },
]);

export const packById = (id) => PACKS.find((pack) => pack.id === id);
