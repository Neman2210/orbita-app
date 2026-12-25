import type { CSSProperties } from 'react';
import { Checkbox } from '@/design';
import { cx } from '@/lib/cx';
import { attempt, setItemDone } from './actions';
import { byStart, canMark, detailText, findOverlaps, itemColor, itemName, itemSwatch, timeText, type PlanItem } from './items';
import { kindIcons } from './kindIcons';
import styles from './PlanList.module.css';
import { isPast, type Clock } from './usePlan';

/** Дела, пары и сроки одним списком. */
export function PlanList({
  items,
  around = items,
  clock,
  onOpen,
}: {
  items: readonly PlanItem[];
  /** С чем искать пересечения, если список неполный. */
  around?: readonly PlanItem[];
  clock: Clock;
  onOpen: (item: PlanItem) => void;
}) {
  const overlaps = findOverlaps(around);
  return (
    <ul className={styles.list}>
      {[...items].sort(byStart).map((item) => {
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
            {canMark(item) ? (
              <Checkbox
                hideLabel
                label={`Сделано: ${item.title}`}
                color={itemSwatch(item)}
                checked={item.done}
                onChange={(done) => void attempt(() => setItemDone(item, done))}
              />
            ) : (
              Icon && (
                <span className={styles.icon}>
                  <Icon size={18} aria-hidden />
                </span>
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
