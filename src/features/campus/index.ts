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
      id: 'campus-next',
      title: 'Кампус',
      description: 'Ближайшие занятия, экзамены и дедлайны',
      sizes: ['S', 'M', 'L', 'XL'],
      defaultSize: { desktop: 'M', phone: 'M' },
      order: 50,
      load: () => import('./CampusWidget'),
    },
  ],
};
