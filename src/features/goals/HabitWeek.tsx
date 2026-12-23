import type { CSSProperties } from 'react';
import type { Habit } from '@/data';
import { cx } from '@/lib/cx';
import { formatDayMonth, formatWeekday, formatWeekdayShort, parseIsoDate, weekDates, type IsoDate } from '@/lib/date';
import { attempt } from '../planner/actions';
import { countOn, isHabitDone, markColor, isScheduled, tapHabit, type HabitCounts } from './goals';
import styles from './HabitWeek.module.css';

/** Неделя привычки: семь кружков, нажатие отмечает день. */
export function HabitWeek({ habit, counts, today }: { habit: Habit; counts: HabitCounts; today: IsoDate }) {
  return (
    <div role="group" aria-label={`${habit.title}: неделя`} className={styles.week}>
      {weekDates(today).map((date) => {
        const day = parseIsoDate(date);
        const count = countOn(counts, habit, date);
        const isDone = isHabitDone(counts, habit, date);
        const isOff = !isScheduled(habit, date);
        return (
          <button
            key={date}
            type="button"
            disabled={date > today || (isOff && count === 0)}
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
