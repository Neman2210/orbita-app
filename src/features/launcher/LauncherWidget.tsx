import { Rocket } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Card } from '@/design';
import { QuickLinks } from './QuickLinks';

export default function LauncherWidget({ size }: WidgetProps) {
  return (
    <Card icon={Rocket} caption={size === 'S' ? 'Запуск' : 'Быстрый запуск'}>
      <QuickLinks size={size} />
    </Card>
  );
}
