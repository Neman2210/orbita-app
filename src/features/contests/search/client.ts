import { getPlatform } from '@/platform';
import type { ContestConfig, SourceName, SourceStatus } from '../engine';
import type { AssembleInput, Assembled, Collected, FromEngine, ToEngine } from './protocol';

export interface Engine {
  collect(options: {
    config: ContestConfig;
    only: SourceName[];
    signal: AbortSignal;
    onProgress: (status: SourceStatus) => void;
  }): Promise<Collected>;
  assemble(input: AssembleInput): Promise<Assembled>;
  close(): void;
}

/** Столько Worker может молчать, пока ждёт сайты: каждый запрос ограничен 15 секундами. */
const silenceLimit = 60_000;
/** Столько ждём ответа на отмену, прежде чем остановить Worker силой. */
const cancelLimit = 3_000;

interface Link {
  send(message: ToEngine): void;
  close(): void;
}

/**
 * Разбор страниц идёт в Web Worker, чтобы не занимать интерфейс. Если Worker не загрузился, тот же код
 * работает на странице: движок сам уступает поток между страницами.
 */
function connect(receive: (message: FromEngine) => void): Link {
  let closed = false;
  let ready = false;
  let worker = startWorker();
  let direct: ((message: ToEngine) => void) | null = null;
  /** Отправленное до готовности: если Worker не загрузится, работа начнётся заново на странице. */
  let queue: ToEngine[] = [];

  const onMessage = (message: FromEngine) => {
    if (!closed) receive(message);
  };
  const runHere = () => {
    import('./host').then(
      ({ createHost }) => {
        if (closed) return;
        direct = createHost(onMessage);
        queue.forEach(direct);
        queue = [];
      },
      () => onMessage({ type: 'failed', message: 'не удалось загрузить поиск' }),
    );
  };

  if (worker) {
    worker.onmessage = ({ data }: MessageEvent<FromEngine>) => {
      if (data.type === 'ready') {
        ready = true;
        queue = [];
      } else onMessage(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      worker?.terminate();
      worker = null;
      if (ready) onMessage({ type: 'failed', message: 'поиск неожиданно остановился' });
      else runHere();
    };
  } else runHere();

  return {
    send(message) {
      if (!ready && !direct) queue.push(message);
      if (worker) worker.postMessage(message);
      else direct?.(message);
    },
    close() {
      closed = true;
      worker?.terminate();
      direct?.({ type: 'cancel' });
    },
  };
}

function startWorker(): Worker | null {
  try {
    return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

const hung = 'поиск завис и остановлен';

function watchdog(onSilence: () => void) {
  let timer = setTimeout(onSilence, silenceLimit);
  return {
    reset: () => {
      clearTimeout(timer);
      timer = setTimeout(onSilence, silenceLimit);
    },
    stop: () => clearTimeout(timer),
  };
}

/** Одновременно выполняется одна работа: `collect` или `assemble`. После неё нужен `close`. */
export function openEngine(): Engine {
  let handle: (message: FromEngine) => void = () => undefined;
  const link = connect((message) => handle(message));

  return {
    collect: ({ config, only, signal, onProgress }) =>
      new Promise((resolve, reject) => {
        const watch = watchdog(() => reject(new Error(hung)));
        let grace: ReturnType<typeof setTimeout> | undefined;
        const settle = () => {
          watch.stop();
          clearTimeout(grace);
        };
        handle = (message) => {
          watch.reset();
          if (message.type === 'progress') onProgress(message.status);
          else if (message.type === 'collected') {
            settle();
            resolve(message.result);
          } else if (message.type === 'failed') {
            settle();
            reject(new Error(message.message));
          }
          else if (message.type === 'request') {
            const { id, request } = message;
            void getPlatform()
              .http.request({ ...request, signal })
              .catch(() => ({ ok: false, reason: 'failed', message: 'Запрос не выполнен.' }) as const)
              .then((answer) => {
                watch.reset();
                link.send({ type: 'response', id, answer });
              });
          }
        };
        const cancel = () => {
          link.send({ type: 'cancel' });
          grace = setTimeout(() => {
            settle();
            resolve({ bySource: {}, status: [], cancelled: true });
          }, cancelLimit);
        };
        signal.addEventListener('abort', cancel, { once: true });
        link.send({ type: 'collect', config, only });
        if (signal.aborted) cancel();
      }),
    assemble: (input) =>
      new Promise((resolve, reject) => {
        const watch = watchdog(() => reject(new Error(hung)));
        handle = (message) => {
          watch.stop();
          if (message.type === 'assembled') resolve(message.result);
          else if (message.type === 'failed') reject(new Error(message.message));
        };
        link.send({ type: 'assemble', input });
      }),
    close: () => link.close(),
  };
}
