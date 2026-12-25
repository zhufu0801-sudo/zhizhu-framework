// Every page of 知筑 in one place: what it is called, what one does there (one sentence), who sees it and where it
// belongs. The menu, the start page, the 管理 page and the line at the top of each page all read from here, so a
// page is described once. test/menu.test.mjs checks that no page is missing.
//   group: main  in the menu itself · work  everyday business (with the plugins' pages) · the others: 管理
//   role:  all · editor (editors and administrators) · owner (administrators)
//   opens: who the page itself serves when it is opened by a link, if that is more people than see it in the menu
//   rail:  the page has a list of its own on the left, so the menu shrinks to icons there
const p = (id, href, icon, group, role, title, about, more = {}) => ({ id, href, icon, group, role, title, about, ...more });
export const GROUPS = [
  ['docs', ['资料：助手从哪里学', '資料：アシスタントが学ぶもの', 'Documents: what the assistants learn from']],
  ['build', ['让助手做事', 'アシスタントに任せる', 'Putting the assistants to work']],
  ['watch', ['看效果和问题', '効果と問題を見る', 'Results and problems']],
  ['people', ['人员和权限', '人と権限', 'People and access']],
  ['system', ['系统设置', 'システム設定', 'System']],
];
export const PAGES = [
  p('home', '/', 'home', 'main', 'all', ['首页', 'ホーム', 'Home'], ['提问、处理待办、打开要用的功能', '質問する・未対応を片付ける・使う機能を開く', 'Ask, clear what waits for you, open what you need']),
  p('ask', '/ask', 'ask', 'main', 'all', ['提问', '質問する', 'Ask'], ['用平常的话问公司的资料和数据', '社内の資料とデータについて普段の言葉で質問', 'Ask about company documents and data in plain words'], { rail: true }),
  p('approvals', '/approvals', 'approvals', 'main', 'all', ['审批', '承認', 'Approvals'], ['AI 或同事想改数据时，先在这里等你批准，批准后才执行', 'AI や同僚によるデータの変更は、ここで承認してから実行されます', 'Changes to data asked for by the AI or a colleague wait here until approved']),
  p('assistants', '/?page=assistants', 'assistants', 'main', 'editor', ['助手', 'アシスタント', 'Assistants'], ['新建、调整、测试和发布助手', 'アシスタントの作成・調整・テスト・公開', 'Create, adjust, test and publish assistants']),
  p('manage', '/manage', 'settings', 'main', 'editor', ['管理', '管理', 'Manage'], ['资料、自动化、人员和系统设置，每项写明用途', '資料・自動化・人・システムの設定。それぞれ用途つき', 'Documents, automation, people and system settings, each with its purpose']),

  p('captures', '/captures', 'import', 'work', 'all', ['拍照录单', '伝票の読み取り', 'Capture documents'], ['拍发票或送货单，AI 读出来，你确认后入账', '請求書や納品書を撮ると AI が読み取り、確認後に記帳', 'Photograph an invoice; the AI reads it, you confirm']),
  p('objects', '/objects', 'guide', 'work', 'all', ['查订单·客户·物料', '受注・顧客・品目を調べる', 'Look up an order or customer'], ['输入编号或名称，一次看全相关信息；也能找功能', '番号や名称を入れると関連情報をまとめて表示。機能も探せます', 'Enter a number or name to see everything about it, or find a function']),
  p('me', '/me', 'audit', 'work', 'all', ['我的待办', '自分のやること', 'My tasks'], ['等我审批、我的申请、跨天的跟进、我的定时任务', '承認待ち・自分の申請・フォロー・定期タスク', 'Approvals, my requests, follow-ups and scheduled tasks']),
  p('notifications', '/notifications', 'notifications', 'work', 'all', ['通知', '通知', 'Notifications'], ['看通知，设置用邮件还是手机接收', '通知を見る・メールやスマートフォンでの受け取りを設定', 'See notices and choose email or phone']),

  p('knowledge', '/knowledge', 'knowledge', 'docs', 'editor', ['资料来源', '資料の取り込み元', 'Document sources'], ['连接共享盘、网站等，把资料自动读进来', '共有フォルダーやサイトなどから資料を自動で取り込む', 'Connect shared drives and sites and read documents in'], { rail: true }),
  p('folders', '/folders', 'import', 'docs', 'editor', ['资料文件夹', '資料フォルダ', 'Document folders'], ['指定一个文件夹，里面的文件改了就自动更新', 'フォルダーを指定すると、中のファイルの変更を自動で反映', 'Point to a folder; changed files are updated by themselves']),
  p('database', '/database', 'database', 'docs', 'editor', ['数据库接入', 'データベース', 'Databases'], ['只读连接公司的数据库，让助手能查', '社内のデータベースに読み取り専用で接続', 'Connect a company database, read-only']),
  p('wiki', '/wiki', 'wiki', 'docs', 'editor', ['Wiki', 'Wiki', 'Wiki'], ['把零散资料整理成一篇篇可维护的说明', '散らばった資料をまとめて保守できる説明にする', 'Turn scattered documents into maintained articles'], { rail: true, opens: 'all' }),
  p('standard-answers', '/standard-answers', 'check', 'docs', 'editor', ['标准答案', '標準回答', 'Standard answers'], ['给常见问题定好答案，不经过 AI 直接回答', 'よくある質問の答えを決め、AI を通さず回答', 'Fix the answer to common questions; no AI involved']),
  p('harvest', '/harvest', 'skills', 'docs', 'owner', ['沉淀知识', 'ナレッジの蓄積', 'Grow the knowledge'], ['从聊天、审批和录音里挑出值得留下的内容', 'チャット・承認・録音から残すべき内容を選ぶ', 'Keep what is worth keeping from chats, approvals and recordings'], { opens: 'editor' }),
  p('source-sync', '/source-sync', 'flows', 'docs', 'editor', ['来源同步', 'ソース同期', 'Source sync'], ['看外部资料同步到哪了、有没有出错', '外部資料の同期状況とエラーを確認', 'See how far external documents have synced']),

  p('agent', '/agent', 'agent', 'build', 'editor', ['助手能用的工具', 'アシスタントが使うツール', 'Tools for assistants'], ['决定助手能查哪些数据、能提哪些申请', 'どのデータを調べ、何を申請できるかを決める', 'Decide what an assistant may look up and ask for']),
  p('flows', '/flows', 'flows', 'build', 'editor', ['流程', 'フロー', 'Flows'], ['发生某件事时自动做一串动作，例如通知、审批', 'ある出来事をきっかけに通知や承認などを自動実行', 'When something happens, run steps such as notices and approvals']),
  p('tasks', '/tasks', 'tasks', 'build', 'editor', ['定时任务', '定期タスク', 'Scheduled tasks'], ['到时间让助手自动查，把结果发给你', '決まった時刻にアシスタントが調べ、結果を届ける', 'Have an assistant check at set times and send you the result'], { opens: 'all' }),
  p('sync', '/sync', 'database', 'build', 'editor', ['数据同步', 'データ同期', 'Data sync'], ['两边的表格或系统自动保持一致', '2 つの表やシステムを自動で一致させる', 'Keep two tables or systems the same']),
  p('skills', '/skills', 'skills', 'build', 'editor', ['经验', 'ノウハウ', 'Skills'], ['把做对的步骤存下来，下次照着做', 'うまくいった手順を保存し、次も同じようにする', 'Save steps that worked and use them again']),
  p('connect', '/connect', 'external', 'build', 'owner', ['连接外部 AI', '外部 AI との接続', 'Connect your AI'], ['让 Claude 等外部 AI 来用知筑的数据', 'Claude など外部の AI から知筑のデータを使う', 'Let Claude or another AI use 知筑’s data'], { opens: 'all' }),

  p('insights', '/insights', 'stats', 'watch', 'owner', ['效果看板', '効果ダッシュボード', 'Results'], ['用了多少次、答对多少、省了多少时间', '利用回数・正答率・節約できた時間', 'How often it is used, how often right, time saved']),
  p('stats', '/?page=stats', 'stats', 'watch', 'editor', ['使用与反馈', '利用状況とフィードバック', 'Usage and feedback'], ['员工问了什么、哪些回答被点了不满意', '従業員の質問と、不満と評価された回答', 'What people asked and which answers they disliked']),
  p('quality-tools', '/quality-tools', 'check', 'watch', 'editor', ['质量运营', '品質運用', 'Quality'], ['找出答错和答不上的问题，一条条改', '誤答や答えられなかった質問を一つずつ改善', 'Find wrong and missing answers and fix them']),
  p('traces', '/traces', 'audit', 'watch', 'owner', ['AI 调用追踪', 'AI 呼び出し履歴', 'AI call traces'], ['看一次回答查了什么、花了多少', '回答ごとに何を調べ、いくらかかったかを見る', 'See what one answer looked up and what it cost'], { opens: 'editor' }),
  p('status', '/status', 'status', 'watch', 'owner', ['配置状态', '設定の状態', 'Setup status'], ['哪里还没设好、哪里出了问题', '未設定の箇所と問題のある箇所', 'What is not set up yet and what is wrong']),
  p('renewals', '/renewals', 'tasks', 'watch', 'owner', ['到期与更新', '期限と更新', 'Expiry and updates'], ['密钥、证书、资料什么时候到期，余额还剩多少', 'キー・証明書・資料の期限と残高', 'When keys, certificates and documents expire, and the balance']),

  p('members', '/?page=members', 'members', 'people', 'owner', ['企业成员', '企業メンバー', 'Members'], ['谁在用、是什么角色，发邀请码', '利用者と役割、招待コードの発行', 'Who uses it, their role, and invitation codes']),
  p('employees', '/employees', 'members', 'people', 'owner', ['批量邀请员工', '従業員の一括招待', 'Invite employees'], ['用名单一次邀请很多人', '名簿からまとめて招待', 'Invite many people from a list']),
  p('people', '/people', 'people', 'people', 'owner', ['员工管理', '従業員管理', 'People'], ['停用、恢复账号，处理离职', 'アカウントの停止・復旧、退職の処理', 'Suspend or restore accounts, handle leavers']),
  p('access', '/access', 'access', 'people', 'owner', ['部门与登录', '部門とログイン', 'Departments and sign-in'], ['按部门控制能看什么，接公司的统一登录', '部門ごとの閲覧範囲と、会社の統一ログイン', 'What each department may see, and company sign-in']),
  p('guest-settings', '/guest-settings', 'portal', 'people', 'owner', ['访客入口', 'ゲスト入口', 'Visitor entrance'], ['让人不登录就能体验，并限制每天次数', 'ログインなしで体験できる入口と 1 日の回数制限', 'Let people try it without an account, with a daily limit']),
  p('channels', '/channels', 'channels', 'people', 'owner', ['聊天软件', 'チャットアプリ', 'Chat apps'], ['在 Slack 等聊天软件里直接问助手', 'Slack などのチャットから質問できるようにする', 'Ask the assistants from Slack and others'], { opens: 'all' }),
  p('shield', '/shield', 'access', 'people', 'owner', ['AI 隐私盾', 'AI プライバシーシールド', 'AI privacy shield'], ['发给云端 AI 之前，先遮住客户名和价格', 'クラウド AI に送る前に顧客名や価格を隠す', 'Mask customer names and prices before anything goes to a cloud AI']),

  p('start', '/start', 'start', 'system', 'owner', ['三步开始', '3ステップで開始', 'Start in 3 steps'], ['第一次用：接模型、选行业、放示例数据', '初めての方：モデル接続・業種選択・サンプルデータ', 'First time: model, industry, sample data']),
  p('setup', '/setup', 'guide', 'system', 'owner', ['企业接入引导', '企業導入ガイド', 'Company setup guide'], ['按清单一步步把公司的资料和人接进来', 'チェックリストに沿って資料と人を登録', 'Bring in documents and people step by step']),
  p('model', '/?page=model', 'model', 'system', 'owner', ['模型连接', 'モデル接続', 'Model'], ['用哪家的 AI、填密钥、测试连接', '使う AI とキーの設定、接続テスト', 'Which AI to use, its key, and a connection test']),
  p('plugins', '/plugins', 'plugins', 'system', 'editor', ['插件', 'プラグイン', 'Plugins'], ['打开或关闭业务功能，装入、卸下扩展包', '業務機能のオン・オフ、拡張パックの追加・取り外し', 'Turn functions on or off, plug packs in and out']),
  p('industry', '/industry', 'industry', 'system', 'owner', ['行业包', '業種パック', 'Industry packs'], ['一次装好某个行业常用的助手和表格', '業種に合ったアシスタントと表をまとめて用意', 'Set up the assistants and tables of one industry at once']),
  p('operations', '/operations', 'operations', 'system', 'owner', ['运营设置', '運用設定', 'Operations'], ['用量上限、保密等级、邮件服务器', '利用上限・機密区分・メールサーバー', 'Usage limits, confidentiality, mail server']),
  p('backup', '/?page=backup', 'backup', 'system', 'owner', ['备份与恢复', 'バックアップと復元', 'Backup and restore'], ['下载备份，或从备份恢复', 'バックアップの取得と復元', 'Download a backup or restore one']),
  p('audit', '/?page=audit', 'audit', 'system', 'editor', ['操作记录', '操作履歴', 'Activity log'], ['谁在什么时候改了什么', '誰がいつ何を変えたか', 'Who changed what, and when']),
  p('ledger', '/ledger', 'audit', 'system', 'owner', ['审计账本', '監査台帳', 'Audit ledger'], ['防篡改的记录，可以核对有没有被改过', '改ざんを検出できる記録と照合', 'Tamper-evident records that can be verified']),
  p('maintenance', '/maintenance', 'maintenance', 'system', 'owner', ['升级与诊断', 'アップグレードと診断', 'Upgrade and diagnosis'], ['检查运行情况、升级、导出诊断信息', '稼働状況の確認・アップグレード・診断情報の出力', 'Check health, upgrade, export diagnostics']),
  p('account', '/account', 'people', 'system', 'all', ['我的账号', 'アカウント', 'My account'], ['改密码、看登录过的设备', 'パスワード変更とログイン中の端末', 'Change the password, see signed-in devices']),
];
// The plugins that come with the product: icon, order on the start page, what one does there, and whether the page
// needs the width (the menu then shrinks to icons). A page of any
// other plugin (a pack plugged in for the industry) is what the company bought it for, so it comes first.
export const PLUGIN_PAGES = {
  inventory: ['inventory', ['看库存、订单和缺料，登记出入库', '在庫・受発注・不足を見る、入出庫を登録', 'Stock, orders and shortages; record movements']],
  erp: ['import', ['看 ERP 的库存，扫码出入库写进 ERP', 'ERP の在庫を見る、バーコードの入出庫を ERP に書き込む', 'See the ERP’s stock; scans are written to the ERP']],
  dashboard: ['dashboard', ['收入、支出、订单的数字和图表', '売上・支出・受注の数字とグラフ', 'Income, expenses and orders in figures and charts']],
  finance: ['finance', ['记收支、看应收应付和税', '収支の記録、売掛・買掛と税', 'Record income and expenses, receivables and tax']],
  tables: ['database', ['像 Excel 一样填表，多人一起用', 'Excel のように入力、複数人で同時に', 'Fill in tables like Excel, together']],
  teable: ['database', ['在页面里打开 Teable 多维表格', 'Teable の多次元テーブルを画面内で開く', 'Open Teable tables inside 知筑'], true],
};
const LANGS = ['zh-CN', 'ja', 'en'];
export const say = (v, lang) => (Array.isArray(v) ? v[Math.max(0, LANGS.indexOf(lang))] : typeof v === 'string' ? v : v?.[lang] || v?.['zh-CN'] || '');
export const may = (role, need) => need === 'all' || (need === 'editor' ? ['owner', 'editor'].includes(role) : role === 'owner');
// Which role a page asks for that this person does not have; '' when they may use it.
export const closedTo = (page, role) => (page && !may(role, page.opens || page.role) ? page.opens || page.role : '');
export const pageById = (id) => PAGES.find((x) => x.id === id) || null;
// The heading of a page is its name in the menu: one name per page, in the reader's language.
export const pageName = (id, lang) => say(pageById(id)?.title, lang);
// The page an address belongs to; the workbench's own pages say which one they are (?page= is dropped once read).
export function pageAt(pathname, page = '') {
  const path = String(pathname || '/').replace(/\.html$/, '').replace(/^\/index$/, '/');
  if (path === '/') return pageById(page === 'detail' ? 'assistants' : page || 'home') || pageById('home');
  return PAGES.find((x) => x.href === path) || null;
}
// Plugin pages that are settings, not everyday work: under 管理, while the plugin is on.
const PLUGIN_SETTINGS = {
  mcp: ['external', ['MCP 连接', 'MCP 接続', 'MCP connections'], ['接上别的系统提供的 MCP 工具，让助手能查', '他のシステムの MCP ツールをつなぎ、アシスタントが調べられるようにする', 'Connect MCP tools of other systems for the assistants to use']],
};
const pluginRows = (list) => (Array.isArray(list) ? list : []).filter((x) => x?.href && x.plugin !== 'demo-factory');
// The pages of 管理 for this role, with the settings pages of the plugins that are on.
export function managePages(list, role = 'member') {
  const extra = pluginRows(list).filter((x) => PLUGIN_SETTINGS[x.plugin]).map((x) => { const [icon, title, about] = PLUGIN_SETTINGS[x.plugin]; return p(x.href, x.href, icon, 'build', 'editor', title, about); });
  return [...PAGES.filter((x) => GROUPS.some(([id]) => id === x.group) && may(role, x.role)), ...(may(role, 'editor') ? extra : [])];
}
// The plugins' pages in the order people need them, each with its icon and purpose.
// list: [{ plugin, href, title }] as GET /workspaces/<t>/plugins/pages returns it.
export function workPages(list, role = 'member') {
  const known = Object.keys(PLUGIN_PAGES), rows = pluginRows(list).filter((x) => !PLUGIN_SETTINGS[x.plugin]);
  const own = rows.filter((x) => !known.includes(x.plugin)).map((x) => ({ id: x.href, href: x.href, icon: 'plugins', title: x.title || x.plugin, about: x.about || '', pack: x.plugin }));
  const core = known.flatMap((name) => rows.filter((x) => x.plugin === name).map((x) => ({ id: x.href, href: x.href, icon: PLUGIN_PAGES[name][0], title: x.title || name, about: PLUGIN_PAGES[name][1], rail: !!PLUGIN_PAGES[name][2] })));
  return [...own, ...core, ...PAGES.filter((x) => x.group === 'work' && may(role, x.role))];
}
