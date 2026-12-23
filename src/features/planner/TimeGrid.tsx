import { TriangleAlert } from 'lucide-react';
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { Checkbox } from '@/design';
import { cx } from '@/lib/cx';
import { formatDayMonth, formatWeekday, formatWeekdayShort, fromMinutes, parseIsoDate, type IsoDate } from '@/lib/date';
import type { Nudge, Placement } from './actions';
import { dayTitle, minutesInDay, timeRange } from './dates';
import { byStart, detailText, findOverlaps, isUnclear, itemColor, itemName, layoutDay, timeText, type PlanItem, type TaskItem } from './items';
import styles from './TimeGrid.module.css';
import { useGridDrag, type DragView } from './useGridDrag';
import { isPast, type Clock } from './usePlan';
import type { Moved, Planner } from './usePlanner';

export interface GridColumn {
  date: IsoDate;
  items: readonly PlanItem[];
}

const vars = (values: Record<`--${string}`, string | number>) => values as CSSProperties;

const placeText = (place: Placement, today: IsoDate) =>
  [place.date && dayTitle(place.date, today), place.startTime ? timeRange(place.startTime, place.endTime) : 'без времени'].filter(Boolean).join(', ');

/** Сколько строк названия помещается целиком: час не ниже 52px, строка 15px. */
const linesIn = (minutes: number) => Math.max(1, Math.floor(((minutes / 60) * 52 - 8) / 15));

const placementOf = ({ date, start, end }: DragView): Placement => ({
  date,
  startTime: start === null ? null : fromMinutes(start),
  endTime: end === null ? null : fromMinutes(end),
});

const keySteps: Partial<Record<string, Nudge>> = {
  ArrowUp: { minutes: -15 },
  ArrowDown: { minutes: 15 },
  ArrowLeft: { days: -1 },
  ArrowRight: { days: 1 },
};
const lengthSteps: Partial<Record<string, Nudge>> = { ArrowUp: { length: -15 }, ArrowDown: { length: 15 } };

/** Сетка по часам: неделя или один день. Пустой час по нажатию становится новым делом. */
export function TimeGrid({
  label,
  columns,
  clock,
  planner,
  withHead = false,
  maxLanes,
  compact = false,
  onMoved,
}: {
  label: string;
  columns: readonly GridColumn[];
  clock: Clock;
  planner: Planner;
  /** Шапка с днями. */
  withHead?: boolean;
  /** Сколько карточек стоит рядом, остальные под кнопкой «ещё». */
  maxLanes: number;
  /** Узкие колонки телефона: без отметок в карточках. */
  compact?: boolean;
  /** Дело могло уйти за край показанных дней. */
  onMoved?: (date: IsoDate) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const focusKey = useRef<string | null>(null);
  const hintId = useId();
  const [announcement, setAnnouncement] = useState('');

  const layouts = useMemo(
    () =>
      columns.map(({ date, items }) => ({
        date,
        ...layoutDay(items, maxLanes),
        wholeDay: items.filter(({ start }) => start === null).sort(byStart),
        overlaps: findOverlaps(items),
      })),
    [columns, maxLanes],
  );
  const hasWholeDay = layouts.some(({ wholeDay }) => wholeDay.length > 0);

  // Сетка открывается на рабочих часах или чуть раньше «сейчас».
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const hour = (element.scrollHeight - (element.firstElementChild?.clientHeight ?? 0)) / 24;
    const hasToday = element.querySelector('[data-now]') !== null;
    const from = hasToday ? Math.min(clock.minutes - 75, 19 * 60) : 7.6 * 60;
    element.scrollTop = Math.max(0, (from / 60) * hour);
    // Только при открытии: дальше прокручивает владелец.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const restoreFocus = () => {
    if (!focusKey.current) return;
    const target = scroller.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(focusKey.current)}"]`);
    if (!target) return;
    focusKey.current = null;
    target.focus();
  };
  // На другом дне карточка создаётся заново: фокус идёт за ней.
  useLayoutEffect(restoreFocus, [layouts]);

  const settled = (item: TaskItem, moved: Moved | null) => {
    if (!moved) return;
    setAnnouncement(`${item.title}: ${placeText(moved.place, clock.today)}`);
    if (moved.place.date) onMoved?.(moved.place.date);
  };

  const { drag, begin } = useGridDrag({
    scroller,
    onDrop: async (view) => {
      if (view.item) settled(view.item, await planner.move(view.item, placementOf(view)));
      else planner.create(placementOf(view));
    },
  });

  const onKeyDown = (event: KeyboardEvent, item: PlanItem) => {
    const by = (event.shiftKey ? lengthSteps : keySteps)[event.key];
    if (!by || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    if (item.kind === 'event') {
      setAnnouncement(`${item.title}: это из расписания, перенести нельзя`);
      return;
    }
    void planner.nudge(item, by).then((moved) => {
      if (moved && moved.key !== item.key) focusKey.current = moved.key;
      settled(item, moved);
      restoreFocus();
    });
  };

  const createAt = (event: MouseEvent<HTMLElement>, date: IsoDate) => {
    if (event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    const at = Math.floor((((event.clientY - box.top) / box.height) * minutesInDay) / 30) * 30;
    const start = Math.min(Math.max(at, 0), minutesInDay - 30);
    planner.create({ date, startTime: fromMinutes(start), endTime: fromMinutes(Math.min(minutesInDay, start + 60)) });
  };

  const card = (item: PlanItem, { style, isShort, isWide, isNarrow, hasMore, clash }: { style?: CSSProperties; isShort?: boolean; isWide?: boolean; isNarrow?: boolean; hasMore?: boolean; clash?: PlanItem[] | undefined }) => {
    const isTask = item.kind === 'task';
    const isTimed = item.start !== null;
    const canCheck = isTask && !compact && isWide !== false;
    return (
      <div
        key={item.key}
        className={cx(
          isTimed ? styles.block : styles.chip,
          isTask ? styles.movable : styles.fixed,
          isShort && styles.short,
          isNarrow && styles.narrow,
          hasMore && styles.besideMore,
          canCheck && styles.checked,
          item.done && styles.done,
          isPast(item, clock) && styles.past,
          drag?.item?.key === item.key && styles.held,
        )}
        style={{ ...style, ...vars({ '--tone': itemColor(item) }) }}
      >
        <button
          type="button"
          className={styles.open}
          data-item={item.key}
          aria-describedby={isTask ? hintId : undefined}
          onPointerDown={(event) => begin(event, 'move', item)}
          onKeyDown={(event) => onKeyDown(event, item)}
          onClick={() => planner.open(item)}
        >
          <span className="visually-hidden">{itemName(item, clash)}</span>
          <span className={styles.title} aria-hidden>
            {item.title}
          </span>
          {isTimed && (
            <span className={styles.time} aria-hidden>
              {isUnclear(item) ? `уточняется, ${timeText(item)}` : timeText(item)}
            </span>
          )}
          {isTimed && !isShort && !compact && item.kind === 'event' && (
            <span className={styles.time} aria-hidden>
              {detailText(item)}
            </span>
          )}
          {clash && <TriangleAlert size={13} strokeWidth={2.4} className={styles.warn} aria-hidden />}
        </button>
        {canCheck && (
          <Checkbox
            hideLabel
            label={`Сделано: ${item.title}`}
            className={styles.check}
            color={item.task.color ?? undefined}
            checked={item.done}
            onChange={(done) => planner.toggle(item, done)}
          />
        )}
        {isTask && isTimed && (
          <span
            className={styles.resize}
            data-resize
            aria-hidden
            onPointerDown={(event) => begin(event, 'resize', item)}
            onClick={() => planner.open(item)}
          />
        )}
      </div>
    );
  };

  const ghost = (view: DragView) => {
    const color = view.item ? itemColor(view.item) : 'var(--accent)';
    const { startTime, endTime } = placementOf(view);
    const [from, to] = [view.start ?? 0, view.end ?? (view.start ?? 0) + 30];
    return (
      <div
        className={cx(view.start === null ? styles.chip : styles.block, view.start !== null && to - from < 45 && styles.short, styles.ghost)}
        style={vars({ '--tone': color, '--from': from, '--to': to, '--lane': 0, '--lanes': 1, '--lines': linesIn(to - from) })}
        data-ghost
        aria-hidden
      >
        <div className={styles.open}>
          <span className={styles.title}>{view.item?.title ?? 'Новое дело'}</span>
          {startTime && <span className={styles.time}>{timeRange(startTime, endTime)}</span>}
        </div>
      </div>
    );
  };

  const wholeDayLimit = compact ? 2 : 3;

  return (
    <>
      <div ref={scroller} className={styles.scroller} role="region" aria-label={label} tabIndex={0} style={vars({ '--days': columns.length })}>
        <div className={styles.head} data-head hidden={!withHead && !hasWholeDay}>
          {withHead && (
            <div className={styles.days}>
              <span />
              {columns.map(({ date }) => {
                const day = parseIsoDate(date);
                return (
                  <button
                    key={date}
                    type="button"
                    className={cx(styles.dayHead, date === clock.today && styles.today)}
                    aria-current={date === clock.today ? 'date' : undefined}
                    onClick={() => planner.create({ date })}
                  >
                    <span aria-hidden>{formatWeekdayShort(day)}</span>
                    <strong aria-hidden>{day.getDate()}</strong>
                    <span className="visually-hidden">{`${formatWeekday(day)}, ${formatDayMonth(day)}: добавить дело`}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div className={styles.wholeDay}>
            <span>весь день</span>
            {layouts.map(({ date, wholeDay }) => {
              const shown = wholeDay.length > wholeDayLimit ? wholeDay.slice(0, wholeDayLimit - 1) : wholeDay;
              return (
                <div key={date} className={styles.cell} data-all-day={date}>
                  {shown.map((item) => card(item, {}))}
                  {shown.length < wholeDay.length && (
                    <button type="button" className={styles.moreChip} onClick={() => planner.more(wholeDay)}>
                      ещё {wholeDay.length - shown.length}
                    </button>
                  )}
                  {drag?.date === date && drag.start === null && ghost(drag)}
                </div>
              );
            })}
          </div>
        </div>
        <div className={styles.body}>
          <div className={styles.hours} aria-hidden>
            {Array.from({ length: 23 }, (_, index) => (
              <span key={index} style={vars({ '--at': index + 1 })}>
                {fromMinutes((index + 1) * 60)}
              </span>
            ))}
          </div>
          {layouts.map(({ date, blocks, more, overlaps }) => (
            <div
              key={date}
              role="group"
              aria-label={`${formatWeekday(parseIsoDate(date))}, ${formatDayMonth(parseIsoDate(date))}`}
              className={cx(styles.column, date === clock.today && styles.today)}
              data-day={date}
              onClick={(event) => createAt(event, date)}
              onPointerDown={(event) => {
                if (event.target === event.currentTarget) begin(event, 'create', null);
              }}
            >
              {date === clock.today && <span className={styles.now} data-now aria-hidden style={vars({ '--at': clock.minutes })} />}
              {blocks.map(({ item, from, to, lane, lanes }) => {
                // В узкой карточке знак пересечения занимает последнюю строку.
                const isNarrow = lanes > (compact ? 1 : 2);
                const hasSign = overlaps.has(item.key) && isNarrow;
                return card(item, {
                  style: vars({ '--from': from, '--to': to, '--lane': lane, '--lanes': lanes, '--lines': linesIn(to - from - (hasSign ? 18 : 0)) }),
                  isShort: to - from < 45,
                  isWide: lanes < 3,
                  isNarrow,
                  hasMore: compact && more.some((rest) => rest.from < to && from < rest.to),
                  clash: overlaps.get(item.key),
                });
              })}
              {more.map(({ key, items, from, to, lanes }) => (
                <button key={key} type="button" className={cx(styles.more, compact && styles.moreSlim)} style={vars({ '--from': from, '--to': to, '--lanes': lanes })} onClick={() => planner.more(items)}>
                  <span className="visually-hidden">ещё {items.length}</span>
                  <span aria-hidden>{compact ? `+${items.length}` : `ещё ${items.length}`}</span>
                </button>
              ))}
              {drag?.date === date && drag.start !== null && ghost(drag)}
            </div>
          ))}
        </div>
      </div>
      <p id={hintId} hidden>
        Стрелки вверх и вниз меняют время, влево и вправо день, с Shift вверх и вниз длину. Enter открывает.
      </p>
      <div className="visually-hidden" role="status">
        {announcement}
      </div>
    </>
  );
}
