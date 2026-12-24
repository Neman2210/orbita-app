import { syncedTables, z, type BaseRecord, type OutboxRow } from '@/data';
import { newId } from '@/data/ids';
import type { DataStore } from '@/data/store';
import type { SyncProblem } from './protocol';

/** Учётная запись, с которой связаны данные устройства. Остаётся и после выхода. */
export interface Account {
  id: string;
  email: string;
}

export interface LinkedAccount extends Account {
  /** Поколение привязки: новое при каждой смене записи или очистке. По одному `id` не видно A → B → A. */
  link: string;
}

export interface LastRun {
  /** Последняя удачная синхронизация. */
  at: number | null;
  problem: SyncProblem | null;
}

const accountSchema = z.object({ id: z.string(), email: z.string(), link: z.string().default('') });
const lastRunSchema = z.object({
  at: z.number().nullable(),
  problem: z.enum(['offline', 'expired', 'setup', 'project', 'credentials', 'busy', 'server', 'device']).nullable(),
});

const read = async (store: DataStore, key: string): Promise<unknown> => (await store.db.syncState.get(key))?.value;

export const readAccount = async (store: DataStore): Promise<LinkedAccount | null> =>
  accountSchema.safeParse(await read(store, 'account')).data ?? null;

export const readLastRun = async (store: DataStore): Promise<LastRun> =>
  lastRunSchema.safeParse(await read(store, 'lastRun')).data ?? { at: null, problem: null };

export const readCursor = async (store: DataStore): Promise<number> => {
  const value = await read(store, 'cursor');
  return typeof value === 'number' ? value : 0;
};

export const writeCursor = (store: DataStore, value: number) => store.db.syncState.put({ key: 'cursor', value });
export const writeLastRun = (store: DataStore, value: LastRun) =>
  store.db.syncState.put({ key: 'lastRun', value: { ...value } });

/** Данные устройства при входе в другую учётную запись. */
export type LinkMode =
  /** Первый вход или та же запись. */
  | 'keep'
  /** Отправить всё здешнее в новую запись. */
  | 'merge'
  /** Убрать здешнее и взять данные новой записи. */
  | 'replace';

/** Связывает устройство с учётной записью одной транзакцией. */
export const linkAccount = (store: DataStore, account: Account, mode: LinkMode): Promise<void> =>
  store.atomically(async () => {
    const { db } = store;
    const previous = await readAccount(store);
    const link = mode === 'keep' && previous?.id === account.id ? previous.link : newId();
    if (mode === 'replace') {
      for (const table of syncedTables) await db.table(table).clear();
      await db.outbox.clear();
      await db.quarantine.clear();
      await db.syncState.clear();
    }
    if (mode === 'merge') {
      // Новый сервер не видел ни одной версии: отправляется всё, приём начинается сначала.
      for (const table of syncedTables) {
        const records = (await db.table(table).toArray()) as BaseRecord[];
        await db.outbox.bulkPut(records.map((record) => queued(table, record, null)));
      }
      await db.syncState.bulkDelete(['cursor', 'lastRun']);
    }
    await db.syncState.put({ key: 'account', value: { id: account.id, email: account.email, link } });
  });

/** Строка очереди для записи, которая попала в базу не через `repos`. */
export const queued = (
  table: OutboxRow['table'],
  { id, updatedAt, deviceId }: BaseRecord,
  base: OutboxRow['base'],
): OutboxRow => ({
  key: `${table}:${id}`,
  table,
  recordId: id,
  updatedAt,
  deviceId,
  base,
  queuedAt: updatedAt,
  attempts: 0,
  failedAt: null,
  lastError: null,
});

export interface Queue {
  /** Отправятся сами. */
  waiting: number;
  /** Сервер отклонил, повтор позже. */
  rejected: number;
  rejectedWhy: string | null;
  /** Записи, которые поймёт только версия приложения новее. */
  outdated: number;
}

export async function readQueue(store: DataStore): Promise<Queue> {
  // Оба чтения начинаются сразу: после первого await живой запрос может потерять слежение за вторым.
  const [keys, all] = await Promise.all([store.db.quarantine.toCollection().primaryKeys(), store.db.outbox.toArray()]);
  const held = new Set(keys);
  const rows = all.filter(({ key }) => !held.has(key));
  const rejected = rows.filter(({ lastError }) => lastError !== null);
  return {
    waiting: rows.length - rejected.length,
    rejected: rejected.length,
    rejectedWhy: rejected[0]?.lastError ?? null,
    outdated: held.size,
  };
}
