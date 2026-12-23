import { Flag } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Card, EmptyState } from '@/design';

export default function GoalsWidget({ size }: WidgetProps) {
  return (
    <Card icon={Flag} caption="Цели года" tone="tinted">
      <EmptyState compact title="Целей пока нет" text={size !== 'S' && 'Прогресс по каждой цели появится здесь.'} />
    </Card>
  );
}
