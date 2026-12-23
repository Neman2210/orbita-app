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
  /** Ссылки на строки, которых в потоке нет: страница пришла не целиком. */
  missing: number;
  /** Страница разворачивается во что-то слишком большое, часть значений не раскрыта. */
  readonly limited: boolean;
}

/** `cut`: текст короче обещанной длины. */
type Row = { text: string; cut: boolean } | { model: unknown };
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
function readLiteral(script: string, start: number, isFirst: boolean): { text: string | null; end: number } | null {
  // Обычно в скрипте один вызов, и литерал кончается последней кавычкой: так в разы быстрее поиска.
  // Со вторым вызовом догадка уже не сбылась, и повторять её на каждом незачем.
  if (isFirst) {
    const last = script.lastIndexOf('"') + 1;
    const whole = last > start + 1 ? parseText(script.slice(start, last)) : null;
    if (whole !== null) return { text: whole, end: last };
  }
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
    let isFirst = true;
    // 1: текст, 3: двоичный кусок в base64.
    const push = /\.push\(\s*\[\s*([13])\s*,\s*(?=")/g;
    for (let match = push.exec(script); match; match = push.exec(script)) {
      const literal = readLiteral(script, push.lastIndex, isFirst);
      isFirst = false;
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
  // Последний двоичный кусок кончился посреди буквы.
  const tail = decoder.decode();
  if (tail !== '') broken += 1;
  return { flight: chunks.join('') + tail, broken };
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
/** Из них на эти можно сослаться по номеру. Отладка `D` не считается: она приходит раньше самой строки. */
const referableTags = 'IRrXx';

interface Rows {
  rows: Map<number, Row>;
  /** Номера модулей, потоков и двоичных строк. */
  services: Set<number>;
}

function readRows(flight: string): Rows & { broken: number; errors: number } {
  const rows = new Map<number, Row>();
  const services = new Set<number>();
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
      const cut = position > flight.length;
      if (cut) broken += 1;
      if (tag === 'T') add(id, { text: flight.slice(size.lastIndex, position), cut });
      else services.add(id);
      continue;
    }

    const end = lineEnd();
    if (serviceTag.test(tag)) {
      if (tag === 'E') errors += 1;
      if (referableTags.includes(tag)) services.add(id);
      if (end === flight.length) broken += 1;
    } else {
      try {
        const model = JSON.parse(flight.slice(start, end)) as unknown;
        add(id, { model });
        // Без перевода строки не видно, всё ли число дошло.
        if (end === flight.length && typeof model === 'number') broken += 1;
      } catch {
        broken += 1;
      }
    }
    position = end + 1;
  }
  return { rows, services, broken, errors };
}

/** Элемент React лежит кортежем `["$", type, key, props]`, а ссылки обращаются к его полям по именам. */
const elementFields: Record<string, string> = { type: '1', key: '2', props: '3' };

/** Куда указывает строка: `$5`, `$L5`, `$@5`, `$Q5`, `$W5`, `$5:props:items:0`. `null`: это не ссылка на данные. */
function referenceTarget(value: string): string | null {
  if (value[0] !== '$') return null;
  const target = /^\$[L@QW]?([0-9a-f]{1,12}(?::.*)?)$/s.exec(value);
  return target?.[1] ?? null;
}

/** Номер строки, на которую ссылается текст. Элемент `$` и экранированный доллар ссылками не считаются. */
function referencedRow(value: string): number | null {
  const id = /^\$[L@QW]?([0-9a-f]{1,12})(?::|$)/.exec(value)?.[1];
  return id === undefined ? null : parseInt(id, 16);
}

export interface FlightPage {
  readonly stats: FlightStats;
  /** Объекты страницы, у которых есть такое свойство. Имя должно быть в списке при открытии. */
  owners(name: string): readonly RawObject[];
  /**
   * Значение целиком: ссылки, даты и экранирование раскрыты. То, что не дошло или не раскрылось, это
   * `undefined`, как и `$undefined`, но тогда `lost: true`.
   */
  read(raw: unknown): { value: unknown; lost: boolean };
  /** То же без признака потери. */
  value(raw: unknown): unknown;
  /** Внутри этого объекта, полученного от `read`, чего-то не хватает. */
  isPartial(value: unknown): boolean;
}

function scan({ rows, services }: Rows, names: readonly string[]): { owners: Map<string, RawObject[]>; missing: number } {
  const owners = new Map<string, RawObject[]>(names.map((name) => [name, []]));
  let missing = 0;
  // Каждый объект лежит ровно в одной строке потока, поэтому по ссылкам ходить не нужно и циклов нет.
  const queue: object[] = [];
  const visit = (item: unknown) => {
    if (isObject(item)) queue.push(item);
    else if (typeof item === 'string') {
      const id = referencedRow(item);
      if (id !== null && !rows.has(id) && !services.has(id)) missing += 1;
    }
  };
  for (const row of rows.values()) if ('model' in row) visit(row.model);
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    if (Array.isArray(current)) {
      // Второе место в элементе это компонент, а не данные.
      const isElement = current[0] === '$';
      current.forEach((item, place) => {
        if (!isElement || place !== 1) visit(item);
      });
      continue;
    }
    for (const [key, item] of Object.entries(current as RawObject)) {
      owners.get(key)?.push(current as RawObject);
      visit(item);
    }
  }
  return { owners, missing };
}

/** Куда привела ссылка. `service`: модуль или поток, данных там не бывает. `null`: не дошло. */
type Located = { text: string; cut: boolean } | { raw: unknown } | 'service' | null;

interface Resolved {
  value: unknown;
  /** Примерная длина значения в развёрнутом виде: общие части считаются столько раз, сколько встречаются. */
  size: number;
  lost: boolean;
  /** Оборвано из-за цикла или глубины. Зависит от места входа, поэтому для других чтений не запоминается. */
  cut: boolean;
}

/** Разбирает страницу. `names`: свойства, по которым потом ищут данные. */
export function openFlightPage(html: string, names: readonly string[]): FlightPage {
  const { flight, broken } = extractFlight(html);
  const parsed = readRows(flight);
  const { rows, services } = parsed;
  const { owners, missing } = scan(parsed, names);

  // Ссылки позволяют маленькой странице развернуться в огромную. Предел на всю страницу держит работу
  // и размер ответа почти линейными, настоящим страницам хватает с большим запасом.
  let budget = 8 * flight.length + 1_000_000;
  let limited = false;
  const spend = (work: number): boolean => {
    if (work > budget) {
      limited = true;
      return false;
    }
    budget -= work;
    return true;
  };

  const located = new Map<string, Located>();
  const objects = new Map<object, Resolved>();
  const references = new Map<string, Resolved>();
  const partial = new WeakSet<object>();
  const issued = new WeakSet<object>();

  /** Идёт по ссылке до ещё не раскрытого значения. */
  function locate(reference: string, depth: number): Located {
    if (!spend(reference.length)) return null;
    const known = located.get(reference);
    if (known !== undefined) return known;
    if (depth > maxHops) return null;
    // Пока ответа нет, повторный вопрос значит цикл.
    located.set(reference, null);
    const found = follow(reference, depth);
    located.set(reference, found);
    return found;
  }

  function follow(reference: string, depth: number): Located {
    const [id = '', ...path] = reference.split(':');
    const row = rows.get(parseInt(id, 16));
    if (!row) return services.has(parseInt(id, 16)) ? 'service' : null;
    if ('text' in row) return path.length === 0 ? row : null;
    let raw = row.model;
    for (const name of path) {
      for (let hops = 0; typeof raw === 'string'; hops += 1) {
        const target = hops < maxHops ? referenceTarget(raw) : null;
        const next = target === null ? null : locate(target, depth + 1);
        if (next === null || next === 'service') return next;
        if ('text' in next) return null;
        raw = next.raw;
      }
      if (!isObject(raw)) return null;
      const key = Array.isArray(raw) && raw[0] === '$' ? (elementFields[name] ?? name) : name;
      if (!Object.hasOwn(raw, key)) return null;
      raw = (raw as RawObject)[key];
    }
    return { raw };
  }

  function read(root: unknown): { value: unknown; lost: boolean } {
    // Оборванное помнится только до конца этого чтения.
    const own = new Map<object, Resolved>();
    const active = new Set<object>();
    let size = 0;
    let lost = false;
    let cut = false;

    /** Считает размер и потери одной части отдельно от остальных. */
    const measure = (compute: () => unknown): Resolved => {
      const outer = { size, lost, cut };
      size = 1;
      lost = false;
      cut = false;
      const value = compute();
      const result = { value, size, lost, cut };
      ({ size, lost, cut } = outer);
      if (result.lost && isObject(value)) partial.add(value);
      return result;
    };
    const take = (part: Resolved): unknown => {
      size += part.size;
      lost ||= part.lost;
      cut ||= part.cut;
      return part.value;
    };
    const lose = (isCut = false): undefined => {
      lost = true;
      cut ||= isCut;
      return undefined;
    };

    function dereference(source: string, depth: number): unknown {
      const target = referenceTarget(source);
      if (target === null) return undefined;
      const found = locate(target, 0);
      if (found === null) return lose();
      if (found === 'service') return undefined;
      if (!('text' in found)) return resolve(found.raw, depth + 1);
      size += found.text.length;
      if (found.cut) lose();
      return found.text;
    }

    function text(source: string, depth: number): unknown {
      size += 1 + source.length;
      if (source[0] !== '$' || source === '$') return source;
      if (source[1] === '$') return source.slice(1);
      if (source[1] === 'D') return source.slice(2);
      if (source[1] === 'n') return source.slice(2);
      if (source === '$NaN') return NaN;
      if (source === '$Infinity') return Infinity;
      if (source === '$-Infinity') return -Infinity;
      if (source === '$-0') return -0;
      if (!spend(8 + source.length)) return lose(true);
      const known = references.get(source);
      if (known) return take(known);
      const found = measure(() => dereference(source, depth));
      if (!found.cut) references.set(source, found);
      return take(found);
    }

    function resolve(raw: unknown, depth: number): unknown {
      if (depth > maxDepth) return lose(true);
      if (typeof raw === 'string') return text(raw, depth);
      if (!isObject(raw)) {
        size += 1;
        return raw;
      }
      const known = objects.get(raw) ?? own.get(raw);
      if (known) return take(known);
      if (active.has(raw)) return lose(true);
      const entries = Array.isArray(raw) ? null : Object.entries(raw);
      if (!spend(4 * (1 + (entries ?? (raw as unknown[])).length))) return lose(true);
      active.add(raw);
      const result = measure(() => {
        if (entries === null) return (raw as unknown[]).map((item) => resolve(item, depth + 1));
        const copy: RawObject = {};
        for (const [key, item] of entries) {
          size += key.length;
          // Присваивание по этому имени сменило бы прототип.
          if (key !== '__proto__') copy[key] = resolve(item, depth + 1);
        }
        return copy;
      });
      active.delete(raw);
      (result.cut ? own : objects).set(raw, result);
      return take(result);
    }

    const result = measure(() => resolve(root, 0));
    // Дальше значение обходят целиком, поэтому его размер тоже работа. Повторно выданное уже оплачено.
    if (isObject(result.value) && issued.has(result.value)) return { value: result.value, lost: result.lost };
    if (!spend(result.size)) return { value: undefined, lost: true };
    if (isObject(result.value)) issued.add(result.value);
    return { value: result.value, lost: result.lost };
  }

  return {
    stats: {
      length: flight.length,
      rows: rows.size,
      broken: broken + parsed.broken,
      errors: parsed.errors,
      // Без корневой строки неизвестно, на что ещё страница ссылалась.
      missing: missing + (rows.size > 0 && !rows.has(0) ? 1 : 0),
      get limited() {
        return limited;
      },
    },
    owners: (name) => owners.get(name) ?? [],
    read,
    value: (raw) => read(raw).value,
    isPartial: (value) => isObject(value) && partial.has(value),
  };
}
