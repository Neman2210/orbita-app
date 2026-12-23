import type { z } from '@/data';
import type { FlightPage } from './flight';

/** Что вышло из разбора. Значений из ответа здесь нет, только имена полей: отчёт можно писать в журнал. */
export type ParseReport = {
  /** Прочитанные записи главного списка. */
  records: number;
  /** Записи, которые пришлось пропустить, во всех списках источника. */
  skipped: number;
  /** Где именно: `assignments[].deadline`. Не больше десяти. */
  problems: string[];
  /** Поля, которых нет ни у одной записи: возможно, сайт их переименовал. */
  missingFields: string[];
  /**
   * Страница пришла не целиком или часть её не раскрылась. Данные могут быть неполными, даже когда
   * `skipped: 0`. Причины в `problems` начинаются с `page.`.
   */
  incomplete: boolean;
  /** Испорченные и оборванные куски страницы. */
  broken: number;
  /** Ошибки, о которых сообщил сам сайт: часть страницы у него не собралась. */
  errors: number;
};

/** `format-changed`: ожидаемого списка нет или его записи стали другими. Это не «пусто». */
export type Parsed<T> =
  | { ok: true; data: T; report: ParseReport }
  | { ok: false; reason: 'format-changed'; missing: string[]; report: ParseReport };

/** Копит пропуски по мере разбора одного источника. */
export class Report {
  private readonly value: ParseReport = { records: 0, skipped: 0, problems: [], missingFields: [], incomplete: false, broken: 0, errors: 0 };
  private readonly page: FlightPage | null;

  /** Без страницы: источник отвечает обычным JSON. */
  constructor(page: FlightPage | null = null) {
    this.page = page;
    if (!page) return;
    const { broken, errors, missing } = page.stats;
    Object.assign(this.value, { broken, errors });
    if (broken > 0) this.lose('page.broken');
    if (errors > 0) this.lose('page.errors');
    if (missing > 0) this.lose('page.missing');
  }

  skip(problem: string): void {
    this.value.skipped += 1;
    this.note(problem);
  }

  /** Странность, из-за которой ничего не пропало. */
  note(problem: string): void {
    const { problems } = this.value;
    if (problems.length < 10 && !problems.includes(problem)) problems.push(problem);
  }

  /** Часть данных не дошла или не раскрылась. */
  lose(problem: string): void {
    this.value.incomplete = true;
    this.note(problem);
  }

  missingField(field: string): void {
    if (!this.value.missingFields.includes(field)) this.value.missingFields.push(field);
  }

  done<T>(data: T, records: number): Parsed<T> {
    this.value.records = records;
    return { ok: true, data, report: this.finish() };
  }

  changed(...missing: string[]): Parsed<never> {
    return { ok: false, reason: 'format-changed', missing, report: this.finish() };
  }

  /** Предел работы виден только после чтения значений. */
  private finish(): ParseReport {
    if (this.page?.stats.limited) this.lose('page.limit');
    return this.value;
  }
}

type RawObject = Record<string, unknown>;
export const isRecord = (value: unknown): value is RawObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

interface ReadResult<T> {
  items: T[];
  /** Какие из `items` прочитаны не полностью. */
  partial: Set<T>;
  /** Где споткнулась каждая пропущенная запись. */
  problems: string[];
}

function readItems<S extends z.ZodType>(raw: readonly unknown[], schema: S, name: string, page?: FlightPage): ReadResult<z.output<S>> {
  const items: z.output<S>[] = [];
  const partial = new Set<z.output<S>>();
  const problems: string[] = [];
  for (const item of raw) {
    const result = schema.safeParse(item);
    if (result.success) {
      items.push(result.data);
      if (page?.isPartial(item)) partial.add(result.data);
    } else {
      const path = result.error.issues[0]?.path ?? [];
      problems.push(`${name}[]${path.map((part) => (typeof part === 'number' ? '[]' : `.${String(part)}`)).join('')}`);
    }
  }
  return { items, partial, problems };
}

/** Проверяет записи по одной: испорченная не мешает остальным. */
export function readList<S extends z.ZodType>(raw: readonly unknown[], schema: S, name: string, report: Report): z.output<S>[] {
  const { items, problems } = readItems(raw, schema, name);
  problems.forEach((problem) => report.skip(problem));
  return items;
}

export interface ListShape<S extends z.ZodType> {
  /** Имя свойства со списком. */
  name: string;
  schema: S;
  /** Поля, по которым список узнаётся, даже если его записи не проходят проверку. */
  fields: readonly string[];
  /** Без этих полей список бесполезен или обманчив: их нет ни у одной записи, значит, формат сменился. */
  critical?: readonly string[];
  /** Дополнительная проверка объекта, в котором лежит список. */
  owner?: (owner: RawObject) => boolean;
}

/**
 * Ищет список по имени свойства и набору полей. Одинаковых имён на странице может быть несколько,
 * поэтому сначала важно, насколько полон набор полей, и только потом число годных записей. Пустой список
 * принимается, только если рядом нет такого же, но нечитаемого. `null`: списка нет или формат другой.
 */
export function findList<S extends z.ZodType>(
  page: FlightPage,
  { name, schema, fields, critical = [], owner: accepts = () => true }: ListShape<S>,
  report: Report,
): { owner: RawObject; items: z.output<S>[]; partial: ReadonlySet<z.output<S>> } | null {
  type Candidate = ReadResult<z.output<S>> & { owner: RawObject; absent: string[]; rank: [number, number, number] };
  let best: Candidate | null = null;
  let vacant: Candidate | null = null;
  const seen = new Set<unknown>();

  for (const owner of page.owners(name)) {
    if (!accepts(owner)) continue;
    const { value: raw, lost } = page.read(owner[name]);
    if (lost) report.lose(`page.lost.${name}`);
    if (!Array.isArray(raw) || seen.has(raw)) continue;
    seen.add(raw);
    const read = readItems(raw, schema, name, page);
    const absent = fields.filter((field) => !raw.some((item) => isRecord(item) && field in item));
    const present = fields.length - absent.length;
    const isUsable = read.items.length > 0 && present * 2 >= fields.length && !absent.some((field) => critical.includes(field));
    const candidate: Candidate = { owner, absent, ...read, rank: [Number(isUsable), present, read.items.length] };
    if (raw.length === 0) vacant ??= candidate;
    // Свой список с испорченными записями отличается от чужого с тем же именем набором полей.
    else if ((read.items.length > 0 || present * 3 >= fields.length) && isHigher(candidate.rank, best?.rank)) best = candidate;
  }

  const found = best ?? vacant;
  if (!found) return null;
  found.problems.forEach((problem) => report.skip(problem));
  if (found === best) {
    found.absent.forEach((field) => report.missingField(`${name}[].${field}`));
    if (found.items.length === 0 || found.absent.some((field) => critical.includes(field))) return null;
  }
  return found;
}

function isHigher(rank: readonly number[], other: readonly number[] | undefined): boolean {
  if (!other) return true;
  const index = rank.findIndex((value, place) => value !== other[place]);
  return index !== -1 && (rank[index] ?? 0) > (other[index] ?? 0);
}

/** Значение соседнего свойства: сначала из того же объекта, затем первое подходящее на странице. */
export function findNear(
  page: FlightPage,
  owner: RawObject,
  name: string,
  fits: (value: unknown) => boolean,
  report: Report,
): unknown {
  const seen = new Set<unknown>();
  for (const candidate of [owner, ...page.owners(name)]) {
    if (!Object.hasOwn(candidate, name)) continue;
    const { value, lost } = page.read(candidate[name]);
    if (lost) report.lose(`page.lost.${name}`);
    if (seen.has(value)) continue;
    seen.add(value);
    if (fits(value)) return value;
  }
  return undefined;
}
