import { AppWindow, Rocket } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';
import { detectPlatform } from '@/platform';

export const launcherFeature: FeatureModule = {
  id: 'launcher',
  title: 'Запуск',
  path: '/launcher',
  icon: Rocket,
  page: () => import('./LauncherPage'),
  widgets: [
    {
      id: 'launcher-quick',
      title: 'Быстрый запуск',
      description: 'Приложения по одной кнопке',
      sizes: ['S', 'M', 'L'],
      defaultSize: { desktop: 'S', phone: 'S' },
      order: 30,
      load: () => import('./LauncherWidget'),
    },
  ],
  // Автозапуск и трей есть только в Windows, на iPhone секция была бы пустой.
  settingsSections:
    detectPlatform() === 'electron'
      ? [
          {
            id: 'launcher.desktop',
            title: 'Приложение на ПК',
            icon: AppWindow,
            order: 40,
            load: () => import('./DesktopSection'),
          },
        ]
      : [],
};

/** Для мини-чата: новый ярлык встаёт последним. Лениво, чтобы модель не попала в стартовый JS. */
export const loadAddItem = async () => (await import('./model')).addItem;
