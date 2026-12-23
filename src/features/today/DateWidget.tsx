import { CalendarDays } from 'lucide-react';
import { WidgetsButton } from '@/app/widgets';
import { Card, ProgressRing } from '@/design';
import { cx } from '@/lib/cx';
import { formatMonth, formatTime, formatWeekday } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import styles from './DateWidget.module.css';

const minutesInDay = 24 * 60;

export default function DateWidget() {
  const now = useNow();
  const passed = (now.getHours() * 60 + now.getMinutes()) / minutesInDay;
  const percent = Math.floor(passed * 100);

  return (
    <Card
      tone="vivid"
      icon={CalendarDays}
      caption={formatWeekday(now)}
      action={<WidgetsButton />}
      bodyClassName={styles.body}
    >
      <div className={styles.main}>
        <h1 className={styles.date}>
          <span className={styles.day}>{now.getDate()}</span>
          <span className={styles.month}>{formatMonth(now)}</span>
        </h1>
        <ProgressRing value={passed} label="Сколько дня прошло" size={118} stroke={8}>
          <time className={styles.time}>{formatTime(now)}</time>
          <span className={styles.percent}>{percent}% дня</span>
        </ProgressRing>
      </div>
      <div className={styles.hours} aria-hidden>
        {Array.from({ length: 24 }, (_, hour) => (
          <span
            key={hour}
            className={cx(hour < now.getHours() && styles.past, hour === now.getHours() && styles.current)}
          />
        ))}
      </div>
    </Card>
  );
}
