import { byOrder, repos, useLive, type Habit } from '@/data';
import { addDays, type IsoDate } from '@/lib/date';
import { countsOf, streakDays, type HabitCounts } from './goals';

export interface Habits {
  habits: Habit[];
  counts: HabitCounts;
}

/** Действующие привычки и отметки. `undefined`, пока читается. */
export const useHabits = (today: IsoDate): Habits | undefined =>
  useLive(async () => {
    const [habits, logs] = await Promise.all([
      repos.habits.list({ filter: ({ archivedAt }) => archivedAt === null, sort: byOrder }),
      // До конца недели вперёд: страница показывает всю неделю.
      repos.habitLogs.list({ range: { field: 'date', from: addDays(today, -streakDays), to: addDays(today, 7) } }),
    ]);
    return { habits, counts: countsOf(logs) };
  }, [today]);
