import { esc } from '../../ui/primitives.js';
import { t, html, getLocale } from '../../i18n.js';

const pair = (b) => b || { 'zh-CN': '', ja: '' };
const fields = [
  ['company', '公司名称', 100],
  ['tagline', '品牌短语', 160],
  ['introduction', '公司介绍', 1000],
  ['welcome', '欢迎语', 300],
  ['contact', '联系方式', 300],
];
let logo = '',
  previewLocale = 'zh-CN',
  device = 'desktop';

export function brandPanel(config) {
  const b = config.brand || {};
  logo = b.logo || '';
  previewLocale = b.defaultLanguage || 'zh-CN';
  return html`<div class="brand-workspace">
    <section class="panel">
      <h2>品牌设置</h2>
      <p class="panel-desc">双语内容由管理员填写，不会自动翻译。未填写的语言显示占位提示。</p>
      <form data-form="brand">
        <div class="field-grid">
          <label
            >品牌色<input name="color" type="color" value="${esc(b.color || '#2864ad')}" /></label
          ><label
            >默认页面语言<select name="defaultLanguage">
              <option value="zh-CN" ${b.defaultLanguage !== 'ja' ? 'selected' : ''}>
                简体中文
              </option>
              <option value="ja" ${b.defaultLanguage === 'ja' ? 'selected' : ''}>日本語</option>
            </select></label
          >
        </div>
        <label
          >回答语言<select name="answerLanguage">
            <option
              value="auto"
              ${!config.answerLanguage || config.answerLanguage === 'auto' ? 'selected' : ''}
            >
              跟随提问语言
            </option>
            <option value="zh-CN" ${config.answerLanguage === 'zh-CN' ? 'selected' : ''}>
              简体中文
            </option>
            <option value="ja" ${config.answerLanguage === 'ja' ? 'selected' : ''}>日本語</option>
          </select></label
        >
        <div class="section-actions">
          <label class="file-label"
            >上传 Logo<input
              id="brand-logo"
              type="file"
              accept="image/png,image/jpeg,image/webp" /></label
          ><button type="button" data-action="removeLogo" class="text-btn">移除 Logo</button>
        </div>
        <p class="muted">Logo 仅支持 PNG、JPEG 或 WebP，最大 256 KB。</p>
        ${fields
          .map(
            ([key, label, max]) =>
              html`<div class="brand-bilingual">
                <h3>${esc(t(label))}</h3>
                ${['zh-CN', 'ja']
                  .map(
                    (lang) =>
                      `<label>${lang === 'ja' ? '日本語' : '简体中文'}${['introduction', 'welcome'].includes(key) ? `<textarea name="${key}.${lang}" maxlength="${max}" rows="3">${esc(pair(b[key])[lang])}</textarea>` : `<input name="${key}.${lang}" maxlength="${max}" value="${esc(pair(b[key])[lang])}">`}</label>`,
                  )
                  .join('')}
              </div>`,
          )
          .join('')}
        <div class="brand-bilingual">
          <h3>推荐问题（每行一条，最多 5 条）</h3>
          ${['zh-CN', 'ja']
            .map(
              (lang) =>
                `<label>${lang === 'ja' ? '日本語' : '简体中文'}<textarea name="questions.${lang}" maxlength="804" rows="4">${esc((b.questions?.[lang] || []).join('\n'))}</textarea></label>`,
            )
            .join('')}
        </div>
        <button class="primary">保存品牌设置</button>
      </form>
    </section>
    <aside class="brand-preview-column">
      <div class="preview-controls">
        <label
          >预览语言<select id="preview-language">
            <option value="zh-CN" ${previewLocale === 'zh-CN' ? 'selected' : ''}>简体中文</option>
            <option value="ja" ${previewLocale === 'ja' ? 'selected' : ''}>日本語</option>
          </select></label
        ><label
          >桌面 / 手机<select id="preview-device">
            <option value="desktop" ${device === 'desktop' ? 'selected' : ''}>桌面</option>
            <option value="mobile" ${device === 'mobile' ? 'selected' : ''}>手机</option>
          </select></label
        >
      </div>
      <p class="muted">品牌预览（未发布）</p>
      <div id="brand-preview"></div>
      <p class="note">这里只预览外观；独立网页与访客访问将在下一阶段提供。</p>
    </aside>
  </div>`;
}
export function readBrand(form) {
  const data = Object.fromEntries(new FormData(form)),
    brand = { color: data.color, defaultLanguage: data.defaultLanguage, logo, questions: {} };
  for (const [key] of fields) brand[key] = { 'zh-CN': data[key + '.zh-CN'], ja: data[key + '.ja'] };
  for (const lang of ['zh-CN', 'ja'])
    brand.questions[lang] = (data['questions.' + lang] || '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  return { brand, answerLanguage: data.answerLanguage };
}
export function updatePreview(config) {
  const form = document.querySelector('form[data-form="brand"]');
  if (!form) return;
  const { brand: b } = readBrand(form),
    lang = previewLocale;
  const p = (zh, jp) => (lang === 'ja' ? jp : zh);
  const rgb = b.color.match(/[a-f0-9]{2}/gi)?.map((s) => parseInt(s, 16)) || [40, 100, 173];
  const luminance = rgb
    .map((x) => {
      x /= 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    })
    .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
  const ink = luminance > 0.179 ? '#000000' : '#ffffff';
  document.querySelector('#brand-preview').innerHTML =
    `<section class="brand-preview ${device === 'mobile' ? 'mobile' : ''}" style="--brand-color:${/^#[a-f0-9]{6}$/i.test(b.color) ? b.color : '#2864ad'};--brand-ink:${ink}" lang="${lang}"><header>${logo ? `<img src="${esc(logo)}" alt="Logo" width="54" height="54">` : '<span class="logo-placeholder" aria-hidden="true">◈</span>'}<div><strong>${esc(b.company[lang] || p('此语言尚未填写公司名称', 'この言語の会社名は未入力です'))}</strong><p>${esc(b.tagline[lang])}</p></div></header><div class="brand-preview-body">${config.template?.startingMode === 'demo' ? `<p class="demo-label">${p('虚构演示', '架空のデモ')}</p>` : ''}<p>${esc(b.introduction[lang] || p('此语言尚未填写介绍', 'この言語の会社紹介は未入力です'))}</p><div class="preview-greeting">${esc(b.welcome[lang] || p('此语言尚未填写欢迎语', 'この言語のあいさつ文は未入力です'))}</div><div class="preview-questions">${b.questions[lang].map((q) => `<span>${esc(q)}</span>`).join('')}</div><label class="preview-input">${p('输入你的问题…', '質問を入力…')}<input disabled aria-label="${p('预览中的输入框不可发送。', 'プレビューから質問は送信できません。')}" placeholder="${p('预览中的输入框不可发送。', 'プレビューから質問は送信できません。')}"></label><footer>${esc(b.contact[lang] || p('尚未填写联系方式', 'お問い合わせ先は未入力です'))}</footer></div></section>`;
}
export async function uploadLogo(file) {
  if (!file || file.size > 262144 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw Error(t('Logo 仅支持 PNG、JPEG 或 WebP，最大 256 KB。'));
  logo = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error(t('请求失败')));
    reader.readAsDataURL(file);
  });
}
export function removeLogo() {
  logo = '';
}
export function setPreviewLanguage(value) {
  previewLocale = value;
}
export function setPreviewDevice(value) {
  device = value;
}
export function preservePreview() {
  return { logo, previewLocale, device };
}
export function restorePreview(state) {
  ({ logo, previewLocale, device } = state);
  document.querySelector('#preview-language').value = previewLocale;
  document.querySelector('#preview-device').value = device;
}
