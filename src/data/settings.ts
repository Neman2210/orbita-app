import { useCallback } from 'react';
import { deriveId } from './ids';
import { useLive } from './live';
import type { JsonValue } from './schema';
import type { DataStore } from './store';
import type { z } from './zod';

/** Описание настройки. Раздел объявляет свои сам, общий файл менять не нужно. */
export interface SettingDefinition<T extends JsonValue> {
  /** С префиксом раздела: `today.hiddenWidgets`. */
  key: string;
  schema: z.ZodType<T>;
  fallback: T;
  /** `synced`: одинаковая на всех устройствах. `device`: только на этом. */
  scope: 'synced' | 'device';
}

export const defineSetting = <T extends JsonValue>(definition: SettingDefinition<T>) => definition;

export const settingId = (key: string) => deriveId('settings', key);

export function createSettings(store: DataStore) {
  async function read<T extends JsonValue>(setting: SettingDefinition<T>): Promise<T> {
    const row =
      setting.scope === 'synced'
        ? await store.repos.settings.get(settingId(setting.key))
        : await store.db.deviceSettings.get(setting.key);
    const deleted = row && 'deletedAt' in row && row.deletedAt !== null;
    const parsed = setting.schema.safeParse(row && !deleted ? row.value : undefined);
    return parsed.success ? parsed.data : setting.fallback;
  }

  async function write<T extends JsonValue>(setting: SettingDefinition<T>, value: T): Promise<void> {
    const { key } = setting;
    if (setting.scope === 'synced') await store.repos.settings.upsert(settingId(key), { key, value });
    else await store.db.deviceSettings.put({ key, value });
  }

  /** Правка от последнего сохранённого значения. Быстрые правки подряд не затирают друг друга. */
  const update = <T extends JsonValue>(setting: SettingDefinition<T>, change: (current: T) => T): Promise<void> =>
    store.atomically(async () => write(setting, change(await read(setting))));

  /** `undefined`, пока значение читается. */
  function useSetting<T extends JsonValue>(
    setting: SettingDefinition<T>,
  ): [T | undefined, (value: T) => Promise<void>] {
    const value = useLive(() => read(setting), [setting]);
    const save = useCallback((next: T) => write(setting, next), [setting]);
    return [value, save];
  }

  return { getSetting: read, setSetting: write, updateSetting: update, useSetting };
}
