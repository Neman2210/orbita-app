import { addDays, campusNow, type IsoDate } from '@/lib/date';
import { pattern } from './pattern';
import { lengthBetween } from './text';

const months = [
  String.raw`янв(?:ар\w*)?|jan(?:uary)?|қаңтар\w*`,
  String.raw`февр?(?:ал\w*)?|feb(?:ruary)?|ақпан\w*`,
  String.raw`мар(?:т\w*)?|mar(?:ch)?|наурыз\w*`,
  String.raw`апр(?:ел\w*)?|apr(?:il)?|сәуір\w*`,
  String.raw`ма[йяе]|may|мамыр\w*`,
  String.raw`июн[ьяе]?|june?|маусым\w*`,
  String.raw`июл[ьяе]?|july?|шілде\w*`,
  String.raw`авг(?:уст\w*)?|aug(?:ust)?|тамыз\w*`,
  String.raw`сент?(?:ябр\w*)?|sept?(?:ember)?|қыркүйек\w*`,
  String.raw`окт(?:ябр\w*)?|oct(?:ober)?|қазан\w*`,
  String.raw`ноя(?:б(?:р\w*)?)?|nov(?:ember)?|қараша\w*`,
  String.raw`дек(?:абр\w*)?|dec(?:ember)?|желтоқсан\w*`,
];
const monthTests = months.map((month) => pattern(`^(?:${month})$`));
const month = `(?<m>${months.join('|')})`;
const year = String.raw`(?:\s*(?:,\s*)?(?<y>20\d\d)(?!\d))?`;

const datePatterns = [
  // 18–21 февр. 2027
  pattern(
    String.raw`(?<!\d)(?:(?<d0>\d{1,2})\s*[-–—]\s*)?(?<d>\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?${month}\b\.?${year}`,
    'giu',
  ),
  // Dec 26 - 28, 2026
  pattern(
    String.raw`\b${month}\.?\s+(?<d0>\d{1,2})(?!\d)(?:st|nd|rd|th)?(?:\s*[-–—]\s*(?<d>\d{1,2})(?!\d)(?:st|nd|rd|th)?)?${year}`,
    'giu',
  ),
  /(?<![\d.])(?<d>\d{1,2})[./](?<mn>\d{1,2})[./](?<y>20\d\d)(?!\d)/g,
  /(?<!\d)(?<y>20\d\d)-(?<mn>\d{2})-(?<d>\d{2})(?!\d)/g,
];

const pad = (value: number, size: number) => String(value).padStart(size, '0');

/** `null` для 31 февраля и месяца 14. */
export function makeDate(year: number, month: number, day: number): IsoDate | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  const valid = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return valid && year >= 1000 ? `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` : null;
}

const yearOf = (date: IsoDate) => Number(date.slice(0, 4));

interface Span {
  start: number;
  end: number;
}

interface RawDate extends Span {
  day: number;
  month: number;
  year: number | null;
}

export interface FoundDate {
  at: number;
  date: IsoDate;
}

/**
 * Все даты текста по порядку. Год без указания берётся из соседней даты справа или ближайший будущий
 * относительно `ref`: дня, когда текст написан.
 */
export function findDates(text: string, ref: IsoDate): FoundDate[] {
  const raw: RawDate[] = [];
  let taken: Span[] = [];
  for (const expression of datePatterns) {
    const added: Span[] = [];
    let next = 0;
    for (const match of text.matchAll(expression)) {
      const start = match.index;
      const end = start + match[0].length;
      while (next < taken.length && (taken[next]?.end ?? 0) <= start) next++;
      if ((taken[next]?.start ?? Infinity) < end) continue;
      added.push({ start, end });
      const { d0, d, m, mn, y } = match.groups ?? {};
      const month = mn ? Number(mn) : monthTests.findIndex((test) => test.test(m ?? '')) + 1;
      for (const day of [d0, d]) {
        if (day) raw.push({ start, end, day: Number(day), month, year: y ? Number(y) : null });
      }
    }
    if (added.length) taken = [...taken, ...added].sort((a, b) => a.start - b.start);
  }
  raw.sort((a, b) => a.start - b.start || a.day - b.day);

  const found: FoundDate[] = [];
  const longAgo = addDays(ref, -120);
  let following: FoundDate | null = null;
  for (const { start, end, day, month, year } of raw.reverse()) {
    let date: IsoDate | null;
    if (year) {
      date = makeDate(year, month, day);
    } else if (following && following.at - end <= 12 && lengthBetween(text, end, following.at) <= 6) {
      // «27 янв. – 29 янв. 2027 г.», «29 декабря – 1 января 2027»
      date = makeDate(yearOf(following.date), month, day);
      if (date && date > following.date) date = makeDate(yearOf(following.date) - 1, month, day);
    } else {
      // «8 октября» в декабрьском посте уже прошло, а «14 января» ещё впереди
      date = makeDate(yearOf(ref), month, day);
      if (date && date < longAgo) date = makeDate(yearOf(ref) + 1, month, day);
    }
    if (date) {
      following = { at: start, date };
      found.push(following);
    }
  }
  return found.reverse();
}

const earliest = (dates: IsoDate[]) => dates.reduce((a, b) => (b < a ? b : a));
const latest = (dates: IsoDate[]) => dates.reduce((a, b) => (b > a ? b : a));

export function dateRange(text: string, ref: IsoDate): [start: IsoDate | null, end: IsoDate | null] {
  const dates = findDates(text, ref).map(({ date }) => date);
  return dates.length ? [earliest(dates), latest(dates)] : [null, null];
}

const deadlineWord = pattern(
  String.raw`дедлайн|срок\w* (?:подач|при[её]м)\w*|при[её]м (?:заявок|работ)|заяв\w+|регистраци\w*|зарегистрир\w+|работы принима\w+|` +
    String.raw`deadline|apply (?:by|before)|register (?:by|before)|registration (?:closes|ends|until)|submi\w+ (?:by|due|close\w*)|` +
    String.raw`entries close|closing date|closes on|тіркел\w+|өтінім\w*`,
  'giu',
);
const untilWord = pattern(
  String.raw`(?:\bдо|\bпо|until|\bby|before|till|deadline\W*|дедлайн\W*(?:сегодня\W*)?)\s*(?:\d{1,2}[:.]\d\d\W*)?$`,
);

/** Ближайший ещё не прошедший срок подачи. Если все прошли, последний из них. `dates` можно передать готовые. */
export function findDeadline(
  text: string,
  ref: IsoDate,
  today: IsoDate,
  dates: FoundDate[] = findDates(text, ref),
): IsoDate | null {
  // К слову «заявки» относится только ближайшая дата в том же предложении.
  const near = new Set<number>();
  let next = 0;
  for (const match of text.matchAll(deadlineWord)) {
    const key = match.index + match[0].length;
    while (next < dates.length && (dates[next]?.at ?? 0) < key) next++;
    const at = dates[next]?.at;
    if (at === undefined) break;
    if (at - key <= 120 && lengthBetween(text, key, at) <= 60 && !/[.!?]\s/.test(text.slice(key, at))) near.add(at);
  }
  const strong: IsoDate[] = [];
  const weak: IsoDate[] = [];
  for (const { at, date } of dates) {
    const before = Array.from(text.slice(Math.max(0, at - 50), at)).slice(-25).join('');
    if (untilWord.test(before)) strong.push(date);
    else if (near.has(at)) weak.push(date);
  }
  const known = strong.length ? strong : weak;
  if (!known.length) return null;
  const ahead = known.filter((date) => date >= today);
  return ahead.length ? earliest(ahead) : latest(known);
}

const isoShape =
  /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):?(\d\d)(?::?(\d\d)(?:[.,]\d+)?)?(Z|[+-]\d\d(?::?\d\d)?)?)?$/i;

/** ISO-строка или unix-время в секундах в дату. Время с часовым поясом пересчитывается в Алматы. */
export function dateOf(value: unknown): IsoDate | null {
  if (typeof value === 'number') return value ? dateInAlmaty(value * 1000) : null;
  const parts = typeof value === 'string' ? isoShape.exec(value.trim()) : null;
  if (!parts) return null;
  const [, y, mo, d, h = '00', mi = '00', s = '00', zone] = parts;
  const date = makeDate(Number(y), Number(mo), Number(d));
  if (!date || Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  if (!zone) return date;
  const [, sign, zh = '0', zm = '0'] = /^([+-])(\d\d):?(\d\d)?$/.exec(zone) ?? [];
  const offset = (Number(zh) * 60 + Number(zm)) * (sign === '-' ? -1 : 1);
  return dateInAlmaty(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi) - offset, Number(s)));
}

function dateInAlmaty(ms: number): IsoDate | null {
  const moment = new Date(ms);
  return Number.isNaN(moment.getTime()) ? null : campusNow(moment).date;
}
