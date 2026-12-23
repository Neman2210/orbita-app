import { Sun } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

export const todayFeature: FeatureModule = {
  id: 'today',
  title: 'Сегодня',
  path: '/today',
  icon: Sun,
  page: () => import('./TodayPage'),
  widgets: [
    {
      id: 'today.date',
      title: 'Дата',
      description: 'Число, время и сколько дня прошло',
      size: { cols: 5, rows: 3 },
      order: 10,
      required: true,
      load: () => import('./DateWidget'),
    },
    {
      id: 'today.top3',
      title: 'Топ-3',
      description: 'Три главных дела на день',
      size: { cols: 4, rows: 3 },
      order: 20,
      load: () => import('./Top3Widget'),
    },
    {
      id: 'today.plan',
      title: 'План дня',
      description: 'Дела по часам',
      size: { cols: 4, rows: 4 },
      order: 40,
      load: () => import('./PlanWidget'),
    },
    {
      id: 'today.inbox',
      title: 'Разгрузи голову',
      description: 'Мысли, которые разложатся по плану',
      size: { cols: 4, rows: 2 },
      order: 70,
      load: () => import('./InboxWidget'),
    },
  ],
};
