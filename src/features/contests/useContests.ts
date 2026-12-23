import { useEffect, useMemo } from 'react';
import { contestCache, repos, useLive } from '@/data';
import { campusNow, type IsoDate } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import { listCache, type ListRow } from './cache';
import { publishDates } from './publish';
import { toContests, type Contest } from './view';

/** Сегодня в Алматы: все сроки в ней. */
export const useAlmatyDay = (): IsoDate => campusNow(useNow()).date;

/** Список из кеша с отметками. `undefined`, пока идёт первое чтение, `list: null`, если поиска не было. */
export function useContests(): { contests: Contest[]; list: ListRow | null } | undefined {
  const today = useAlmatyDay();
  const row = contestCache.useEntry(listCache.key);
  const marks = useLive(() => repos.contestMarks.list(), []);
  const list = useMemo(() => (row === undefined ? undefined : listCache.parse(row)), [row]);

  // Отметку могли поставить на другом устройстве.
  useEffect(() => {
    if (marks) void publishDates();
  }, [marks]);

  return useMemo(
    () => (list === undefined || !marks ? undefined : { list, contests: toContests(list?.events ?? [], marks, today) }),
    [list, marks, today],
  );
}
