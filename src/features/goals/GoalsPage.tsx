import { Flag, Repeat } from 'lucide-react';
import { Card, EmptyState, PageHeader } from '@/design';
import { useNow } from '@/lib/useNow';
import styles from './goals.module.css';

export default function GoalsPage() {
  const year = useNow().getFullYear();
  return (
    <>
      <PageHeader title="Цели" text="Цели года и привычки, которые к ним ведут." />
      <div className={styles.page}>
        <Card icon={Flag} caption={`Цели ${year}`} tone="tinted">
          <EmptyState icon={Flag} title="Целей пока нет" text="У каждой цели будет своя шкала прогресса." />
        </Card>
        <Card icon={Repeat} caption="Привычки">
          <EmptyState icon={Repeat} title="Привычек пока нет" text="Отмечай их каждый день и следи за серией." />
        </Card>
      </div>
    </>
  );
}
