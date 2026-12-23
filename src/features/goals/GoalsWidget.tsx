import { Flag } from 'lucide-react';
import { Link } from 'react-router';
import type { WidgetProps } from '@/app/feature';
import { byOrder, repos, useLive } from '@/data';
import { Card, EmptyState, FitList, ProgressBar, ProgressRing } from '@/design';
import { useNow } from '@/lib/useNow';
import { plural } from '../planner/dates';
import { goalProgress, goalText, overallProgress } from './goals';
import styles from './GoalsWidgets.module.css';

/** Прогресс по целям этого года. */
export default function GoalsWidget({ size }: WidgetProps) {
  const year = useNow().getFullYear();
  const goals = useLive(() => repos.goals.list({ where: { field: 'year', equals: year }, sort: byOrder }), [year]);
  const progress = overallProgress(goals ?? []);

  return (
    <Card icon={Flag} caption="Цели года" tone="tinted">
      {goals?.length === 0 && (
        <EmptyState
          compact
          title="Целей пока нет"
          text={size !== 'S' && 'Прогресс по каждой цели появится здесь.'}
          action={
            <Link to="/goals" className={styles.link}>
              Добавить
            </Link>
          }
        />
      )}
      {goals && goals.length > 0 && size === 'S' && (
        <Link to="/goals" className={styles.overall}>
          <ProgressRing value={progress} label="Цели года" size="var(--ring)" thickness={9}>
            <strong>{Math.round(progress * 100)}%</strong>
          </ProgressRing>
          <span>{plural(goals.length, 'цель', 'цели', 'целей')}</span>
        </Link>
      )}
      {goals && goals.length > 0 && size !== 'S' && (
        <FitList className={styles.goals}>
          {goals.map((goal) => (
            <li key={goal.id}>
              <span className={styles.goalTitle}>{goal.title}</span>
              <span className={styles.goalText}>{goalText(goal)}</span>
              <ProgressBar value={goalProgress(goal)} label={goal.title} className={styles.bar} />
            </li>
          ))}
        </FitList>
      )}
    </Card>
  );
}
