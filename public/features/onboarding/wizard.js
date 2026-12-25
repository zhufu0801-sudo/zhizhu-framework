import {getLocale, translateMessage} from '../../i18n.js';
import { esc } from '../../ui/primitives.js';
const L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?(en??translateMessage(zh,'en')):zh;
export function wizardPackage(fields) {
  const tests = [];
  for (let i = 0; i < 3; i++) {
    const question = String(fields['question' + i] || '').trim();
    const expected = String(fields['expected' + i] || '').trim();
    if (!!question !== !!expected) throw Error(L('每道测试题都需要问题和答案关键词。', '各テストには質問と回答キーワードの両方が必要です。'));
    if (question) tests.push({ question, expected });
  }
  if (!tests.length) throw Error(L('请至少填写一道验收题。', '少なくとも1つの検証問題を入力してください。'));
  return {
    schemaVersion: 1,
    name: String(fields.name || '').trim(), templateId: fields.templateId, language: fields.language,
    audience: String(fields.audience || '').trim(), mission: String(fields.mission || '').trim(),
    materials: String(fields.materials || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean), tests,
  };
}
export function wizardForm(draft = {}) {
  const input = (name, label, max, required = true) => `<label>${label}<input name="${name}" maxlength="${max}" ${required ? 'required' : ''} value="${esc(draft[name] || '')}"></label>`;
  const choices = (name, items, fallback) => `<select name="${name}">${items.map(([value, label]) => `<option value="${value}" ${(draft[name] || fallback) === value ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
  return `<p>${L('把企业需求填清楚，先预览，再创建空白助手。不会自动导入资料或发布。', '企業の要件を入力し、プレビュー後に空のアシスタントを作成します。資料の取り込みや公開は自動では行いません。')}</p>
  <form data-form="requirementsWizard">
  <h3>${L('1 · 定义用途', '1 · 用途を定義')}</h3>
  ${input('name', L('助手名称', 'アシスタント名'), 80)}
  <label>${L('场景模板', '用途テンプレート')}${choices('templateId', [['employee', L('内部员工知识', '社内ナレッジ')], ['product', L('产品咨询', '製品案内')], ['support', L('售后支持', 'サポート')]], 'employee')}</label>
  <label>${L('回答语言', '回答言語')}${choices('language', [['zh-CN','简体中文'],['ja','日本語']], getLocale())}</label>
  ${input('audience', L('使用人群', '利用対象者'), 300)}
  <label>${L('职责与回答范围', '役割と回答範囲')}<textarea name="mission" rows="3" maxlength="3000" required>${esc(draft.mission || '')}</textarea></label>
  <h3>${L('2 · 准备资料', '2 · 資料を準備')}</h3>
  <label>${L('资料清单（选填，每行一项，最多30项）', '資料一覧（任意、1行に1件、最大30件）')}<textarea name="materials" rows="3" maxlength="4530">${esc(draft.materials || '')}</textarea></label>
  <p class="note">${L('这里只记录待准备的资料，不会把清单当作知识正文。不要填写密钥、密码或个人敏感资料。', 'ここでは準備する資料名だけを記録し、本文として取り込みません。キー・パスワード・個人の機微情報は入力しないでください。')}</p>
  <h3>${L('3 · 定义验收问题', '3 · 検証問題を定義')}</h3>
  <p>${L('至少1题，最多3题；创建后可继续添加。多个答案关键词用 | 分隔，要求全部命中。关键词通过不代表事实或安全验收通过。', '1〜3問を入力してください。作成後も追加できます。回答キーワードは | で区切り、すべての一致を要求します。一致だけで事実や安全性の検証を完了とはしません。')}</p>
  ${[0,1,2].map(i=>`<fieldset><legend>${L('验收题 ', '検証問題 ')}${i+1}${i ? L('（选填）','（任意）') : ''}</legend>${input('question'+i,L('问题','質問'),2000,i===0)}${input('expected'+i,L('答案关键词','回答キーワード'),1000,i===0)}</fieldset>`).join('')}
  <p class="note">${L('默认仅允许本机或企业内网模型。创建后需导入真实资料、配置模型、完成回归测试并人工发布。', '初期設定ではローカルまたは社内モデルのみ許可します。作成後は実資料の取り込み、モデル設定、回帰テスト、手動公開が必要です。')}</p>
  <button class="primary">${L('检查并预览', '確認してプレビュー')}</button></form>`;
}
