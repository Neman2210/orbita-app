/** Живую речь приводит к виду, который понимает разбор planner: «в половине девятого» это «в 8:30». */

const L = String.raw`(?<![\p{L}\p{N}])`;
const R = String.raw`(?![\p{L}\p{N}])`;
export const word = (pattern: string, flags = 'iu') => new RegExp(`${L}(?:${pattern})${R}`, flags);

export const hourWords: Record<string, number> = {
  один: 1, часу: 1, два: 2, две: 2, двух: 2, двум: 2, три: 3, трех: 3, трем: 3, четыре: 4, четырех: 4, четырем: 4, пять: 5, пяти: 5,
  шесть: 6, шести: 6, семь: 7, семи: 7, восемь: 8, восьми: 8, девять: 9, девяти: 9, десять: 10, десяти: 10,
  одиннадцать: 11, одиннадцати: 11, двенадцать: 12, двенадцати: 12,
};
/** Часы словами после двенадцати: «в восемнадцать», «до двадцати двух». */
const lateHours: Record<string, number> = {
  тринадцать: 13, тринадцати: 13, четырнадцать: 14, четырнадцати: 14, пятнадцать: 15, пятнадцати: 15, шестнадцать: 16, шестнадцати: 16,
  семнадцать: 17, семнадцати: 17, восемнадцать: 18, восемнадцати: 18, девятнадцать: 19, девятнадцати: 19, двадцать: 20, двадцати: 20,
  'двадцать один': 21, 'двадцати одного': 21, 'двадцать два': 22, 'двадцати двух': 22, 'двадцать три': 23, 'двадцати трех': 23,
};
export const allHours: Record<string, number> = { ...hourWords, ...lateHours };
const halfWords = [
  'первого', 'второго', 'третьего', 'четвертого', 'пятого', 'шестого', 'седьмого', 'восьмого', 'девятого', 'десятого', 'одиннадцатого', 'двенадцатого',
];
export const minuteWords: Record<string, number> = {
  'ноль ноль': 0, 'ноль-ноль': 0, 'ноль пять': 5, пять: 5, десять: 10, пятнадцать: 15, двадцать: 20, 'двадцать пять': 25, тридцать: 30,
  'тридцать пять': 35, сорок: 40, 'сорок пять': 45, пятьдесят: 50, 'пятьдесят пять': 55,
};
const beforeWords: Record<string, number> = { пяти: 5, десяти: 10, четверти: 15, пятнадцати: 15, двадцати: 20 };

const yo = (text: string) => text.toLowerCase().replaceAll('ё', 'е');
/** «трёх» и «трех» в одном выражении. */
const list = (words: readonly string[]) => [...words].sort((a, b) => b.length - a.length).map((item) => item.replaceAll('е', '[её]')).join('|');
const pad = (value: number) => String(value).padStart(2, '0');

const hour = list(Object.keys(hourWords));
const anyHour = list(Object.keys(allHours));
const at = String.raw`(в|к|с|до)\s+`;
const parts = 'утра|дня|вечера|ночи';
const units = 'часов|часа|час|ч';
/** «в 5 классе», «в 2 магазина». */
export const notHours = 'класс|каб|ауд|групп|корп|магаз|этаж|подъезд|мест|дом|кв|комнат|вагон|ряд|раз|раза|минут|мин|дн|недел|месяц|год|лет|человек|чел|штук|процент|рубл|тенге';

/** Слова, перед которыми число это час, а не «в 2 магазина». */
const follows = String.raw`(?=\s*(?:$|[,.;!?]|(?:${units}|${parts}|до|с|со|у|на|в|во|по|к|ко|для|от|из|за|через|сегодня|завтра|послезавтра|и)${R}))`;
const preposition = String.raw`(?=\s+(?:с|со|у|на|в|во|по|к|ко|для|от|из|за|через)\s)`;

/** «6 вечера» → 18. `null`: так не говорят, пусть разбирается planner. */
function hourIn(hour = '', part = ''): number | null {
  const value = Number(hour);
  if (value < 1 || value > 12) return null;
  const name = part.toLowerCase();
  if (name === 'утра') return value;
  if (name === 'дня') return value === 12 ? 12 : value <= 6 ? value + 12 : null;
  if (name === 'вечера') return value >= 4 && value < 12 ? value + 12 : null;
  return value === 12 ? 24 : value <= 5 ? value : null;
}

export interface Speech {
  text: string;
  /** Час назван словами вроде «полдевятого»: утро это или вечер, не сказано. */
  isHalf: boolean;
}

export function normalizeSpeech(input: string): Speech {
  let text = input
    .replace(/\s+/g, ' ')
    .trim()
    .replace(word('после\\s+завтра', 'giu'), 'послезавтра')
    .replace(word(String.raw`(в|к|с|до)\s+(\d{1,2}),([0-5]\d)`, 'giu'), '$1 $2:$3')
    // «с 3-х до 5-ти».
    .replace(word(String.raw`(в|к|с|до)\s+(\d{1,2})\s*-\s*(?:х|ти|ми|и|м|й|ой)`, 'giu'), '$1 $2')
    .replace(word(String.raw`ровно\s+(в|к)|(в|к)\s+ровно`, 'giu'), (_, a?: string, b?: string) => a ?? b ?? '');
  let isHalf = false;
  const half = (hours: number, minutes: number) => {
    isHalf = true;
    return `в ${hours}:${pad(minutes)}`;
  };

  text = text
    .replace(word(String.raw`(?:(?:в|к)\s+)?пол[\s-]?(${list(halfWords)})`), (_, name: string) => half(halfWords.indexOf(yo(name)) || 12, 30))
    .replace(word(String.raw`(?:в|к)\s+половин[еу]\s+(${list(halfWords)})`), (_, name: string) => half(halfWords.indexOf(yo(name)) || 12, 30))
    .replace(word(String.raw`(?:(?:в|к)\s+)?без\s+(${list(Object.keys(beforeWords))})\s+(час|${hour}|\d{1,2})`), (whole, minutes: string, name: string) => {
      const next = name === 'час' ? 1 : (hourWords[yo(name)] ?? Number(name));
      return next >= 1 && next <= 24 ? half(next === 1 ? 12 : next - 1, 60 - (beforeWords[yo(minutes)] ?? 0)) : whole;
    })
    .replace(word(String.raw`${at}(${anyHour}|\d{1,2})(?:\s+(?:${units}))?\s+(${list(Object.keys(minuteWords))})(?:\s+минут)?`, 'giu'), (_, prep: string, name: string, minutes: string) =>
      `${prep} ${allHours[yo(name)] ?? name}:${pad(minuteWords[yo(minutes)] ?? 0)}`,
    )
    .replace(word(String.raw`${at}(\d{1,2})\s+([0-5][05])(?!\s*(?:${notHours}))`, 'giu'), '$1 $2:$3')
    .replace(word(String.raw`(\d{1,2})\s+00`), '$1:00')
    .replace(word(String.raw`с\s+(${anyHour})\s+до\s+(${anyHour})`), (_, from: string, to: string) => `с ${allHours[yo(from)] ?? from} до ${allHours[yo(to)] ?? to}`)
    .replace(new RegExp(`${L}${at}час${follows}`, 'giu'), '$1 1 час')
    .replace(new RegExp(`${L}${at}(${anyHour})${follows}`, 'giu'), (_, prep: string, name: string) => `${prep} ${allHours[yo(name)] ?? name}`)
    .replace(new RegExp(`${L}на\\s+(${hour}|\\d{1,2})(?=\\s*(?:(?:${units})\\s*)?(?:утра|вечера)${R})`, 'giu'), (_, name: string) => `в ${hourWords[yo(name)] ?? name}`)
    .replace(new RegExp(`${L}на\\s+(\\d{1,2})\\s*часов${R}`, 'giu'), 'в $1 часов')
    // «в 9 с Димой»: число перед предлогом не может относиться к следующему слову.
    .replace(new RegExp(`${L}([вк])\\s+(\\d{1,2})${preposition}`, 'giu'), '$1 $2 часов');

  text = text
    .replace(word(String.raw`([вк])\s+(\d{1,2})-([0-5]\d)`), '$1 $2:$3')
    .replace(word(String.raw`(\d{1,2})\s*(?:${units})\s+(\d{1,2})\s*(?:минут[ыу]?|мин)`), (_, hours: string, minutes: string) => `${hours}:${minutes.padStart(2, '0')}`)
    .replace(word(String.raw`с\s+(\d{1,2})(:\d{2})?\s*(?:${units})?\s*(${parts})\s+до\s+(\d{1,2})(:\d{2})?\s*(?:${units})?\s*(${parts})`), (whole, ...[h1, m1, p1, h2, m2, p2]: string[]) => {
      const [from, to] = [hourIn(h1, p1), hourIn(h2, p2)];
      return from === null || to === null ? whole : `с ${from}${m1 ?? ':00'} до ${to}${m2 ?? ':00'}`;
    });

  text = joinPart(text);
  if (isHalf && word(String.raw`\d{1,2}:\d{2}\s*(?:${parts})`).test(text)) isHalf = false;
  return { text, isHalf };
}

const partOf: Record<string, string> = { утром: 'утра', днем: 'дня', вечером: 'вечера', ночью: 'ночи' };
const clockPattern = String.raw`(?:с\s+\d{1,2}(?::\d{2})?\s+до|в|к)\s+(\d{1,2})(:\d{2})?(?:\s*(?:${units}))?(?!\s*(?:${parts}|\d|[:.]\d|${notHours}))`;

/** «завтра вечером кино в 9» значит «в 9 вечера». Работает, только если и слово, и время одни. */
function joinPart(text: string): string {
  const names = [...text.matchAll(word('утром|дн[её]м|вечером|ночью', 'giu'))];
  const clocks = [...text.matchAll(word(clockPattern, 'giu'))];
  const [name, clock] = [names[0], clocks[0]];
  if (names.length !== 1 || clocks.length !== 1 || !name || !clock) return text;
  const hours = Number(clock[1]);
  const part = partOf[yo(name[0])] ?? '';
  let exact: string | null = null;
  if (part === 'утра' && hours >= 4 && hours <= 11) exact = `${clock[0]} утра`;
  else if (part === 'вечера' && hours >= 4 && hours <= 11) exact = `${clock[0]} вечера`;
  else if (part === 'дня' && hours >= 1 && hours <= 6) exact = `${clock[0]} дня`;
  else if (part === 'дня' && hours >= 10 && hours <= 12) exact = `в ${hours}${clock[2] ?? ':00'}`;
  else if (part === 'ночи' && hours >= 1 && hours <= 5) exact = `${clock[0]} ночи`;
  else if (part === 'ночи' && hours >= 10 && hours <= 11) exact = `в ${hours + 12}${clock[2] ?? ':00'}`;
  if (exact === null || (part === 'дня' && hours >= 10 && /^с/i.test(clock[0]))) return text;
  return text.replace(clock[0], exact).replace(name[0], ' ').replace(/\s+/g, ' ').trim();
}
