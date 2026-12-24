import { campusCache, defineSetting, useLive, z } from '@/data';
import type { CampusPart, CampusParts } from './engine';

/** Увеличь, если форма разобранных данных меняется: старый кеш перестанет читаться, а не сломает экран. */
const cacheVersion = 1;
const partKey = (part: CampusPart) => `${part}@${cacheVersion}`;
const statusKey = 'status';

/** Почему последнее чтение не удалось целиком. */
const problems = ['expired', 'queue', 'offline', 'timeout', 'overloaded', 'server-error', 'unavailable'] as const;
export type CampusProblem = (typeof problems)[number];

const partStateSchema = z.object({
  /**
   * `format-changed`: сайт изменился. `incomplete`: дошло не всё. `failed`: сайт ответил ошибкой.
   * `queue`, `offline`, `timeout`, `overloaded`: до этой части очередь не дошла, и почему.
   * `not-shared`: данные есть, но в «Сегодня» и «Неделю» не попали.
   */
  result: z.enum(['ok', 'incomplete', 'format-changed', 'failed', 'not-shared', 'queue', 'offline', 'timeout', 'overloaded']),
  /** Последний ответ хуже прежнего, поэтому на экране прежние данные. */
  kept: z.boolean(),
  skipped: z.number(),
  /** Коды движка: `page.missing`, `assignments[].deadline`. Только имена полей, без значений. */
  problems: z.array(z.string()).default([]),
  /** Сохранённые данные сами неполные: их заменит любой следующий ответ. */
  isStoredPartial: z.boolean(),
});
export type PartState = z.output<typeof partStateSchema>;

const statusSchema = z.object({
  problem: z.enum(problems).nullable(),
  /** Когда приложение в последний раз спрашивало кампус. */
  checkedAt: z.number().nullable(),
  /** Когда последний раз пришли данные. */
  loadedAt: z.number().nullable(),
  /**
   * Сессия кончилась и сайт с тех пор не ответил. `problem` следующая неудача перепишет, например на «нет сети».
   * Читают только виджеты iPhone.
   */
  sessionExpired: z.boolean().optional(),
  parts: z.record(z.string(), partStateSchema),
});
type StoredStatus = z.output<typeof statusSchema>;

/** Есть запись: владелец входил на этом устройстве и не выходил. */
export type CampusStatus = Omit<StoredStatus, 'parts'> & { parts: Partial<Record<CampusPart, PartState>> };

export const newStatus: CampusStatus = { problem: null, checkedAt: null, loadedAt: null, parts: {} };

/** Отметки запросов живут отдельно от кеша: выход и перезапуск не обходят ограничение частоты. */
export const requestLog = defineSetting({
  key: 'campus.requests',
  schema: z.record(z.string(), z.number()),
  fallback: {},
  scope: 'device',
});

export async function readStatus(): Promise<CampusStatus | null> {
  const row = await campusCache.get(statusKey);
  if (!row) return null;
  const parsed = statusSchema.safeParse(row.data);
  // Непонятная запись всё равно значит, что вход был.
  return parsed.success ? parsed.data : newStatus;
}

export const writeStatus = (status: CampusStatus): Promise<void> => campusCache.put(statusKey, status);

export interface CampusFreshness {
  /** Сессия кончилась: данные не обновятся, пока владелец не войдёт. */
  isExpired: boolean;
  /** Когда пришли расписание и задания, миллисекунды. `null`: ещё не приходили. */
  lessonsAt: number | null;
  deadlinesAt: number | null;
}

/**
 * Для виджетов iPhone: по видимым событиям свежесть не узнать, впереди их может не быть совсем.
 * `null`: владелец не входил.
 */
export async function readFreshness(): Promise<CampusFreshness | null> {
  const status = await readStatus();
  if (!status) return null;
  /** `not-shared`: ответ есть в кеше, но в события, которые видит виджет, не попал. */
  const at = async (part: 'schedule' | 'assignments') =>
    status.parts[part]?.result === 'not-shared' ? null : ((await readPart(part))?.fetchedAt ?? null);
  const [lessonsAt, deadlinesAt] = await Promise.all([at('schedule'), at('assignments')]);
  return { isExpired: status.problem === 'expired' || status.sessionExpired === true, lessonsAt, deadlinesAt };
}

export interface Stored<P extends CampusPart> {
  data: CampusParts[P];
  fetchedAt: number;
}

export async function readPart<P extends CampusPart>(part: P): Promise<Stored<P> | null> {
  const row = await campusCache.get(partKey(part));
  return row ? { data: row.data as CampusParts[P], fetchedAt: row.fetchedAt } : null;
}

export const writePart = <P extends CampusPart>(part: P, data: CampusParts[P], at: number): Promise<void> =>
  campusCache.put(partKey(part), data, at);

/** `undefined`, пока читается, `null`: владелец не входил. */
export const useCampusStatus = (): CampusStatus | null | undefined => useLive(readStatus, []);

/** `undefined`, пока читается, `null`: этих данных ещё нет. */
export const usePart = <P extends CampusPart>(part: P): Stored<P> | null | undefined => useLive(() => readPart(part), [part]);
