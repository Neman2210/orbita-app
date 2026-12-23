import { CalendarRange } from 'lucide-react';
import { Card, EmptyState, PageHeader } from '@/design';
import { cx } from '@/lib/cx';
import { formatDayMonth, formatWeekdayShort, parseIsoDate, weekDates } from '@/lib/date';
import { useToday } from '@/lib/useNow';
import styles from './WeekPage.module.css';

export default function WeekPage() {
  const today = useToday();
  const days = weekDates(today);
  const [first = today, last = today] = [days[0], days[6]];

  return (
    <>
      <PageHeader
        title="Неделя"
        text={`${formatDayMonth(parseIsoDate(first))} – ${formatDayMonth(parseIsoDate(last))}`}
      />
      <Card>
        <ol className={styles.days}>
          {days.map((day) => (
            <li
              key={day}
              className={cx(day === today && styles.today)}
              aria-current={day === today ? 'date' : undefined}
            >
              <span>{formatWeekdayShort(parseIsoDate(day))}</span>
              <strong>{parseIsoDate(day).getDate()}</strong>
            </li>
          ))}
        </ol>
        <EmptyState
          className={styles.empty}
          icon={CalendarRange}
          title="Неделя пока свободна"
          text="Здесь будет сетка по часам, где дела можно создавать и переносить."
        />
      </Card>
    </>
  );
}
