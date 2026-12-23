import { Plus, Target, X } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { repos } from '@/data';
import { Card, Checkbox, IconButton } from '@/design';
import { cx } from '@/lib/cx';
import { attempt, setDone, top3Of, top3Slots } from '../planner/actions';
import { timeText, type TaskItem } from '../planner/items';
import tap from '../planner/tap.module.css';
import { useClock, usePlan } from '../planner/usePlan';
import { usePlanner } from '../planner/usePlanner';
import styles from './Top3Widget.module.css';

/** Три главных дела дня. */
export default function Top3Widget({ size }: WidgetProps) {
  const { today } = useClock();
  const plan = usePlan([today]);
  const planner = usePlanner(plan);
  const slots = top3Of((plan ?? []).filter((item): item is TaskItem => item.kind === 'task'));
  const done = top3Slots.filter((slot) => slots[slot]?.done).length;

  return (
    <Card icon={Target} caption="Топ-3" tone="tinted" action={done > 0 && <span className={styles.count}>{done} из 3</span>}>
      <ol className={cx(styles.slots, size === 'S' && styles.small)}>
        {plan &&
          top3Slots.map((slot) => {
            const item = slots[slot];
            return (
              <li key={slot} className={cx(item && styles.filled, item?.done && styles.done)}>
                {item ? (
                  <>
                    <Checkbox
                      hideLabel
                      label={`Сделано: ${item.title}`}
                      color={item.task.color ?? undefined}
                      checked={item.done}
                      onChange={(next) => void attempt(() => setDone(item, next))}
                    />
                    <button type="button" className={cx(styles.open, tap.tap)} onClick={() => planner.open(item)}>
                      <span className={styles.title}>{item.title}</span>
                      {size !== 'S' && item.start !== null && <span className={styles.time}>{timeText(item)}</span>}
                    </button>
                    {size !== 'S' && (
                      <IconButton
                        size="sm"
                        icon={X}
                        label={`Убрать из топ-3: ${item.title}`}
                        onClick={() => void attempt(() => repos.tasks.update(item.task.id, { top3Slot: null }))}
                      />
                    )}
                  </>
                ) : (
                  <button type="button" className={cx(styles.choose, tap.tap)} onClick={() => planner.pickTop3(slot)}>
                    <span className={styles.number} aria-hidden>
                      {slot}
                    </span>
                    <span className="visually-hidden">{`Место ${slot}: выбрать главное дело`}</span>
                    <span className={styles.title} aria-hidden>{size === 'S' ? 'Свободно' : 'Выбрать главное дело'}</span>
                    {size !== 'S' && <Plus size={16} aria-hidden />}
                  </button>
                )}
              </li>
            );
          })}
      </ol>
      {planner.dialog}
    </Card>
  );
}
