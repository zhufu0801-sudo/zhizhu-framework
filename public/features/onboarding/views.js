import { t, html, getLocale } from '../../i18n.js';
import { esc, button } from '../../ui/primitives.js';
const EXAMPLES = {
  'zh-CN': { name: '员工知识助手', audience: '公司员工', mission: '依据授权制度回答问题；缺少依据时联系行政人员。', materials: ['员工手册', '报销制度'], tests: [{ question: '报销需要准备什么？', expected: '发票|申请单' }] },
  ja: { name: '社内規程アシスタント', audience: '従業員', mission: '許可された規程に基づいて回答する。根拠がないときは総務に問い合わせるよう案内する。', materials: ['就業規則', '経費精算規程'], tests: [{ question: '経費精算には何が必要ですか？', expected: '領収書|申請書' }] },
  en: { name: 'Staff handbook assistant', audience: 'employees', mission: 'Answer from the documents the reader may see; when there is no basis, point to the administration office.', materials: ['Staff handbook', 'Expense rules'], tests: [{ question: 'What do I need to claim expenses?', expected: 'receipt|claim form' }] },
};
// An example to start from, in the reader's language (the assistant answers in it too).
export const exampleRequirements = (language = getLocale()) => {
  const { name, ...rest } = EXAMPLES[language] || EXAMPLES['zh-CN'];
  return { schemaVersion: 1, name, templateId: 'employee', language, ...rest };
};
export function importForm() {
  return html`<p>导入需求清单，先检查，再创建空白助手。不会上传知识资料或自动发布。</p>
    <form data-form="requirements">
      <label
        >需求包文件<input
          type="file"
          id="requirements-file"
          accept=".json,application/json" /></label
      ><label
        >需求内容<textarea name="package" required rows="12" maxlength="65536" spellcheck="false">
${esc(JSON.stringify(exampleRequirements(), null, 2))}</textarea
        >
      </label>
      <p class="note">仅支持规范化 JSON，最大 64 KB。请勿填写密钥、密码或个人敏感资料。</p>
      <button class="primary">检查需求</button>
    </form>`;
}
export function importPreview(instance) {
  return html`<p>检查以下内容后创建。现有助手和资料不会被覆盖。</p>
    <h3>${esc(instance.config.name)}</h3>
    <p style="white-space:pre-wrap">${esc(instance.config.mission)}</p>
    <p>${esc(t('默认仅允许本机或企业内网模型'))}</p>
    <h3>待准备的资料</h3>
    <ul>
      ${instance.config.requirements.materials.map((x) => '<li>' + esc(x) + '</li>').join('') ||
      '<li>' + esc(t('尚未填写资料清单')) + '</li>'}
    </ul>
    <h3>测试题</h3>
    <ol>
      ${instance.tests
        .map((x) => '<li>' + esc(x.question) + ' — ' + esc(x.expected) + '</li>')
        .join('') || '<li>' + esc(t('尚未填写测试题')) + '</li>'}
    </ol>
    <p class="note">示例测试需按企业真实制度核对；不会生成虚构知识。</p>
    ${button(t('创建空白助手'), 'confirmRequirements', 'primary')}`;
}
export function readinessPanel(data) {
  const labels = {
    index: '已启用的向量索引已就绪',
    imports: '导入任务全部处理完成',
    policy: '保密设置已确认',
    documents: '已保存知识资料',
    tests: '已准备测试题',
    model: '已填写允许使用的模型',
    evaluation: '当前配置通过真实模型回归',
  };
  return html`<section class="panel">
    <h2>开通检查</h2>
    <p>
      ${esc(t(data.readyForModelTrial ? '已满足本机模型试用检查' : '还有准备事项，请按顺序完成'))}
    </p>
    <table>
      <tbody>
        ${data.checks
          .map(
            (x) =>
              '<tr><td>' +
              esc(t(labels[x.key])) +
              '</td><td>' +
              esc(t(x.ok ? '已完成' : '待完成')) +
              '</td></tr>',
          )
          .join('')}
      </tbody>
    </table>
    <p class="note">
      ${esc(
        t(data.retrieval === 'hybrid' ? '当前为向量与关键词混合检索' : '当前为关键词检索'),
      )}。${t('此检查不等于生产安全认证，回答仍需核对引用。')}
    </p>
    <h3>待准备的资料</h3>
    <ul>
      ${data.materials.map((x) => '<li>' + esc(x) + '</li>').join('') ||
      '<li>' + esc(t('尚未填写资料清单')) + '</li>'}
    </ul>
    <p>${esc(t('资料清单是提示，不会自动判断上传内容是否完整。'))}</p>
    <div class="inline">
      ${button(t('职责配置'), 'tab', '', 'data-tab="config"')}${button(
        t('知识资料'),
        'tab',
        '',
        'data-tab="docs"',
      )}${button(t('回归测试'), 'tab', '', 'data-tab="tests"')}${button(
        t('模型连接'),
        'nav',
        '',
        'data-page="model"',
      )}
    </div>
  </section>`;
}
