import { Info, LayoutGrid, Palette, Settings2 } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

export const settingsFeature: FeatureModule = {
  id: 'settings',
  title: 'Настройки',
  path: '/settings',
  icon: Settings2,
  page: () => import('./SettingsPage'),
  settingsSections: [
    { id: 'settings.theme', title: 'Оформление', icon: Palette, order: 10, load: () => import('./ThemeSection') },
    {
      id: 'settings.screen',
      title: 'Экран «Сегодня»',
      icon: LayoutGrid,
      order: 20,
      load: () => import('./ScreenSection'),
    },
    { id: 'settings.about', title: 'О приложении', icon: Info, order: 90, load: () => import('./AboutSection') },
  ],
};
