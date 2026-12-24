import { Brain, Plus } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { repos, useLive } from '@/data';
import { Card, Checkbox, EmptyState, IconButton, showToast } from '@/design';
import { cx } from '@/lib/cx';
import { attempt, setDone } from '../planner/actions';
import { taskItem, type TaskItem } from '../planner/items';
import { QuickAdd } from '../planner/QuickAdd';
import { usePlanner } from '../planner/usePlanner';
import styles from './InboxWidget.module.css';

/** Мысли без даты. Строка с датой сразу уходит в план. */
export default function InboxWidget({ size }: WidgetProps) {
  const planner = usePlanner();
  const thoughts = useLive(
    () => repos.tasks.list({ filter: ({ date, done }) => date === null && !done, sort: (a, b) => b.createdAt - a.createdAt }),
    [],
  );
  const isSmall = size === 'S';

  const complete = async (item: TaskItem) => {
    const saved = await attempt(async () => {
      await setDone(item, true);
      return true;
    });
    if (saved) showToast({ text: `Сделано: ${item.title}`, action: { label: 'Вернуть', onSelect: () => void attempt(() => setDone(item, false)) } });
  };

  return (
    <Card
      icon={Brain}
      caption={isSmall ? 'Мысли' : 'Разгрузи голову'}
      action={
        isSmall ? (
          <IconButton size="sm" icon={Plus} label="Записать мысль" onClick={() => planner.quickAdd(null)} />
        ) : (
          thoughts && thoughts.length > 0 && <span className={styles.count}>{thoughts.length}</span>
        )
      }
    >
      {!isSmall && <QuickAdd onDetails={planner.create} />}
      {thoughts?.length === 0 && (
        <EmptyState compact title="Голова свободна" text={!isSmall && 'Пиши как думаешь: «стоматолог вт 16:00», «купить цветы».'} />
      )}
      {thoughts && thoughts.length > 0 && (
        <ul className={cx(styles.list, isSmall && styles.small)}>
          {thoughts.map((task) => {
            const item = taskItem(task, '');
            return (
              <li key={task.id}>
                <Checkbox hideLabel label={`Сделано: ${task.title}`} color={task.color ?? undefined} checked={false} onChange={() => void complete(item)} />
                <button type="button" onClick={() => planner.open(item)}>
                  <span>{task.title}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {planner.dialog}
    </Card>
  );
}
