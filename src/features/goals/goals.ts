import { atomically, habitLogId, repos, type Goal, type Habit, type HabitLog } from '@/data';
import { addDays, weekdayOf, type IsoDate } from '@/lib/date';

/** От 0 до 1: число, шаги или просто «сделано». */
export function goalProgress({ target, current, milestones, doneAt }: Pick<Goal, 'target' | 'current' | 'milestones' | 'doneAt'>): number {
  if (target !== null) return Math.min(1, Math.max(0, current / target));
  if (milestones.length > 0) return milestones.filter(({ done }) => done).length / milestones.length;
  // Отметка «сделано» есть только у простой цели.
  return doneAt === null ? 0 : 1;
}

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

/** «12 из 24 книг», «2 из 5 шагов», «Готово». */
export function goalText({ target, current, unit, milestones, doneAt }: Goal): string {
  if (target !== null) return [number.format(current), 'из', number.format(target), unit].filter(Boolean).join(' ');
  if (milestones.length > 0) return `${milestones.filter(({ done }) => done).length} из ${milestones.length} шагов`;
  return doneAt === null ? 'В работе' : 'Готово';
}

/** Цвет цели или привычки: пометка или цвет темы. */
export const markColor = ({ color }: Pick<Goal, 'color'>): string => (color ? `var(--swatch-${color})` : 'var(--accent)');

/** Среднее по целям. */
export const overallProgress = (goals: readonly Goal[]): number =>
  goals.length === 0 ? 0 : goals.reduce((sum, goal) => sum + goalProgress(goal), 0) / goals.length;

/** Какая часть года прошла к концу дня `today`. Будущий год 0, прошлый 1. */
export function yearPassed(year: number, today: IsoDate): number {
  const current = Number(today.slice(0, 4));
  if (current !== year) return current > year ? 1 : 0;
  const start = Date.UTC(year, 0, 1);
  const [, month = 1, day = 1] = today.split('-').map(Number);
  return (Date.UTC(year, month - 1, day + 1) - start) / (Date.UTC(year + 1, 0, 1) - start);
}

export type HabitCounts = ReadonlyMap<string, number>;

export const countsOf = (logs: readonly HabitLog[]): HabitCounts => new Map(logs.map(({ habitId, date, count }) => [`${habitId}:${date}`, count]));

export const countOn = (counts: HabitCounts, { id }: Pick<Habit, 'id'>, date: IsoDate): number => counts.get(`${id}:${date}`) ?? 0;

export const isScheduled = ({ weekdays }: Pick<Habit, 'weekdays'>, date: IsoDate): boolean => weekdays.includes(weekdayOf(date));

export const isHabitDone = (counts: HabitCounts, habit: Pick<Habit, 'id' | 'targetPerDay'>, date: IsoDate): boolean =>
  countOn(counts, habit, date) >= habit.targetPerDay;

/** Глубже отметки не читаются. */
export const streakDays = 400;

/** Сколько назначенных дней подряд выполнено. Сегодня ещё не отмечено: серия не прервана. */
export function streakOf(counts: HabitCounts, habit: Pick<Habit, 'id' | 'targetPerDay' | 'weekdays'>, today: IsoDate): number {
  let streak = 0;
  for (let back = 0; back < streakDays; back++) {
    const date = addDays(today, -back);
    if (!isScheduled(habit, date)) continue;
    if (isHabitDone(counts, habit, date)) streak += 1;
    else if (back > 0) break;
  }
  return streak;
}

/** Плюс один. После последнего нужного раза отметка снимается. */
export function tapHabit(habit: Habit, date: IsoDate): Promise<number> {
  return atomically(async () => {
    const id = habitLogId(habit.id, date);
    const log = await repos.habitLogs.get(id);
    const before = log?.deletedAt === null ? log.count : 0;
    const count = before >= habit.targetPerDay ? 0 : before + 1;
    await repos.habitLogs.upsert(id, { habitId: habit.id, date, count });
    return count;
  });
}
