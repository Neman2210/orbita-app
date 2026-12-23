import { GraduationCap } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

export const campusFeature: FeatureModule = {
  id: 'campus',
  title: 'Кампус',
  path: '/campus',
  icon: GraduationCap,
  page: () => import('./CampusPage'),
  widgets: [
    {
      id: 'campus.deadlines',
      title: 'Кампус',
      description: 'Дедлайны, задания и новые уведомления',
      size: { cols: 4, rows: 2 },
      order: 50,
      load: () => import('./CampusWidget'),
    },
  ],
};
