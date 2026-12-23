import type { Failure, HttpResponse } from '@/platform';
import { assemble, collect, systemClock } from '../engine';
import type { FromEngine, ToEngine } from './protocol';

/** Движок по ту сторону сообщений. Работает и в Web Worker, и прямо на странице, если Worker не запустился. */
export function createHost(post: (message: FromEngine) => void): (message: ToEngine) => void {
  const waiting = new Map<number, (answer: HttpResponse | Failure) => void>();
  const controller = new AbortController();
  let nextId = 0;

  async function runCollect({ config, only }: Extract<ToEngine, { type: 'collect' }>) {
    const { bySource, status, cancelled } = await collect({
      http: ({ url, method, headers, body, timeoutMs }) =>
        new Promise((resolve) => {
          const id = nextId++;
          waiting.set(id, resolve);
          post({ type: 'request', id, request: { url, method, headers, body, timeoutMs } });
        }),
      clock: systemClock,
      config,
      only,
      signal: controller.signal,
      onProgress: (progress) => post({ type: 'progress', status: progress }),
    });
    post({ type: 'collected', result: { bySource, status, cancelled } });
  }

  const fail = (error: unknown) =>
    post({ type: 'failed', message: error instanceof Error ? error.message : String(error) });

  return (message) => {
    switch (message.type) {
      case 'collect':
        runCollect(message).catch(fail);
        break;
      case 'response':
        waiting.get(message.id)?.(message.answer);
        waiting.delete(message.id);
        break;
      case 'cancel':
        controller.abort();
        break;
      case 'assemble':
        try {
          const { events, ...options } = message.input;
          post({ type: 'assembled', result: assemble(events, options) });
        } catch (error) {
          fail(error);
        }
    }
  };
}
