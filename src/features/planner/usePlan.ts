import { useMemo } from 'react';
import { repos, useExternalEvents, useLive } from '@/data';
import { campusNow, toIsoDate, type IsoDate } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import { eventItem, taskItems, type PlanItem } from './items';

export interface Clock {
  /** Дела владельца живут по часам устройства. */
  today: IsoDate;
  minutes: number;
  /** Пары и сроки по времени Алматы. */
  campus: { date: IsoDate; minutes: number };
  /** Часы устройства идут не по Алматы. */
  isAway: boolean;
}

export function useClock(): Clock {
  const now = useNow();
  const today = toIsoDate(now);
  const minutes = now.getHours() * 60 + now.getMinutes();
  const campus = campusNow(now);
  return { today, minutes, campus, isAway: campus.date !== today || campus.minutes !== minutes };
}

/** Закончилось ли. У каждого вида свои часы. */
export function isPast(item: PlanItem, { today, minutes, campus }: Clock): boolean {
  const now = item.kind === 'event' ? campus : { date: today, minutes };
  if (item.date !== now.date) return item.date < now.date;
  const end = item.kind === 'event' && item.event.endTime === '24:00' ? null : (item.end ?? item.start);
  return end !== null && end <= now.minutes;
}

/** Дела на дни `days` вместе с парами и сроками на `eventDays`. `undefined`, пока читается. */
export function usePlan(days: readonly IsoDate[], eventDays: readonly IsoDate[] = days): PlanItem[] | undefined {
  const key = days.join();
  // Дела и отметки читаются вместе: иначе вынесенный повтор на миг был бы виден дважды.
  const tasks = useLive(async () => {
    const wanted = key.split(',');
    const [from = '', to = ''] = [wanted[0], wanted.at(-1)];
    const [records, marks] = await Promise.all([
      repos.tasks.list({ range: { field: 'date', from: '', to }, filter: ({ date, recurrence }) => recurrence !== null || (date ?? '') >= from }),
      repos.taskOccurrences.list({ range: { field: 'date', from, to } }),
    ]);
    return taskItems(records, marks, wanted);
  }, [key]);
  const events = useExternalEvents({ from: eventDays[0] ?? '', to: eventDays.at(-1) ?? '' });
  return useMemo(
    // Скрытый владельцем конкурс в плане не нужен.
    () => tasks && events && [...tasks, ...events.filter(({ status }) => status !== 'hidden').map(eventItem)],
    [tasks, events],
  );
}
