import { useState } from 'react';
import { Button, Card } from '@/design';
import type { IsoDate } from '@/lib/date';
import { groupAnchor, type Contest, type Group } from '../view';
import styles from './ContestList.module.css';
import { ContestRow } from './ContestRow';

const first = 20;
const step = 40;

/** Длинный список отрисовывается частями. `filterKey` сменился, значит части снова короткие. */
export function ContestList({
  groups,
  filterKey,
  today,
  onNote,
}: {
  groups: readonly Group[];
  filterKey: string;
  today: IsoDate;
  onNote: (contest: Contest) => void;
}) {
  const [opened, setOpened] = useState<{ key: string; limits: Record<string, number> }>({ key: filterKey, limits: {} });
  const limits = opened.key === filterKey ? opened.limits : {};

  return groups.map(({ id, title, hint, contests }) => {
    const limit = limits[id] ?? first;
    const rest = contests.length - limit;
    return (
      <div key={id} id={groupAnchor(id)} tabIndex={-1} className={styles.group}>
        <Card caption={title} action={<span className={styles.count}>{contests.length}</span>}>
          {hint && <p className={styles.hint}>{hint}</p>}
          <ul>
            {contests.slice(0, limit).map((contest) => (
              <ContestRow key={contest.id} contest={contest} today={today} onNote={onNote} />
            ))}
          </ul>
          {rest > 0 && (
            <Button
              className={styles.more}
              onClick={() => setOpened({ key: filterKey, limits: { ...limits, [id]: limit + step } })}
            >
              Показать ещё {Math.min(step, rest)}
            </Button>
          )}
        </Card>
      </div>
    );
  });
}
