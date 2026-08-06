import { AsyncLocalStorage } from 'node:async_hooks';

export type RequestContextState = {
  requestId: string;
};

const requestContextStorage = new AsyncLocalStorage<RequestContextState>();

export function runWithRequestContext<T>(context: RequestContextState, callback: () => T): T {
  return requestContextStorage.run(context, callback);
}

export function getRequestContext() {
  return requestContextStorage.getStore();
}
