import { ChartNoAxesColumn } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

export const projectsFeature: FeatureModule = {
  id: 'projects',
  title: 'Проекты',
  path: '/projects',
  icon: ChartNoAxesColumn,
  page: () => import('./ProjectsPage'),
  widgets: [
    {
      id: 'projects-stats',
      title: 'Проекты',
      description: 'Цифры YouTube и GitHub',
      sizes: ['S', 'M', 'L', 'XL'],
      defaultSize: { desktop: 'XL', phone: 'S' },
      order: 90,
      load: () => import('./ProjectsWidget'),
    },
  ],
  settingsSections: [
    { id: 'projects.keys', title: 'Ключи проектов', icon: ChartNoAxesColumn, order: 70, load: () => import('./KeysSection') },
  ],
  /** Записывает цифры дня. Без проектов в сеть ничего не идёт. */
  onAppStart: async () => (await import('./start')).start(),
};
