// The connector's log is written in Chinese on the server, once, for everyone. The page says each entry in the
// reader's language from these patterns; names, codes and an ERP's own words stay as they are.
const RULES = [
  [/^(.*)：更新 (\d+) 个物料$/, '$1：$2 品目を更新', '$1: $2 items updated'],
  [/^(.*)：推送更新 (\d+) 个物料$/, '$1：通知により $2 品目を更新', '$1: $2 items updated by notification'],
  [/^新建连接 (.*)$/, '連携を追加：$1', 'Connection added: $1'],
  [/^修改连接 (.*)$/, '連携を変更：$1', 'Connection changed: $1'],
  [/^(.*)：写入试用数据（(.*) 个虚构物料）$/, '$1：試用データを書き込み（架空の品目 $2 件）', '$1: trial data written ($2 fictional items)'],
  [/^条码 (.*) → (.*)$/, 'バーコード $1 → $2', 'Barcode $1 → $2'],
  [/^删除条码对照 (.*)$/, 'バーコードの対応を削除：$1', 'Barcode mapping removed: $1'],
  [/^标记 (\d+) 条扫描记录已导入 ERP$/, '読み取り $1 件を ERP 取り込み済みにしました', '$1 scans marked as imported into the ERP'],
  [/^重试 (\d+) 条失败的扫描记录$/, '失敗した読み取り $1 件を再試行', '$1 failed scans retried'],
  [/^重试扫描 (.*)$/, '読み取りを再試行：$1', 'Scan retried: $1'],
  [/^调拨 (.*)，(.*) × (.*)（(.*) 批准）$/, '移動 $1、$2 × $3（承認：$4）', 'Transfer $1, $2 × $3 (approved by $4)'],
  [/^调拨 (\S+) → (\S+)：(.*)$/, '移動 $1 → $2：$3', 'Transfer $1 → $2: $3'],
  [/^调拨 (\S+) → (\S+)$/, '移動 $1 → $2', 'Transfer $1 → $2'],
  [/^数据同步登记 (.*) × (.*)（入库，(.*)）$/, 'データ同期による入庫 $1 × $2（$3）', 'Receipt from data sync: $1 × $2 ($3)'],
  [/^数据同步登记 (.*) × (.*)（出库，(.*)）$/, 'データ同期による出庫 $1 × $2（$3）', 'Issue from data sync: $1 × $2 ($3)'],
  [/^(.*)：知筑算出 (.*)，ERP 是 (.*)，以 ERP 为准$/, '$1：知筑の計算は $2、ERP は $3。ERP に合わせました', '$1: 知筑 counted $2, the ERP has $3; the ERP’s figure is used'],
];
// message: the page's own translation of an error, for entries of the kind “connection：error”.
export function logWords(text, lang, message = (x) => x) {
  const s = String(text ?? '');
  if (lang !== 'ja' && lang !== 'en') return s;
  for (const [pattern, ja, en] of RULES) if (pattern.test(s)) return s.replace(pattern, lang === 'ja' ? ja : en);
  const at = s.indexOf('：'), whole = message(s);
  if (whole !== s || at < 1) return whole;
  const said = message(s.slice(at + 1));
  return s.slice(0, at) + (lang === 'ja' ? '：' : ': ') + said;
}
