import { Brain } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Card, EmptyState } from '@/design';

export default function InboxWidget({ size }: WidgetProps) {
  return (
    <Card icon={Brain} caption={size === 'S' ? 'Мысли' : 'Разгрузи голову'}>
      <EmptyState
        compact
        title="Голова свободна"
        text={size !== 'S' && 'Здесь появятся записи одной строкой: «стоматолог вт 16:00».'}
      />
    </Card>
  );
}
