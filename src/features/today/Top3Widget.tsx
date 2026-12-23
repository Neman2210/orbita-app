import { Target } from 'lucide-react';
import { Card } from '@/design';
import styles from './placeholders.module.css';

export default function Top3Widget() {
  return (
    <Card icon={Target} caption="Топ-3" tone="tinted">
      <ol className={styles.slots}>
        {[1, 2, 3].map((slot) => (
          <li key={slot}>
            <span className={styles.number}>{slot}</span>
            <span>Место для главного дела</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
