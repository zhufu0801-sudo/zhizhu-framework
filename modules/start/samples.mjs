// Sample data for a company trying 知筑 for the first time: a few small tables that show what data tables do
// (links, multiple choice, formulas, board and calendar views, due-date reminders), flows that use them, and
// a demo ERP when the ERP plugin is on. Everything is invented and marked as a sample in its name; it is put
// in and taken out as one set (modules/start/service.mjs keeps the list).
// Dates are days from today; options and names follow the content language.

const T = (zh, ja, en) => ({ 'zh-CN': zh, ja, en });
export const SAMPLE_MARK = T('（示例）', '（サンプル）', ' (sample)');

export const SAMPLE_TABLES = Object.freeze({
  customers: {
    name: T('客户', '顧客', 'Customers'),
    description: T('虚构的客户，用来试用数据表。', '試用のための架空の顧客です。', 'Invented customers to try data tables with.'),
    // Added once the orders table exists: each customer's orders, counted and summed from that table.
    rollups: [
      { name: T('订单数', '受注件数', 'Orders'), from: 'orders', link: 'customer', fn: 'count' },
      { name: T('订单金额合计', '受注金額合計', 'Order total'), from: 'orders', link: 'customer', fn: 'sum', of: 'amount' },
    ],
    fields: {
      name: [T('客户名称', '顧客名', 'Customer'), 'text'],
      grade: [T('等级', 'ランク', 'Grade'), 'select', ['A', 'B', 'C']],
      region: [T('地区', '地域', 'Region'), 'select', T(['华东', '华南', '华北', '海外'], ['関東', '関西', '中部', '海外'], ['North', 'South', 'East', 'Overseas'])],
      contact: [T('联系人', '担当者', 'Contact'), 'text'],
      phone: [T('电话', '電話', 'Phone'), 'text'],
    },
    rows: [
      { name: T('东海精密机械', '東海精密機械', 'Tokai Precision'), grade: 'A', region: 0, contact: T('陈经理', '佐藤', 'Chen'), phone: '021-5555-0101' },
      { name: T('南岭家具', '南嶺家具', 'Nanling Furniture'), grade: 'B', region: 1, contact: T('黄小姐', '鈴木', 'Huang'), phone: '020-5555-0102' },
      { name: T('北辰建材', '北辰建材', 'Beichen Materials'), grade: 'C', region: 2, contact: T('赵工', '高橋', 'Zhao'), phone: '010-5555-0103' },
      { name: T('樱花工业', 'さくら工業', 'Sakura Industries'), grade: 'A', region: 3, contact: T('佐藤', '田中', 'Sato'), phone: '06-5555-0104' },
      { name: T('青山办公用品', '青山オフィス用品', 'Aoyama Office'), grade: 'B', region: 0, contact: T('周先生', '伊藤', 'Zhou'), phone: '0571-5555-0105' },
    ],
  },
  products: {
    name: T('产品', '製品', 'Products'),
    description: T('虚构的产品和单价。', '架空の製品と単価です。', 'Invented products and unit prices.'),
    fields: {
      name: [T('品名', '品名', 'Product'), 'text'],
      code: [T('物料编码', '品目コード', 'Item code'), 'text'],
      kind: [T('类别', '区分', 'Kind'), 'select', T(['原材料', '零件', '成品', '包装'], ['原材料', '部品', '製品', '梱包材'], ['Material', 'Part', 'Product', 'Packaging'])],
      price: [T('单价', '単価', 'Unit price'), 'number'],
    },
    rows: [
      { name: T('钢管 Φ25', '鋼管 Φ25', 'Steel tube Φ25'), code: 'M-1001', kind: 0, price: 38 },
      { name: T('螺丝 M6', 'ねじ M6', 'Screw M6'), code: 'M-1002', kind: 1, price: 0.4 },
      { name: T('座布', '座面クロス', 'Seat fabric'), code: 'M-1003', kind: 0, price: 25 },
      { name: T('桌板', '天板', 'Desk top'), code: 'M-2001', kind: 2, price: 260 },
      { name: T('包装箱', '梱包箱', 'Carton'), code: 'M-2002', kind: 3, price: 12 },
    ],
  },
  orders: {
    name: T('订单', '受注', 'Orders'),
    // Staff enter orders; each new one goes through the approval flow below.
    editAccess: 'all',
    description: T('虚构的订单：关联客户和产品，金额和剩余天数由公式算出，交期前 3 天提醒。', '架空の受注：顧客と製品にリンクし、金額と残り日数は数式で計算、納期の 3 日前に通知します。', 'Invented orders: linked to customers and products, amount and days left are formulas, a reminder 3 days before the due date.'),
    fields: {
      no: [T('订单号', '受注番号', 'Order no.'), 'text'],
      customer: [T('客户', '顧客', 'Customer'), 'link', 'customers'],
      product: [T('产品', '製品', 'Product'), 'link', 'products'],
      qty: [T('数量', '数量', 'Quantity'), 'number'],
      price: [T('单价', '単価', 'Unit price'), 'number'],
      amount: [T('金额', '金額', 'Amount'), 'formula', T('ROUND({数量}*{单价}, 2)', 'ROUND({数量}*{単価}, 2)', 'ROUND({Quantity}*{Unit price}, 2)')],
      ordered: [T('下单日', '受注日', 'Ordered'), 'date'],
      due: [T('交期', '納期', 'Due'), 'date'],
      left: [T('剩余天数', '残り日数', 'Days left'), 'formula', T('DAYS({交期}, TODAY())', 'DAYS({納期}, TODAY())', 'DAYS({Due}, TODAY())')],
      status: [T('状态', '状態', 'Status'), 'select', T(['待审批', '已批准', '生产中', '已发货', '已完成'], ['承認待ち', '承認済み', '生産中', '出荷済み', '完了'], ['Waiting', 'Approved', 'In production', 'Shipped', 'Done']), { flow: 'sequence' }],
      tags: [T('标签', 'タグ', 'Tags'), 'multi', T(['加急', '新客户', '样品', '出口'], ['至急', '新規', 'サンプル', '輸出'], ['Rush', 'New customer', 'Sample', 'Export'])],
      files: [T('附件', '添付', 'Files'), 'file'],
      invoiced: [T('已开票', '請求済み', 'Invoiced'), 'checkbox'],
      note: [T('备注', '備考', 'Note'), 'text'],
    },
    rows: [
      { no: 'SO-001', customer: 0, product: 3, qty: 40, price: 260, ordered: -12, due: 3, status: 2, tags: [0], invoiced: false, note: T('客户要求先发 20 张', '先に 20 枚出荷希望', 'Ship 20 first') },
      { no: 'SO-002', customer: 1, product: 3, qty: 120, price: 250, ordered: -9, due: 10, status: 1, tags: [], invoiced: false, note: '' },
      { no: 'SO-003', customer: 3, product: 0, qty: 300, price: 42, ordered: -7, due: 1, status: 2, tags: [3, 0], invoiced: false, note: T('海运，注意报关资料', '船便、通関書類に注意', 'By sea; mind the customs papers') },
      { no: 'SO-004', customer: 2, product: 2, qty: 60, price: 28, ordered: -5, due: 18, status: 0, tags: [1], invoiced: false, note: '' },
      { no: 'SO-005', customer: 4, product: 4, qty: 800, price: 12, ordered: -20, due: -2, status: 3, tags: [], invoiced: true, note: '' },
      { no: 'SO-006', customer: 0, product: 1, qty: 20000, price: 0.38, ordered: -30, due: -10, status: 4, tags: [], invoiced: true, note: '' },
      { no: 'SO-007', customer: 3, product: 3, qty: 10, price: 300, ordered: -2, due: 6, status: 0, tags: [3, 2], invoiced: false, note: T('样品，免运费', 'サンプル、送料無料', 'Sample, free shipping') },
      { no: 'SO-008', customer: 1, product: 2, qty: 150, price: 26, ordered: -1, due: 25, status: 1, tags: [], invoiced: false, note: '' },
    ],
    views: [
      { name: T('按状态看板', '状態別ボード', 'Board by status'), kind: 'board', group: 'status' },
      { name: T('交期日历', '納期カレンダー', 'Due-date calendar'), kind: 'calendar', date: 'due' },
      { name: T('排程（甘特图）', '日程（ガント）', 'Schedule (Gantt)'), kind: 'gantt', start: 'ordered', end: 'due', group: 'status' },
      { name: T('未完成（按交期）', '未完了（納期順）', 'Open (by due date)'), kind: 'grid', sort: 'due', filters: [{ field: 'status', op: 'ne', value: 4 }] },
    ],
    reminders: [{ field: 'due', days: 3, label: T('订单快到交期', '納期が近い受注', 'Order due soon') }],
  },
  equipment: {
    name: T('设备保养', '設備保守', 'Equipment care'),
    description: T('虚构的设备，下次保养前 7 天提醒。', '架空の設備。次回保守の 7 日前に通知します。', 'Invented machines; a reminder 7 days before the next service.'),
    fields: {
      name: [T('设备', '設備', 'Machine'), 'text'],
      state: [T('状态', '状態', 'State'), 'select', T(['正常', '待保养', '维修中'], ['正常', '保守待ち', '修理中'], ['OK', 'Due for service', 'Under repair'])],
      last: [T('上次保养', '前回保守', 'Last service'), 'date'],
      next: [T('下次保养', '次回保守', 'Next service'), 'date'],
      who: [T('负责人', '担当者', 'In charge'), 'text'],
    },
    rows: [
      { name: T('激光切割机 #1', 'レーザー加工機 #1', 'Laser cutter #1'), state: 0, last: -80, next: 10, who: T('王工', '山本', 'Wang') },
      { name: T('折弯机 #2', 'ベンダー #2', 'Press brake #2'), state: 1, last: -175, next: 2, who: T('王工', '山本', 'Wang') },
      { name: T('空压机', 'コンプレッサー', 'Air compressor'), state: 0, last: -30, next: 60, who: T('李工', '中村', 'Li') },
      { name: T('叉车 AB-03', 'フォークリフト AB-03', 'Forklift AB-03'), state: 2, last: -200, next: -5, who: T('李工', '中村', 'Li') },
    ],
    views: [
      { name: T('保养日历', '保守カレンダー', 'Service calendar'), kind: 'calendar', date: 'next' },
      { name: T('按状态', '状態別', 'By state'), kind: 'board', group: 'state' },
    ],
    reminders: [{ field: 'next', days: 7, label: T('设备快到保养日', '保守日が近い設備', 'Service due soon') }],
  },
});
// Created in this order (links point back to tables made before them) and removed in the reverse order.
export const SAMPLE_ORDER = Object.freeze(['customers', 'products', 'orders', 'equipment']);

// Flows on the sample tables. Field references are keys of the table's fields; the service turns them into
// names (conditions, templates) or ids (values to write).
export const SAMPLE_FLOWS = Object.freeze([
  {
    name: T('新订单要审批', '新しい受注は承認', 'New orders need approval'),
    trigger: { type: 'record', table: 'orders', on: ['create'] },
    steps: [
      { type: 'approval', title: T('新订单 {订单号}（{客户}，金额 {金额}）', '新しい受注 {受注番号}（{顧客}、金額 {金額}）', 'New order {Order no.} ({Customer}, amount {Amount})') },
      { type: 'update', target: 'trigger', values: { status: 1 } },
      { type: 'notify', title: T('订单 {订单号} 已批准', '受注 {受注番号} を承認しました', 'Order {Order no.} approved'), body: T('客户：{客户}；交期：{交期}', '顧客：{顧客}／納期：{納期}', 'Customer: {Customer}; due: {Due}') },
      // The person who entered the order hears it too (a rejection reaches them by itself).
      { type: 'notify', to: 'trigger', title: T('你录入的订单 {订单号} 已批准', '入力した受注 {受注番号} が承認されました', 'The order {Order no.} you entered was approved'), body: T('客户：{客户}；交期：{交期}', '顧客：{顧客}／納期：{納期}', 'Customer: {Customer}; due: {Due}') },
    ],
  },
  {
    name: T('订单发货后提醒开票', '出荷したら請求を通知', 'Invoice reminder after shipping'),
    trigger: { type: 'record', table: 'orders', on: ['update'] },
    steps: [
      { type: 'condition', conditions: [{ field: 'status', op: 'changed' }, { field: 'status', op: 'eq', value: 3 }] },
      { type: 'notify', title: T('订单 {订单号} 已发货，请开票', '受注 {受注番号} を出荷しました。請求してください', 'Order {Order no.} shipped: send the invoice'), body: T('客户：{客户}；金额：{金额}', '顧客：{顧客}／金額：{金額}', 'Customer: {Customer}; amount: {Amount}') },
    ],
  },
  {
    name: T('手动登记一条设备报修', '設備の修理依頼を手動で登録', 'Log a machine repair by hand'),
    trigger: { type: 'manual' },
    steps: [
      { type: 'update', target: 'new', table: 'equipment', values: { name: T('新报修设备（请改名）', '修理依頼の設備（名前を変更）', 'Machine to repair (rename me)'), state: 2, next: '{today}' } },
      { type: 'notify', title: T('有新的设备报修', '設備の修理依頼があります', 'A machine needs repair'), body: T('登记日期 {today}', '登録日 {today}', 'Logged on {today}') },
    ],
  },
]);

// The demo ERP: one sample factory and warehouse (codes match the demo ERP's own) and barcodes for three items.
export const SAMPLE_ERP = Object.freeze({
  factory: { code: 'DEMO-HQ', name: T('示例工厂', 'サンプル工場', 'Sample factory'), erpOrg: 'HQ' },
  warehouse: { code: 'DEMO-W1', name: T('示例仓库', 'サンプル倉庫', 'Sample warehouse'), erpCode: 'W-MAIN' },
  connection: T('演示 ERP（示例）', 'デモ ERP（サンプル）', 'Demo ERP (sample)'),
  barcodes: [['4901234567001', 'M-1001'], ['4901234567002', 'M-1002'], ['4901234567011', 'M-2001']],
});

// Acceptance questions on the sample tables, for assistants that answer with tools: the status page runs them
// with the real model (a fake model in the automatic tests cannot show how the real one answers).
// {orders} and {customers} are the sample tables' names. expected: words the answer must contain.
export const SAMPLE_TESTS = [
  { question: T('{orders}表里一共有几条订单？', '{orders}の表には受注が全部で何件ありますか？', 'How many orders are in the {orders} table?'), expected: '8' },
  { question: T('{customers}表里等级是 C 的客户是哪家？', '{customers}の表でランクが C の顧客はどこですか？', 'Which customer in the {customers} table has grade C?'), expected: T('北辰建材', '北辰建材', 'Beichen Materials') },
];

// Stock for the inventory plugin when it is on: the same item codes as the products table, three of them below
// safety stock, so the low-stock reminder and the stock questions have something to find.
export const SAMPLE_STOCK = Object.freeze([
  { code: 'M-1001', name: T('钢管 Φ25', '鋼管 Φ25', 'Steel tube Φ25'), unit: T('根', '本', 'pcs'), category: T('原材料', '原材料', 'Material'), safety: 200, opening: 120, price: 38 },
  { code: 'M-1002', name: T('螺丝 M6', 'ねじ M6', 'Screw M6'), unit: T('个', '個', 'pcs'), category: T('零件', '部品', 'Part'), safety: 5000, opening: 8000, price: 0.4 },
  { code: 'M-1003', name: T('座布', '座面クロス', 'Seat fabric'), unit: T('米', 'm', 'm'), category: T('原材料', '原材料', 'Material'), safety: 300, opening: 90, price: 25 },
  { code: 'M-2001', name: T('桌板', '天板', 'Desk top'), unit: T('张', '枚', 'pcs'), category: T('成品', '製品', 'Product'), safety: 50, opening: 64, price: 260 },
  { code: 'M-2002', name: T('包装箱', '梱包箱', 'Carton'), unit: T('个', '個', 'pcs'), category: T('包装', '梱包材', 'Packaging'), safety: 400, opening: 300, price: 12 },
  // 2B: a finished product with a BOM, so 展开零件 has something to show (its parts are the items above).
  { code: 'C-3001', name: T('办公椅', 'オフィスチェア', 'Office chair'), unit: T('把', '脚', 'pcs'), category: T('成品', '製品', 'Product'), safety: 0, opening: 10, price: 680,
    bom: [{ code: 'M-1001', qty: 2, loss: 3 }, { code: 'M-1002', qty: 12 }, { code: 'M-1003', qty: 1.2, loss: 5 }, { code: 'M-2002', qty: 1 }] },
]);
// For assistants that read stock: every item below safety stock must be named.
export const SAMPLE_STOCK_TEST = Object.freeze({
  question: T('哪些物料低于安全库存？', '安全在庫を下回っている品目はどれですか？', 'Which items are below safety stock?'),
  expected: T('钢管|座布|包装箱', '鋼管|座面クロス|梱包箱', 'Steel tube|Seat fabric|Carton'),
});

// A short invented policy for assistants that have no documents yet: publishing needs at least one document and
// one answered question, so with it a company can go from sample data to a published assistant without writing anything.
export const SAMPLE_DOC = Object.freeze({
  name: T('仓库与采购管理规定', '倉庫・購買管理規程', 'Warehouse and purchasing rules'),
  category: T('制度', '規程', 'Policy'),
  text: T(
    '仓库与采购管理规定（示例，内容为虚构）\n\n第一条 适用范围：本规定适用于本公司原材料仓库和成品仓库。\n第二条 领料出库：生产领料必须凭车间主任签字的领料单出库，仓管员在当天录入系统。\n第三条 安全库存：物料库存低于安全库存时，仓管员当天提出采购申请。\n第四条 采购审批：单笔采购申请金额在 5 万元以下由采购主管审批；5 万元及以上须经厂长审批。\n第五条 到货验收：到货后 2 个工作日内完成数量和质量验收，不合格品退回供应商。\n第六条 盘点：每月最后一个工作日进行全面盘点，盘点差异超过 1% 须书面说明原因。',
    '倉庫・購買管理規程（サンプル・架空の内容）\n\n第1条 適用範囲：本規程は当社の原材料倉庫と製品倉庫に適用する。\n第2条 出庫：生産用の出庫は、職長が署名した出庫票によって行い、倉庫担当者が当日中にシステムへ入力する。\n第3条 安全在庫：在庫が安全在庫を下回ったときは、倉庫担当者が当日中に購買申請を出す。\n第4条 購買承認：1件の購買申請が50万円未満の場合は購買課長が承認し、50万円以上の場合は工場長の承認を要する。\n第5条 受入検査：入荷後2営業日以内に数量と品質を検査し、不合格品は仕入先へ返品する。\n第6条 棚卸：毎月最終営業日に全数棚卸を行い、差異が1%を超えた場合は書面で理由を説明する。',
    'Warehouse and purchasing rules (sample, invented)\n\nArticle 1 Scope: these rules apply to the raw material and finished goods warehouses.\nArticle 2 Issuing material: material for production is issued only against a requisition signed by the shop supervisor, and the storekeeper records it the same day.\nArticle 3 Safety stock: when an item falls below safety stock, the storekeeper raises a purchase request the same day.\nArticle 4 Purchase approval: a purchase request under 5,000 is approved by the purchasing lead; 5,000 or more needs the plant manager.\nArticle 5 Receiving: goods are checked for quantity and quality within 2 working days of arrival; rejects go back to the supplier.\nArticle 6 Stocktake: a full count is taken on the last working day of each month; a difference over 1% must be explained in writing.',
  ),
  question: T('采购申请多少金额以上要厂长审批？', 'いくら以上の購買申請に工場長の承認が必要ですか？', 'From what amount does a purchase request need the plant manager?'),
  expected: T('厂长', '工場長', 'plant manager'),
});
