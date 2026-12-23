/** Чтение чужого JSON: неожиданный тип превращается в пустое значение, а не в исключение. */
export type JsonObject = Record<string, unknown>;

export const obj = (value: unknown): JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonObject) : {};

export const str = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';

export const num = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Главный список ответа. Если его нет, источник сменил формат, и это ошибка, а не «ничего не найдено». */
export function rows(value: unknown): JsonObject[] {
  if (!Array.isArray(value)) throw new Error('формат ответа изменился');
  return value.map(obj);
}
