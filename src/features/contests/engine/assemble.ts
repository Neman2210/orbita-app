import { addDays, type IsoDate } from '@/lib/date';
import type { ContestConfig } from './config';
import type { ContestEvent, Geo } from './event';
import { escapePattern, pattern } from './pattern';
import { trimChars } from './text';

/** 1 онлайн, 2 Казахстан, 3 масштабное за рубежом, 4 условия не ясны, 5 остальное за рубежом. */
export type Priority = 1 | 2 | 3 | 4 | 5;

export interface MergedEvent extends ContestEvent {
  /** Ключ для отметок владельца и для «нового»: одинаковый на всех устройствах. */
  key: string;
  /** Другие источники того же события. По их ключам находится отметка, если главный источник сменился. */
  also: { source: string; url: string; key: string }[];
  /** Все склеенные записи, в том числе второй пост того же источника: по ним отметка переживает пропажу главного. */
  aliases: { key: string; url: string }[];
}

export interface FoundContest extends MergedEvent {
  priority: Priority;
  isNew: boolean;
}

/** Когда событие встретилось впервые. Хранится на устройстве. */
export interface SeenState {
  firstRun: IsoDate;
  seen: Record<string, IsoDate>;
}

type Dated = Pick<ContestEvent, 'start' | 'end' | 'deadline'>;

const isOnline = (place: string) => place.toLowerCase().includes('онлайн');

/** Можно ли ещё участвовать, судя по известным датам. */
export function isOpen(event: Dated & { geo: Geo; place: string; notes: string[] }, today: IsoDate): boolean {
  const { start, end, deadline, geo, place, notes } = event;
  if (deadline) return deadline >= today;
  const last = end ?? start;
  if (last && last < today) return false;
  // Очное событие уже идёт.
  const started = start !== null && start < today;
  return !(started && (geo === 'kz' || geo === 'abroad') && !isOnline(place) && !notes.length);
}

const notWord = /[^\p{L}\p{N}]+/gu;

/** Название без знаков и без хвоста «— онлайн»: одинаковые события совпадают по нему. */
export function dedupKey(title: string): string {
  const main = title.split(/\s[—–|·]\s/u, 1)[0] ?? title;
  const letters = main.replace(/[^\p{L}\p{N}_]/gu, '');
  return (Array.from(letters).length < 8 ? title : main).toLowerCase().replace(notWord, '');
}

const commonWords = /^(?:конкурс|междунар|всеросс|хакатон|hackathon|онлайн)/u;

/** Начала значимых слов: «конкурса» и «конкурсы» не различаются. */
const stems = (title: string): Set<string> =>
  new Set(
    (title.toLowerCase().match(/[\p{L}\p{N}_]{4,}/gu) ?? [])
      .filter((word) => !commonWords.test(word))
      .map((word) => Array.from(word).slice(0, 6).join('')),
  );

function similar(a: Set<string>, b: Set<string>): boolean {
  const least = Math.min(a.size, b.size);
  if (least < 3) return false;
  let common = 0;
  for (const word of a) if (b.has(word)) common++;
  return common >= 0.75 * least;
}

/** Склеивает одно событие из разных источников. Входные записи не меняются. */
export function merge(events: readonly ContestEvent[]): MergedEvent[] {
  const byKey = new Map<string, MergedEvent>();
  const byUrl = new Map<string, MergedEvent>();
  /** С общим сроком сравниваются слова названия. Порядок внутри срока: порядок появления. */
  const byDeadline = new Map<IsoDate, { order: number; event: MergedEvent; words: Set<string> }[]>();
  const order = new Map<MergedEvent, number>();
  const out: MergedEvent[] = [];

  const remember = (event: MergedEvent) => {
    if (!event.deadline) return;
    const group = byDeadline.get(event.deadline) ?? [];
    group.push({ order: order.get(event) ?? 0, event, words: stems(event.title) });
    group.sort((a, b) => a.order - b.order);
    byDeadline.set(event.deadline, group);
  };
  const sameWords = (event: ContestEvent) => {
    const group = event.deadline ? byDeadline.get(event.deadline) : undefined;
    if (!group) return undefined;
    const words = stems(event.title);
    return group.find((other) => similar(other.words, words))?.event;
  };

  for (const event of events) {
    const key = dedupKey(event.title);
    const url = trimChars(event.url.split('#', 1)[0] ?? '', '/').toLowerCase();
    // У всех раундов Codeforces один адрес.
    const known = byKey.get(key) ?? (url.includes('codeforces.com') ? undefined : byUrl.get(url)) ?? sameWords(event);
    if (!known) {
      const added: MergedEvent = { ...event, key, also: [], aliases: [] };
      byKey.set(key, added);
      byUrl.set(url, added);
      order.set(added, out.length);
      out.push(added);
      remember(added);
      continue;
    }
    const hadDeadline = known.deadline !== null;
    known.start ??= event.start;
    known.end ??= event.end;
    known.deadline ??= event.deadline;
    known.prize ||= event.prize;
    known.place ||= event.place;
    known.about ||= event.about;
    if (!hadDeadline) remember(known);
    if (![known, ...known.aliases].some((other) => other.key === key && other.url === event.url)) {
      known.aliases.push({ key, url: event.url });
    }
    if (event.source !== known.source && known.also.every(({ source }) => source !== event.source)) {
      known.also.push({ source: event.source, url: event.url, key });
    }
  }
  return out;
}

const rates: readonly (readonly [unit: string, usd: number])[] = [
  ['cad', 0.7], ['$', 1], ['usd', 1], ['€', 1.1], ['eur', 1.1], ['£', 1.25], ['gbp', 1.25], ['₹', 0.011], ['₸', 0.002],
  ['kzt', 0.002], ['₽', 0.011], ['руб', 0.011],
];

/** Грубая оценка приза в долларах, нужна только для признака «масштабное». */
export function prizeUsd(text: string): number {
  const lower = text.toLowerCase();
  const rate = rates.find(([unit]) => lower.includes(unit))?.[1];
  const number = /\d[\d\s.,]*/.exec(text)?.[0];
  if (!rate || !number) return 0;
  const whole = trimChars(number, ' .,').replace(/[.,]\d{1,2}$/, '');
  return Number(whole.replace(/\D/g, '')) * rate;
}

/** Проверка на «масштабное» по настройкам. Возвращает функцию, чтобы шаблон собирался один раз. */
export function majorTest({ majorEvents, majorPrizeUsd }: Pick<ContestConfig, 'majorEvents' | 'majorPrizeUsd'>) {
  const names = majorEvents.map((name) => name.trim()).filter(Boolean);
  const known = names.length ? pattern(`(?<!\\w)(?:${names.map(escapePattern).join('|')})(?!\\w)`) : null;
  return (event: Pick<ContestEvent, 'major' | 'title' | 'prize'>): boolean =>
    event.major || (known?.test(event.title) ?? false) || prizeUsd(event.prize) >= majorPrizeUsd;
}

export function priorityOf(event: ContestEvent, isMajor: (event: ContestEvent) => boolean): Priority {
  const { geo, place, notes } = event;
  const unsure = notes.some((note) => note.includes('проверь, берут'));
  if (!unsure && (geo === 'online' || (geo === 'kz' && isOnline(place)))) return 1;
  if (geo === 'kz') return 2;
  if (!unsure && geo !== 'online' && isMajor(event)) return 3;
  return geo === 'abroad' ? 5 : 4;
}

const newDays = 3;

/** «Новое» это найденное за последние 3 дня. При самом первом поиске новинок нет. */
export function markSeen(keys: readonly string[], state: SeenState | null, today: IsoDate) {
  const firstRun = state?.firstRun ?? today;
  // Map, а не объект: ключ из чужого названия может совпасть с «constructor».
  const seen = new Map(Object.entries(state?.seen ?? {}));
  const recent = addDays(today, -newDays);
  const fresh = new Set<string>();
  for (const key of keys) {
    const since = seen.get(key) ?? today;
    seen.set(key, since);
    if (since > firstRun && since >= recent) fresh.add(key);
  }
  return { fresh, state: { firstRun, seen: Object.fromEntries(seen) } satisfies SeenState };
}

/** Дата, к которой надо успеть: срок подачи, иначе будущий старт, а для уже идущих событий их конец. */
export const dueDate = ({ deadline, start, end }: Dated, today: IsoDate): IsoDate | null =>
  deadline ?? (start && start >= today ? start : end);

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Готовый список из находок всех источников в порядке `sourceNames`. Работает и на сохранённых
 * находках без сети: например, чтобы на следующий день убрать закрывшееся.
 */
export function assemble(
  found: readonly ContestEvent[],
  { config, today, seen }: { config: ContestConfig; today: IsoDate; seen: SeenState | null },
): { events: FoundContest[]; seen: SeenState } {
  const merged = merge(found.filter((event) => isOpen(event, today)));
  const { fresh, state } = markSeen(merged.map(({ key }) => key), seen, today);
  const isMajor = majorTest(config);
  const events = merged
    .map((event) => ({ ...event, priority: priorityOf(event, isMajor), isNew: fresh.has(event.key) }))
    .map((event) => ({ event, due: dueDate(event, today) ?? '9999-12-31' }))
    .sort((a, b) => a.event.priority - b.event.priority || compare(a.due, b.due) || compare(a.event.title, b.event.title))
    .map(({ event }) => event);
  return { events, seen: state };
}
