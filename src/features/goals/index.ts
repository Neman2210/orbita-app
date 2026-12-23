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
      id: 'goals.habits',
      title: 'Привычки',
      description: 'Отметки за сегодня и неделю',
      size: { cols: 4, rows: 2 },
      order: 60,
      load: () => import('./HabitsWidget'),
    },
    {
      id: 'goals.year',
      title: 'Цели года',
      description: 'Прогресс по целям',
      size: { cols: 4, rows: 2 },
      order: 80,
      load: () => import('./GoalsWidget'),
    },
  ],
};
