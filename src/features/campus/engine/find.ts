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
};

/** `format-changed`: ожидаемого списка нет или его записи стали другими. Это не «пусто». */
export type Parsed<T> =
  | { ok: true; data: T; report: ParseReport }
  | { ok: false; reason: 'format-changed'; missing: string[]; report: ParseReport };

/** Копит пропуски по мере разбора одного источника. */
export class Report {
  private readonly value: ParseReport = { records: 0, skipped: 0, problems: [], missingFields: [] };

  skip(problem: string): void {
    this.value.skipped += 1;
    this.note(problem);
  }

  /** Странность, из-за которой ничего не пропало. */
  note(problem: string): void {
    const { problems } = this.value;
    if (problems.length < 10 && !problems.includes(problem)) problems.push(problem);
  }

  missingField(field: string): void {
    if (!this.value.missingFields.includes(field)) this.value.missingFields.push(field);
  }

  done<T>(data: T, records: number): Parsed<T> {
    return { ok: true, data, report: { ...this.value, records } };
  }

  changed(...missing: string[]): Parsed<never> {
    return { ok: false, reason: 'format-changed', missing, report: this.value };
  }
}

type RawObject = Record<string, unknown>;
export const isRecord = (value: unknown): value is RawObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

interface ReadResult<T> {
  items: T[];
  /** Где споткнулась каждая пропущенная запись. */
  problems: string[];
}

function readItems<S extends z.ZodType>(raw: readonly unknown[], schema: S, name: string): ReadResult<z.output<S>> {
  const items: z.output<S>[] = [];
  const problems: string[] = [];
  for (const item of raw) {
    const result = schema.safeParse(item);
    if (result.success) items.push(result.data);
    else {
      const path = result.error.issues[0]?.path ?? [];
      problems.push(`${name}[]${path.map((part) => (typeof part === 'number' ? '[]' : `.${String(part)}`)).join('')}`);
    }
  }
  return { items, problems };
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
 * поэтому выигрывает список, где больше годных записей. Пустой список принимается, только если рядом
 * нет такого же, но нечитаемого. `null`: списка нет или формат другой.
 */
export function findList<S extends z.ZodType>(
  page: FlightPage,
  { name, schema, fields, critical = [], owner: accepts = () => true }: ListShape<S>,
  report: Report,
): { owner: RawObject; items: z.output<S>[] } | null {
  type Candidate = ReadResult<z.output<S>> & { owner: RawObject; raw: unknown[] };
  let best: Candidate | null = null;
  let vacant: Candidate | null = null;
  let unreadable: Candidate | null = null;

  for (const owner of page.owners(name)) {
    if (!accepts(owner)) continue;
    const raw = page.value(owner[name]);
    if (!Array.isArray(raw)) continue;
    const candidate: Candidate = { owner, raw, ...readItems(raw, schema, name) };
    if (raw.length === 0) vacant ??= candidate;
    else if (candidate.items.length > (best?.items.length ?? 0)) best = candidate;
    else if (candidate.items.length === 0) {
      // Свой список с испорченными записями отличается от чужого с тем же именем набором полей.
      const familiar = fields.filter((field) => candidate.raw.some((item) => isRecord(item) && field in item));
      if (familiar.length * 3 >= fields.length) unreadable ??= candidate;
    }
  }

  const found = best ?? unreadable ?? vacant;
  if (!found) return null;
  found.problems.forEach((problem) => report.skip(problem));
  if (found.raw.length > 0) {
    const absent = fields.filter((field) => !found.raw.some((item) => isRecord(item) && field in item));
    absent.forEach((field) => report.missingField(`${name}[].${field}`));
    if (found.items.length === 0 || absent.some((field) => critical.includes(field))) return null;
  }
  return { owner: found.owner, items: found.items };
}

/** Значение соседнего свойства: сначала из того же объекта, затем первое подходящее на странице. */
export function findNear(page: FlightPage, owner: RawObject, name: string, fits: (value: unknown) => boolean): unknown {
  for (const candidate of [owner, ...page.owners(name)]) {
    if (!Object.hasOwn(candidate, name)) continue;
    const value = page.value(candidate[name]);
    if (fits(value)) return value;
  }
  return undefined;
}
