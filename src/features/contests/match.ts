import type { ContestMark } from '@/data';
import type { FoundContest } from './engine';

export type Marked = Pick<FoundContest, 'key' | 'title' | 'url' | 'also' | 'deadline' | 'source'>;

/** У названия из одних значков ключа нет, тогда отметка держится за адрес. */
export const markKeyOf = ({ key, url }: Pick<FoundContest, 'key' | 'url'>): string => key || url;

/** Адрес без якоря и косой черты, как при склейке. У всех раундов Codeforces он один, по нему не ищем. */
function urlKey(url: string): string | null {
  const key = (url.split('#', 1)[0] ?? '').toLowerCase().replace(/\/{1,8}$/, '');
  return key.includes('codeforces.com') ? null : key;
}

export const newestFirst = (a: ContestMark, b: ContestMark) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);

/**
 * Находит событие для каждой отметки: по ключу, по ключам других источников (`also`), затем по адресу.
 * Ключ меняется, когда главный источник пропал или название поправили.
 */
export function matchMarks<E extends Marked>(events: readonly E[], marks: readonly ContestMark[]) {
  const byKey = new Map<string, E>();
  const byUrl = new Map<string, E>();
  const remember = (map: Map<string, E>, key: string | null, event: E) => {
    if (key && !map.has(key)) map.set(key, event);
  };
  // Собственные ключи важнее чужих: сначала все главные, потом `also`.
  for (const event of events) {
    remember(byKey, markKeyOf(event), event);
    remember(byUrl, urlKey(event.url), event);
  }
  for (const event of events) {
    for (const { key, url } of event.also) {
      remember(byKey, key, event);
      remember(byUrl, urlKey(url), event);
    }
  }

  const byEvent = new Map<E, ContestMark[]>();
  /** Отметки, чьего события в списке нет. По одной на адрес: на двух устройствах ключ мог отличаться. */
  const lost: ContestMark[][] = [];
  const lostByUrl = new Map<string, ContestMark[]>();
  for (const mark of [...marks].sort(newestFirst)) {
    const url = urlKey(mark.url);
    const event = byKey.get(mark.eventKey) ?? (url ? byUrl.get(url) : undefined);
    if (event) {
      byEvent.set(event, [...(byEvent.get(event) ?? []), mark]);
      continue;
    }
    const same = url ? lostByUrl.get(url) : undefined;
    if (same) same.push(mark);
    else {
      const group = [mark];
      lost.push(group);
      if (url) lostByUrl.set(url, group);
    }
  }
  return { byEvent, lost };
}
