import type { Table } from 'dexie';
import type { OrbitaDatabase } from './db';
import { newId } from './ids';
import {
  baseRecordSchema,
  entities,
  type FieldsOf,
  type InputOf,
  type OutboxRow,
  type RecordOf,
  type SyncedTable,
  type Version,
} from './schema';
import type { z } from './zod';

export class RecordNotFoundError extends Error {
  constructor(table: string, id: string) {
    super(`Запись ${id} не найдена в ${table}`);
    this.name = 'RecordNotFoundError';
  }
}

export interface ListQuery<T> {
  /** Равенство по индексированному полю. */
  where?: { field: keyof T & string; equals: string | number };
  /** Диапазон по индексированному полю, обе границы включены. */
  range?: { field: keyof T & string; from: string | number; to: string | number };
  filter?: (record: T) => boolean;
  sort?: (a: T, b: T) => number;
  includeDeleted?: boolean;
}

export interface ApplyResult<T> {
  /** Записаны локально. */
  applied: T[];
  /** Локальная версия новее или такая же. */
  skipped: number;
  /** Не прошли проверку схемой, локально ничего не изменилось. */
  rejected: { value: unknown; error: string }[];
  /** Правки, сделанные независимо на двух устройствах. */
  conflicts: { winner: 'local' | 'remote'; lost: T }[];
}

export interface RepositoryContext {
  db: OrbitaDatabase;
  /** Уже известный id устройства или промис с ним. */
  deviceId: () => string | Promise<string>;
  now: () => number;
}

/** Больше нуля, если `a` новее `b`. */
export function compareVersions(a: Version, b: Version): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
  if (a.deviceId === b.deviceId) return 0;
  return a.deviceId > b.deviceId ? 1 : -1;
}

const versionOf = ({ updatedAt, deviceId }: Version): Version => ({ updatedAt, deviceId });
export const outboxKey = (table: SyncedTable, id: string) => `${table}:${id}`;

export interface Repository<K extends SyncedTable> {
  readonly table: K;
  get(id: string): Promise<RecordOf<K> | undefined>;
  list(query?: ListQuery<RecordOf<K>>): Promise<RecordOf<K>[]>;
  create(input: InputOf<K>): Promise<RecordOf<K>>;
  update(id: string, patch: Patch<K>): Promise<RecordOf<K>>;
  /** Создаёт или обновляет запись с заранее известным id (см. `deriveId`). Удалённую возвращает. */
  upsert(id: string, input: InputOf<K>): Promise<RecordOf<K>>;
  softDelete(id: string): Promise<void>;
  restore(id: string): Promise<RecordOf<K>>;
  /** Для синхронизации: применяет записи сервера по LWW и ничего не ставит в очередь отправки. */
  applyRemote(records: readonly unknown[]): Promise<ApplyResult<RecordOf<K>>>;
}

export type Patch<K extends SyncedTable> =
  | Partial<FieldsOf<K>>
  | ((current: RecordOf<K>) => Partial<FieldsOf<K>>);

export interface RepositoryOptions<K extends SyncedTable> {
  /**
   * Вызывается в той же транзакции для версии, проигравшей в конфликте.
   * Верни поля, чтобы сохранить её отдельной записью, или `null`.
   */
  keepLosingVersion?: (lost: RecordOf<K>, won: RecordOf<K>) => { id: string; input: InputOf<K> } | null;
}

export function createRepository<K extends SyncedTable>(
  context: RepositoryContext,
  name: K,
  options: RepositoryOptions<K> = {},
): Repository<K> {
  type Item = RecordOf<K>;
  const { db } = context;
  const table = db.table<Item, string>(name);
  // Dexie и zod теряют связь ключа K с его схемой, поэтому тип восстанавливаем в одном месте.
  const fieldsSchema = entities[name].fields as unknown as z.ZodType<FieldsOf<K>, InputOf<K>>;

  const parseRecord = (value: unknown): Item => ({
    ...baseRecordSchema.parse(value),
    ...fieldsSchema.parse(value),
  });

  async function transaction<R>(deviceId: string | null, run: (deviceId: string) => Promise<R>): Promise<R> {
    const id = deviceId ?? (await context.deviceId());
    return db.transaction('rw', [table as Table, db.outbox], () => run(id));
  }

  /** Известный id берём синхронно: лишний await внутри чужой транзакции её закроет. */
  function write<R>(run: (deviceId: string) => Promise<R>): Promise<R> {
    const known = context.deviceId();
    return transaction(typeof known === 'string' ? known : null, run);
  }

  async function put(record: Item, previous: Item | undefined): Promise<Item> {
    const key = outboxKey(name, record.id);
    const pending = await db.outbox.get(key);
    const row: OutboxRow = {
      key,
      table: name,
      recordId: record.id,
      ...versionOf(record),
      base: pending ? pending.base : previous ? versionOf(previous) : null,
      queuedAt: pending?.queuedAt ?? context.now(),
      attempts: 0,
      lastError: null,
    };
    await table.put(record);
    await db.outbox.put(row);
    return record;
  }

  async function insert(id: string, input: InputOf<K>, deviceId: string): Promise<Item> {
    const now = context.now();
    const fields = fieldsSchema.parse(input);
    return put({ id, createdAt: now, updatedAt: now, deletedAt: null, deviceId, ...fields }, undefined);
  }

  async function modify(id: string, deviceId: string, change: (current: Item) => Partial<Item>): Promise<Item> {
    const current = await table.get(id);
    if (!current) throw new RecordNotFoundError(name, id);
    const next = parseRecord({
      ...current,
      ...change(current),
      id,
      createdAt: current.createdAt,
      // Часы могли отстать: правка всегда новее того, что пользователь видел.
      updatedAt: Math.max(context.now(), current.updatedAt + 1),
      deviceId,
    });
    return put(next, current);
  }

  async function applyOne(remote: Item, result: ApplyResult<Item>, deviceId: string): Promise<void> {
    const local = await table.get(remote.id);
    if (!local) {
      await table.put(remote);
      result.applied.push(remote);
      return;
    }
    const order = compareVersions(remote, local);
    const pending = await db.outbox.get(outboxKey(name, remote.id));
    const independent =
      pending !== undefined &&
      order !== 0 &&
      !(pending.base && compareVersions(remote, pending.base) <= 0) &&
      // Своя же более ранняя версия, вернувшаяся с сервера.
      !(remote.deviceId === local.deviceId && order < 0);
    const winner: Item = order > 0 ? remote : local;
    const lost: Item = order > 0 ? local : remote;

    if (order > 0) {
      await table.put(remote);
      if (pending) await db.outbox.delete(pending.key);
      result.applied.push(remote);
    } else {
      result.skipped += 1;
      // Сервер знает эту версию: повторная доставка уже не конфликт.
      if (independent) await db.outbox.update(pending.key, { base: versionOf(remote) });
    }
    if (!independent) return;

    result.conflicts.push({ winner: order > 0 ? 'remote' : 'local', lost });
    const copy = options.keepLosingVersion?.(lost, winner);
    if (copy && !(await table.get(copy.id))) await insert(copy.id, copy.input, deviceId);
  }

  return {
    table: name,
    get: (id) => table.get(id),
    async list(query = {}) {
      const { where, range, filter, sort, includeDeleted = false } = query;
      const source = where
        ? table.where(where.field).equals(where.equals)
        : range
          ? table.where(range.field).between(range.from, range.to, true, true)
          : table.toCollection();
      const records = await source
        .filter((record) => (includeDeleted || record.deletedAt === null) && (!filter || filter(record)))
        .toArray();
      return sort ? records.sort(sort) : records;
    },
    create: (input) => write((deviceId) => insert(newId(), input, deviceId)),
    update: (id, patch) =>
      write((deviceId) =>
        modify(id, deviceId, (current) => (typeof patch === 'function' ? patch(current) : patch) as Partial<Item>),
      ),
    upsert: (id, input) =>
      write(async (deviceId) => {
        if (!(await table.get(id))) return insert(id, input, deviceId);
        const fields = fieldsSchema.parse(input);
        return modify(id, deviceId, () => ({ ...fields, deletedAt: null }) as Partial<Item>);
      }),
    async softDelete(id) {
      await write((deviceId) => modify(id, deviceId, () => ({ deletedAt: context.now() }) as Partial<Item>));
    },
    restore: (id) => write((deviceId) => modify(id, deviceId, () => ({ deletedAt: null }) as Partial<Item>)),
    applyRemote(records) {
      const result: ApplyResult<Item> = { applied: [], skipped: 0, rejected: [], conflicts: [] };
      const valid: Item[] = [];
      for (const value of records) {
        try {
          valid.push(parseRecord(value));
        } catch (error) {
          result.rejected.push({ value, error: error instanceof Error ? error.message : String(error) });
        }
      }
      return write(async (deviceId) => {
        for (const record of valid) await applyOne(record, result, deviceId);
        return result;
      });
    },
  };
}
