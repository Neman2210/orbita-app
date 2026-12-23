/**
 * Чтение потока React Flight из HTML. Ничего не выполняет: скрипты только ищутся как текст.
 * Формат внутренний, поэтому непонятные строки пропускаются и считаются, а не роняют разбор.
 */

/** Глубже настоящих данных не бывает, а враждебную вложенность и цепочки ссылок это обрывает. */
const maxDepth = 100;
const maxHops = 200;

export interface FlightStats {
  /** Длина склеенного потока в символах. */
  length: number;
  rows: number;
  /** Строки потока и куски, которые не удалось разобрать. */
  broken: number;
  /** Ошибки, о которых сообщил сам сайт: часть страницы у него не собралась. */
  errors: number;
}

type Row = { text: string } | { model: unknown };
type RawObject = Record<string, unknown>;

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

/** Конец строкового литерала JSON, который начинается в `start`: место после закрывающей кавычки или -1. */
function literalEnd(source: string, start: number): number {
  for (let quote = source.indexOf('"', start + 1); quote !== -1; quote = source.indexOf('"', quote + 1)) {
    let slashes = 0;
    while (source[quote - 1 - slashes] === '\\') slashes += 1;
    if (slashes % 2 === 0) return quote + 1;
  }
  return -1;
}

function parseText(literal: string): string | null {
  try {
    const value: unknown = JSON.parse(literal);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** Строка JSON с места `start`. `text: null`: литерал закрыт, но испорчен. `null`: он не закрыт. */
function readLiteral(script: string, start: number): { text: string | null; end: number } | null {
  // Обычно в скрипте один вызов, и литерал кончается последней кавычкой: так в разы быстрее поиска.
  const last = script.lastIndexOf('"') + 1;
  const whole = last > start + 1 ? parseText(script.slice(start, last)) : null;
  if (whole !== null) return { text: whole, end: last };
  const end = literalEnd(script, start);
  return end === -1 ? null : { text: parseText(script.slice(start, end)), end };
}

function decodeBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

/** Склеенный поток из всех `self.__next_f.push([1,"…"])`. Куски могли разрезать что угодно, даже эмодзи. */
export function extractFlight(html: string): { flight: string; broken: number } {
  const chunks: string[] = [];
  // Двоичный кусок появляется, когда разрез пришёлся на середину буквы, поэтому декодер один на все.
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  let broken = 0;

  let position = 0;
  for (;;) {
    const tag = html.indexOf('<script', position);
    if (tag === -1) break;
    const start = html.indexOf('>', tag) + 1;
    if (start === 0) break;
    const close = html.indexOf('</script', start);
    const end = close === -1 ? html.length : close;
    position = end;
    if (!/^\s*\(?(?:self|window|globalThis)\.__next_f\b/.test(html.slice(start, start + 200))) continue;

    const script = html.slice(start, end);
    // 1: текст, 3: двоичный кусок в base64.
    const push = /\.push\(\s*\[\s*([13])\s*,\s*(?=")/g;
    for (let match = push.exec(script); match; match = push.exec(script)) {
      const literal = readLiteral(script, push.lastIndex);
      if (!literal) {
        broken += 1;
        break;
      }
      // Продолжаем после литерала: внутри него мог лежать похожий текст.
      push.lastIndex = literal.end;
      try {
        if (literal.text === null) broken += 1;
        else if (match[1] === '1') chunks.push(literal.text);
        else chunks.push(decoder.decode(decodeBase64(literal.text), { stream: true }));
      } catch {
        broken += 1;
      }
    }
  }
  return { flight: chunks.join(''), broken };
}

/** Где кончается запись длиной `length` байт UTF-8. Длина строки в JavaScript другая: «ө» это 2 байта, эмодзи 4. */
function skipBytes(source: string, start: number, length: number): number {
  let position = start;
  let left = length;
  while (left > 0 && position < source.length) {
    const code = source.charCodeAt(position);
    const pair = code >= 0xd800 && code < 0xdc00 && position + 1 < source.length;
    left -= code < 0x80 ? 1 : code < 0x800 ? 2 : pair ? 4 : 3;
    position += pair ? 2 : 1;
  }
  // Ненулевой остаток: поток оборван и записи не хватило.
  return left > 0 ? source.length + 1 : position;
}

/** Виды строк, у которых после метки идёт длина в байтах: текст (T) и двоичные данные. */
const lengthTags = 'TAOoUSsLlGgMmVb';
/** Модули (I), подсказки (H), отладка (D), ошибки (E), потоки (R, r, X, x, C) и прочее без данных страницы. */
const serviceTag = /[A-Z#rx]/;

function readRows(flight: string): { rows: Map<number, Row>; broken: number; errors: number } {
  const rows = new Map<number, Row>();
  const header = /([0-9a-f]{0,12}):/y;
  const size = /([0-9a-f]{1,12}),/y;
  let broken = 0;
  let errors = 0;
  let position = 0;
  // Ищется только когда нужен: записи T идут подряд без переводов строки.
  const lineEnd = () => {
    const newline = flight.indexOf('\n', position);
    return newline === -1 ? flight.length : newline;
  };
  // Повтор id бывает только у потоков, где главное значение первое.
  const add = (id: number, row: Row) => {
    if (!rows.has(id)) rows.set(id, row);
  };

  while (position < flight.length) {
    if (flight[position] === '\n') {
      position += 1;
      continue;
    }
    header.lastIndex = position;
    const match = header.exec(flight);
    if (!match) {
      broken += 1;
      position = lineEnd() + 1;
      continue;
    }
    const id = parseInt(match[1] || '0', 16);
    const start = header.lastIndex;
    const tag = flight[start] ?? '';

    if (tag !== '' && lengthTags.includes(tag)) {
      size.lastIndex = start + 1;
      const length = size.exec(flight)?.[1];
      if (length === undefined) {
        broken += 1;
        position = lineEnd() + 1;
        continue;
      }
      position = skipBytes(flight, size.lastIndex, parseInt(length, 16));
      if (position > flight.length) broken += 1;
      if (tag === 'T') add(id, { text: flight.slice(size.lastIndex, position) });
      continue;
    }

    const end = lineEnd();
    if (serviceTag.test(tag)) {
      if (tag === 'E') errors += 1;
    } else {
      try {
        add(id, { model: JSON.parse(flight.slice(start, end)) as unknown });
      } catch {
        broken += 1;
      }
    }
    position = end + 1;
  }
  return { rows, broken, errors };
}

/** Элемент React лежит кортежем `["$", type, key, props]`, а ссылки обращаются к его полям по именам. */
const elementFields: Record<string, string> = { type: '1', key: '2', props: '3' };

/** Куда указывает строка: `$5`, `$L5`, `$@5`, `$Q5`, `$W5`, `$5:props:items:0`. `null`: это не ссылка на данные. */
function referenceTarget(value: string): string | null {
  if (value[0] !== '$') return null;
  const target = /^\$[L@QW]?([0-9a-f]{1,12}(?::.*)?)$/s.exec(value);
  return target?.[1] ?? null;
}

export interface FlightPage {
  readonly stats: FlightStats;
  /** Объекты страницы, у которых есть такое свойство. Имя должно быть в списке при открытии. */
  owners(name: string): readonly RawObject[];
  /** Значение целиком: ссылки, даты и экранирование раскрыты. Цикл и слишком глубокая ветка дают `undefined`. */
  value(raw: unknown): unknown;
}

function collectOwners(rows: Map<number, Row>, names: readonly string[]): Map<string, RawObject[]> {
  const owners = new Map<string, RawObject[]>(names.map((name) => [name, []]));
  // Каждый объект лежит ровно в одной строке потока, поэтому по ссылкам ходить не нужно и циклов нет.
  const queue: object[] = [];
  for (const row of rows.values()) if ('model' in row && isObject(row.model)) queue.push(row.model);
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    if (Array.isArray(current)) {
      for (const item of current) if (isObject(item)) queue.push(item);
      continue;
    }
    for (const [key, item] of Object.entries(current as RawObject)) {
      owners.get(key)?.push(current as RawObject);
      if (isObject(item)) queue.push(item);
    }
  }
  return owners;
}

/** Разбирает страницу. `names`: свойства, по которым потом ищут данные. */
export function openFlightPage(html: string, names: readonly string[]): FlightPage {
  const { flight, broken } = extractFlight(html);
  const parsed = readRows(flight);
  const { rows } = parsed;
  const owners = collectOwners(rows, names);

  /** Идёт по ссылке до ещё не раскрытого значения. */
  function locate(reference: string, budget: { hops: number }): { text: string } | { raw: unknown } | null {
    budget.hops -= 1;
    if (budget.hops < 0) return null;
    const [id = '', ...path] = reference.split(':');
    const row = rows.get(parseInt(id, 16));
    if (!row) return null;
    if ('text' in row) return path.length === 0 ? row : null;
    let raw = row.model;
    for (const name of path) {
      for (let target = typeof raw === 'string' ? referenceTarget(raw) : null; target !== null; ) {
        const next = locate(target, budget);
        if (!next || 'text' in next) return null;
        raw = next.raw;
        target = typeof raw === 'string' ? referenceTarget(raw) : null;
      }
      if (!isObject(raw)) return null;
      const key = Array.isArray(raw) && raw[0] === '$' ? (elementFields[name] ?? name) : name;
      if (!Object.hasOwn(raw, key)) return null;
      raw = (raw as RawObject)[key];
    }
    return { raw };
  }

  function value(root: unknown): unknown {
    const done = new Map<object, unknown>();
    const active = new Set<object>();

    function text(source: string, depth: number): unknown {
      if (source[0] !== '$' || source === '$') return source;
      if (source[1] === '$') return source.slice(1);
      if (source[1] === 'D') return source.slice(2);
      if (source[1] === 'n') return source.slice(2);
      if (source === '$NaN') return NaN;
      if (source === '$Infinity') return Infinity;
      if (source === '$-Infinity') return -Infinity;
      if (source === '$-0') return -0;
      const target = referenceTarget(source);
      const found = target === null ? null : locate(target, { hops: maxHops });
      if (!found) return undefined;
      return 'text' in found ? found.text : resolve(found.raw, depth + 1);
    }

    function resolve(raw: unknown, depth: number): unknown {
      if (depth > maxDepth) return undefined;
      if (typeof raw === 'string') return text(raw, depth);
      if (!isObject(raw)) return raw;
      if (done.has(raw)) return done.get(raw);
      if (active.has(raw)) return undefined;
      active.add(raw);
      let result: unknown;
      if (Array.isArray(raw)) result = raw.map((item) => resolve(item, depth + 1));
      else {
        const copy: RawObject = {};
        for (const [key, item] of Object.entries(raw)) {
          // Присваивание по этому имени сменило бы прототип.
          if (key !== '__proto__') copy[key] = resolve(item, depth + 1);
        }
        result = copy;
      }
      active.delete(raw);
      done.set(raw, result);
      return result;
    }

    return resolve(root, 0);
  }

  return {
    stats: {
      length: flight.length,
      rows: rows.size,
      broken: broken + parsed.broken,
      errors: parsed.errors,
    },
    owners: (name) => owners.get(name) ?? [],
    value,
  };
}
