import Dexie, { type Table } from 'dexie';
import {
  entities,
  syncedTables,
  type CampusCacheRow,
  type CampusEvent,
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
    campusCache: Table<CampusCacheRow, string>;
    campusEvents: Table<CampusEvent, string>;
    deviceSettings: Table<KeyValueRow, string>;
  };

/** Локальные таблицы: на сервер и в резервную копию не попадают. */
const localStores = {
  outbox: 'key, table, nextAttemptAt',
  quarantine: 'key',
  syncState: 'key',
  campusCache: 'key',
  campusEvents: 'id, date',
  deviceSettings: 'key',
};

export function createDatabase(name = 'orbita'): OrbitaDatabase {
  const db = new Dexie(name) as OrbitaDatabase;
  const syncedStores = Object.fromEntries(syncedTables.map((table) => [table, entities[table].indexes]));
  // Меняя индексы или форму данных, добавь version(2) с upgrade, а эту строку не трогай.
  db.version(1).stores({ ...syncedStores, ...localStores });
  return db;
}
