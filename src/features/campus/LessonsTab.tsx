import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, Timer, Video } from 'lucide-react';
import { useMemo, useState, type CSSProperties } from 'react';
import type { ExternalEventKind } from '@/data';
import { Button, Card, EmptyState, IconButton } from '@/design';
import { cx } from '@/lib/cx';
import { addDays, campusNow, formatDayMonth, parseIsoDate, weekDates, type IsoDate } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import styles from './campus.module.css';
import { nextLesson, type ScheduleData } from './engine';
import { openLink } from './openLink';
import { PartCard } from './PartCard';
import { lessonPlan, slotsOf, type Slot } from './slots';
import { usePart } from './state';
import { countdown, dayTitle, plural, slotDetail, slotTime, weekdayTitle } from './text';

const tones: Record<ExternalEventKind, string> = {
  lecture: 'cyan',
  practice: 'blue',
  exam: 'red',
  deadline: 'orange',
  other: 'violet',
};
const toneOf = ({ kind }: Slot) => ({ '--tone': `var(--swatch-${tones[kind]})` }) as CSSProperties;

const JoinButton = ({ slot }: { slot: Slot }) => {
  const { url } = slot;
  return (
    url && (
      <Button size="sm" icon={Video} title={url} aria-label={`Подключиться: ${slot.title}, ${new URL(url).hostname}`} onClick={() => void openLink(url)}>
        Подключиться
      </Button>
    )
  );
};

export function LessonsTab() {
  const now = useNow();
  const { date: today } = campusNow(now);
  const schedule = usePart('schedule');
  const attended = usePart('attendedLessons');
  const data = schedule?.data;
  const marks = attended?.data;
  const plan = useMemo(() => (data ? lessonPlan(data, marks ?? [], today) : null), [data, marks, today]);
  const slots = useMemo(() => (data && plan ? slotsOf(plan, data, today) : []), [data, plan, today]);
  const next = nextLesson(slots, now);
  const hasSchedule = (value: ScheduleData) => value.sections.length > 0 || value.events.length > 0;

  return (
    <div className={styles.lessons}>
      <Card icon={Timer} caption={next?.state === 'now' ? 'Идёт сейчас' : 'Следующая пара'} tone="vivid" className={styles.next}>
        {next ? (
          <div className={styles.nextBody}>
            <strong className={styles.countdown}>{countdown(next, today)}</strong>
            <p className={styles.nextTitle}>{next.lesson.title}</p>
            <p>
              {dayTitle(next.lesson.date, today)}, {slotTime(next.lesson)}
            </p>
            <p>{slotDetail(next.lesson)}</p>
            <JoinButton slot={next.lesson} />
          </div>
        ) : (
          <EmptyState compact title={data ? 'Занятий впереди нет' : 'Расписания ещё нет'} />
        )}
      </Card>
      <PartCard part="schedule" icon={CalendarDays} caption="Сегодня" isEmpty={() => !slots.some(({ date }) => date === today)} emptyTitle="Сегодня занятий нет">
        {() => (
          <ul className={styles.rows}>
            {slots
              .filter(({ date }) => date === today)
              .map((slot) => (
                <li key={slot.id} className={styles.slot} style={toneOf(slot)}>
                  <span className={styles.slotTime}>
                    <strong>{slot.startTime ?? '–'}</strong>
                    {slot.endTime && <span>до {slot.endTime}</span>}
                  </span>
                  <span className={styles.slotText}>
                    <strong>{slot.title}</strong>
                    <span>{slotDetail(slot)}</span>
                  </span>
                  <JoinButton slot={slot} />
                </li>
              ))}
          </ul>
        )}
      </PartCard>
      {data && plan && hasSchedule(data) && <Week data={data} slots={slots} today={today} isExact={plan.exact} unplaced={plan.unplaced} />}
    </div>
  );
}

function Week({ data, slots, today, isExact, unplaced }: { data: ScheduleData; slots: readonly Slot[]; today: IsoDate; isExact: boolean; unplaced: number }) {
  const [shift, setShift] = useState(0);
  const week = weekDates(addDays(today, shift * 7));
  const on = (date: IsoDate) => slots.filter((slot) => slot.date === date);
  // Воскресенье занимает место, только когда в нём что-то есть.
  const days = week.filter((date, index) => index < 6 || on(date).length > 0);
  const [first = today, last = today] = [week[0], week[6]];
  const doubts = [
    !isExact && 'Часть занятий поставлена по дням недели: переносы могут не совпасть.',
    unplaced > 0 && `Без дня недели: ${plural(unplaced, 'занятие', 'занятия', 'занятий')}, смотри на сайте.`,
  ].filter(Boolean);

  return (
    <Card
      icon={CalendarRange}
      caption={`${formatDayMonth(parseIsoDate(first))} – ${formatDayMonth(parseIsoDate(last))}`}
      className={styles.week}
      action={
        <>
          <IconButton size="sm" icon={ChevronLeft} label="Прошлая неделя" onClick={() => setShift(shift - 1)} />
          <Button size="sm" variant="ghost" disabled={shift === 0} onClick={() => setShift(0)}>
            Эта
          </Button>
          <IconButton size="sm" icon={ChevronRight} label="Следующая неделя" onClick={() => setShift(shift + 1)} />
        </>
      }
    >
      {doubts.length > 0 && <p className={styles.note}>{doubts.join(' ')}</p>}
      <div className={styles.days}>
        {days.map((date) => {
          const events = data.events.filter(({ kind, from, to }) => kind !== 'exam' && from <= date && date <= to);
          return (
            <section key={date} className={cx(styles.day, date === today && styles.today)}>
              <h3>
                {weekdayTitle(date)} <span>{parseIsoDate(date).getDate()}</span>
              </h3>
              {events.map(({ id, title }) => (
                <p key={id} className={styles.dayEvent}>
                  {title}
                </p>
              ))}
              {on(date).length === 0 && events.length === 0 && <p className={styles.free}>Занятий нет</p>}
              <ul>
                {on(date).map((slot) => (
                  <li key={slot.id} style={toneOf(slot)}>
                    <span className={styles.blockTime}>{slotTime(slot)}</span>
                    <strong>{slot.title}</strong>
                    <span>{slotDetail(slot)}</span>
                    <JoinButton slot={slot} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </Card>
  );
}
