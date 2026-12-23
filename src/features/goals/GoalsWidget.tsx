import { Flag } from 'lucide-react';
import { Card, EmptyState } from '@/design';

export default function GoalsWidget() {
  return (
    <Card icon={Flag} caption="Цели года" tone="tinted">
      <EmptyState compact title="Целей пока нет" text="Прогресс по каждой цели появится здесь." />
    </Card>
  );
}
