import type { CSSProperties } from 'react';
import { Checkbox } from '@/design';
import { cx } from '@/lib/cx';
import { attempt, setDone } from './actions';
import { byStart, detailText, findOverlaps, itemColor, itemName, timeText, type PlanItem } from './items';
import { kindIcons } from './kindIcons';
import styles from './PlanList.module.css';
import { isPast, type Clock } from './usePlan';

/** Дела, пары и сроки одним списком. */
export function PlanList({
  items,
  isOver,
  clock,
  onOpen,
}: {
  items: readonly PlanItem[];
  /** Законченное уходит вниз: в маленьком списке сверху должно быть то, что осталось. */
  isOver?: ((item: PlanItem) => boolean) | undefined;
  clock: Clock;
  onOpen: (item: PlanItem) => void;
}) {
  const overlaps = findOverlaps(items);
  return (
    <ul className={styles.list}>
      {[...items].sort((a, b) => Number(isOver?.(a) ?? false) - Number(isOver?.(b) ?? false) || byStart(a, b)).map((item) => {
        const Icon = item.kind === 'event' ? kindIcons[item.event.kind] : null;
        const clash = overlaps.get(item.key);
        const detail = detailText(item);
        const time = timeText(item);
        return (
          <li
            key={item.key}
            className={cx(styles.row, item.done && styles.done, isPast(item, clock) && styles.past)}
            style={{ '--tone': itemColor(item) } as CSSProperties}
          >
            <span className={styles.time}>{time === 'до полуночи' ? '24:00' : (item.kind === 'event' ? item.event.startTime : item.task.startTime)}</span>
            {Icon ? (
              <span className={styles.icon}>
                <Icon size={18} aria-hidden />
              </span>
            ) : (
              item.kind === 'task' && (
                <Checkbox
                  hideLabel
                  label={`Сделано: ${item.title}`}
                  color={item.task.color ?? undefined}
                  checked={item.done}
                  onChange={(done) => void attempt(() => setDone(item, done))}
                />
              )
            )}
            <button type="button" className={styles.open} onClick={() => onOpen(item)}>
              <span className="visually-hidden">{itemName(item, clash)}</span>
              <span className={styles.title} aria-hidden>
                {item.title}
              </span>
              {detail && (
                <span className={styles.detail} aria-hidden>
                  {detail}
                </span>
              )}
              {clash && (
                <span className={styles.overlap} aria-hidden>
                  Пересекается: {clash.map(({ title }) => title).join(', ')}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
