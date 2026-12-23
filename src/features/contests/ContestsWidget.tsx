import { Trophy } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Card, EmptyState } from '@/design';

export default function ContestsWidget({ size }: WidgetProps) {
  return (
    <Card icon={Trophy} caption="Конкурсы">
      <EmptyState
        compact
        title="Сохранённых пока нет"
        text={size !== 'S' && 'Ближайшие сроки и новые находки будут здесь.'}
      />
    </Card>
  );
}
