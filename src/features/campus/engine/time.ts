import type { IsoDate } from '@/lib/date';

/**
 * Время кампуса. Казахстан живёт по UTC+5 с марта 2024 года и без перехода на летнее время, поэтому
 * сдвиг постоянный. Часовой пояс устройства здесь нигде не участвует.
 */
const almatyOffset = 5 * 60 * 60_000;

/** Момент времени и он же на часах в Алматы. Тип, а не interface: значения лежат в кеше как JSON. */
export type CampusMoment = {
  /** Миллисекунды UTC: для сравнения с «сейчас». */
  at: number;
  date: IsoDate;
  /** `ЧЧ:ММ`. `null`: сайт дал только дату, тогда `at` это конец дня. */
  time: string | null;
};

/** Время на часах в Алматы. */
export function almatyClock(moment: Date | number): { at: number; date: IsoDate; time: string; minutes: number } {
  const at = Number(moment);
  const iso = new Date(at + almatyOffset).toISOString();
  const time = iso.slice(11, 16);
  return { at, date: iso.slice(0, 10), time, minutes: Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) };
}

/** Миллисекунды UTC для даты и времени на часах в Алматы. `24:00` это полночь следующего дня. */
export function almatyTime(date: IsoDate, time: string): number {
  const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  return Date.parse(`${date}T00:00:00Z`) + minutes * 60_000 - almatyOffset;
}

const isoPattern =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*(?:(Z)|([+-])(\d{2}):?(\d{2}))?)?$/;

const isRealDate = (date: string): boolean => {
  const at = Date.parse(`${date}T00:00:00Z`);
  // `2026-02-30` JavaScript молча превращает в 2 марта.
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(date) && date >= '1900';
};

/** Дата из ответа сайта. Без часового пояса это время Алматы. `null`: не дата. */
export function parseMoment(value: string): CampusMoment | null {
  const match = isoPattern.exec(value.trim());
  if (!match) return null;
  const [, date = '', time, seconds = '0', fraction = '', utc, sign, hours = '0', minutes = '0'] = match;
  if (!isRealDate(date)) return null;
  if (time === undefined) return { at: almatyTime(date, '24:00') - 1, date, time: null };
  if (time > '23:59' || Number(seconds) > 59) return null;
  const wall = almatyTime(date, time) + Number(seconds) * 1000 + Number(fraction.padEnd(3, '0').slice(0, 3));
  if (!utc && !sign) return { at: wall, date, time };
  const offset = (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) * 60_000;
  const at = wall + almatyOffset - offset;
  const clock = almatyClock(at);
  return { at, date: clock.date, time: clock.time };
}

/**
 * Время занятия `ЧЧ:ММ`. Кроме `09:00` и `9:00:00` бывает дата 1970 года: так базы отдают время без даты,
 * и часы в ней уже местные.
 */
export function parseTimeOfDay(value: string): string | null {
  const plain = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value.trim());
  if (plain) {
    const time = `${(plain[1] ?? '').padStart(2, '0')}:${plain[2]}`;
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null;
  }
  const placeholder = /^1970-01-01T(\d{2}:\d{2})/.exec(value.trim());
  if (placeholder?.[1]) return parseTimeOfDay(placeholder[1]);
  return parseMoment(value)?.time ?? null;
}

const dayNames = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

/** 1 = понедельник, 7 = воскресенье. Понимает номер (0 тоже воскресенье) и английское название. */
export function parseWeekday(value: string | number): number | null {
  const number = typeof value === 'number' ? value : /^\d$/.test(value.trim()) ? Number(value) : null;
  if (number !== null) return Number.isInteger(number) && number >= 0 && number <= 7 ? number || 7 : null;
  const index = dayNames.indexOf(String(value).trim().slice(0, 3).toUpperCase());
  return index === -1 ? null : index + 1;
}
