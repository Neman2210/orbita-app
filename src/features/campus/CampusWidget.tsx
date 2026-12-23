import { GraduationCap } from 'lucide-react';
import { Card, EmptyState } from '@/design';

export default function CampusWidget() {
  return (
    <Card icon={GraduationCap} caption="Кампус">
      <EmptyState compact title="Кампус не подключён" text="Здесь будут ближайшие дедлайны и новые уведомления." />
    </Card>
  );
}
