import type { OrbitaDatabase } from './db';
import { compareVersions } from './repository';
import type { OutboxRow, Version } from './schema';

export interface Outbox {
  /** Самые старые правки первыми. */
  pending(limit?: number): Promise<OutboxRow[]>;
  count(): Promise<number>;
  /** Сервер принял версию `pushed`. Если запись успели изменить, строка остаётся в очереди. */
  ack(key: string, pushed: Version): Promise<void>;
  fail(key: string, error: string): Promise<void>;
}

export function createOutbox(db: OrbitaDatabase): Outbox {
  return {
    pending: (limit = 200) => db.outbox.orderBy('queuedAt').limit(limit).toArray(),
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
        if (row) await db.outbox.update(key, { attempts: row.attempts + 1, lastError: error });
      }),
  };
}
