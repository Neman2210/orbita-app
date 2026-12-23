import { Rocket } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

export const launcherFeature: FeatureModule = {
  id: 'launcher',
  title: 'Запуск',
  path: '/launcher',
  icon: Rocket,
  page: () => import('./LauncherPage'),
  widgets: [
    {
      id: 'launcher.quick',
      title: 'Быстрый запуск',
      description: 'Приложения по одной кнопке',
      size: { cols: 3, rows: 3 },
      order: 30,
      load: () => import('./LauncherWidget'),
    },
  ],
};
