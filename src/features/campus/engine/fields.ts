import { z } from '@/data';
import { campusOrigin } from '@/platform';
import { asEndOfDay, parseMoment, type CampusMoment } from './time';

/**
 * Поля ответов сайта. Важное поле с неверным типом отбраковывает запись, и это видно в отчёте:
 * молча превратить испорченный срок в «срока нет» нельзя. Второстепенное (`soft*`) просто пустеет.
 */

const empty = (value: unknown) => (value === undefined || value === '' ? null : value);

export const idField = z.union([z.string().min(1), z.number().int()]).transform(String);
export const optionalId = z.preprocess(empty, idField.nullable()).catch(null);

export const titleField = z.string().trim().min(1);
export const optionalText = z.preprocess(empty, z.string().nullable());
export const softText = optionalText.catch(null);

/** `null` и отсутствие считаются за «нет», другой тип это ошибка. */
export const flagField = z.boolean().nullish().transform(Boolean);
export const softFlag = flagField.catch(false);

/** Дробные числа из базы часто приходят строкой: `"87.5"`. */
export const numberField = z.preprocess(
  (value) => (typeof value === 'string' && /^-?\d+(?:[.,]\d+)?$/.test(value) ? Number(value.replace(',', '.')) : empty(value)),
  z.number().nullable(),
);
export const softNumber = numberField.catch(null);

export const momentField = z.string().transform((value, context): CampusMoment => {
  const moment = parseMoment(value);
  if (moment) return moment;
  context.addIssue({ code: 'custom', message: 'Не дата' });
  return z.NEVER;
});
export const optionalMoment = z.preprocess(empty, momentField.nullable());
export const softMoment = optionalMoment.catch(null);
/** Крайний момент: полночь относится к предыдущему дню. */
export const optionalDeadline = optionalMoment.transform((moment) => moment && asEndOfDay(moment));

const labelKeys = ['title', 'titleRu', 'name', 'nameRu', 'fullName', 'label', 'message', 'messageRu', 'courseTitle', 'code', 'reason'];

/** Подпись из строки или объекта: сайт отдаёт и `"Курс"`, и `{ title: "Курс" }`. */
export function labelOf(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value !== 'object' || value === null) return null;
  for (const key of labelKeys) {
    const text: unknown = Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : null;
    if (typeof text === 'string' && text.trim()) return text.trim();
  }
  return null;
}

/** Аудитория: строка, число или объект с названием. */
export const roomField = z.unknown().optional().transform((value) => (typeof value === 'number' ? String(value) : labelOf(value)));

/** Список подписей: курсы объявления, преподаватели, причины блокировки. */
export const labelsField = z.unknown().optional().transform((value): string[] => {
  const items: unknown[] = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;]\s*/) : [value];
  return [...new Set(items.map(labelOf).filter((label) => label !== null))];
});

/** Полный адрес. Путь от корня считается адресом кампуса. Всё, кроме http и https, даёт `null`. */
export function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!/^[a-z][a-z\d+.-]*:/i.test(text) && !/^\/(?![/\\])/.test(text)) return null;
  try {
    const url = new URL(text, campusOrigin);
    return /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export const linkField = z.unknown().optional().transform((value) => safeUrl(value));

/** Первое непустое из полей с разными именами. */
export const firstOf = <T>(...values: readonly (T | null | undefined)[]): T | null =>
  values.find((value) => value !== null && value !== undefined) ?? null;
