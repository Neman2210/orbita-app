import { GraduationCap } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

/** `null`: владелец не входил в кампус на этом устройстве. Нужно снимку виджетов iPhone. */
export { readStatus as readCampusStatus } from './state';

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
    {
      id: 'campus-tasks',
      title: 'Задания кампуса',
      description: 'Что сдать: просроченное, ближайшее и без срока',
      sizes: ['S', 'M', 'L'],
      defaultSize: { desktop: 'M', phone: 'M' },
      order: 55,
      load: () => import('./TasksWidget'),
    },
  ],
  settingsSections: [
    { id: 'campus', title: 'Кампус', icon: GraduationCap, order: 50, load: () => import('./SettingsSection') },
  ],
  onAppStart: async () => (await import('./service')).startCampus(),
};
