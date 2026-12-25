// Shared tool-argument validation for plugin tools and MCP tools.
// Moved unchanged from the MCP module so that every tool entering the
// framework is checked by the same rules.
import { fail } from '../core/values.mjs';
export function schemaCheck(schema) {
  if (
    schema?.type !== 'object' ||
    schema.additionalProperties !== false ||
    !schema.properties ||
    Object.keys(schema.properties).length > 16
  )
    fail(400, '工具仅支持禁止额外字段的简单对象参数');
  if (
    Object.keys(schema).some(
      (k) =>
        ![
          'type',
          'properties',
          'required',
          'additionalProperties',
          'description',
          'title',
        ].includes(k),
    )
  )
    fail(400, '工具参数包含暂不支持的约束');
  for (const [name, p] of Object.entries(schema.properties)) {
    if (
      !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name) ||
      !['string', 'number', 'integer', 'boolean'].includes(p.type) ||
      Object.keys(p).some(
        (k) =>
          ![
            'type',
            'description',
            'title',
            'enum',
            'minLength',
            'maxLength',
            'minimum',
            'maximum',
          ].includes(k),
      )
    )
      fail(400, '工具参数类型或约束暂不支持');
  }
  if (
    schema.required &&
    (!Array.isArray(schema.required) ||
      schema.required.some((k) => !Object.hasOwn(schema.properties, k)))
  )
    fail(400, '工具必填参数无效');
}
export function argumentsCheck(schema, args) {
  schemaCheck(schema);
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail(400, '工具参数应为对象');
  if (Object.keys(args).some((k) => !Object.hasOwn(schema.properties, k)))
    fail(400, '工具包含未授权参数');
  for (const key of schema.required || [])
    if (!Object.hasOwn(args, key)) fail(400, '缺少工具必填参数');
  for (const [k, v] of Object.entries(args)) {
    const p = schema.properties[k];
    if (
      (p.type === 'integer' ? !Number.isSafeInteger(v) : typeof v !== p.type) ||
      (typeof v === 'number' && !Number.isFinite(v))
    )
      fail(400, '工具参数类型无效');
    if (
      typeof v === 'string' &&
      (v.length > Math.min(p.maxLength ?? 2000, 2000) || v.length < (p.minLength ?? 0))
    )
      fail(400, '工具参数长度无效');
    if (typeof v === 'number' && (v < (p.minimum ?? -Infinity) || v > (p.maximum ?? Infinity)))
      fail(400, '工具参数超出范围');
    if (p.enum && !p.enum.includes(v)) fail(400, '工具参数不在允许值中');
  }
}
