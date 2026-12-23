/** Даты хранятся строками `ГГГГ-ММ-ДД` в местном времени: день не сдвигается от часового пояса. */
export type IsoDate = string;

const pad = (value: number) => String(value).padStart(2, '0');

export const toIsoDate = (date: Date): IsoDate =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function parseIsoDate(iso: IsoDate): Date {
  const [year = 0, month = 1, day = 1] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function addDays(iso: IsoDate, days: number): IsoDate {
  const date = parseIsoDate(iso);
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

/** 1 = понедельник, 7 = воскресенье. */
export const weekdayOf = (iso: IsoDate): number => parseIsoDate(iso).getDay() || 7;

export const startOfWeek = (iso: IsoDate): IsoDate => addDays(iso, 1 - weekdayOf(iso));

export const weekDates = (iso: IsoDate): IsoDate[] => {
  const monday = startOfWeek(iso);
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
};

/** `ЧЧ:ММ` в минуты от полуночи и обратно. */
export function toMinutes(time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export const fromMinutes = (total: number): string => `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;

const formatter = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat('ru-RU', options);
  return (date: Date | number) => format.format(date);
};

export const formatDayMonth = formatter({ day: 'numeric', month: 'long' });
export const formatWeekday = formatter({ weekday: 'long' });
export const formatWeekdayShort = formatter({ weekday: 'short' });
export const formatTime = formatter({ hour: '2-digit', minute: '2-digit' });
export const formatDateTime = formatter({ day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** Месяц в родительном падеже: «декабря». */
export const formatMonth = (date: Date): string => formatDayMonth(date).replace(/^\d+\s*/, '');

const almaty = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Almaty',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Дата и минуты от полуночи в Алматы. С ними сравнивают события кампуса, где бы ни был ноутбук. */
export function campusNow(moment: Date = new Date()): { date: IsoDate; minutes: number } {
  const parts = Object.fromEntries(almaty.formatToParts(moment).map(({ type, value }) => [type, value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}
