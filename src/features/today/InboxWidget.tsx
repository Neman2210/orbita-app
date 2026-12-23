import { Brain } from 'lucide-react';
import { Card, EmptyState } from '@/design';

export default function InboxWidget() {
  return (
    <Card icon={Brain} caption="Разгрузи голову">
      <EmptyState compact title="Голова свободна" text="Здесь появятся записи одной строкой: «стоматолог вт 16:00»." />
    </Card>
  );
}
