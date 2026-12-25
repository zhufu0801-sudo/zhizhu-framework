import { t, html, getLocale } from '../../i18n.js';
import { esc } from '../../ui/primitives.js';
export function templateForm(templates) {
  const lang = getLocale();
  return html`<p class="muted">先选择用途，再决定从演示资料还是空白内容开始。</p>
    <form data-form="template">
      <label
        >选择场景模板<select name="templateId" id="template-select">
          ${templates
            .map((x) => `<option value="${esc(x.id)}">${esc(x.name[lang])}</option>`)
            .join('')}
        </select></label
      >
      <div id="template-description"></div>
      <div class="field-grid">
        <label
          >起始模式<select name="startingMode">
            <option value="blank">空白模式（不含示例资料）</option>
            <option value="demo">演示模式（虚构资料）</option>
          </select></label
        ><label
          >创建时的默认语言<select name="contentLanguage">
            <option value="zh-CN" ${lang === 'zh-CN' ? 'selected' : ''}>简体中文</option>
            <option value="ja" ${lang === 'ja' ? 'selected' : ''}>日本語</option>
          </select></label
        >
      </div>
      <label
        >助手名称<input name="name" maxlength="80" placeholder="${esc(t('助手名称'))}"
      /></label>
      <p class="note">演示资料为虚构内容，仅供体验；空白模式不创建资料和测试题。</p>
      <button class="primary">创建助手</button>
    </form>`;
}
export function templateDescription(entry) {
  const lang = getLocale();
  return html`<p>${esc(entry.description[lang])}</p>
    <strong>需要准备的资料</strong>
    <ul>
      ${entry.checklist[lang].map((s) => `<li>${esc(s)}</li>`).join('')}
    </ul>
    <p class="muted">模板版本 ${esc(entry.version)} · 模板更新不会覆盖已创建的助手。</p>`;
}
