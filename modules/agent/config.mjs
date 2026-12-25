// Per-assistant settings for tool use. Stored inside the assistant config, so
// they are part of every release snapshot and of the acceptance fingerprint.
import { fail } from '../core/values.mjs';

// core:<name> for built-in tools, plugin:<plugin>:<tool> for everything a plugin offers.
export const TOOL_ID = /^(?:core:[a-z][a-z0-9_]{1,39}|plugin:[a-z](?:-?[a-z0-9]){1,39}:[a-zA-Z0-9_.-]{1,100})$/;
export const MAX_STEPS = 12;
// Usage ceiling for one task, in tokens. 0 switches the check off.
export const TOKEN_LIMIT_RANGE = [5000, 10000000];

export function agentConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, '工具调用设置无效');
  const enabled = value.enabled ?? false,
    tools = value.tools ?? [],
    maxSteps = value.maxSteps ?? 6,
    tokenLimit = value.tokenLimit ?? 0;
  if (typeof enabled !== 'boolean') fail(400, '工具调用设置无效');
  if (!Array.isArray(tools) || tools.length > 40 || tools.some((tool) => typeof tool !== 'string' || !TOOL_ID.test(tool)) || new Set(tools).size !== tools.length)
    fail(400, '工具调用设置中的工具列表无效');
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 1 || maxSteps > MAX_STEPS) fail(400, '工具调用步数须在 1–' + MAX_STEPS + ' 之间');
  if (!Number.isSafeInteger(tokenLimit) || (tokenLimit !== 0 && (tokenLimit < TOKEN_LIMIT_RANGE[0] || tokenLimit > TOKEN_LIMIT_RANGE[1])))
    fail(400, '单次任务用量上限须为 0（不限）或 ' + TOKEN_LIMIT_RANGE[0] + '–' + TOKEN_LIMIT_RANGE[1] + ' 之间的整数');
  return { enabled, tools: [...tools], maxSteps, ...(tokenLimit ? { tokenLimit } : {}) };
}
