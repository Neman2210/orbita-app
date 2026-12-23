import { Flame, Repeat } from 'lucide-react';
import { Link } from 'react-router';
import type { WidgetProps } from '@/app/feature';
import { Card, Checkbox, EmptyState } from '@/design';
import { cx } from '@/lib/cx';
import { useToday } from '@/lib/useNow';
import { attempt } from '../planner/actions';
import { plural } from '../planner/dates';
import { countOn, isHabitDone, isScheduled, streakOf, tapHabit } from './goals';
import styles from './GoalsWidgets.module.css';
import { HabitWeek } from './HabitWeek';
import { useHabits } from './useHabits';

/** Отметки за сегодня. В большом размере видна вся неделя. */
export default function HabitsWidget({ size }: WidgetProps) {
  const today = useToday();
  const data = useHabits(today);
  const counts = data?.counts ?? new Map<string, number>();
  const todays = data?.habits.filter((habit) => isScheduled(habit, today)) ?? [];
  const done = todays.filter((habit) => isHabitDone(counts, habit, today)).length;
  const shown = size === 'L' ? (data?.habits ?? []) : todays;

  return (
    <Card
      icon={Repeat}
      caption="Привычки"
      action={
        todays.length > 0 && (
          <span className={styles.count}>
            {done} из {todays.length}
          </span>
        )
      }
    >
      {data?.habits.length === 0 && (
        <EmptyState
          compact
          title="Привычек пока нет"
          text={size !== 'S' && 'Отмечай их каждый день и следи за серией.'}
          action={
            <Link to="/goals" className={styles.link}>
              Добавить
            </Link>
          }
        />
      )}
      {data && data.habits.length > 0 && shown.length === 0 && <EmptyState compact title="Сегодня отдых" />}
      {shown.length > 0 && (
        <ul className={cx(styles.habits, size === 'S' && styles.small)}>
          {shown.map((habit) => {
            const streak = streakOf(counts, habit, today);
            return (
              <li key={habit.id}>
                {isScheduled(habit, today) ? (
                  <Checkbox
                    className={styles.habit}
                    label={
                      <>
                        {habit.title}
                        {habit.targetPerDay > 1 && ` ${countOn(counts, habit, today)}/${habit.targetPerDay}`}
                      </>
                    }
                    color={habit.color ?? undefined}
                    checked={isHabitDone(counts, habit, today)}
                    onChange={() => void attempt(() => tapHabit(habit, today))}
                  />
                ) : (
                  <span className={styles.rest}>{habit.title}</span>
                )}
                {size !== 'S' && streak > 0 && (
                  <span className={styles.streak}>
                    <Flame size={14} aria-hidden />
                    {plural(streak, 'день', 'дня', 'дней')}
                  </span>
                )}
                {size === 'L' && <HabitWeek habit={habit} counts={counts} today={today} />}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
