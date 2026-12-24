import { GraduationCap } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

/** Вошёл ли владелец и насколько свежи расписание и сроки. Нужно снимку виджетов iPhone. */
export { readFreshness as readCampusFreshness, type CampusFreshness } from './state';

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
    {
      id: 'campus-lesson',
      title: 'Следующая пара',
      description: 'Ближайшее занятие или экзамен',
      sizes: ['S'],
      defaultSize: { desktop: 'S', phone: 'S' },
      order: 51,
      load: () => import('./NextLessonWidget'),
      windowOnly: true,
    },
    {
      id: 'campus-schedule',
      title: 'Расписание',
      description: 'Занятия и экзамены на неделю, без сроков сдачи',
      sizes: ['M', 'L', 'XL'],
      defaultSize: { desktop: 'L', phone: 'M' },
      order: 52,
      load: () => import('./ScheduleWidget'),
      windowOnly: true,
    },
  ],
  settingsSections: [
    { id: 'campus', title: 'Кампус', icon: GraduationCap, order: 50, load: () => import('./SettingsSection') },
  ],
  onAppStart: async () => (await import('./service')).startCampus(),
};
