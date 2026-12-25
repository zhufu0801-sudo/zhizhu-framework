// AI 隐私盾: the words shown when a question waits for a person's confirmation before its content
// (already with names, prices and drawing numbers replaced) goes to the cloud model.
const KIND = {
  term: ['保密词典里的词', '機密辞書の語', 'dictionary terms'], asset: ['和保密资料相似的内容', '機密資料に似た内容', 'text close to protected material'],
  party: ['客户、供应商名', '顧客・仕入先名', 'customer and supplier names'],
  price: ['金额、单价', '金額・単価', 'prices and amounts'], drawing: ['图号', '図番', 'drawing numbers'], email: ['邮箱', 'メールアドレス', 'e-mail addresses'],
  phone: ['电话', '電話番号', 'phone numbers'], credential: ['密码或密钥', 'パスワード・キー', 'passwords or keys'], ip: ['IP 地址', 'IP アドレス', 'IP addresses'],
  host: ['内网主机名', '社内ホスト名', 'internal host names'], user_path: ['用户路径', 'ユーザーパス', 'user paths'],
};
export function shieldPauseText(shield, lang) {
  const i = lang === 'ja' ? 1 : lang === 'en' ? 2 : 0, L = (z, j, e) => [z, j, e][i];
  const found = (shield.findings || []).map((f) => (KIND[f.type]?.[i] || f.type) + ' ' + f.count).join(lang === 'en' ? ', ' : '、');
  const why = shield.level === 'confidential'
    ? L('内容里有“机密”级的保密词条，每次发送都要确认。', '「機密」レベルの語が含まれるため、送信のたびに確認が必要です。', 'It contains a confidential term, which needs a confirmation every time.')
    : L('助手查到的公司数据要发给云端模型继续回答。', 'アシスタントが照会した社内データをクラウドのモデルに送って回答を続けます。', 'Company data the assistant looked up is about to go to the cloud model.');
  return L('隐私盾：', 'AI プライバシーシールド：', 'Privacy shield: ') + why
    + (found ? L('发出前已换成代号：', '送信前に記号へ置き換え済み：', ' Replaced with placeholders before sending: ') + found + L('。', '。', '.') : '')
    + L('模型看不到原值，回答在本机还原。', 'モデルには元の値は見えず、回答は社内で元に戻します。', ' The model never sees the real values; the answer is restored here.')
    + (shield.sessionGrantable ? L('确认一次后，今天这个助手不再询问。', '一度確認すると、本日このアシスタントでは再確認しません。', ' After one confirmation this assistant will not ask again today.') : '')
    + L('请在 ' + shield.minutes + ' 分钟内决定。', shield.minutes + ' 分以内に決めてください。', ' Please decide within ' + shield.minutes + ' minutes.');
}
