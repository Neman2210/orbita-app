import { CalendarClock, Plus } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Button, Card, EmptyState, IconButton } from '@/design';
import { cx } from '@/lib/cx';
import { CarriedList } from '../planner/CarriedList';
import { pastDayTitle, plural } from '../planner/dates';
import { byStart, detailText, isTimed, isUnclear, timeText, type PlanItem } from '../planner/items';
import { PlanList } from '../planner/PlanList';
import { TimeGrid } from '../planner/TimeGrid';
import { isPast, useCarried, useClock, usePlan, type Clock } from '../planner/usePlan';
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
  const carried = useCarried(clock.today);
  const planner = usePlanner(items);
  const waiting = carried?.filter(({ done }) => !done) ?? [];
  // Старое дело занимает маленький виджет, только когда сегодняшние кончились.
  const next = items && (nextOf(items, clock) ?? waiting[0]);
  const withGrid = size === 'L' || size === 'XL';
  const isEmpty = items?.length === 0;
  // Прошедшая пара своё отслужила, а несделанное дело ждёт дальше.
  const isOver = (item: PlanItem) => item.done || (item.kind === 'event' && isPast(item, clock));
  const left = items?.filter((item) => !isOver(item) && !isUnclear(item)) ?? [];
  // В длинном списке старые дела ниже края: о них напоминает кнопка в шапке.
  const over = items?.filter((item) => isOver(item)) ?? [];
  const old = <CarriedList items={carried ?? []} today={clock.today} limit={size === 'L' ? 1 : 3} planner={planner} />;
  const away = clock.isAway && !isEmpty && <p className={styles.away}>Пары и сроки по времени Алматы</p>;

  return (
    <Card
      icon={CalendarClock}
      caption="План дня"
      bodyClassName={styles.body}
      action={
        <>
          {size !== 'S' && left.length > 0 && <span className={styles.count}>осталось {left.length}</span>}
          {waiting.length > 0 && (size === 'S' || (size !== 'L' && left.length > 3)) && (
            <Button size="sm" variant="ghost" className={styles.old} onClick={planner.showCarried}>
              <span className="visually-hidden">С прошлых дней: {plural(waiting.length, 'дело', 'дела', 'дел')}</span>
              <span aria-hidden>{size === 'S' ? `+${waiting.length}` : `старых ${waiting.length}`}</span>
            </Button>
          )}
          <IconButton size="sm" icon={Plus} label="Новое дело" onClick={() => planner.quickAdd('today')} />
        </>
      }
    >
      {size === 'S' &&
        items &&
        (next ? (
          <button type="button" className={styles.next} onClick={() => planner.open(next)}>
            <strong>{next.kind === 'task' && next.date < clock.today ? pastDayTitle(next.date, clock.today) : timeText(next)}</strong>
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
      {items && (!isEmpty || (carried?.length ?? 0) > 0) && (size === 'M' || size === 'XL') && (
        <div className={size === 'M' ? styles.scroll : styles.side}>
          {away}
          {/* Сверху то, что осталось на сегодня, потом старое, внизу законченное. */}
          <PlanList items={items.filter((item) => !isOver(item))} around={items} clock={clock} onOpen={planner.open} />
          {old}
          <PlanList items={over} around={items} clock={clock} onOpen={planner.open} />
        </div>
      )}
      {items && withGrid && (
        <div className={styles.grid} data-empty={isEmpty || undefined}>
          {size === 'L' && away}
          <div className={cx(styles.strip, size === 'XL' && styles.stripWide)}>{old}</div>
          <TimeGrid label="День по часам" columns={[{ date: clock.today, items }]} clock={clock} planner={planner} maxLanes={3} />
        </div>
      )}
      {planner.dialog}
    </Card>
  );
}
