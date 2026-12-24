import { baseRecordSchema, entities, syncedTables, withoutErasedText, z, type BaseRecord, type SyncedTable, type Version } from '@/data';
import type { DataStore } from '@/data/store';
import { queued } from './state';

const format = 'orbita-backup';
const version = 1;

export interface Backup {
  createdAt: number;
  records: { table: SyncedTable; record: BaseRecord }[];
  /** Записи, которые эта версия приложения не понимает. */
  unknown: number;
}

export type ReadResult = { ok: true; backup: Backup } | { ok: false; message: string };

/**
 * Все синхронизируемые таблицы вместе с отметками об удалении: без них восстановление на другом устройстве
 * вернуло бы удалённое. Кеши, вход, ключи и очередь сюда не входят, у удалённых навсегда заметок нет текста.
 */
export async function createBackup(store: DataStore, appVersion: string, now = Date.now()): Promise<string> {
  const tables = await store.atomically(async () => {
    const all: Partial<Record<SyncedTable, BaseRecord[]>> = {};
    for (const table of syncedTables) {
      all[table] = ((await store.db.table(table).toArray()) as BaseRecord[]).map((record) => withoutErasedText(table, record));
    }
    return all;
  });
  return JSON.stringify({ format, version, createdAt: now, appVersion, tables });
}

/**
 * 2100 год. Позже это не сбитые часы, а повреждённый файл: такую дату не показать, а запись с `updatedAt`
 * у края целых чисел потом не поправить. Граница не зависит от здешних часов, они тоже могут врать.
 */
const latestTime = Date.UTC(2100, 0, 1);
const timeFields = ['createdAt', 'updatedAt', 'deletedAt', 'trashedAt', 'doneAt', 'archivedAt'];
const isImplausible = (value: unknown) => typeof value === 'number' && value > latestTime;
const implausibleTime: ReadResult = {
  ok: false,
  message: 'В копии есть даты позже 2100 года: файл повреждён или изменён. Ничего не восстановлено.',
};

const envelope = z.object({
  format: z.literal(format),
  version: z.number().int().positive(),
  createdAt: z.number().int().nonnegative(),
  tables: z.record(z.string(), z.array(z.unknown())),
});
const newerEnvelope = z.object({ format: z.literal(format), version: z.number().int().gt(version) });

/** Проверяет файл и каждую запись. В базе ничего не меняет. */
export function readBackup(text: string): ReadResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, message: 'Файл повреждён или это не копия «Орбиты».' };
  }
  if (newerEnvelope.safeParse(json).success) {
    return { ok: false, message: 'Копию сделала более новая версия «Орбиты». Обнови приложение и открой файл снова.' };
  }
  const parsed = envelope.safeParse(json);
  if (!parsed.success) return { ok: false, message: 'Это не копия «Орбиты», или файл повреждён.' };

  const { createdAt, tables } = parsed.data;
  if (isImplausible(createdAt)) return implausibleTime;
  const records: Backup['records'] = [];
  const seen = new Set<string>();
  const total = Object.values(tables).reduce((sum, rows) => sum + rows.length, 0);
  for (const table of syncedTables) {
    for (const value of tables[table] ?? []) {
      const base = baseRecordSchema.safeParse(value);
      if (!base.success || !entities[table].fields.safeParse(value).success) continue;
      if (timeFields.some((field) => isImplausible((value as Record<string, unknown>)[field]))) return implausibleTime;
      const key = `${table}:${base.data.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      records.push({ table, record: value as BaseRecord });
    }
  }
  return { ok: true, backup: { createdAt, records, unknown: total - records.length } };
}

/** Что произойдёт с записью из копии. */
type Fate =
  | 'added'
  /** В копии версия новее. */
  | 'updated'
  | 'same'
  /** Здесь версия новее, она и останется. */
  | 'kept'
  /** Удалена здесь после копии. */
  | 'deleted'
  /** В копии она уже удалена, здесь её и не было. */
  | 'gone';

const compare = (a: Version, b: Version): number =>
  a.updatedAt - b.updatedAt || (a.deviceId === b.deviceId ? 0 : a.deviceId > b.deviceId ? 1 : -1);

function fateOf(record: BaseRecord, local: BaseRecord | undefined): Fate {
  if (!local) return record.deletedAt === null ? 'added' : 'gone';
  const order = compare(record, local);
  if (order > 0) return 'updated';
  if (order === 0) return 'same';
  return local.deletedAt !== null && record.deletedAt === null ? 'deleted' : 'kept';
}

export type TablePreview = { table: SyncedTable } & Record<Fate, number>;

async function plan(store: DataStore, { records }: Backup) {
  const all: { table: SyncedTable; record: BaseRecord; local: BaseRecord | undefined; fate: Fate }[] = [];
  for (const table of syncedTables) {
    const own = records.filter((item) => item.table === table).map(({ record }) => record);
    const locals = (await store.db.table(table).bulkGet(own.map(({ id }) => id))) as (BaseRecord | undefined)[];
    own.forEach((record, index) => all.push({ table, record, local: locals[index], fate: fateOf(record, locals[index]) }));
  }
  return all;
}

/** Что изменит импорт, по таблицам. Таблицы без записей не показываются. */
export async function previewBackup(store: DataStore, backup: Backup): Promise<TablePreview[]> {
  const result = new Map<SyncedTable, TablePreview>();
  for (const { table, fate } of await plan(store, backup)) {
    const row = result.get(table) ?? { table, added: 0, updated: 0, same: 0, kept: 0, deleted: 0, gone: 0 };
    row[fate] += 1;
    result.set(table, row);
  }
  return [...result.values()];
}

/**
 * Импорт одной транзакцией: всё или ничего. Более новая здешняя правка остаётся, а неотправленный текст заметки,
 * который копия перекрыла, сохраняется рядом. Принятое уходит в очередь: на сервере его может не быть.
 * `reviveDeleted`: вернуть то, что удалили после копии.
 */
export const importBackup = (store: DataStore, backup: Backup, { reviveDeleted }: { reviveDeleted: boolean }): Promise<void> =>
  store.atomically(async () => {
    const { db } = store;
    for (const { table, record, local, fate } of await plan(store, backup)) {
      if (fate === 'deleted' && reviveDeleted) {
        // Имя таблицы и поля проверены вместе в readBackup, но связь между ними TypeScript здесь не видит.
        const repository = store.repos[table] as { upsert: (id: string, input: unknown) => Promise<unknown> };
        await repository.upsert(record.id, record);
      }
      if (fate !== 'added' && fate !== 'updated' && fate !== 'gone') continue;
      const key = `${table}:${record.id}`;
      const pending = await db.outbox.get(key);
      const base = pending ? pending.base : local ? { updatedAt: local.updatedAt, deviceId: local.deviceId } : null;
      const { applied } = await store.applyRemote(table, [record]);
      if (applied.length > 0) await db.outbox.put(queued(table, record, base));
    }
  });
