import { useSyncExternalStore } from 'react';
import { campusCache, externalEvents, getSetting, setSetting } from '@/data';
import { showToast } from '@/design';
import { getPlatform, type ActionResult, type FailReason } from '@/platform';
import {
  almatyClock,
  createCampusLoader,
  deadlineEvents,
  minInterval,
  type CampusLoader,
  type CampusPart,
  type CampusParts,
  type CampusSource,
  type EventBatch,
  type LoadResult,
  type Parsed,
} from './engine';
import { lessonPlan, lessonEvents } from './slots';
import { newStatus, readPart, readStatus, requestLog, writePart, writeStatus, type CampusProblem, type CampusStatus, type PartState } from './state';

/** Расписание и посещаемость меняются редко, а страницы тяжёлые. */
const rareInterval = 6 * 60 * 60_000;

const partsOf: Record<CampusSource, readonly CampusPart[]> = {
  notifications: ['notifications'],
  assignments: ['assignments'],
  home: ['announcements', 'observations'],
  schedule: ['schedule'],
  attendance: ['attendance', 'attendedLessons'],
  grades: ['grades'],
};
const allSources = Object.keys(partsOf) as CampusSource[];

let loading = 0;
const listeners = new Set<() => void>();
const setLoading = (change: 1 | -1) => {
  loading += change;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useIsLoading = (): boolean => useSyncExternalStore(subscribe, () => loading > 0);

/** Меняется при входе и выходе: по нему видно, что ответ принадлежит прежней сессии. */
let epoch = 0;
/** Меняется только при выходе: такой ответ не сохраняется вообще. */
let exits = 0;
/** Почему платформа не отдала последний ответ: движок не различает «нет сети» и «не дождались». */
let lastFailure: FailReason | null = null;
let loaderReady: Promise<CampusLoader> | null = null;

const getLoader = (): Promise<CampusLoader> =>
  (loaderReady ??= getSetting(requestLog).then((log) =>
    createCampusLoader({
      log,
      onRequest: (next) => void setSetting(requestLog, next).catch(() => undefined),
      get: async (path) => {
        const response = await getPlatform().campus.get(path);
        lastFailure = response.ok ? null : response.reason;
        return response;
      },
    }),
  ));

function problemOf(result: LoadResult): CampusProblem | null {
  if (!('httpStatus' in result)) return null;
  if (result.status === 'offline' && lastFailure === 'timeout') return 'timeout';
  if (result.httpStatus === 429 || result.httpStatus === 503) return 'overloaded';
  return result.status;
}

/** Сохраняет одну часть. Неполный ответ не заменяет полный: лучше вчерашнее целиком, чем сегодняшнее с дырами. */
async function savePart<P extends CampusPart>(part: P, parsed: Parsed<CampusParts[P]>, at: number, before: PartState | undefined): Promise<PartState> {
  const stored = await readPart(part);
  const { skipped, incomplete, missingFields } = parsed.report;
  const problems = [...parsed.report.problems, ...missingFields.map((field) => `нет поля ${field}`)];
  const isPartial = before?.isStoredPartial ?? false;
  if (!parsed.ok) {
    return { result: incomplete ? 'incomplete' : 'format-changed', kept: stored !== null, skipped, problems, isStoredPartial: isPartial };
  }
  if (incomplete && stored !== null && !isPartial) return { result: 'incomplete', kept: true, skipped, problems, isStoredPartial: false };
  await writePart(part, parsed.data, at);
  return { result: incomplete ? 'incomplete' : 'ok', kept: false, skipped, problems, isStoredPartial: incomplete };
}

const replace = ({ range, events }: EventBatch) => externalEvents.replaceRange('campus', range, events);

/** Раскладывает сохранённое в общую таблицу. Берёт кеш, а не ответ: туда попадает только то, чему можно верить. */
async function publishEvents(changed: ReadonlySet<CampusPart>): Promise<void> {
  const now = Date.now();
  if (changed.has('assignments')) {
    const stored = await readPart('assignments');
    if (stored) await replace(deadlineEvents(stored.data.assignments, now));
  }
  if (changed.has('schedule') || changed.has('attendedLessons')) {
    const [schedule, attended] = await Promise.all([readPart('schedule'), readPart('attendedLessons')]);
    if (schedule) {
      const { date: today } = almatyClock(now);
      await replace(lessonEvents(lessonPlan(schedule.data, attended?.data ?? [], today), schedule.data, today));
    }
  }
}

/** Записи и выход по очереди: иначе ответ, который ещё сохраняется, вернул бы данные после выхода. */
let writes: Promise<unknown> = Promise.resolve();
function exclusive<T>(run: () => Promise<T>): Promise<T> {
  const result = writes.then(run);
  writes = result.catch(() => undefined);
  return result;
}

/** Часть не пришла. Сведения о том, что уже сохранено, остаются прежними. */
const missed = (result: PartState['result'], kept: boolean, before: PartState | undefined): PartState => ({
  result,
  kept,
  skipped: before?.skipped ?? 0,
  problems: before?.problems ?? [],
  isStoredPartial: before?.isStoredPartial ?? false,
});

/** `rest`: что собирались читать следом. Если чтение здесь остановится, до них дело не дойдёт. */
async function save(result: LoadResult, isLate: boolean, rest: readonly CampusSource[]): Promise<void> {
  const status = await readStatus();
  if (!status || result.status === 'throttled' || result.status === 'skipped') return;
  const parts: CampusStatus['parts'] = { ...status.parts };
  const checkedAt = Date.now();

  if (result.status !== 'loaded') {
    const problem = problemOf(result);
    // Ошибка одной страницы видна в её карточке, остальное касается всего раздела.
    if (problem === 'server-error') {
      for (const part of partsOf[result.source]) {
        parts[part] = missed('failed', (await readPart(part)) !== null, parts[part]);
      }
      return writeStatus({ ...status, checkedAt, parts });
    }
    // Запрос со старой сессией закончился уже после входа: просить войти ещё раз незачем.
    if (problem === 'expired' && isLate) return;
    // Нет сети или очередь не значат, что сессия ожила: это видно только по ответу сайта.
    const sessionExpired = problem === 'expired' || status.problem === 'expired' || status.sessionExpired === true;
    // Общее пояснение исчезнет с первым же удачным ответом, а эта часть так и останется незагруженной.
    if (problem !== null && problem !== 'expired' && problem !== 'unavailable') {
      for (const part of partsOf[result.source]) parts[part] = missed(problem, (await readPart(part)) !== null, parts[part]);
      for (const part of rest.flatMap((source) => partsOf[source])) {
        if ((await readPart(part)) === null) parts[part] = missed(problem, false, parts[part]);
      }
    }
    return writeStatus({ ...status, checkedAt, problem, parts, sessionExpired });
  }

  const changed = new Set<CampusPart>();
  for (const part of partsOf[result.source]) {
    const parsed = result.parts[part];
    if (!parsed) continue;
    parts[part] = await savePart(part, parsed as Parsed<CampusParts[typeof part]>, result.at, parts[part]);
    if (parsed.ok && !parts[part].kept) changed.add(part);
  }
  try {
    await publishEvents(changed);
  } catch {
    // Замена отклонена целиком, прежние события на месте. Текст ошибки содержит id занятий, поэтому не пишется.
    const part = result.source === 'assignments' ? 'assignments' : 'schedule';
    const state = parts[part];
    if (state) parts[part] = { ...state, result: 'not-shared' };
  }
  await writeStatus({ problem: null, checkedAt, loadedAt: result.at, parts });
}

async function load(sources: readonly CampusSource[], manual: boolean): Promise<LoadResult[]> {
  const started = { epoch, exits };
  const isOver = () => started.exits !== exits;
  setLoading(1);
  try {
    const loader = await getLoader();
    const results: LoadResult[] = [];
    // По одному: первое появляется на экране сразу, не дожидаясь тяжёлых страниц.
    for (const [index, source] of sources.entries()) {
      const [result] = await loader.load([source], { manual });
      if (!result || isOver()) return results;
      results.push(result);
      await exclusive(async () => {
        if (!isOver()) await save(result, started.epoch !== epoch, sources.slice(index + 1));
      });
      const problem = problemOf(result);
      if (problem !== null && problem !== 'server-error') return results;
    }
    if (results.length > 0 && results.every(({ status }) => status === 'server-error')) {
      await exclusive(async () => {
        const status = isOver() ? null : await readStatus();
        if (status) await writeStatus({ ...status, problem: 'server-error' });
      });
    }
    return results;
  } finally {
    setLoading(-1);
  }
}

const isStale = (at: number | undefined, interval: number) => at === undefined || at > Date.now() || Date.now() - at >= interval;

/**
 * Само, без просьбы владельца: при открытии приложения, возвращении к окну и открытии раздела. Не вошёл:
 * сайт не трогаем. Частоту одного адреса держит загрузчик.
 */
export async function refreshQuietly({ withGrades = false } = {}): Promise<void> {
  if (!getPlatform().campus.available || (await readStatus()) === null) return;
  const log = await getSetting(requestLog);
  const rare = async (source: CampusSource, part: CampusPart) =>
    isStale((await readPart(part))?.fetchedAt, rareInterval) ? [source] : [];
  const wanted: CampusSource[] = [
    'notifications',
    'assignments',
    'home',
    ...(await rare('schedule', 'schedule')),
    // Только в посещаемости видно, что пара онлайн.
    ...(await rare('attendance', 'attendedLessons')),
    // Оценки ещё ни разу не дошли, например пропала сеть: ждать захода в раздел незачем.
    ...(withGrades || (await readPart('grades')) === null ? (['grades'] as const) : []),
  ];
  const due = wanted.filter((source) => isStale(log[source], minInterval));
  if (due.length > 0) await load(due, false);
}

/** Кнопка «Обновить». */
export async function refreshNow(): Promise<void> {
  const results = await load(allSources, true);
  const waits = results.flatMap((result) => (result.status === 'throttled' ? [result.nextAt] : []));
  if (results.length > 0 && waits.length === results.length) {
    const seconds = Math.max(1, Math.ceil((Math.min(...waits) - Date.now()) / 1000));
    showToast({ text: `Данные только что обновлены. Ещё раз можно через ${seconds} с.` });
  }
}

/** Открывает окно кампуса и ждёт, пока владелец войдёт. */
export async function signIn(): Promise<void> {
  const before = exits;
  const result = await getPlatform().campus.openLogin();
  if (!result.ok) {
    if (result.reason !== 'cancelled') showToast({ tone: 'danger', text: result.message });
    return;
  }
  if (before !== exits) return;
  epoch += 1;
  const loader = await getLoader();
  loader.resetAfterLogin();
  await exclusive(async () => writeStatus({ ...((await readStatus()) ?? newStatus), problem: null, sessionExpired: false }));
  await load(allSources, true);
}

/** Стирает сессию, кеш и события кампуса на этом устройстве. */
export async function signOut(): Promise<ActionResult> {
  epoch += 1;
  exits += 1;
  const result = await getPlatform().campus.logout();
  if (!result.ok) return result;
  await exclusive(async () => {
    await campusCache.clear();
    await externalEvents.clear('campus');
  });
  return result;
}

/** Сеть объявляют раньше, чем начинают находиться имена сайтов, поэтому одного раза мало. */
const onlinePauses = [5_000, 15_000, 60_000];
let onlineTimer: ReturnType<typeof setTimeout> | undefined;

/** Сеть вернулась. Частоту держит загрузчик: запрос, который без сети не ушёл, за попытку не считается. */
async function refreshOnline(attempt = 0): Promise<void> {
  clearTimeout(onlineTimer);
  await refreshQuietly();
  const pause = onlinePauses[attempt];
  if (pause === undefined || !navigator.onLine || (await readStatus())?.problem !== 'offline') return;
  clearTimeout(onlineTimer);
  onlineTimer = setTimeout(() => void refreshOnline(attempt + 1), pause);
}

/** Один раз за запуск. Приложение может стоять открытым днями, поэтому обновляется и при возвращении к окну. */
export function startCampus(): void {
  if (!getPlatform().campus.available) return;
  const refresh = () => {
    if (document.visibilityState === 'visible') void refreshQuietly();
  };
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('online', () => void refreshOnline());
  refresh();
}
