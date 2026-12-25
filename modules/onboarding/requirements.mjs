import { fail, str, enumOf } from '../core/values.mjs';
import { instantiateTemplate } from '../templates/catalog.mjs';
function object(value, keys) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    fail(400, '需求包包含不支持的字段；请勿导入密钥或连接凭据');
}
export function normalizeRequirementsMetadata(input) {
  object(input, ['schemaVersion', 'audience', 'materials']);
  if (input.schemaVersion !== 1 || !Array.isArray(input.materials) || input.materials.length > 30)
    fail(400, '需求包版本必须为 1');
  return {
    schemaVersion: 1,
    audience: str(input.audience, 300),
    materials: input.materials.map((x) => str(x, 150)),
  };
}
export function parseRequirements(input) {
  if (Buffer.byteLength(JSON.stringify(input) ?? '') > 65536) fail(413, '需求包超过 64 KB');
  object(input, [
    'schemaVersion',
    'name',
    'templateId',
    'language',
    'audience',
    'mission',
    'materials',
    'tests',
  ]);
  if (input.schemaVersion !== 1) fail(400, '需求包版本必须为 1');
  const name = str(input.name, 80),
    templateId = enumOf(input.templateId, ['employee', 'product', 'support']),
    language = enumOf(input.language, ['zh-CN', 'ja']),
    audience = str(input.audience, 300),
    mission = str(input.mission, 3000);
  if (
    !Array.isArray(input.materials) ||
    input.materials.length > 30 ||
    !Array.isArray(input.tests) ||
    input.tests.length > 30
  )
    fail(400, '资料清单与测试题必须是数组，最多各 30 项');
  const materials = input.materials.map((x) => str(x, 150));
  const tests = input.tests.map((x) => {
    object(x, ['question', 'expected']);
    const question = str(x.question, 2000),
      expected = str(x.expected, 1000);
    if (!expected.split('|').some((s) => s.trim())) fail(400, '测试答案关键词不能为空');
    return { question, expected };
  });
  const instance = instantiateTemplate(templateId, 'blank', language);
  return {
    config: {
      ...instance.config,
      name,
      mission: mission + '\n' + (language === 'ja' ? '対象者：' : '服务对象：') + audience,
      modelPolicy: 'local-only',
      requirements: { schemaVersion: 1, audience, materials },
    },
    docs: [],
    tests,
  };
}
