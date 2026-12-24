import type { Table } from 'dexie';
import type { OrbitaDatabase } from './db';
import { newId } from './ids';
import { hasNewerInQuarantine, quarantine, releaseQuarantine } from './quarantine';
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
import { z } from './zod';

export class RecordNotFoundError extends Error {
  constructor(table: string, id: string) {
    super(`Запись ${id} не найдена в ${table}`);
    this.name = 'RecordNotFoundError';
  }
}

/**
 * Правка удалённой записи. Не молчим: иначе открытая заметка, удалённая на другом устройстве,
 * принимала бы текст, которого никто не увидит. Верни запись через `restore` и повтори правку.
 */
export class RecordDeletedError extends Error {
  readonly id: string;
  constructor(table: string, id: string) {
    super(`Запись ${id} в ${table} удалена`);
    this.name = 'RecordDeletedError';
    this.id = id;
  }
}

/**
 * Запись уже изменила версия приложения новее, и эта версия её не понимает. Правка старой копии стёрла бы
 * чужую, которую здесь даже не видно. Предложи обновить приложение; текст заметки сохрани новой записью.
 */
export class RecordOutdatedError extends Error {
  constructor(table: string, id: string) {
    super(`Запись ${id} в ${table} изменена в более новой версии приложения`);
    this.name = 'RecordOutdatedError';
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
  /** Не прошли проверку схемой. Лежат в `quarantine`, курсор можно двигать. */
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

const incomingSchema = z.looseObject({
  base: z.object({ updatedAt: z.number(), deviceId: z.string() }).nullish(),
});

const versionOf = ({ updatedAt, deviceId }: Version): Version => ({ updatedAt, deviceId });
export const outboxKey = (table: SyncedTable, id: string) => `${table}:${id}`;

export interface Repository<K extends SyncedTable> {
  readonly table: K;
  get(id: string): Promise<RecordOf<K> | undefined>;
  list(query?: ListQuery<RecordOf<K>>): Promise<RecordOf<K>[]>;
  create(input: InputOf<K>): Promise<RecordOf<K>>;
  /**
   * `RecordNotFoundError`, если записи нет, `RecordDeletedError`, если она удалена.
   * Любая правка: `RecordOutdatedError`, если запись изменена версией приложения новее.
   *
   * `at` у правок: когда владелец решил, если запись дошла до базы позже (отметка в виджете iPhone). Версия получает
   * это время, поэтому более новая правка с другого устройства побеждает. Новее ли оно здешней версии, проверь сам.
   */
  update(id: string, patch: Patch<K>, at?: number): Promise<RecordOf<K>>;
  /** Создаёт или обновляет запись с заранее известным id (см. `deriveId`). Удалённую возвращает. */
  upsert(id: string, input: InputOf<K>, at?: number): Promise<RecordOf<K>>;
  /** Повторное удаление ничего не меняет. */
  softDelete(id: string, at?: number): Promise<void>;
  restore(id: string): Promise<RecordOf<K>>;
  /**
   * Для синхронизации: применяет записи сервера по LWW и ничего не ставит в очередь отправки.
   * У записи может быть поле `base` (см. `outbox.outgoing`): по нему видно, что правка сделана поверх нашей.
   */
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
  /** Что записать, когда версия сервера победила здешнюю. Версию записи менять нельзя. */
  adoptRemote?: (remote: RecordOf<K>, local: RecordOf<K>) => RecordOf<K>;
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

  // Обе схемы пропускают незнакомые поля дальше, поэтому они переживают и приём, и правку.
  const parseRecord = (value: unknown): Item => ({
    ...fieldsSchema.parse(value),
    ...baseRecordSchema.parse(value),
  });

  async function transaction<R>(deviceId: string | null, run: (deviceId: string) => Promise<R>): Promise<R> {
    const id = deviceId ?? (await context.deviceId());
    return step(() => run(id));
  }

  /**
   * Вложенная транзакция. Dexie теряет свою транзакцию после цепочки обычных async-функций,
   * а её собственный промис возвращает нас обратно. Поэтому пачка записей идёт такими шагами.
   */
  const step = <R>(run: () => Promise<R>) =>
    db.transaction('rw', [table as Table, db.outbox, db.quarantine], run);

  /** Известный id берём синхронно: лишний await внутри чужой транзакции её закроет. */
  function write<R>(run: (deviceId: string) => Promise<R>): Promise<R> {
    const known = context.deviceId();
    return transaction(typeof known === 'string' ? known : null, run);
  }

  async function put(record: Item, previous: Item | undefined): Promise<Item> {
    const key = outboxKey(name, record.id);
    if (await hasNewerInQuarantine(db, name, record.id, previous?.updatedAt ?? 0)) {
      throw new RecordOutdatedError(name, record.id);
    }
    const pending = await db.outbox.get(key);
    const row: OutboxRow = {
      key,
      table: name,
      recordId: record.id,
      ...versionOf(record),
      base: pending ? pending.base : previous ? versionOf(previous) : null,
      queuedAt: pending?.queuedAt ?? context.now(),
      attempts: 0,
      failedAt: null,
      lastError: null,
    };
    await table.put(record);
    await db.outbox.put(row);
    return record;
  }

  async function insert(id: string, input: InputOf<K>, deviceId: string, now = context.now()): Promise<Item> {
    const fields = fieldsSchema.parse(input);
    return put({ ...fields, id, createdAt: now, updatedAt: now, deletedAt: null, deviceId }, undefined);
  }

  async function modify(id: string, deviceId: string, change: (current: Item) => Partial<Item>, now = context.now()): Promise<Item> {
    const current = await table.get(id);
    if (!current) throw new RecordNotFoundError(name, id);
    const next = parseRecord({
      ...current,
      ...change(current),
      id,
      createdAt: current.createdAt,
      // Часы могли отстать: правка всегда новее того, что пользователь видел.
      updatedAt: Math.max(now, current.updatedAt + 1),
      deviceId,
    });
    return put(next, current);
  }

  /** Версия с сервера, которую мы уже видели: у своей неотправленной правки это версия, поверх которой она сделана. */
  async function lastKnown(id: string): Promise<number> {
    const pending = await db.outbox.get(outboxKey(name, id));
    return pending?.base?.updatedAt ?? (await table.get(id))?.updatedAt ?? 0;
  }

  async function applyOne(
    { record: remote, base }: { record: Item; base: Version | null },
    result: ApplyResult<Item>,
    deviceId: string,
  ): Promise<void> {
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
      // Обе версии с одного устройства: его правки идут друг за другом. Своя прежняя версия вернулась
      // с сервера, или здесь лежит старая версия из резервной копии.
      remote.deviceId !== local.deviceId &&
      // Правка сделана поверх нашей версии: сервер её принял, потерялось только подтверждение.
      !(base && compareVersions(base, local) === 0);
    const winner: Item = order > 0 ? remote : local;
    const lost: Item = order > 0 ? local : remote;

    if (order > 0) {
      await table.put(options.adoptRemote?.(remote, local) ?? remote);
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
    update: (id, patch, at) =>
      write((deviceId) =>
        modify(
          id,
          deviceId,
          (current) => {
            if (current.deletedAt !== null) throw new RecordDeletedError(name, id);
            return (typeof patch === 'function' ? patch(current) : patch) as Partial<Item>;
          },
          at,
        ),
      ),
    upsert: (id, input, at) =>
      write(async (deviceId) => {
        if (!(await table.get(id))) return insert(id, input, deviceId, at);
        const fields = fieldsSchema.parse(input);
        return modify(id, deviceId, () => ({ ...fields, deletedAt: null }) as Partial<Item>, at);
      }),
    async softDelete(id, at = context.now()) {
      await write(async (deviceId) => {
        if ((await table.get(id))?.deletedAt) return;
        await modify(id, deviceId, () => ({ deletedAt: at }) as Partial<Item>, at);
      });
    },
    restore: (id) => write((deviceId) => modify(id, deviceId, () => ({ deletedAt: null }) as Partial<Item>)),
    applyRemote(records) {
      const result: ApplyResult<Item> = { applied: [], skipped: 0, rejected: [], conflicts: [] };
      const valid: { record: Item; base: Version | null }[] = [];
      for (const value of records) {
        try {
          const { base, ...record } = incomingSchema.parse(value);
          valid.push({ record: parseRecord(record), base: base ?? null });
        } catch (error) {
          result.rejected.push({ value, error: error instanceof Error ? error.message : String(error) });
        }
      }
      return write(async (deviceId) => {
        for (const item of valid) {
          await step(() => applyOne(item, result, deviceId));
          await step(() => releaseQuarantine(db, name, item.record));
        }
        for (const { value, error } of result.rejected) {
          await step(async () => {
            const id = incomingSchema.safeParse(value).data?.id;
            const known = typeof id === 'string' ? await lastKnown(id) : 0;
            await quarantine(db, name, value, error, context.now(), known);
          });
        }
        return result;
      });
    },
  };
}
