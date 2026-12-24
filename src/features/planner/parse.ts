import type { Recurrence } from '@/data';
import { addDays, formatDayMonth, fromMinutes, parseIsoDate, startOfWeek, toIsoDate, weekdayOf, type IsoDate } from '@/lib/date';
import { minutesInDay } from './dates';
import { nextOccurrence, weekdayNames } from './recurrence';

export interface ParsedLine {
  title: string;
  date: IsoDate | null;
  startTime: string | null;
  endTime: string | null;
  recurrence: Recurrence | null;
  /** Почему нельзя сохранить: «Такого времени нет: 25:00». Остальные поля тогда не готовы. */
  problem: string | null;
  /** Сохранить можно, но дату лучше уточнить: догадка была бы наугад, поэтому слова остались в названии. */
  hint: string | null;
  said: Said;
  /** Какие слова сделали строку неверной: «30 февраля», «в 25:00». */
  wrong: Wrong | null;
}

/** Что в строке названо прямо, а что подставлено. Быстрое поле показывает догадку, помощник о ней спрашивает. */
export interface Said {
  /** `week`: «на следующей неделе» без дня. */
  day: 'none' | 'date' | 'relative' | 'weekday' | 'week' | 'repeat';
  /** «в этот четверг», «в следующий вторник». */
  which: 'this' | 'next' | null;
  /** Час от 1 до 11 без «утра» и «вечера»: «в 9», «с 2 до 4», «в 3:30». */
  bareHour: boolean;
}

export interface Wrong {
  about: 'date' | 'time';
  /** Строчными буквами, «ё» как «е». */
  text: string;
}

/** Куда встаёт дело, у которого день не назван: дата или `today`. `null`: никуда, оно остаётся в мыслях. */
export type DefaultDay = string | null;

export interface ParseContext {
  today: IsoDate;
  /** Минуты от полуночи: «позвонить 18:00» вечером значит завтра. */
  minutes: number;
  /** Слова «без даты» в конце строки его отменяют. */
  day?: DefaultDay;
}

const begin = String.raw`(?<![\p{L}\p{N}])`;
const finish = String.raw`(?![\p{L}\p{N}])`;
const dash = '[-–—]';
/** Полные названия, падежи и сокращения. День узнаётся по первым двум буквам. */
const day =
  '(?:пн|вт|ср|чт|пт|сб|вс|(?:понедельник|вторник|четверг)(?:ам|а|и|у)?|сред(?:ам|а|у|ы)|(?:пятниц|суббот)(?:ам|а|у|ы|е)|воскресень(?:ям|е|я|ю))';
const dayIndex: Record<string, number> = { пн: 1, по: 1, вт: 2, ср: 3, чт: 4, че: 4, пт: 5, пя: 5, сб: 6, су: 6, вс: 7, во: 7 };
const weekdayIn = (word: string) => dayIndex[word.slice(0, 2)] ?? 1;

const months = ['янв', 'фев', 'мар', 'апр', 'ма', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const month =
  '(?:январ[яь]|янв|феврал[яь]|фев|марта?|мар|апрел[яь]|апр|ма[яй]|июн[яь]?|июл[яь]?|августа?|авг|сентябр[яь]|сент?|октябр[яь]|окт|ноябр[яь]|ноя|декабр[яь]|дек)';
/** «мар» проверяется раньше «ма». */
const monthIn = (word: string) => months.findIndex((stem) => word.startsWith(stem)) + 1;

const numbers: Record<string, number> = { два: 2, две: 2, три: 3, четыре: 4, пять: 5 };
const numberIn = (word: string | undefined) => (word === undefined ? 1 : (numbers[word] ?? Number(word)));
const count = String.raw`(\d{1,3}|два|две|три|четыре|пять)`;

/** Стёртое место в строке: дальше его не прочтут, а в названии его не будет. */
const gone = '\uE000';
/** Место, которое не читаем, но в названии оставляем. */
const kept = '\uE001';

class Problem extends Error {
  readonly wrong: Wrong | null;
  constructor(message: string, about?: Wrong['about'], text = '') {
    super(message);
    this.wrong = about ? { about, text } : null;
  }
}
/** День назван неясно. Сообщение становится подсказкой. */
class Unsure extends Error {}
const severalDays = 'Несколько дней: для повтора напиши «каждый»';
const somePeriod = 'Период: выбери дату в «Подробнее»';
const pastDay = 'Непонятно, какой день: выбери дату в «Подробнее»';
const acrossMidnight = 'Дело не может идти через полночь: раздели его на два';

/** Строка, из которой вынимают понятые части. Остаток становится названием. */
class Line {
  /** Той же длины, что исходная: по ней видно, какие буквы вошли в название. */
  low: string;
  /** Число, похожее на дату, но без уверенности. */
  doubt: string | null = null;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
    this.low = text.replace(/[A-ZА-ЯЁ]/g, (char) => char.toLowerCase()).replace(/ё/g, 'е');
  }

  /** Находит часть и убирает её. `accept` вернул `false`: это не она, ищем дальше. */
  take<T>(
    pattern: string,
    accept: (groups: (string | undefined)[], whole: string, before: string, after: string) => T | false,
    stamp = gone,
  ): T | null {
    for (const match of this.low.matchAll(new RegExp(`${begin}(?:${pattern})${finish}`, 'gu'))) {
      const end = match.index + match[0].length;
      const found = accept(match.slice(1), match[0], this.low.slice(0, match.index), this.low.slice(end));
      if (found === false) continue;
      this.low = this.low.slice(0, match.index) + stamp.repeat(match[0].length) + this.low.slice(end);
      return found;
    }
    return null;
  }

  title(): string {
    return [...Array(this.text.length).keys()]
      .map((index) => (this.low[index] === gone ? gone : (this.text[index] ?? '')))
      .join('')
      .replaceAll(new RegExp(`${gone}+\\.?`, 'g'), ' ')
      .replace(/\s+/g, ' ')
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/^[\s,.;:–—-]+|[\s,;:–—-]+$/g, '');
  }
}

const isDate = (year: number, monthNumber: number, dayNumber: number) => {
  const date = new Date(year, monthNumber - 1, dayNumber);
  return monthNumber >= 1 && date.getMonth() === monthNumber - 1 && date.getDate() === dayNumber;
};

const iso = (year: number, monthNumber: number, dayNumber: number) =>
  toIsoDate(new Date(year, monthNumber - 1, dayNumber));

/** Ближайшая такая дата не раньше сегодня. Названный год берётся как есть. */
function resolveDate(whole: string, dayNumber: number, monthNumber: number, year: string | undefined, today: IsoDate): IsoDate {
  const current = Number(today.slice(0, 4));
  if (year !== undefined) {
    const full = year.length === 2 ? 2000 + Number(year) : Number(year);
    if (full >= 2000 && full <= 2200 && isDate(full, monthNumber, dayNumber)) return iso(full, monthNumber, dayNumber);
  } else {
    // Восемь лет хватает и 29 февраля.
    for (let next = current; next <= current + 8; next++) {
      if (isDate(next, monthNumber, dayNumber) && iso(next, monthNumber, dayNumber) >= today) {
        return iso(next, monthNumber, dayNumber);
      }
    }
  }
  throw new Problem(`Такой даты нет: ${whole.trim()}`, 'date', whole.trim());
}

/** Дата с числом: «31 декабря», «31.12.2026», «2026-12-31», «15 числа». */
function takeDate(line: Line, today: IsoDate, at: string): IsoDate | null {
  return (
    line.take(String.raw`${at}(\d{4})-(\d{2})-(\d{2})`, ([y, m, d], whole) => resolveDate(whole, Number(d), Number(m), y, today)) ??
    line.take(String.raw`${at}(\d{1,2})(?:-?(?:го|е))?\s+(${month})(?:\.?\s+(\d{4})(?!:)(?:\s*(?:года|г))?)?`, ([d, m, y], whole) =>
      resolveDate(whole, Number(d), monthIn(m ?? ''), y, today),
    ) ??
    line.take(String.raw`${at}(\d{1,2})[./](\d{2})(?:[./](\d{4}|\d{2}))?(?![.:/]\d)`, ([d = '', m, y], whole, before, after) => {
      // «в 10.30» это время, «99.10» и «1.75» просто числа.
      const isTime = y === undefined && /^[вк]\s/.test(whole);
      if (isTime || Number(m) < 1 || Number(m) > 12 || Number(d) < 1 || Number(d) > 31) return false;
      // «версия 1.10», «молоко 3.05»: датой считаем, только если это видно по предлогу, числу или соседям.
      const isBeside = d.length === 2 && (before.trimEnd().endsWith(gone) || after.trimStart().startsWith(gone));
      const afterDay = new RegExp(`${begin}${day}\\.?\\s*$`, 'u').test(before);
      if (y === undefined ? !(/^\p{L}/u.test(whole) || Number(d) > 12 || isBeside || afterDay) : y.length === 2 && d.length < 2) {
        line.doubt = `Если ${whole} это дата, выбери её в «Подробнее»`;
        return false;
      }
      return resolveDate(whole, Number(d), Number(m), y, today);
    }) ??
    line.take(String.raw`${at}(\d{1,2})(?:-?го(?:\s+числа)?|-?е\s+число|\s+числ[ао])`, ([d], whole) => {
      if (Number(d) < 1 || Number(d) > 31) throw new Problem(`Такой даты нет: ${whole}`, 'date', whole);
      for (let next = today; ; next = addDays(next, 1)) if (parseIsoDate(next).getDate() === Number(d)) return next;
    })
  );
}

function clock(whole: string, hours: number, minutes: number, part?: string): number {
  let hour = hours;
  if (part !== undefined) {
    const fits = { утра: hours >= 1 && hours <= 12, дня: hours >= 12 || (hours >= 1 && hours <= 6), вечера: hours >= 4, ночи: hours <= 5 || hours === 12 }[part];
    if (!fits) throw new Problem(`Такого времени нет: ${whole.trim()}`, 'time', whole.trim());
    if (part === 'дня' && hours < 12) hour += 12;
    if (part === 'вечера' && hours <= 12) hour += 12;
    if (part === 'ночи' && hours === 12) hour = 24;
  }
  const total = hour * 60 + minutes;
  if (minutes > 59 || total > minutesInDay) throw new Problem(`Такого времени нет: ${whole.trim()}`, 'time', whole.trim());
  return total;
}

interface Times {
  start: number;
  end: number | null;
  /** См. `Said.bareHour`. */
  isBare: boolean;
}

const isBare = (hour = '', minutes?: string, part?: string) =>
  part === undefined && /^([1-9]|1[01])$/.test(hour) && (minutes === undefined || Number(hour) <= 6);

/** «16:00–17:30», «с 16 до 18», «7:30 вечера», «в 16», «в полночь». */
function takeTime(line: Line): Times | null {
  const parts = 'утра|дня|вечера|ночи';
  const range = line.take<Times>(
    String.raw`(с\s+)?(\d{1,2})(?::(\d{2}))?\s*(${dash}|до)\s*(\d{1,2})(?::(\d{2}))?(?!:?\d)(?:\s*(?:часов|часа|час|ч))?(?:\s*(${parts}))?(?!\s*(?:${month}|числа)${finish})`,
    ([from, h1, m1, sep, h2, m2, part], whole) => {
      const spoken = from !== undefined && sep === 'до';
      if (!spoken && m1 === undefined && m2 === undefined) return false;
      let end = clock(whole, Number(h2), Number(m2 ?? 0), part);
      let start = clock(whole, Number(h1), Number(m1 ?? 0));
      if (part !== undefined && start + 720 < end) start += 720;
      if (end === 0) end = minutesInDay;
      if (end === start) throw new Problem('Начало и конец совпадают');
      if (end < start) throw new Problem(acrossMidnight);
      return { start, end, isBare: isBare(h1, m1, part) && end <= 720 };
    },
  );
  if (range) return range;

  const at = String.raw`(?:(?:в|к|на|с|до)\s+)?`;
  const timeAt = (whole: string, h?: string, m?: string) => ({ start: clock(whole, Number(h), Number(m ?? 0)), isBare: isBare(h, m) });
  const found =
    // «на 3 дня» это длительность, поэтому «дня» и «ночи» без предлога «в» не время.
    line.take(String.raw`(в\s+|к\s+)?(\d{1,2})(?::(\d{2}))?(\s*(?:часов|часа|час|ч))?\s*(${parts})`, ([at2, h, m, unit, part], whole) => {
      if ((part === 'дня' || part === 'ночи') && !at2 && !m && !unit) return false;
      return { start: clock(whole, Number(h), Number(m ?? 0), part), isBare: false };
    }) ??
    line.take(String.raw`${at}(\d{1,2}):(\d{2})(?!:\d)`, ([h, m], whole) => timeAt(whole, h, m)) ??
    line.take(String.raw`[вк]\s+(\d{1,2})\.(\d{2})(?!\.\d)`, ([h, m], whole) => timeAt(whole, h, m)) ??
    line.take(String.raw`[вк]\s+(\d{1,2})\s*(?:часов|часа|час|ч)`, ([h], whole) => timeAt(whole, h)) ??
    line.take(String.raw`(?:в\s+)?(полдень|полночь)`, ([word]) => ({ start: word === 'полдень' ? 720 : minutesInDay, isBare: false }));
  return found && { ...found, end: null };
}

/**
 * «в 16» без минут. Рядом должен быть край строки или уже понятая часть, поэтому ищем последним:
 * «собрание в 5 классе» не время.
 */
function takeHour(line: Line): Times | null {
  const hour = ([h]: (string | undefined)[]) => (Number(h) <= 24 ? { start: Number(h) * 60, isBare: isBare(h) } : (false as const));
  const found =
    line.take(String.raw`[вк]\s+(\d{1,2})(?=\s*(?:$|[${gone},;]))`, hour) ??
    line.take(String.raw`(?<=(?:^|${gone})\s*)[вк]\s+(\d{1,2})(?!\s*(?:класс|каб|ауд|групп|корп|магаз|этаж|подъезд|мест|дом|кв))`, hour);
  return found && { ...found, end: null };
}

const decimal = String.raw`(\d{1,2})[.,](\d{1,2})`;
const decimalHours = (whole = '', part = '') => Math.round(Number(`${whole}.${part}`) * 60);

/** «на 2 часа», «на 1,5 часа», «на 45 минут», «на полчаса». */
const takeDuration = (line: Line): number | null =>
  line.take(String.raw`на\s+${decimal}\s+час[а-я]*`, ([whole, part]) => decimalHours(whole, part) || false) ??
  line.take(String.raw`на\s+${count}\s*(час|ч|мин)[а-я]*`, ([n, unit]) => numberIn(n) * (unit === 'мин' ? 1 : 60) || false) ??
  line.take(String.raw`на\s+(полчаса|час|полтора\s+часа)`, ([word]) => (word === 'час' ? 60 : word === 'полчаса' ? 30 : 90));

const rule = (freq: Recurrence['freq'], interval = 1, weekdays: number[] = []): Recurrence => ({ freq, interval, weekdays, until: null });

/** Список «пн, ср и пт» или «пн-пт». */
function weekdaysIn(list: string): number[] {
  const found: number[] = [];
  for (const [, separator = '', word = ''] of list.matchAll(new RegExp(`(${dash}\\s*)?(${day})${finish}`, 'gu'))) {
    const last = found.at(-1);
    const next = weekdayIn(word);
    if (separator && last !== undefined) {
      for (let step = (last % 7) + 1; step !== next; step = (step % 7) + 1) found.push(step);
    }
    found.push(next);
  }
  return [...new Set(found)].sort((a, b) => a - b);
}

const dayList = String.raw`${day}\.?(?:(?:\s*,\s*и\s+|\s*,\s*|\s+и\s+|\s*${dash}\s*|\s+)${day}\.?${finish})*`;

function takeRecurrence(line: Line): { rule: Recurrence; dayOfMonth: number | null } | null {
  const whole = (recurrence: Recurrence, dayOfMonth: number | null = null) => ({ rule: recurrence, dayOfMonth });
  const everyDays = line.take(String.raw`(?:кажд(?:ый|ую|ое|ые)\s+|по\s+)(${dayList})`, ([list = ''], match) => {
    // «с понедельника по пятницу» не повтор: после «по» нужен дательный падеж или сокращение.
    const words = list.match(new RegExp(day, 'gu')) ?? [];
    if (match.startsWith('по') && !words.every((word) => word.length === 2 || /[ая]м$/.test(word))) return false;
    return whole(rule('weekly', 1, weekdaysIn(list)));
  });
  if (everyDays) return everyDays;

  const plain =
    line.take(String.raw`(?:по\s+будням|кажд(?:ый|ые)\s+будн(?:ий\s+день|и))`, () => whole(rule('weekly', 1, [1, 2, 3, 4, 5]))) ??
    line.take(String.raw`(?:по\s+выходным|каждые\s+выходные)`, () => whole(rule('weekly', 1, [6, 7]))) ??
    line.take(String.raw`(?:каждый\s+день|ежедневно)`, () => whole(rule('daily'))) ??
    line.take(String.raw`через\s+день`, () => whole(rule('daily', 2))) ??
    line.take(String.raw`(?:каждое|каждого)\s+(\d{1,2})(?:-?е|-?го)?\s+числ[оа]`, ([n]) => whole(rule('monthly'), Number(n))) ??
    line.take(String.raw`(?:каждый\s+месяц|ежемесячно)(?:\s+(\d{1,2})(?:-?го)?(?:\s+числа)?(?!:?\d))?`, ([n]) =>
      whole(rule('monthly'), n === undefined ? null : Number(n)),
    );
  const spaced =
    plain ??
    line.take(String.raw`(?:кажд(?:ые|ый|ую|ое)|раз\s+в)\s+(?:${count}\s+)?(день|дня|дней|недел[яюиь]|месяц(?:а|ев)?)`, ([n, unit = '']) => {
      const interval = numberIn(n);
      if (interval < 1 || interval > 99) throw new Problem('Не понимаю, как часто повторять');
      return whole(rule(unit.startsWith('д') ? 'daily' : unit.startsWith('н') ? 'weekly' : 'monthly', interval));
    }) ??
    line.take('еженедельно', () => whole(rule('weekly'))) ??
    // «работа пн-пт 9:00» без слова «каждый»: рабочая неделя. «сб-вс дача» скорее один раз.
    line.take(String.raw`(${day}\s*${dash}\s*${day})`, ([list = '']) => {
      const weekdays = weekdaysIn(list);
      return weekdays.length >= 5 ? whole(rule('weekly', 1, weekdays)) : false;
    });
  if (spaced?.dayOfMonth !== undefined && spaced.dayOfMonth !== null && (spaced.dayOfMonth < 1 || spaced.dayOfMonth > 31)) {
    throw new Problem(`Такого числа нет: ${spaced.dayOfMonth}`);
  }
  if (spaced?.rule.freq === 'weekly' && spaced.rule.weekdays.length === 0) {
    const weekdays = line.take(String.raw`(?:в\s+|во\s+|по\s+)?(${dayList})`, ([list = '']) => weekdaysIn(list));
    if (weekdays) spaced.rule.weekdays = weekdays;
  }
  return spaced;
}

/** Один день недели и слова рядом: «в следующий вт», «в эту пятницу». */
const takeWeekday = (line: Line) =>
  line.take(String.raw`(?:(?:в|во|на|до|к|ко|с)\s+)?(?:(следующ|ближайш|эт)[а-я]*\s+)?(${day})\.?`, ([which, word = '']) => ({
    weekday: weekdayIn(word),
    isNext: which === 'следующ',
    isThis: which === 'эт',
  }));

function takeRelative(line: Line, today: IsoDate): IsoDate | null {
  const at = String.raw`(?:(?:на|до|с|к)\s+)?`;
  const afterMonths = (n: number) => {
    const { year, monthNumber } = { year: Number(today.slice(0, 4)), monthNumber: Number(today.slice(5, 7)) + n };
    const last = new Date(year, monthNumber, 0).getDate();
    return iso(year, monthNumber, Math.min(Number(today.slice(8)), last));
  };
  return (
    line.take(String.raw`${at}(сегодня|послезавтра|завтра|позавчера|вчера)`, ([word = '']) =>
      addDays(today, { позавчера: -2, вчера: -1, завтра: 1, послезавтра: 2 }[word] ?? 0),
    ) ??
    line.take(String.raw`через\s+(?:${count}\s+)?(день|дня|дней|недел[юиь]|месяц(?:а|ев)?)`, ([n, unit = '']) => {
      const amount = numberIn(n);
      return unit.startsWith('м') ? afterMonths(amount) : addDays(today, amount * (unit.startsWith('н') ? 7 : 1));
    })
  );
}

/** «1-5 января», «с 28 декабря по 3 января», «25.12-10.01»: первый и последний день. */
function takePeriod(line: Line, today: IsoDate, stamp: string): { from: IsoDate; to: IsoDate } | null {
  const between = String.raw`\s*(?:${dash}|по|до)\s*`;
  const period = (whole: string, d1: string | undefined, m1: number, d2: string | undefined, m2: number) => {
    const to = resolveDate(whole, Number(d2), m2, undefined, today);
    const from = resolveDate(whole, Number(d1), m1, undefined, today);
    // Период уже идёт.
    return { from: from > to ? today : from, to };
  };
  return (
    line.take(
      String.raw`(?:с\s+)?(?<!:)(\d{1,2})(?:-?го)?(?:\s+(${month}))?${between}(\d{1,2})(?:-?го)?\s+(${month})`,
      ([d1, m1, d2, m2 = ''], whole) => period(whole, d1, monthIn(m1 ?? m2), d2, monthIn(m2)),
      stamp,
    ) ??
    line.take(
      String.raw`(?:с\s+)?(\d{1,2})\.(\d{2})${between}(\d{1,2})\.(\d{2})(?![.\d])`,
      ([d1, m1, d2, m2], whole) => (Number(m1) >= 1 && Number(m1) <= 12 && Number(m2) >= 1 && Number(m2) <= 12 ? period(whole, d1, Number(m1), d2, Number(m2)) : false),
      stamp,
    )
  );
}

/** «через полчаса», «через 2 часа», «через 15 минут»: сразу и день, и время. */
const takeDelay = (line: Line): number | null =>
  line.take(String.raw`через\s+${decimal}\s+час[а-я]*`, ([whole, part]) => decimalHours(whole, part) || false) ??
  line.take(String.raw`через\s+(полчаса|полтора\s+часа|(?:${count}\s+)?(?:час(?:а|ов)?|минут[уы]?|мин))`, ([word = '', n]) =>
    word === 'полчаса' ? 30 : word.startsWith('полтора') ? 90 : numberIn(n) * (word.includes('час') ? 60 : 1),
  );

const nothingSaid: Said = { day: 'none', which: null, bareHour: false };

/** Час по умолчанию: так дело сразу видно в сетке. */
const usualLength = 60;

function read(text: string, { today, minutes, day: usual = null }: ParseContext): Omit<ParsedLine, 'problem' | 'wrong'> {
  const line = new Line(text);
  const timed = (date: IsoDate, { start, end }: Pick<Times, 'start' | 'end'>) => {
    // Полночь в конце дня это 00:00 следующего.
    const isMidnight = start === minutesInDay;
    const from = isMidnight ? 0 : start;
    if (end !== null && end > minutesInDay) throw new Problem(acrossMidnight);
    return {
      date: isMidnight ? addDays(date, 1) : date,
      startTime: fromMinutes(from),
      endTime: fromMinutes(end ?? Math.min(minutesInDay, from + usualLength)),
    };
  };

  const delay = takeDelay(line);
  if (delay !== null) {
    const start = (minutes + delay) % minutesInDay;
    const length = takeDuration(line);
    const date = addDays(today, Math.floor((minutes + delay) / minutesInDay));
    return { title: line.title(), recurrence: null, hint: null, said: { ...nothingSaid, day: 'relative' }, ...timed(date, { start, end: length && start + length }) };
  }

  // Порядок важен: сначала однозначное, «в 16» в самом конце.
  const fromDayToDay = String.raw`с\s+(${day}\s+(?:по|до)\s+${day})`;
  const workDays = line.take(fromDayToDay, ([list = '']) => weekdaysIn(list.replace(/\s(?:по|до)\s/, '-')), kept);
  const repeat = takeRecurrence(line);
  if (repeat?.rule.freq === 'weekly' && workDays) {
    repeat.rule.weekdays = workDays;
    line.low = line.low.replaceAll(kept, gone);
  }
  // Без повтора период и список дней не превращаем в одну дату: слова остаются.
  const period = takePeriod(line, today, repeat ? gone : kept);
  const vague =
    (period && somePeriod) ??
    (workDays && severalDays) ??
    line.take(String.raw`(?:в\s+|во\s+|на\s+)?прошл[а-я]*\s+(?:${day}|неделе)`, () => pastDay, kept) ??
    (repeat ? null : line.take(String.raw`(?:в\s+|во\s+|на\s+)?(${dayList})`, ([list = '']) => (weekdaysIn(list).length > 1 ? severalDays : false), kept));
  const until = repeat ? (period?.to ?? takeDate(line, today, String.raw`(?:до|по)\s+`)) : null;
  const clockTimes = takeTime(line);
  const anyDate = String.raw`(?:(?:до|на|к|с|в)\s+)?`;
  const exact = (repeat && period?.from) ?? takeDate(line, today, anyDate);
  const isNextWeek = line.take(String.raw`на\s+следующей\s+неделе`, () => true) ?? false;
  const relative = exact ? null : takeRelative(line, today);
  const named = repeat || relative ? null : takeWeekday(line);
  const times = clockTimes ?? takeHour(line);
  if (!repeat) {
    if (vague && !exact && !relative && !named) throw new Unsure(vague);
    // «пн обед, ср кино», «1 января и 5 января»: какой из дней, решать не нам.
    if ((named && takeWeekday(line)) || (exact && takeDate(line, today, anyDate))) throw new Unsure(severalDays);
  }
  if (times && times.end === null) {
    const length = takeDuration(line);
    if (length !== null) times.end = (times.start % minutesInDay) + length;
  }
  const title = line.title();
  const hint = repeat || exact || relative || named ? null : line.doubt;
  const isPassed = times !== null && times.start < minutes;
  const untimed = { startTime: null, endTime: null };
  const said: Said = {
    day: repeat ? 'repeat' : exact ? 'date' : relative ? 'relative' : named ? 'weekday' : isNextWeek ? 'week' : 'none',
    which: named?.isNext || (named && isNextWeek) ? 'next' : named?.isThis ? 'this' : null,
    bareHour: times?.isBare ?? false,
  };

  if (repeat) {
    const { rule: recurrence, dayOfMonth } = repeat;
    if (times?.start === minutesInDay) throw new Problem('Для повтора в полночь напиши 00:00');
    let base = exact ?? relative ?? (isPassed ? addDays(today, 1) : today);
    if (dayOfMonth !== null) while (parseIsoDate(base).getDate() !== dayOfMonth) base = addDays(base, 1);
    if (recurrence.freq === 'weekly' && recurrence.weekdays.length === 0) recurrence.weekdays = [weekdayOf(base)];
    // Отсчёт недель идёт от первого повтора, поэтому первый ищем без пропусков.
    const date = nextOccurrence({ date: base, recurrence: { ...recurrence, interval: 1 } }, base) ?? base;
    if (until !== null && until < date) throw new Problem('Повторы заканчиваются раньше, чем начинаются');
    return { title, hint, said, recurrence: { ...recurrence, until }, ...(times ? timed(date, times) : { date, ...untimed }) };
  }

  if (exact && named && weekdayOf(exact) !== named.weekday) {
    throw new Problem(`${formatDayMonth(parseIsoDate(exact))}: это ${weekdayNames[weekdayOf(exact) - 1] ?? ''}`);
  }
  let date = exact ?? relative;
  const monday = startOfWeek(today);
  if (!date && named) {
    if (named.isNext || isNextWeek) date = addDays(monday, 6 + named.weekday);
    else {
      date = addDays(monday, named.weekday - 1);
      if (date < today || (date === today && isPassed)) date = addDays(date, 7);
    }
  }
  if (!date && isNextWeek) date = addDays(monday, 7);
  if (!times) {
    // Только там, где день подставляется сам: в «Разгрузи голову» текст мысли не трогаем.
    const isUndated = usual !== null && !date && line.take(String.raw`без\s+даты(?=[\s.!]*$)`, () => true);
    if (isUndated) return { title: line.title(), hint: null, said, date: null, ...untimed, recurrence: null };
    // Подсказка значит, что день назван непонятно: сами его не выбираем.
    date ??= hint ? null : usual === 'today' ? today : usual;
    return { title, hint, said, date, ...untimed, recurrence: null };
  }
  // Только время: сегодня, а если оно прошло, завтра.
  return { title, hint, said, recurrence: null, ...timed(date ?? (isPassed ? addDays(today, 1) : today), times) };
}

/**
 * Разбирает строку без сети: «стоматолог вт 16:00», «зал каждый пн ср пт 7:00», «купить цветы».
 * Всё непонятое остаётся в названии, поэтому в показанном результате видно, что не распозналось.
 */
export function parseLine(text: string, context: ParseContext): ParsedLine {
  const empty = { date: null, startTime: null, endTime: null, recurrence: null, said: nothingSaid, wrong: null };
  try {
    const parsed = read(text, context);
    return { ...parsed, wrong: null, problem: parsed.title ? null : 'Напиши, что сделать' };
  } catch (error) {
    if (error instanceof Problem) return { title: text.trim(), ...empty, problem: error.message, wrong: error.wrong, hint: null };
    if (error instanceof Unsure) return { title: text.trim(), ...empty, problem: null, hint: error.message };
    throw error;
  }
}
