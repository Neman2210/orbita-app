import type { OrbitaDatabase } from './db';
import { deriveId } from './ids';
import type { Version } from './schema';

const read = (raw: unknown, field: string): unknown =>
  typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>)[field] : undefined;

function keyOf(table: string, raw: unknown): string {
  const id = read(raw, 'id');
  return `${table}:${typeof id === 'string' ? id : deriveId(JSON.stringify(raw) ?? '')}`;
}

const updatedAtOf = (raw: unknown): number => {
  const value = read(raw, 'updatedAt');
  return typeof value === 'number' ? value : 0;
};

/** Откладывает запись целиком. Из нескольких версий остаётся самая новая. */
export async function quarantine(
  db: OrbitaDatabase,
  table: string,
  raw: unknown,
  error: string,
  receivedAt: number,
): Promise<void> {
  const key = keyOf(table, raw);
  const waiting = await db.quarantine.get(key);
  if (waiting && updatedAtOf(waiting.raw) > updatedAtOf(raw)) return;
  await db.quarantine.put({ key, table, raw, error, receivedAt });
}

/** Пришла понятная версия не старее отложенной: ждать больше нечего. */
export async function releaseQuarantine(
  db: OrbitaDatabase,
  table: string,
  record: Version & { id: string },
): Promise<void> {
  const key = keyOf(table, record);
  const waiting = await db.quarantine.get(key);
  if (waiting && updatedAtOf(waiting.raw) <= record.updatedAt) await db.quarantine.delete(key);
}
