const bad = (message) => {
  throw Object.assign(new Error(message), { status: 400 });
};
export const supportedLanguages = ['zh-CN', 'ja'];
export function language(value, auto = false) {
  if (![...supportedLanguages, ...(auto ? ['auto'] : [])].includes(value)) bad('语言选项无效');
  return value;
}
function text(value, max) {
  if (typeof value !== 'string' || value.length > max) bad('品牌字段格式错误或长度超限');
  return value.trim();
}
function pair(value, max) {
  if (value === undefined) return { 'zh-CN': '', ja: '' };
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('双语字段格式错误');
  return { 'zh-CN': text(value['zh-CN'] ?? '', max), ja: text(value.ja ?? '', max) };
}
export function normalizeBrand(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('品牌配置格式错误');
  const color = value.color ?? '#2864ad';
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))
    bad('品牌色必须为六位十六进制颜色');
  const logo = value.logo ?? '';
  if (typeof logo !== 'string' || logo.length > 350000) bad('Logo 超过 256 KB 或格式无效');
  if (logo) {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(logo);
    if (!match) bad('Logo 仅支持 PNG、JPEG 或 WebP 图片');
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length > 262144 || bytes.toString('base64') !== match[2])
      bad('Logo 超过 256 KB 或格式无效');
    const valid =
      match[1] === 'png'
        ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : match[1] === 'jpeg'
          ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
          : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!valid) bad('Logo 图片内容与格式不符');
  }
  if (
    value.questions !== undefined &&
    (!value.questions || typeof value.questions !== 'object' || Array.isArray(value.questions))
  )
    bad('品牌配置格式错误');
  const questions = {};
  for (const locale of supportedLanguages) {
    const list = value.questions?.[locale] ?? [];
    if (!Array.isArray(list) || list.length > 5) bad('每种语言最多设置 5 个推荐问题');
    questions[locale] = list.map((q) => text(q, 160)).filter(Boolean);
  }
  return {
    color: color.toLowerCase(),
    logo,
    defaultLanguage: language(value.defaultLanguage ?? 'zh-CN'),
    company: pair(value.company, 100),
    tagline: pair(value.tagline, 160),
    introduction: pair(value.introduction, 1000),
    welcome: pair(value.welcome, 300),
    contact: pair(value.contact, 300),
    questions,
  };
}
export function answerLocale(config, question) {
  return config.answerLanguage && config.answerLanguage !== 'auto'
    ? config.answerLanguage
    : /[\u3040-\u30ff]/u.test(question)
      ? 'ja'
      : 'zh-CN';
}
