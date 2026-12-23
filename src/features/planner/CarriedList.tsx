import { Button, Checkbox } from '@/design';
import { cx } from '@/lib/cx';
import styles from './CarriedList.module.css';
import { pastDayTitle } from './dates';
import type { TaskItem } from './items';
import { useCarried } from './usePlan';
import type { Planner } from './usePlanner';

type Actions = Pick<Planner, 'open' | 'toggle' | 'bringToday' | 'showCarried'>;

/** Дела прошлых дней. Не больше `limit`, остальные под «Ещё N»: длинный хвост не вытесняет сегодняшнее. */
export function CarriedList({
  items,
  today,
  limit = Infinity,
  planner,
}: {
  items: readonly TaskItem[];
  today: string;
  limit?: number;
  planner: Actions;
}) {
  if (items.length === 0) return null;
  // Кнопка «Ещё 1» заняла бы столько же места, сколько само дело.
  const shown = items.length > limit + 1 ? items.slice(0, limit) : items;
  return (
    <ul className={styles.list} aria-label="С прошлых дней">
      {shown.map((item) => {
        const when = [pastDayTitle(item.date, today), item.task.startTime].filter(Boolean).join(', ');
        return (
          <li key={item.key} className={cx(styles.row, item.done && styles.done)}>
            <Checkbox
              hideLabel
              label={`Сделано: ${item.title}`}
              color={item.task.color ?? undefined}
              checked={item.done}
              onChange={(done) => planner.toggle(item, done)}
            />
            <button type="button" className={styles.open} onClick={() => planner.open(item)}>
              <span className="visually-hidden">{`${item.title}, ${when}`}</span>
              <span className={styles.title} aria-hidden>
                {item.title}
              </span>
              <span className={styles.when} aria-hidden>
                {when}
              </span>
            </button>
            {!item.done && (
              <Button size="sm" variant="ghost" aria-label={`На сегодня: ${item.title}`} onClick={() => planner.bringToday(item)}>
                На сегодня
              </Button>
            )}
          </li>
        );
      })}
      {shown.length < items.length && (
        <li>
          <button type="button" className={styles.more} onClick={planner.showCarried}>
            Ещё {items.length - shown.length} с прошлых дней
          </button>
        </li>
      )}
    </ul>
  );
}

/** Все сразу, для окна. */
export function AllCarried({ today, planner }: { today: string; planner: Actions }) {
  const items = useCarried(today);
  if (items?.length === 0) return <p>Всё разобрано.</p>;
  return <CarriedList items={items ?? []} today={today} planner={planner} />;
}
