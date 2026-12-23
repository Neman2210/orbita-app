import type { OrbitaDatabase } from './db';
import type { CampusCacheRow, JsonValue } from './schema';

/** Кеш страниц кампуса. Только на этом устройстве. */
export const createCampusCache = (db: OrbitaDatabase) => ({
  get: (key: string): Promise<CampusCacheRow | undefined> => db.campusCache.get(key),
  put: async (key: string, data: JsonValue, fetchedAt = Date.now()) => {
    await db.campusCache.put({ key, data, fetchedAt });
  },
  clear: () => db.campusCache.clear(),
});
