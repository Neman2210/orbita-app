import type { Recurrence } from '@/data';
import { addDays, parseIsoDate, startOfWeek, weekdayOf, type IsoDate } from '@/lib/date';
import { dayTitle, daysBetween } from './dates';

/** Правило и дата первого повтора. */
export interface Series {
  date: IsoDate;
  recurrence: Recurrence;
}

const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

/** Дни недели правила. Пустой список значит день первого повтора. */
export const ruleWeekdays = ({ date, recurrence }: Series): number[] =>
  recurrence.weekdays.length > 0 ? recurrence.weekdays : [weekdayOf(date)];

/** Выпадает ли повтор на `day`. 31-е число в коротком месяце становится последним днём. */
export function occursOn(series: Series, day: IsoDate): boolean {
  const { date, recurrence } = series;
  const { freq, interval, until } = recurrence;
  if (day < date || (until !== null && day > until)) return false;
  if (freq === 'daily') return daysBetween(date, day) % interval === 0;
  if (freq === 'weekly') {
    const weeks = daysBetween(startOfWeek(date), startOfWeek(day)) / 7;
    return weeks % interval === 0 && ruleWeekdays(series).includes(weekdayOf(day));
  }
  const [first, current] = [parseIsoDate(date), parseIsoDate(day)];
  const months = (current.getFullYear() - first.getFullYear()) * 12 + current.getMonth() - first.getMonth();
  const wanted = Math.min(first.getDate(), daysInMonth(current.getFullYear(), current.getMonth()));
  return months % interval === 0 && current.getDate() === wanted;
}

/** Первый повтор не раньше `from`. `null`: повторов больше нет. */
export function nextOccurrence(series: Series, from: IsoDate): IsoDate | null {
  const { freq, interval, until } = series.recurrence;
  const step = { daily: 1, weekly: 7, monthly: 31 }[freq] * interval;
  let day = from > series.date ? from : series.date;
  for (let left = step + 7; left >= 0; left--) {
    if (until !== null && day > until) return null;
    if (occursOn(series, day)) return day;
    day = addDays(day, 1);
  }
  return null;
}

const short = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
export const weekdayNames = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
export const weekdayShort = (weekday: number): string => short[weekday - 1] ?? '';

const isSet = (weekdays: readonly number[], wanted: readonly number[]) =>
  weekdays.length === wanted.length && wanted.every((day) => weekdays.includes(day));

/** «каждый день», «пн, ср, пт», «раз в 2 недели: вт», «каждый месяц, 15 числа, до 31 мая». */
export function describeRecurrence(series: Series, today: IsoDate): string {
  const { freq, interval, until } = series.recurrence;
  const end = until === null ? '' : `, до ${dayTitle(until, today).toLowerCase()}`;
  if (freq === 'daily') return (interval === 1 ? 'каждый день' : `каждые ${interval} дн.`) + end;
  if (freq === 'monthly') {
    const every = interval === 1 ? 'каждый месяц' : `раз в ${interval} мес.`;
    return `${every}, ${parseIsoDate(series.date).getDate()} числа${end}`;
  }
  const weekdays = [...ruleWeekdays(series)].sort((a, b) => a - b);
  const days = isSet(weekdays, [1, 2, 3, 4, 5])
    ? 'по будням'
    : isSet(weekdays, [6, 7])
      ? 'по выходным'
      : weekdays.length === 7
        ? 'каждый день'
        : `каждую неделю: ${weekdays.map(weekdayShort).join(', ')}`;
  return (interval === 1 ? days : `раз в ${interval} нед.: ${weekdays.map(weekdayShort).join(', ')}`) + end;
}
