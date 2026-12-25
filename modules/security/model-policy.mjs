import { fail } from '../core/values.mjs';
export function assertModelPolicy(model, ...configs) {
  if (configs.some((c) => c?.modelPolicy === 'local-only') && model.mode !== 'local')
    fail(403, '保密设置禁止向云端模型发送问题和资料');
}
