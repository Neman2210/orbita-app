import { CalendarDays } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { EditScreenButton } from '@/app/widgets/EditScreenButton';
import { Card, ProgressRing } from '@/design';
import { cx } from '@/lib/cx';
import { formatMonth, formatTime, formatWeekday } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import styles from './DateWidget.module.css';

const minutesInDay = 24 * 60;

export default function DateWidget({ size }: WidgetProps) {
  const now = useNow();
  const passed = (now.getHours() * 60 + now.getMinutes()) / minutesInDay;
  const withHours = size === 'L' || size === 'XL';

  return (
    <Card
      tone="vivid"
      icon={CalendarDays}
      caption={formatWeekday(now)}
      action={<EditScreenButton />}
      bodyClassName={styles.body}
    >
      <div className={cx(styles.main, size === 'S' && styles.small, withHours && styles.large)}>
        <h1 className={styles.date}>
          <span className={styles.day}>{now.getDate()}</span>
          <span className={styles.month}>{formatMonth(now)}</span>
        </h1>
        <ProgressRing value={passed} label="Сколько дня прошло" size="var(--ring)" thickness={7} className={styles.ring}>
          <time className={styles.time}>{formatTime(now)}</time>
          <span className={styles.percent}>{Math.floor(passed * 100)}% дня</span>
        </ProgressRing>
      </div>
      {withHours && (
        <div className={styles.hours} aria-hidden>
          {Array.from({ length: 24 }, (_, hour) => (
            <span
              key={hour}
              className={cx(hour < now.getHours() && styles.past, hour === now.getHours() && styles.current)}
            />
          ))}
        </div>
      )}
    </Card>
  );
}
