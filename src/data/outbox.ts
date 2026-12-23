import type { OrbitaDatabase } from './db';
import { compareVersions } from './repository';
import type { BaseRecord, OutboxRow, Version } from './schema';

/** Что отправить: строка очереди и запись вместе с `base`, версией, поверх которой сделана правка. */
export interface Outgoing {
  row: OutboxRow;
  /** Со всеми полями, включая незнакомые этой версии. Сервер хранит и раздаёт запись целиком. */
  record: BaseRecord & { base: Version | null };
}

export interface Outbox {
  /** Готовые к отправке. Строки с недавней ошибкой ждут своей паузы и не загораживают остальные. */
  outgoing(limit?: number): Promise<Outgoing[]>;
  /** Все неотправленные, включая ждущие паузы. */
  count(): Promise<number>;
  /** Сервер принял версию `pushed`. Если запись успели изменить, строка остаётся в очереди. */
  ack(key: string, pushed: Version): Promise<void>;
  /**
   * Сервер отклонил именно эту запись. Пауза удваивается: 5 с, 10 с … до часа.
   * Если пропала сеть, не вызывай `fail`, а повтори всю отправку позже.
   */
  fail(key: string, error: string): Promise<void>;
  /** Снимает паузы: кнопка «Синхронизировать сейчас». */
  retryNow(): Promise<void>;
}

const firstPause = 5_000;
const longestPause = 60 * 60 * 1_000;

export function createOutbox(db: OrbitaDatabase, now: () => number): Outbox {
  return {
    outgoing: (limit = 200) =>
      db.transaction('r', db.tables, async () => {
        const rows = await db.outbox.where('nextAttemptAt').belowOrEqual(now()).limit(limit).toArray();
        const records = await Promise.all(rows.map((row) => db.table<BaseRecord>(row.table).get(row.recordId)));
        return rows.flatMap((row, index) => {
          const record = records[index];
          return record ? [{ row, record: { ...record, base: row.base } }] : [];
        });
      }),
    count: () => db.outbox.count(),
    ack: (key, pushed) =>
      db.transaction('rw', db.outbox, async () => {
        const row = await db.outbox.get(key);
        if (!row) return;
        if (compareVersions(row, pushed) === 0) await db.outbox.delete(key);
        else await db.outbox.update(key, { base: { updatedAt: pushed.updatedAt, deviceId: pushed.deviceId } });
      }),
    fail: (key, error) =>
      db.transaction('rw', db.outbox, async () => {
        const row = await db.outbox.get(key);
        if (!row) return;
        const pause = Math.min(longestPause, firstPause * 2 ** row.attempts);
        await db.outbox.update(key, { attempts: row.attempts + 1, nextAttemptAt: now() + pause, lastError: error });
      }),
    retryNow: async () => {
      await db.outbox.toCollection().modify({ nextAttemptAt: 0 });
    },
  };
}
