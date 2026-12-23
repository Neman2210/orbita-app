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

/** Откладывает запись целиком. Из нескольких версий остаётся самая новая, `known` это версия, которую мы уже видели. */
export async function quarantine(
  db: OrbitaDatabase,
  table: string,
  raw: unknown,
  error: string,
  receivedAt: number,
  known = 0,
): Promise<void> {
  const key = keyOf(table, raw);
  if (known > 0 && updatedAtOf(raw) <= known) return;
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

/** Ждёт ли обновления приложения версия новее той, что видит владелец. */
export async function hasNewerInQuarantine(
  db: OrbitaDatabase,
  table: string,
  id: string,
  updatedAt: number,
): Promise<boolean> {
  const waiting = await db.quarantine.get(`${table}:${id}`);
  return waiting !== undefined && updatedAtOf(waiting.raw) > updatedAt;
}
