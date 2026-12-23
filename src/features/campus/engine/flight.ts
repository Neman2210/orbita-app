/**
 * Чтение потока React Flight из HTML. Ничего не выполняет: скрипты только ищутся как текст.
 * Формат внутренний, поэтому непонятные строки пропускаются и считаются, а не роняют разбор.
 */

/** Глубже настоящих данных не бывает, а враждебную вложенность и цепочки ссылок это обрывает. */
const maxDepth = 100;
const maxHops = 200;

export interface FlightStats {
  /** Длина склеенного потока в байтах UTF-8. */
  bytes: number;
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

function decodeBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/** Склеенный поток из всех `self.__next_f.push([1,"…"])`. Куски могли разрезать что угодно, даже эмодзи. */
export function extractFlight(html: string): { bytes: Uint8Array; broken: number } {
  const parts: Uint8Array[] = [];
  const encoder = new TextEncoder();
  let text: string[] = [];
  let broken = 0;
  // Соседние строки кодируются вместе: половинки эмодзи из двух кусков должны встретиться до кодирования.
  const flush = () => {
    if (text.length > 0) parts.push(encoder.encode(text.join('')));
    text = [];
  };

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
      const literal = literalEnd(script, push.lastIndex);
      if (literal === -1) {
        broken += 1;
        break;
      }
      try {
        const chunk = JSON.parse(script.slice(push.lastIndex, literal)) as string;
        if (match[1] === '1') text.push(chunk);
        else {
          const binary = decodeBase64(chunk);
          flush();
          parts.push(binary);
        }
      } catch {
        broken += 1;
      }
      // Продолжаем после литерала: внутри него мог лежать похожий текст.
      push.lastIndex = literal;
    }
  }
  flush();
  return { bytes: parts.length === 1 && parts[0] ? parts[0] : concat(parts), broken };
}

const newline = 10;
const comma = 44;
const colon = 58;

function hexDigit(byte: number | undefined): number {
  if (byte === undefined) return -1;
  if (byte >= 48 && byte <= 57) return byte - 48;
  if (byte >= 97 && byte <= 102) return byte - 87;
  return -1;
}

/** Виды строк, у которых после метки идёт длина в байтах: текст (T) и двоичные данные. */
const lengthTags = new Set(Array.from('TAOoUSsLlGgMmVb', (char) => char.charCodeAt(0)));
const textTag = 'T'.charCodeAt(0);
const errorTag = 'E'.charCodeAt(0);

/** Модули (I), подсказки (H), отладка (D), ошибки (E), потоки (R, r, X, x, C) и прочее без данных страницы. */
const isServiceTag = (byte: number) => (byte >= 65 && byte <= 90) || byte === 35 || byte === 114 || byte === 120;

function readRows(bytes: Uint8Array): { rows: Map<number, Row>; broken: number; errors: number } {
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const rows = new Map<number, Row>();
  let broken = 0;
  let errors = 0;
  let position = 0;
  const lineEnd = () => {
    const end = bytes.indexOf(newline, position);
    return end === -1 ? bytes.length : end;
  };
  // Повтор id бывает только у потоков, где главное значение первое.
  const add = (id: number, row: Row) => {
    if (!rows.has(id)) rows.set(id, row);
  };

  while (position < bytes.length) {
    if (bytes[position] === newline) {
      position += 1;
      continue;
    }
    let id = 0;
    let digits = 0;
    for (let digit = hexDigit(bytes[position]); digit !== -1; digit = hexDigit(bytes[position + digits])) {
      id = id * 16 + digit;
      digits += 1;
    }
    if (bytes[position + digits] !== colon || digits > 12) {
      broken += 1;
      position = lineEnd() + 1;
      continue;
    }
    position += digits + 1;
    const tag = bytes[position] ?? newline;

    if (lengthTags.has(tag)) {
      let length = 0;
      let end = position + 1;
      for (let digit = hexDigit(bytes[end]); digit !== -1; digit = hexDigit(bytes[end])) {
        length = length * 16 + digit;
        end += 1;
      }
      if (bytes[end] !== comma || end === position + 1) {
        broken += 1;
        position = lineEnd() + 1;
        continue;
      }
      position = end + 1 + length;
      if (position > bytes.length) broken += 1;
      if (tag === textTag) add(id, { text: decoder.decode(bytes.subarray(end + 1, position)) });
      continue;
    }

    const end = lineEnd();
    if (isServiceTag(tag)) {
      if (tag === errorTag) errors += 1;
    } else {
      try {
        add(id, { model: JSON.parse(decoder.decode(bytes.subarray(position, end))) as unknown });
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
  const { bytes, broken } = extractFlight(html);
  const parsed = readRows(bytes);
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
      bytes: bytes.length,
      rows: rows.size,
      broken: broken + parsed.broken,
      errors: parsed.errors,
    },
    owners: (name) => owners.get(name) ?? [],
    value,
  };
}
