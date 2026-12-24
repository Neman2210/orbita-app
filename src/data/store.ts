import { createDatabase, type OrbitaDatabase } from './db';
import { eraseDeletedNotes, keepTextForUndo } from './erase';
import { deriveId, newId } from './ids';
import { createOutbox, type Outbox } from './outbox';
import { quarantine } from './quarantine';
import { createRepository, type ApplyResult, type Repository, type RepositoryContext } from './repository';
import { syncedTables, type BaseRecord, type InputOf, type JsonValue, type Note, type SyncedTable } from './schema';

export type Repositories = { [K in SyncedTable]: Repository<K> };

export interface DataStore {
  db: OrbitaDatabase;
  repos: Repositories;
  outbox: Outbox;
  /** Несколько изменений одной транзакцией: либо все, либо ни одного. Внутри только вызовы `repos`. */
  atomically: <R>(run: () => Promise<R>) => Promise<R>;
  deviceId(): Promise<string>;
  /**
   * Приём для синхронизации, когда имя таблицы пришло с сервера. Незнакомая таблица не ошибка:
   * её записи ждут обновления приложения в `quarantine`.
   */
  applyRemote(table: string, records: readonly unknown[]): Promise<ApplyResult<BaseRecord>>;
  /** Пробует применить отложенные записи ещё раз. Вызывается при каждом запуске приложения. */
  retryQuarantine: () => Promise<void>;
  /** Стирает текст заметок, удалённых навсегда больше часа назад. Зови при запуске и время от времени. */
  eraseDeletedNotes: () => Promise<void>;
}

const deviceIdKey = 'device.id';

/** Каждое хранилище независимо: тесты синхронизации создают два и сводят их между собой. */
export function createDataStore(
  options: { db?: OrbitaDatabase; now?: () => number } = {},
): DataStore {
  const db = options.db ?? createDatabase();
  let knownDeviceId: string | undefined;
  let loading: Promise<string> | undefined;

  const deviceId = () => {
    loading ??= db
      .transaction('rw', db.deviceSettings, async () => {
        const saved = await db.deviceSettings.get(deviceIdKey);
        if (typeof saved?.value === 'string') return saved.value;
        const created = newId();
        await db.deviceSettings.put({ key: deviceIdKey, value: created });
        return created;
      })
      .then(
        (id) => (knownDeviceId = id),
        (error: unknown) => {
          loading = undefined;
          throw error;
        },
      );
    return loading;
  };

  const context: RepositoryContext = {
    db,
    deviceId: () => knownDeviceId ?? deviceId(),
    now: options.now ?? Date.now,
  };

  const repos = Object.fromEntries(
    syncedTables.map((table) => [
      table,
      table === 'notes'
        ? createRepository(context, 'notes', { keepLosingVersion: keepNoteCopy, adoptRemote: keepTextForUndo })
        : createRepository(context, table),
    ]),
  ) as unknown as Repositories;

  const isKnown = (table: string): table is SyncedTable => (syncedTables as string[]).includes(table);

  async function applyRemote(table: string, records: readonly unknown[]): Promise<ApplyResult<BaseRecord>> {
    if (isKnown(table)) return repos[table].applyRemote(records);
    const error = `Незнакомая таблица ${table}`;
    await db.transaction('rw', db.quarantine, async () => {
      for (const raw of records) {
        // Своя вложенная транзакция на шаг: см. `step` в repository.ts.
        await db.transaction('rw', db.quarantine, () => quarantine(db, table, raw, error, context.now()));
      }
    });
    return { applied: [], skipped: 0, rejected: records.map((value) => ({ value, error })), conflicts: [] };
  }

  return {
    db,
    repos,
    applyRemote,
    async retryQuarantine() {
      const waiting = await db.quarantine.toArray();
      // Понятая запись сама уходит из карантина, остальные остаются на месте.
      for (const { table, raw } of waiting) if (isKnown(table)) await repos[table].applyRemote([raw]);
    },
    eraseDeletedNotes: async () => eraseDeletedNotes(db, context.now(), await deviceId()),
    outbox: createOutbox(db, context.now),
    async atomically(run) {
      await context.deviceId();
      return db.transaction('rw', db.tables, run);
    },
    deviceId,
  };
}

/** Текст проигравшей заметки не теряется. id выводится из версии, поэтому копия не задвоится. */
function keepNoteCopy(lost: Note, won: Note): { id: string; input: InputOf<'notes'> } | null {
  const sameText = lost.title === won.title && sameJson(lost.content, won.content);
  if (sameText || lost.deletedAt !== null) return null;
  return {
    id: deriveId('note-conflict', lost.id, lost.updatedAt, lost.deviceId),
    input: {
      folderId: lost.folderId,
      title: `${lost.title || 'Без названия'} (копия из-за конфликта)`,
      content: lost.content,
      plainText: lost.plainText,
      color: lost.color,
      trashedAt: lost.trashedAt,
      conflictOf: lost.id,
      order: lost.order,
    },
  };
}

const sameJson = (a: JsonValue, b: JsonValue) => JSON.stringify(a) === JSON.stringify(b);
