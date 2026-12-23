import { CalendarClock } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Card, EmptyState } from '@/design';
import styles from './placeholders.module.css';

const hours = ['09:00', '12:00', '15:00', '18:00', '21:00'];

export default function PlanWidget({ size }: WidgetProps) {
  return (
    <Card icon={CalendarClock} caption="План дня">
      <EmptyState
        compact
        title={size === 'S' ? 'День свободен' : 'На сегодня ничего не запланировано'}
        text={size !== 'S' && 'Дела со временем встанут на свои часы.'}
      />
      {(size === 'L' || size === 'XL') && (
        <ul className={styles.timeline} aria-hidden>
          {hours.map((time) => (
            <li key={time}>
              <span>{time}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
