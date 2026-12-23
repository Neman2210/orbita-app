import type { FeatureModule, SettingsSectionDefinition } from '@/app/feature';

/** Точка подключения синхронизации: секции настроек и запуск. Наполняет задача sync. */
export const syncModule: {
  settingsSections: readonly SettingsSectionDefinition[];
  onAppStart?: FeatureModule['onAppStart'];
} = {
  settingsSections: [],
};
