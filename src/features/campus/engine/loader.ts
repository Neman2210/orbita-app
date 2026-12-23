import type { CampusApi, Failure } from '@/platform';
import { campusSources, type CampusSource, type ParsedParts } from './page';
import { checkSession, type SessionProblem } from './session';

/** Не чаще этого приложение само запрашивает один адрес. */
export const minInterval = 10 * 60_000;
/** Кнопка «Обновить» ждать десять минут не заставляет, но и дёргать сайт чаще раза в минуту не даёт. */
export const manualInterval = 60_000;
/** Расписание нужно виджетам без захода в раздел, но меняется редко. */
const scheduleInterval = 6 * 60 * 60_000;
/** Платформа может не завершить запрос совсем. Дольше этого ответа не ждём, иначе встанет вся очередь. */
export const requestTimeout = 60_000;

/** Время последнего запроса каждого адреса. Храни между запусками, иначе перезапуск обойдёт ограничение. */
export type RequestLog = Partial<Record<CampusSource, number>>;

/** Время из будущего значит, что часы перевели: такая отметка не блокирует. */
const isRecent = (at: number | undefined, now: number, interval: number) => at !== undefined && at <= now && now - at < interval;

/**
 * Что читать при открытии приложения: уведомления, задания и главная, а расписание, если ему больше
 * шести часов. Остальное читается при открытии своего раздела.
 */
export function startupSources(log: RequestLog, now: number): CampusSource[] {
  const always: CampusSource[] = ['notifications', 'assignments', 'home'];
  const wanted = isRecent(log.schedule, now, scheduleInterval) ? always : [...always, 'schedule' as const];
  return wanted.filter((source) => !isRecent(log[source], now, minInterval));
}

export type LoadResult = { source: CampusSource } & (
  | {
      status: 'loaded';
      at: number;
      parts: ParsedParts;
      /** Сколько разбор занимал поток интерфейса. */
      parseMs: number;
    }
  /** Запрос был недавно. `nextAt`: когда можно снова тем же способом. */
  | { status: 'throttled'; nextAt: number }
  | { status: SessionProblem; httpStatus: number | null }
  /** Не запрашивался: предыдущий ответ показал, что сейчас это бесполезно. */
  | { status: 'skipped'; because: SessionProblem }
);

export interface CampusLoaderOptions {
  get: CampusApi['get'];
  log?: RequestLog;
  /** Новая отметка о запросе: сохрани её. Ошибка сохранения загрузке не мешает. */
  onRequest?: (log: RequestLog) => void;
  now?: () => number;
  timeoutMs?: number;
}

export interface CampusLoader {
  /**
   * Читает по очереди, чтобы не нагружать сайт. Одновременные вызовы выполняются друг за другом.
   * `manual`: владелец нажал кнопку.
   */
  load(sources: readonly CampusSource[], options?: { manual?: boolean }): Promise<LoadResult[]>;
  /** После успешного входа прошлые отказы не должны держать владельца. */
  resetAfterLogin(): void;
}

/** С такими ответами остальные адреса дадут то же самое. Ошибка одной страницы других не касается. */
const stops: ReadonlySet<SessionProblem> = new Set(['expired', 'queue', 'offline', 'unavailable']);

/** Сайт просит подождать: остальные страницы сейчас только добавят нагрузки. */
const overloaded: ReadonlySet<number | null> = new Set([429, 503]);

const unsent: ReadonlySet<Failure['reason']> = new Set(['offline', 'unsupported', 'not-implemented']);

type Response = Awaited<ReturnType<CampusApi['get']>>;

function withTimeout(request: Promise<Response>, ms: number): Promise<Response> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, reason: 'timeout', message: 'Кампус не ответил вовремя' }), ms);
    const finish = (response: Response) => {
      clearTimeout(timer);
      resolve(response);
    };
    request.then(finish, () => finish({ ok: false, reason: 'failed', message: 'Не удалось прочитать ответ' }));
  });
}

export function createCampusLoader({
  get,
  log: saved = {},
  onRequest,
  now = Date.now,
  timeoutMs = requestTimeout,
}: CampusLoaderOptions): CampusLoader {
  let log: RequestLog = { ...saved };
  let queue: Promise<unknown> = Promise.resolve();

  const save = (next: RequestLog) => {
    log = next;
    try {
      const result: unknown = onRequest?.({ ...log });
      if (result instanceof Promise) result.catch(() => undefined);
    } catch {
      // Отметка осталась в памяти, до перезапуска ограничение действует.
    }
  };

  async function loadOne(source: CampusSource, interval: number): Promise<LoadResult> {
    const last = log[source];
    if (last !== undefined && isRecent(last, now(), interval)) return { source, status: 'throttled', nextAt: last + interval };
    const sentAt = now();
    save({ ...log, [source]: sentAt });
    const { path, parse } = campusSources[source];
    const response = await withTimeout(
      Promise.resolve().then(() => get(path)),
      timeoutMs,
    );
    const session = checkSession(response);
    if (session.state !== 'valid') {
      // Без сети сайт запроса не увидел, и ждать после её появления незачем. После таймаута мог увидеть.
      // Своя отметка могла исчезнуть: пока шёл запрос, владелец вошёл заново.
      if (!response.ok && unsent.has(response.reason) && log[source] === sentAt) {
        const restored = { ...log };
        if (last === undefined) delete restored[source];
        else restored[source] = last;
        save(restored);
      }
      return { source, status: session.state, httpStatus: session.status };
    }
    const started = performance.now();
    const parts = parse(session.body);
    return { source, status: 'loaded', at: now(), parts, parseMs: performance.now() - started };
  }

  async function loadAll(sources: readonly CampusSource[], interval: number): Promise<LoadResult[]> {
    const results: LoadResult[] = [];
    let stopped: SessionProblem | null = null;
    for (const source of new Set(sources)) {
      if (stopped !== null) {
        results.push({ source, status: 'skipped', because: stopped });
        continue;
      }
      const result = await loadOne(source, interval);
      results.push(result);
      if (!('httpStatus' in result)) continue;
      if (stops.has(result.status) || overloaded.has(result.httpStatus)) stopped = result.status;
    }
    return results;
  }

  return {
    load(sources, { manual = false } = {}) {
      const result = queue.then(() => loadAll(sources, manual ? manualInterval : minInterval));
      queue = result.catch(() => undefined);
      return result;
    },
    resetAfterLogin: () => save({}),
  };
}
