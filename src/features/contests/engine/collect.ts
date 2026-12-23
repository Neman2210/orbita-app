import type { Failure, HttpRequest, HttpResponse } from '@/platform';
import { campusNow, type IsoDate } from '@/lib/date';
import { assemble, isOpen, type FoundContest, type SeenState } from './assemble';
import type { ContestConfig } from './config';
import type { ContestEvent } from './event';
import { CancelledError, isCancelled, messageOf, type SourceContext } from './source';
import { sourceNames, sources, type SourceName } from './sources';

export type HttpFunction = (request: HttpRequest) => Promise<HttpResponse | Failure>;

export interface Clock {
  /** Миллисекунды unix. */
  now(): number;
  /** Пауза. Обязана завершиться раньше, если сигнал сработал. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      if (signal?.aborted) done();
      else signal?.addEventListener('abort', done);
    }),
};

export type SourceState = 'running' | 'done' | 'partial' | 'failed' | 'cancelled';

export interface SourceStatus {
  name: SourceName;
  title: string;
  state: SourceState;
  /** Сколько страниц уже получено. */
  pages: number;
  found: number;
  open: number;
  /** На русском, можно показать владельцу. Пусто, если всё в порядке. */
  error: string;
  ms: number;
}

/** `events: null`: источник не ответил или поиск отменён. Это не пустой список, прежний кеш им не затирать. */
export type SourceFindings =
  | { state: 'done' | 'partial'; events: ContestEvent[] }
  | { state: 'failed' | 'cancelled'; events: null };

export interface CollectOptions {
  http: HttpFunction;
  clock: Clock;
  config: ContestConfig;
  signal?: AbortSignal;
  seen?: SeenState | null;
  /** Только эти источники. Иначе все, кроме отключённых в настройках. */
  only?: readonly SourceName[];
  onProgress?: (status: SourceStatus) => void;
}

export interface CollectResult {
  today: IsoDate;
  events: FoundContest[];
  seen: SeenState;
  status: SourceStatus[];
  /** Находки каждого опрошенного источника до склейки. Их можно сохранить и подставить, если он в другой раз не ответит. */
  bySource: Partial<Record<SourceName, SourceFindings>>;
  cancelled: boolean;
}

const timeoutMs = 15_000;
const retryPauseMs = 1000;
/** Больше источники не отдают: предел на случай испорченного или враждебного ответа. */
const maxEventsPerSource = 1000;
const retryable: readonly Failure['reason'][] = ['timeout', 'offline', 'not-found', 'failed'];

/** Проверку «вы не робот» не проходим: показываем владельцу, что сайт закрыт для программ. */
const statusMessage = (status: number) =>
  status === 403 || status === 429
    ? `сайт не пускает автоматические запросы, код ${status}`
    : `сайт ответил кодом ${status}`;

/** Сезон поиска: с сентября ищем события следующего года. */
export const seasonOf = (today: IsoDate): number =>
  Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) >= 9 ? 1 : 0);

/**
 * Обходит источники и собирает список. Никогда не бросает исключение: сломанный источник виден
 * в `status`, остальные работают. Отмена возвращает то, что уже нашлось.
 */
export async function collect(options: CollectOptions): Promise<CollectResult> {
  const { clock, config, signal, seen = null } = options;
  const startedAt = clock.now();
  const today = campusNow(new Date(startedAt)).date;
  const names = sourceNames.filter((name) =>
    options.only ? options.only.includes(name) : !config.disabledSources.includes(name),
  );

  const results = await Promise.all(names.map((name) => runSource(name, options, startedAt, today)));

  const bySource: CollectResult['bySource'] = {};
  for (const { status, findings } of results) bySource[status.name] = findings;
  await clock.sleep(0);
  const list = assemble(results.flatMap(({ findings }) => findings.events ?? []), { config, today, seen });
  return {
    today,
    ...list,
    status: results.map(({ status }) => status),
    bySource,
    cancelled: signal?.aborted ?? false,
  };
}

async function runSource(
  name: SourceName,
  { http, clock, config, signal, onProgress }: CollectOptions,
  startedAt: number,
  today: IsoDate,
): Promise<{ status: SourceStatus; findings: SourceFindings }> {
  const source = sources[name];
  const errors: string[] = [];
  let status: SourceStatus = { name, title: source.title, state: 'running', pages: 0, found: 0, open: 0, error: '', ms: 0 };
  const report = (change: Partial<SourceStatus>) => {
    status = { ...status, ...change, ms: clock.now() - startedAt };
    try {
      onProgress?.(status);
    } catch {
      // Ошибка в интерфейсе не должна останавливать поиск и терять найденное.
    }
  };
  const throwIfCancelled = () => {
    if (signal?.aborted) throw new CancelledError();
  };

  async function request(input: Pick<HttpRequest, 'url' | 'method' | 'headers' | 'body'>): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      throwIfCancelled();
      const answer = await untilAborted(
        http({ ...input, headers: { 'accept-language': 'ru,en;q=0.8', ...input.headers }, timeoutMs, signal }),
        signal,
      );
      if (answer.ok && answer.status >= 200 && answer.status < 300) {
        // Разбор начинается отдельной задачей, чтобы несколько страниц подряд не заняли поток целиком.
        await clock.sleep(0, signal);
        throwIfCancelled();
        report({ pages: status.pages + 1 });
        return answer.body;
      }
      const again = answer.ok ? answer.status >= 500 : retryable.includes(answer.reason);
      if (!again || attempt === 2) {
        throw new Error(answer.ok ? statusMessage(answer.status) : answer.message);
      }
      await clock.sleep(retryPauseMs, signal);
    }
  }

  const context: SourceContext = {
    config,
    today,
    season: seasonOf(today),
    now: Math.floor(startedAt / 1000),
    get: (url) => request({ url, method: 'GET' }),
    async json(url, body) {
      const text = await request(
        body === undefined
          ? { url, method: 'GET' }
          : { url, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
      );
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new Error('формат ответа изменился');
      }
    },
    form: (url, fields) =>
      request({
        url,
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
      }),
    async pause(ms) {
      await clock.sleep(ms, signal);
      throwIfCancelled();
    },
    partial: (message) => void errors.push(message),
    async each<T, R>(
      items: readonly T[],
      limit: number,
      job: (item: T) => Promise<R>,
      label: (item: T) => string,
      required = true,
    ): Promise<R[]> {
      const outcomes: { value: R }[] = [];
      const failures: string[] = [];
      let next = 0;
      const worker = async () => {
        while (next < items.length) {
          const index = next++;
          const item = items[index] as T;
          try {
            outcomes[index] = { value: await job(item) };
          } catch (error) {
            if (isCancelled(error)) throw error;
            failures.push(`${label(item)}: ${messageOf(error)}`);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
      if (required && items.length && failures.length === items.length) throw new Error(failures.join('; '));
      errors.push(...failures);
      return outcomes.filter(Boolean).map(({ value }) => value);
    },
  };

  report({});
  const finish = (findings: SourceFindings, change: Partial<SourceStatus>) => {
    report({ ...change, state: findings.state });
    return { status, findings };
  };
  try {
    const events = (await source.run(context)).slice(0, maxEventsPerSource);
    return finish(
      { state: errors.length ? 'partial' : 'done', events },
      {
        error: errors.join('; '),
        found: events.length,
        open: events.filter((event) => isOpen(event, today)).length,
      },
    );
  } catch (error) {
    return isCancelled(error)
      ? finish({ state: 'cancelled', events: null }, { error: 'поиск отменён' })
      : finish({ state: 'failed', events: null }, { error: messageOf(error) });
  }
}

/** Отмена срабатывает сразу, даже если сеть не слушает сигнал. */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const stop = () => reject(new CancelledError());
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
