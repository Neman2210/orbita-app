import type { Table } from 'dexie';
import { useLive } from './live';
import type { CacheRow, JsonValue } from './schema';

/** Кеш раздела по ключам. Только на этом устройстве, в очередь и резервную копию не попадает. */
export function createCache(table: Table<CacheRow, string>) {
  const get = (key: string): Promise<CacheRow | undefined> => table.get(key);
  return {
    get,
    put: async (key: string, data: JsonValue, fetchedAt = Date.now()): Promise<void> => {
      await table.put({ key, data, fetchedAt });
    },
    clear: (): Promise<void> => table.clear(),
    /** `undefined`, пока читается, `null`, если в кеше пусто. */
    useEntry: (key: string): CacheRow | null | undefined => useLive(async () => (await get(key)) ?? null, [key]),
  };
}
