import { Archive, RefreshCw } from 'lucide-react';
import type { AppServices, FeatureModule, SettingsSectionDefinition } from '@/app/feature';

/** Точка подключения синхронизации: секции настроек и запуск. Всё остальное грузится лениво. */
export const syncModule: {
  settingsSections: readonly SettingsSectionDefinition[];
  onAppStart?: FeatureModule['onAppStart'];
  whenFresh: AppServices['whenFresh'];
} = {
  settingsSections: [
    { id: 'sync.account', title: 'Синхронизация', icon: RefreshCw, order: 82, load: () => import('./ui/SyncSection') },
    { id: 'sync.backup', title: 'Резервная копия', icon: Archive, order: 84, load: () => import('./ui/BackupSection') },
  ],
  onAppStart: async () => (await import('./app')).startSync(),
  whenFresh: async (signal) => (await import('./app')).runtime.whenFresh(signal),
};
