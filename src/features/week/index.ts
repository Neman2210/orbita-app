import { CalendarRange } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

export const weekFeature: FeatureModule = {
  id: 'week',
  title: 'Неделя',
  path: '/week',
  icon: CalendarRange,
  page: () => import('./WeekPage'),
};
