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
      id: 'launcher-quick',
      title: 'Быстрый запуск',
      description: 'Приложения по одной кнопке',
      sizes: ['S', 'M', 'L'],
      defaultSize: { desktop: 'S', phone: 'S' },
      order: 30,
      load: () => import('./LauncherWidget'),
    },
  ],
};
