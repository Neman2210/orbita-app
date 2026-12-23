import { CalendarClock, Plus } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Card, EmptyState, IconButton } from '@/design';
import { byStart, detailText, isTimed, isUnclear, timeText, type PlanItem } from '../planner/items';
import { PlanList } from '../planner/PlanList';
import { TimeGrid } from '../planner/TimeGrid';
import { isPast, useClock, usePlan, type Clock } from '../planner/usePlan';
import { usePlanner } from '../planner/usePlanner';
import styles from './PlanWidget.module.css';

/** Что сейчас или дальше: сначала по времени, потом дела без времени. */
function nextOf(items: readonly PlanItem[], clock: Clock): PlanItem | undefined {
  const left = [...items].sort(byStart).filter((item) => !item.done && !isPast(item, clock));
  const sure = left.filter((item) => !isUnclear(item));
  return sure.find(isTimed) ?? sure[0] ?? left[0];
}

/** Дела дня вместе с парами и сроками. */
export default function PlanWidget({ size }: WidgetProps) {
  const clock = useClock();
  // День у дел по часам устройства, у пар по Алматы: в поездке это могут быть разные даты.
  const items = usePlan([clock.today], [clock.campus.date]);
  const planner = usePlanner(items);
  const next = items && nextOf(items, clock);
  const withGrid = size === 'L' || size === 'XL';
  const isEmpty = items?.length === 0;
  // Прошедшая пара своё отслужила, а несделанное дело ждёт дальше.
  const isOver = (item: PlanItem) => item.done || (item.kind === 'event' && isPast(item, clock));
  const left = items?.filter((item) => !isOver(item) && !isUnclear(item)) ?? [];
  const away = clock.isAway && !isEmpty && <p className={styles.away}>Пары и сроки по времени Алматы</p>;

  return (
    <Card
      icon={CalendarClock}
      caption="План дня"
      bodyClassName={styles.body}
      action={
        <>
          {size !== 'S' && left.length > 0 && <span className={styles.count}>осталось {left.length}</span>}
          <IconButton size="sm" icon={Plus} label="Новое дело" onClick={planner.quickAdd} />
        </>
      }
    >
      {size === 'S' &&
        items &&
        (next ? (
          <button type="button" className={styles.next} onClick={() => planner.open(next)}>
            <strong>{timeText(next)}</strong>
            <span className={styles.title}>{next.title}</span>
            {detailText(next) && <span className={styles.detail}>{detailText(next)}</span>}
          </button>
        ) : (
          <EmptyState compact title={isEmpty ? 'День свободен' : 'На сегодня всё'} />
        ))}
      {size !== 'S' && isEmpty && (
        <EmptyState
          compact
          title="На сегодня ничего не запланировано"
          text={withGrid ? 'Нажми на час или на плюс.' : 'Нажми на плюс и напиши дело обычными словами.'}
        />
      )}
      {items && !isEmpty && (size === 'M' || size === 'XL') && (
        <div className={size === 'M' ? styles.scroll : styles.side}>
          {away}
          <PlanList items={items} isOver={size === 'M' ? isOver : undefined} clock={clock} onOpen={planner.open} />
        </div>
      )}
      {items && withGrid && (
        <div className={styles.grid} data-empty={isEmpty || undefined}>
          {size === 'L' && away}
          <TimeGrid label="День по часам" columns={[{ date: clock.today, items }]} clock={clock} planner={planner} maxLanes={3} />
        </div>
      )}
      {planner.dialog}
    </Card>
  );
}
