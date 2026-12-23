import type { OrbitaDatabase } from './db';
import { withoutErasedText } from './erase';
import { compareVersions } from './repository';
import type { BaseRecord, OutboxRow, Version } from './schema';

/** Что отправить: строка очереди и запись вместе с `base`, версией, поверх которой сделана правка. */
export interface Outgoing {
  row: OutboxRow;
  /**
   * Со всеми полями, включая незнакомые этой версии. Сервер хранит и раздаёт запись целиком.
   * У заметки, удалённой навсегда, текста уже нет.
   */
  record: BaseRecord & { base: Version | null };
}

export interface Outbox {
  /**
   * Готовые к отправке. Не попадают строки с недавней ошибкой (ждут паузы, не загораживая остальные)
   * и правки записей, чью новую версию это приложение не понимает: они ждут его обновления.
   */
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

/** Пауза после ошибки. Часы могли перевести назад: время ошибки «в будущем» не повод ждать. */
function isReady({ failedAt, attempts }: OutboxRow, now: number): boolean {
  if (failedAt === null || now < failedAt) return true;
  return now >= failedAt + Math.min(longestPause, firstPause * 2 ** (attempts - 1));
}

export function createOutbox(db: OrbitaDatabase, now: () => number): Outbox {
  return {
    outgoing: (limit = 200) =>
      db.transaction('r', db.tables, async () => {
        const held = new Set(await db.quarantine.toCollection().primaryKeys());
        const moment = now();
        const rows = await db.outbox
          .orderBy('queuedAt')
          .filter((row) => !held.has(row.key) && isReady(row, moment))
          .limit(limit)
          .toArray();
        const records = await Promise.all(rows.map((row) => db.table<BaseRecord>(row.table).get(row.recordId)));
        return rows.flatMap((row, index) => {
          const record = records[index];
          return record ? [{ row, record: { ...withoutErasedText(row.table, record), base: row.base } }] : [];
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
        await db.outbox.update(key, { attempts: row.attempts + 1, failedAt: now(), lastError: error });
      }),
    retryNow: async () => {
      await db.outbox.toCollection().modify({ failedAt: null });
    },
  };
}
