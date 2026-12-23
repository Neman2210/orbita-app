import type { ContestMark } from '@/data';
import { parseIsoDate, type IsoDate } from '@/lib/date';
import type { Aliases } from './cache';
import type { FoundContest } from './engine';

export type Marked = Pick<FoundContest, 'key' | 'title' | 'url' | 'also' | 'aliases' | 'start' | 'end' | 'deadline' | 'source'>;

/** У названия из одних значков ключа нет, тогда отметка держится за адрес. */
export const markKeyOf = ({ key, url }: Pick<FoundContest, 'key' | 'url'>): string => key || url;

/** Адрес без якоря и косой черты, как при склейке. У всех раундов Codeforces он один, по нему не ищем. */
function urlKey(url: string): string | null {
  const key = (url.split('#', 1)[0] ?? '').toLowerCase().replace(/\/{1,8}$/, '');
  return key.includes('codeforces.com') ? null : key;
}

export const newestFirst = (a: ContestMark, b: ContestMark) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);

/** Приметы записи: ключ и адрес. Приставка не даёт им совпасть друг с другом. */
const signs = ({ key, url }: { key: string; url: string }): string[] => {
  const address = urlKey(url);
  return [...(key ? [`key:${key}`] : []), ...(address ? [`url:${address}`] : [])];
};

const ownSigns = ({ eventKey, url }: ContestMark) => signs({ key: eventKey, url });

/** Ключи и адреса события во всех источниках, без повторов. */
export const aliasesOf = (event: Marked): Aliases => [
  { key: markKeyOf(event), url: event.url },
  ...event.also.map(({ key, url }) => ({ key, url })),
  ...event.aliases,
];

const maxAliases = 40;

/** Прежние остаются, новые добавляются. Записи, которые ничего не дают поиску, не хранятся. */
export function uniteAliases(...lists: readonly Aliases[]): Aliases {
  const known = new Set<string>();
  const united: Aliases = [];
  for (const { key, url } of lists.flat()) {
    const own = signs({ key, url });
    if (own.every((sign) => known.has(sign))) continue;
    own.forEach((sign) => known.add(sign));
    united.push({ key, url });
  }
  return united.slice(0, maxAliases);
}

/** Добавляет к отметкам то, что это устройство узнало при поиске. В базу эти копии не пишутся. */
export const withLearned = (marks: readonly ContestMark[], learned: Record<string, Aliases> | null): ContestMark[] =>
  marks.map((mark) => {
    const extra = learned?.[mark.id];
    return extra ? { ...mark, aliases: uniteAliases(mark.aliases, extra) } : mark;
  });

/** Событие и отметка называют себя одинаково сами, а не через другие источники. */
export function isDirect(event: Marked, mark: ContestMark): boolean {
  const known = new Set(aliasesOf(event).flatMap(signs));
  return ownSigns(mark).some((sign) => known.has(sign));
}

/** Срок сравнивается со сроком, начало с началом: от срока подачи до начала бывает больше полугода. */
function sameDates(event: Marked, mark: ContestMark): [IsoDate | null, IsoDate | null] {
  if (event.deadline && mark.deadline) return [event.deadline, mark.deadline];
  if (event.start && mark.start) return [event.start, mark.start];
  return [event.deadline ?? event.start, mark.deadline ?? mark.start];
}
const nextEdition = 180 * 86_400_000;

/** Ежегодное событие вернулось с тем же названием: прошлогодняя отметка к нему не относится. */
export function isNextEdition(event: Marked, mark: ContestMark): boolean {
  const [now, then] = sameDates(event, mark);
  return now !== null && then !== null && parseIsoDate(now).getTime() - parseIsoDate(then).getTime() > nextEdition;
}

/**
 * Находит событие для каждой отметки: сначала по её собственным ключу и адресу, затем по `aliases`.
 * Ключ меняется, когда главный источник пропал или название поправили.
 */
export function matchMarks<E extends Marked>(events: readonly E[], marks: readonly ContestMark[]) {
  const bySign = new Map<string, E>();
  const remember = (sign: string, event: E) => {
    if (!bySign.has(sign)) bySign.set(sign, event);
  };
  // Собственные приметы важнее чужих: сначала все главные, потом остальные источники.
  for (const event of events) signs({ key: markKeyOf(event), url: event.url }).forEach((sign) => remember(sign, event));
  for (const event of events) aliasesOf(event).flatMap(signs).forEach((sign) => remember(sign, event));
  const find = (mark: ContestMark, list: readonly string[]) =>
    list.map((sign) => bySign.get(sign)).filter((event) => event !== undefined && !isNextEdition(event, mark)) as E[];

  const byEvent = new Map<E, ContestMark[]>();
  const add = (event: E, mark: ContestMark) => byEvent.set(event, [...(byEvent.get(event) ?? []), mark]);
  /** Отметки, чьего события в списке нет. Отметки одного события вместе: на двух устройствах ключ мог отличаться. */
  const lost: ContestMark[][] = [];
  const lostBySign = new Map<string, ContestMark[]>();
  const sorted = [...marks].sort(newestFirst);
  for (const mark of sorted) {
    const all = [...ownSigns(mark), ...mark.aliases.flatMap(signs)];
    const event = find(mark, all)[0];
    if (event) {
      add(event, mark);
      continue;
    }
    let group = all.map((sign) => lostBySign.get(sign)).find((known) => known !== undefined);
    if (group) group.push(mark);
    else {
      group = [mark];
      lost.push(group);
    }
    for (const sign of all) if (!lostBySign.has(sign)) lostBySign.set(sign, group);
  }
  // Источники одного события разошлись в сроках и перестали склеиваться: скрытое скрыто целиком.
  for (const mark of sorted) {
    if (mark.status !== 'hidden') continue;
    for (const event of find(mark, mark.aliases.flatMap(signs))) if (!byEvent.has(event)) add(event, mark);
  }
  return { byEvent, lost };
}

/** Срок пропал из источника, но есть в отметке: берём его оттуда. Прошедший не заслоняет другие даты события. */
export function withMarkDates<E extends Marked>(event: E, marks: readonly ContestMark[], today: IsoDate): E {
  if (event.deadline) return event;
  const deadline = marks.map((mark) => mark.deadline).find(Boolean) ?? null;
  const start = event.start ?? marks.map((mark) => mark.start).find(Boolean) ?? null;
  const useful = deadline !== null && (deadline >= today || (!start && !event.end));
  return { ...event, start, deadline: useful ? deadline : null };
}

/** Заметки всех отметок события, новые первыми. */
export const notesOf = (marks: readonly ContestMark[]): string =>
  [...new Set(marks.map(({ note }) => note.trim()).filter(Boolean))].join('\n');
