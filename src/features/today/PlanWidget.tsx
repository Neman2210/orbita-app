import { CalendarClock } from 'lucide-react';
import { Card, EmptyState } from '@/design';
import styles from './placeholders.module.css';

export default function PlanWidget() {
  return (
    <Card icon={CalendarClock} caption="План дня">
      <EmptyState compact title="На сегодня ничего не запланировано" text="Дела со временем встанут на свои часы." />
      <ul className={styles.timeline} aria-hidden>
        {['09:00', '12:00', '15:00', '18:00', '21:00'].map((time) => (
          <li key={time}>{time}</li>
        ))}
      </ul>
    </Card>
  );
}
