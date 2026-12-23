import { Flag } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

export const goalsFeature: FeatureModule = {
  id: 'goals',
  title: 'Цели',
  path: '/goals',
  icon: Flag,
  page: () => import('./GoalsPage'),
  widgets: [
    {
      id: 'goals-habits',
      title: 'Привычки',
      description: 'Отметки за сегодня и неделю',
      sizes: ['S', 'M', 'L'],
      defaultSize: { desktop: 'S', phone: 'S' },
      order: 40,
      load: () => import('./HabitsWidget'),
    },
    {
      id: 'goals-year',
      title: 'Цели года',
      description: 'Прогресс по целям',
      sizes: ['S', 'M', 'L'],
      defaultSize: { desktop: 'S', phone: 'S' },
      order: 80,
      load: () => import('./GoalsWidget'),
    },
  ],
};
