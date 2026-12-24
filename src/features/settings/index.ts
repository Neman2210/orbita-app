import { AppWindowMac, Info, LayoutGrid, Palette, Settings2 } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';
import { detectPlatform } from '@/platform';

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
    // Рабочий стол есть только в Windows.
    ...(detectPlatform() === 'electron'
      ? [
          {
            id: 'settings.desktop-widgets',
            title: 'Виджеты на рабочем столе',
            icon: AppWindowMac,
            order: 25,
            load: () => import('./DesktopWidgetsSection'),
          },
        ]
      : []),
    { id: 'settings.about', title: 'О приложении', icon: Info, order: 90, load: () => import('./AboutSection') },
  ],
};
