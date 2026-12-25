import { fail, enumOf } from '../core/values.mjs';
export const REASONING_EFFORTS=Object.freeze(['','none','minimal','low','medium','high','xhigh','max']);
export function generationSettings(config = {}) {
  const values={outputTokens:4096,contextTokens:32768,timeoutSeconds:180,...config};
  for(const [key,min,max] of [['outputTokens',256,32768],['contextTokens',8192,262144],['timeoutSeconds',10,600]])
    if(!Number.isSafeInteger(values[key])||values[key]<min||values[key]>max)fail(400,'模型生成参数超出允许范围');
  if(values.outputTokens+4096>=values.contextTokens)fail(400,'上下文窗口需大于输出额度与提示预留之和');
  return {outputTokens:values.outputTokens,contextTokens:values.contextTokens,timeoutSeconds:values.timeoutSeconds,
    tokenParameter:enumOf(config.tokenParameter??'max_tokens',['max_tokens','max_completion_tokens']),
    temperatureMode:enumOf(config.temperatureMode??'auto',['auto','omit']),
    // Empty: the service decides. Sent as reasoning.effort (Responses) or reasoning_effort (Chat Completions).
    reasoningEffort:enumOf(config.reasoningEffort??'',REASONING_EFFORTS)};
}
