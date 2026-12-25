import { AsyncLocalStorage } from 'node:async_hooks';
export const cancellationContext = new AsyncLocalStorage();
export const cancellationError = () => Object.assign(Error('请求已取消'), {status:499,reasonCode:'REQUEST_CANCELLED'});
export function throwIfCancelled(signal = cancellationContext.getStore()) {
  if (signal?.aborted) throw cancellationError();
}
