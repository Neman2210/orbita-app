import { ChevronLeft, ChevronRight, Flag, Flame, Minus, Pencil, Plus, Repeat } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { byOrder, repos, useLive, type Goal, type Habit } from '@/data';
import { Button, Card, Checkbox, EmptyState, IconButton, PageHeader, ProgressBar } from '@/design';
import { cx } from '@/lib/cx';
import { useToday } from '@/lib/useNow';
import { attempt } from '../planner/actions';
import { dayTitle, plural } from '../planner/dates';
import { GoalDialog } from './GoalDialog';
import { goalProgress, goalText, markColor, overallProgress, streakOf, yearPassed } from './goals';
import styles from './GoalsPage.module.css';
import { HabitDialog } from './HabitDialog';
import { HabitWeek } from './HabitWeek';
import { useHabits } from './useHabits';

type Opened = { kind: 'goal'; goal: Goal | null } | { kind: 'habit'; habit: Habit | null };

const percent = (value: number) => `${Math.round(value * 100)}%`;

export default function GoalsPage() {
  const today = useToday();
  const [chosenYear, setYear] = useState<number | null>(null);
  const year = chosenYear ?? Number(today.slice(0, 4));
  const goals = useLive(() => repos.goals.list({ where: { field: 'year', equals: year }, sort: byOrder }), [year]);
  const data = useHabits(today);
  const [opened, setOpened] = useState<Opened | null>(null);
  const close = () => setOpened(null);

  return (
    <>
      <PageHeader
        title="Цели"
        text="Цели года и привычки, которые к ним ведут."
        actions={
          <>
            <Button icon={Plus} onClick={() => setOpened({ kind: 'habit', habit: null })}>
              Привычка
            </Button>
            <Button variant="primary" icon={Plus} onClick={() => setOpened({ kind: 'goal', goal: null })}>
              Цель
            </Button>
          </>
        }
      />
      <div className={styles.page}>
        <Card
          icon={Flag}
          caption={`Цели ${year}`}
          tone="tinted"
          action={
            <>
              <IconButton size="sm" icon={ChevronLeft} label={`Цели ${year - 1}`} onClick={() => setYear(year - 1)} />
              <IconButton size="sm" icon={ChevronRight} label={`Цели ${year + 1}`} onClick={() => setYear(year + 1)} />
            </>
          }
        >
          {goals?.length === 0 && <EmptyState icon={Flag} title="Целей пока нет" text="У каждой цели будет своя шкала прогресса." />}
          {goals && goals.length > 0 && (
            <>
              <p className={styles.summary}>
                <strong>{percent(overallProgress(goals))}</strong> в среднем, а год пройден на {percent(yearPassed(year, today))}
              </p>
              <ul className={styles.goals}>
                {goals.map((goal) => (
                  <GoalRow key={goal.id} goal={goal} today={today} onEdit={() => setOpened({ kind: 'goal', goal })} />
                ))}
              </ul>
            </>
          )}
        </Card>
        <Card icon={Repeat} caption="Привычки">
          {data?.habits.length === 0 && <EmptyState icon={Repeat} title="Привычек пока нет" text="Отмечай их каждый день и следи за серией." />}
          {data && data.habits.length > 0 && (
            <ul className={styles.habits}>
              {data.habits.map((habit) => {
                const streak = streakOf(data.counts, habit, today);
                return (
                  <li key={habit.id}>
                    <div className={styles.habitHead}>
                      <span className={styles.name}>
                        {habit.title}
                        {habit.targetPerDay > 1 && <small> {plural(habit.targetPerDay, 'раз', 'раза', 'раз')} в день</small>}
                      </span>
                      {streak > 0 && (
                        <span className={styles.streak}>
                          <Flame size={15} aria-hidden />
                          {plural(streak, 'день', 'дня', 'дней')} подряд
                        </span>
                      )}
                      <IconButton size="sm" icon={Pencil} label={`Изменить привычку: ${habit.title}`} onClick={() => setOpened({ kind: 'habit', habit })} />
                    </div>
                    <HabitWeek habit={habit} counts={data.counts} today={today} />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
      {opened?.kind === 'goal' && <GoalDialog goal={opened.goal} year={year} onClose={close} />}
      {opened?.kind === 'habit' && <HabitDialog habit={opened.habit} onClose={close} />}
    </>
  );
}

function GoalRow({ goal, today, onEdit }: { goal: Goal; today: string; onEdit: () => void }) {
  const progress = goalProgress(goal);
  const { id, title, description, target, milestones, doneAt, deadline } = goal;
  const isSimple = target === null && milestones.length === 0;
  const isLate = deadline !== null && deadline < today && progress < 1;

  const add = (by: number) => void attempt(() => repos.goals.update(id, ({ current }) => ({ current: Math.max(0, Math.round((current + by) * 100) / 100) })));

  return (
    <li className={cx(progress >= 1 && styles.reached)} style={{ '--tone': markColor(goal) } as CSSProperties}>
      <div className={styles.goalHead}>
        <h3 className={styles.name}>{title}</h3>
        <span className={styles.percent}>{percent(progress)}</span>
        <IconButton size="sm" icon={Pencil} label={`Изменить цель: ${title}`} onClick={onEdit} />
      </div>
      {description && <p className={styles.description}>{description}</p>}
      <ProgressBar value={progress} label={title} className={styles.bar} />
      <div className={styles.goalFoot}>
        {target !== null && (
          <span className={styles.stepper}>
            <IconButton size="sm" icon={Minus} label={`Убавить: ${title}`} onClick={() => add(-1)} />
            <span>{goalText(goal)}</span>
            <IconButton size="sm" icon={Plus} label={`Прибавить: ${title}`} onClick={() => add(1)} />
          </span>
        )}
        {milestones.length > 0 && <span>{goalText(goal)}</span>}
        {isSimple && (
          <Checkbox label="Сделано" checked={doneAt !== null} onChange={(done) => void attempt(() => repos.goals.update(id, { doneAt: done ? Date.now() : null }))} />
        )}
        {deadline && <span className={cx(styles.deadline, isLate && styles.late)}>{isLate ? `срок был ${dayTitle(deadline, today).toLowerCase()}` : `до: ${dayTitle(deadline, today).toLowerCase()}`}</span>}
      </div>
      {milestones.length > 0 && (
        <ul className={styles.milestones}>
          {milestones.map((step) => (
            <li key={step.id}>
              <Checkbox
                label={step.title}
                checked={step.done}
                onChange={(done) =>
                  void attempt(() =>
                    repos.goals.update(id, (current) => ({ milestones: current.milestones.map((other) => (other.id === step.id ? { ...other, done } : other)) })),
                  )
                }
              />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
