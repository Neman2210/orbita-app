import type { CSSProperties } from 'react';
import type { Habit } from '@/data';
import { cx } from '@/lib/cx';
import { addDays, formatDayMonth, formatWeekday, formatWeekdayShort, parseIsoDate, type IsoDate } from '@/lib/date';
import { attempt } from '../planner/actions';
import { countOn, isHabitDone, markColor, isScheduled, tapHabit, type HabitCounts } from './goals';
import styles from './HabitWeek.module.css';

/** Последние семь дней, справа сегодня: вчерашнее можно отметить и в понедельник. */
export function HabitWeek({ habit, counts, today }: { habit: Habit; counts: HabitCounts; today: IsoDate }) {
  return (
    <div role="group" aria-label={`${habit.title}: последние 7 дней`} className={styles.week}>
      {Array.from({ length: 7 }, (_, index) => addDays(today, index - 6)).map((date) => {
        const day = parseIsoDate(date);
        const count = countOn(counts, habit, date);
        const isDone = isHabitDone(counts, habit, date);
        const isOff = !isScheduled(habit, date);
        return (
          <button
            key={date}
            type="button"
            disabled={isOff && count === 0}
            aria-pressed={isDone}
            className={cx(styles.day, date === today && styles.today, isDone && styles.done, isOff && styles.off)}
            style={{ '--tone': markColor(habit), '--share': isDone ? 0 : count / habit.targetPerDay } as CSSProperties}
            onClick={() => void attempt(() => tapHabit(habit, date))}
          >
            <span aria-hidden>{formatWeekdayShort(day)}</span>
            <span className="visually-hidden">
              {`${habit.title}, ${formatWeekday(day)}, ${formatDayMonth(day)}: ${isOff ? 'не по расписанию' : `${count} из ${habit.targetPerDay}`}`}
            </span>
          </button>
        );
      })}
    </div>
  );
}
