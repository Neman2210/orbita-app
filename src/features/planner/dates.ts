import { addDays, formatDayMonth, formatWeekdayShort, parseIsoDate, type IsoDate } from '@/lib/date';

export const minutesInDay = 24 * 60;

/** Сколько дней от `from` до `to`. Через UTC: перевод часов не даёт дробей. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  const utc = (iso: IsoDate) => {
    const date = parseIsoDate(iso);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** «Сегодня», «Завтра», «Вчера» или «вт, 29 декабря». Чужой год дописывается. */
export function dayTitle(date: IsoDate, today: IsoDate): string {
  if (date === today) return 'Сегодня';
  if (date === addDays(today, 1)) return 'Завтра';
  if (date === addDays(today, -1)) return 'Вчера';
  const day = parseIsoDate(date);
  const year = date.slice(0, 4) === today.slice(0, 4) ? '' : ` ${date.slice(0, 4)}`;
  return `${formatWeekdayShort(day)}, ${formatDayMonth(day)}${year}`;
}

/** Пометка старого дела: «вчера», «20 декабря». */
export function pastDayTitle(date: IsoDate, today: IsoDate): string {
  if (date === addDays(today, -1)) return 'вчера';
  const year = date.slice(0, 4) === today.slice(0, 4) ? '' : ` ${date.slice(0, 4)}`;
  return formatDayMonth(parseIsoDate(date)) + year;
}

/** «21–27 декабря», «28 декабря – 3 января 2027». */
export function rangeTitle(from: IsoDate, to: IsoDate, today: IsoDate): string {
  const [first, last] = [parseIsoDate(from), parseIsoDate(to)];
  const year = to.slice(0, 4) === today.slice(0, 4) ? '' : ` ${to.slice(0, 4)}`;
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${first.getDate()}–${formatDayMonth(last)}${year}`
    : `${formatDayMonth(first)} – ${formatDayMonth(last)}${year}`;
}

export const timeRange = (start: string, end: string | null): string => (end ? `${start}–${end}` : start);

/** «1 цель», «2 цели», «5 целей». */
export function plural(count: number, one: string, few: string, many: string): string {
  const [tens, units] = [count % 100, count % 10];
  const word = tens > 10 && tens < 20 ? many : units === 1 ? one : units > 1 && units < 5 ? few : many;
  return `${count} ${word}`;
}
