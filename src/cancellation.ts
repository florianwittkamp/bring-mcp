import { AsyncLocalStorage } from 'node:async_hooks';

// Keep cancellation scoped to one MCP call, even when calls share a login.
export const requestSignal = new AsyncLocalStorage<AbortSignal | undefined>();

export function checkCancellation() {
  requestSignal.getStore()?.throwIfAborted();
}
