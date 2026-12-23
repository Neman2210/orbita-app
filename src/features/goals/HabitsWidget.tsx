import { Repeat } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Card, EmptyState } from '@/design';
import { cx } from '@/lib/cx';
import { formatWeekdayShort, parseIsoDate, weekDates } from '@/lib/date';
import { useToday } from '@/lib/useNow';
import styles from './goals.module.css';

export default function HabitsWidget({ size }: WidgetProps) {
  const today = useToday();
  return (
    <Card icon={Repeat} caption="Привычки">
      <EmptyState
        compact
        title="Привычек пока нет"
        text={size === 'L' && 'Отмечай их каждый день и следи за серией.'}
      />
      {size !== 'S' && (
        <ul className={styles.week} aria-hidden>
          {weekDates(today).map((day) => (
            <li key={day} className={cx(day === today && styles.today)}>
              {formatWeekdayShort(parseIsoDate(day))}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
