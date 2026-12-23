import { Info, LayoutGrid, Palette, Settings2 } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

export const settingsFeature: FeatureModule = {
  id: 'settings',
  title: 'Настройки',
  path: '/settings',
  icon: Settings2,
  page: () => import('./SettingsPage'),
  settingsSections: [
    { id: 'settings.theme', title: 'Цвет', icon: Palette, order: 10, load: () => import('./ThemeSection') },
    {
      id: 'settings.widgets',
      title: 'Виджеты на экране «Сегодня»',
      icon: LayoutGrid,
      order: 20,
      load: () => import('@/app/widgets/WidgetToggles'),
    },
    { id: 'settings.about', title: 'О приложении', icon: Info, order: 90, load: () => import('./AboutSection') },
  ],
};
