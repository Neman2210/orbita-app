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
  /** `ЧЧ:ММ`, у сроков бывает `24:00`. `null`: сайт дал только дату, тогда `at` это конец дня. */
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
  if (hours > '14' || minutes > '59') return null;
  const offset = (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) * 60_000;
  const at = wall + almatyOffset - offset;
  const clock = almatyClock(at);
  // `9999-12-31T23:59:59Z` пишут вместо «никогда», а в Алматы это уже `+010000-01-01`.
  if (at >= almatyTime('9999-12-31', '24:00')) return { at, date: '9999-12-31', time: '23:59' };
  return { at, date: clock.date, time: clock.time };
}

/**
 * Срок ровно в 00:00 кончается вместе с предыдущим днём: `24:00` того дня. Иначе «24 декабря, 00:00»
 * читается как «успею 24-го», и владелец опаздывает на сутки. Сам момент не меняется.
 */
export function asEndOfDay(moment: CampusMoment): CampusMoment {
  if (moment.time !== '00:00' || moment.at !== almatyTime(moment.date, '00:00')) return moment;
  return { at: moment.at, date: almatyClock(moment.at - 1).date, time: '24:00' };
}

/** Минуты от начала до конца. Конец раньше начала значит, что он уже на следующий день. */
export function spanOf(startTime: string, endTime: string): number {
  const span = (almatyTime('2000-01-01', endTime) - almatyTime('2000-01-01', startTime)) / 60_000;
  return span < 0 ? span + 24 * 60 : span;
}

/** Время занятия `ЧЧ:ММ` из `09:00:00`, `09:00` или полной даты. */
export function parseTimeOfDay(value: string): string | null {
  const time = /^(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value.trim())?.[1];
  if (time !== undefined) return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null;
  return parseMoment(value)?.time ?? null;
}

const dayNames = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

/** 1 = понедельник, 7 = воскресенье. Сайт пишет день английским словом, числа были бы догадкой. */
export function parseWeekday(value: unknown): number | null {
  return typeof value === 'string' ? dayNames.indexOf(value.trim().toUpperCase()) + 1 || null : null;
}
