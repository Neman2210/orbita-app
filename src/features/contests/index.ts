import { Trophy } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

export const contestsFeature: FeatureModule = {
  id: 'contests',
  title: 'Конкурсы',
  path: '/contests',
  icon: Trophy,
  page: () => import('./ContestsPage'),
  widgets: [
    {
      id: 'contests-next',
      title: 'Конкурсы',
      description: 'Ближайшие сроки сохранённых и новые находки',
      sizes: ['S', 'M', 'L', 'XL'],
      defaultSize: { desktop: 'S', phone: 'S' },
      order: 85,
      load: () => import('./ContestsWidget'),
    },
  ],
  settingsSections: [
    { id: 'contests.search', title: 'Конкурсы', icon: Trophy, order: 60, load: () => import('./ContestsSection') },
  ],
  /** Закрывшееся за ночь уходит из списка, сроки попадают в «Сегодня». В сеть приложение при этом не идёт. */
  onAppStart: async () => (await import('./start')).prepare(),
};
