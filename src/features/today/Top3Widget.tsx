import { Target } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Card } from '@/design';
import styles from './placeholders.module.css';

export default function Top3Widget({ size }: WidgetProps) {
  return (
    <Card icon={Target} caption="Топ-3" tone="tinted">
      <ol className={styles.slots}>
        {[1, 2, 3].map((slot) => (
          <li key={slot}>
            <span className={styles.number}>{slot}</span>
            <span className={styles.hint}>{size === 'S' ? 'Свободно' : 'Место для главного дела'}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
