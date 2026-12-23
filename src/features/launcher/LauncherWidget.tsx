import { Rocket } from 'lucide-react';
import { Card } from '@/design';
import { QuickLinks } from './QuickLinks';

export default function LauncherWidget() {
  return (
    <Card icon={Rocket} caption="Быстрый запуск">
      <QuickLinks />
    </Card>
  );
}
