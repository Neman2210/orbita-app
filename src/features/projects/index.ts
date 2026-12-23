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
      id: 'projects.stats',
      title: 'Проекты',
      description: 'Цифры YouTube и GitHub',
      size: { cols: 7, rows: 2 },
      order: 100,
      load: () => import('./ProjectsWidget'),
    },
  ],
};
