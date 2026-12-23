import Dexie, { type Table } from 'dexie';
import {
  entities,
  syncedTables,
  type CacheRow,
  type ExternalEvent,
  type KeyValueRow,
  type OutboxRow,
  type QuarantineRow,
  type RecordOf,
  type SyncedTable,
} from './schema';

type SyncedTables = { [K in SyncedTable]: Table<RecordOf<K>, string> };

export type OrbitaDatabase = Dexie &
  SyncedTables & {
    outbox: Table<OutboxRow, string>;
    quarantine: Table<QuarantineRow, string>;
    syncState: Table<KeyValueRow, string>;
    campusCache: Table<CacheRow, string>;
    contestCache: Table<CacheRow, string>;
    externalEvents: Table<ExternalEvent, string>;
    deviceSettings: Table<KeyValueRow, string>;
  };

/** Локальные таблицы: на сервер и в резервную копию не попадают. */
const localStores = {
  outbox: 'key, table, queuedAt',
  quarantine: 'key',
  syncState: 'key',
  campusCache: 'key',
  contestCache: 'key',
  externalEvents: 'id, date, source',
  deviceSettings: 'key',
};

export function createDatabase(name = 'orbita'): OrbitaDatabase {
  const db = new Dexie(name) as OrbitaDatabase;
  const syncedStores = Object.fromEntries(syncedTables.map((table) => [table, entities[table].indexes]));
  // Меняя индексы или форму данных, добавь следующую version с upgrade, а прежние строки не трогай.
  db.version(1).stores({ ...syncedStores, ...localStores });
  db.version(2).upgrade((tx) =>
    tx
      .table<Record<string, unknown>>('contestMarks')
      .toCollection()
      .modify((mark) => {
        mark['start'] ??= null;
        mark['aliases'] ??= [];
      }),
  );
  return db;
}
