import { createRandom, randomInt, type Random } from './random.ts';

/**
 * Собирает страницу с потоком React Flight из обычных объектов, как это делает Next.js.
 * Для модульных тестов и e2e. В приложение не попадает. Настоящие данные кампуса сюда не класть.
 */

export interface FlightOptions {
  /** Зерно случайностей: выносить ли объект в отдельную строку и где резать куски. */
  seed?: number;
  /** Доля объектов в отдельных строках потока, от 0 до 1. */
  outline?: number;
  /** Наибольшая длина куска в символах. */
  chunkSize?: number;
  /** Строки с этой длины уходят в отдельную запись `T`. В React это 1024. */
  textFrom?: number;
  /** Модули, подсказки и отладка вокруг данных. По умолчанию есть. */
  noise?: boolean;
}

const encoder = new TextEncoder();

/** Компонент на странице: кортеж `["$", type, key, props]`, в котором `$` пишется без экранирования. */
class FlightElement {
  readonly props: unknown;
  constructor(props: unknown) {
    this.props = props;
  }
}

/** Компонент раздела с данными, как их передаёт сервер. */
export const element = (props: unknown): object => new FlightElement(props);

/** Строка потока с текстом. Длина в байтах UTF-8, перевода строки после текста нет. */
export const textRow = (id: string, text: string): string =>
  `${id}:T${encoder.encode(text).length.toString(16)},${text}`;

/** Поток для значения. `Date` станет `$D…`, `undefined` станет `$undefined`, повторный объект станет ссылкой. */
export function serializeFlight(model: unknown, options: FlightOptions = {}): string {
  const { seed = 1, outline = 0.1, textFrom = 1024, noise = true } = options;
  const random = createRandom(seed);
  const rows: string[] = [];
  const seen = new Map<object, string>();
  let nextId = noise ? 16 : 1;

  function write(value: unknown, place: string): unknown {
    if (value === undefined) return '$undefined';
    if (value instanceof Date) return `$D${value.toISOString()}`;
    if (typeof value === 'string') {
      if (value.length >= textFrom) {
        const id = (nextId++).toString(16);
        rows.push(textRow(id, value));
        return `$${id}`;
      }
      return value.startsWith('$') ? `$${value}` : value;
    }
    if (typeof value !== 'object' || value === null) return value;
    if (value instanceof FlightElement) return ['$', '$L2', null, write(value.props, `${place}:props`)];

    const known = seen.get(value);
    if (known !== undefined) return `$${known}`;
    const id = place !== '0' && random() < outline ? (nextId++).toString(16) : null;
    const own = id ?? place;
    seen.set(value, own);
    // Собирается через entries, чтобы имя `__proto__` тоже попало в поток.
    const copy = Array.isArray(value)
      ? value.map((item, index) => write(item, `${own}:${index}`))
      : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, write(item, `${own}:${key}`)]));
    if (id === null) return copy;
    rows.push(`${id}:${JSON.stringify(copy)}\n`);
    return random() < 0.3 ? `$L${id}` : random() < 0.3 ? `$@${id}` : `$${id}`;
  }

  const root = `0:${JSON.stringify(write(model, '0'))}\n`;
  if (!noise) return [root, ...rows].join('');
  return [
    '1:"$Sreact.fragment"\n',
    '2:I[10101,["/_next/static/chunks/a1b2.js","/_next/static/chunks/c3d4.js"],"default"]\n',
    ':HL["/_next/static/css/e5f6.css","style"]\n',
    root,
    '3:D{"name":"Page","env":"Server"}\n',
    ...rows,
    '4:null\n',
    '5:[["$","title","0",{"children":"Пример"}],"$L6"]\n',
    '6:null\n',
  ].join('');
}

/** `JSON.stringify` и экранирование Next.js: в HTML не бывает `<`, `>` и `&` из данных. */
const scriptString = (value: unknown): string =>
  JSON.stringify(value).replace(
    /[&<>\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

/** Режет поток в случайных местах, в том числе посреди эмодзи и длины записи. */
export function splitRandomly(flight: string, random: Random, chunkSize: number): string[] {
  const chunks: string[] = [];
  for (let position = 0; position < flight.length; ) {
    const size = randomInt(random, 1, chunkSize);
    chunks.push(flight.slice(position, position + size));
    position += size;
  }
  return chunks;
}

/** HTML страницы вокруг готовых кусков потока. */
export const flightHtml = (chunks: readonly string[], markup = ''): string =>
  [
    '<!DOCTYPE html><html lang="ru"><head><meta charSet="utf-8"/><title>Пример</title>',
    '<script src="/_next/static/chunks/main.js" async=""></script></head><body>',
    markup,
    '<script>(self.__next_f=self.__next_f||[]).push([0])</script>',
    ...chunks.map((chunk) => `<script>self.__next_f.push(${scriptString([1, chunk])})</script>`),
    '</body></html>',
  ].join('');

/** Страница, у которой `props` получил компонент раздела. */
export function buildFlightPage(props: unknown, options: FlightOptions = {}): string {
  const { seed = 1, chunkSize = 4000 } = options;
  const flight = serializeFlight({ P: null, b: 'пример', c: ['', 'ru'], f: [element(props)] }, options);
  return flightHtml(splitRandomly(flight, createRandom(seed + 1), chunkSize));
}
