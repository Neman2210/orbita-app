import { Sun } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';
import { getPlatform } from '@/platform';

export const todayFeature: FeatureModule = {
  id: 'today',
  title: 'Сегодня',
  path: '/today',
  icon: Sun,
  page: () => import('./TodayPage'),
  widgets: [
    {
      id: 'today-date',
      title: 'Дата',
      description: 'Число, время и сколько дня прошло',
      sizes: ['S', 'M', 'L', 'XL'],
      defaultSize: { desktop: 'L', phone: 'M' },
      order: 10,
      required: true,
      load: () => import('./DateWidget'),
    },
    {
      id: 'today-top3',
      title: 'Топ-3',
      description: 'Три главных дела на день',
      sizes: ['S', 'M', 'L'],
      defaultSize: { desktop: 'M', phone: 'M' },
      order: 20,
      load: () => import('./Top3Widget'),
    },
    {
      id: 'today-plan',
      title: 'План дня',
      description: 'Дела по часам',
      sizes: ['S', 'M', 'L', 'XL'],
      defaultSize: { desktop: 'L', phone: 'M' },
      order: 60,
      load: () => import('./PlanWidget'),
    },
    {
      id: 'today-inbox',
      title: 'Разгрузи голову',
      description: 'Мысли, которые разложатся по плану',
      sizes: ['S', 'M', 'L'],
      defaultSize: { desktop: 'S', phone: 'S' },
      order: 70,
      load: () => import('./InboxWidget'),
    },
  ],
  /** Виджеты экрана «Домой» есть только на iPhone: в других местах этот код не загружается. */
  onAppStart: async ({ whenFresh }) => {
    const { phoneWidgets } = getPlatform();
    if (phoneWidgets) (await import('./phoneWidgets/publish')).startPublishing(phoneWidgets, whenFresh);
  },
};
