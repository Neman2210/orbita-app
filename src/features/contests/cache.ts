import { contestCache, z, type CacheRow, type JsonValue } from '@/data';
import type { ContestEvent, FoundContest, SeenState, SourceName } from './engine';

/**
 * Кеш раздела в `contestCache`, только на этом устройстве:
 * `source:<имя>` находки источника до склейки, `seen` даты первой находки, `list` готовый список, `status` ход поиска.
 * `aliases` и `hidden-from` дополняют отметки тем, что знает только это устройство: они не синхронизируются.
 * Строка неизвестного вида считается пустой: её заменит следующий поиск.
 */
const eventShape = {
  source: z.string(),
  title: z.string(),
  url: z.string().regex(/^https?:\/\//i),
  link: z.string().regex(/^https?:\/\//i).nullable(),
  about: z.string(),
  type: z.string(),
  geo: z.enum(['kz', 'online', 'abroad', 'unknown']),
  place: z.string(),
  start: z.string().nullable(),
  end: z.string().nullable(),
  deadline: z.string().nullable(),
  prize: z.string(),
  notes: z.array(z.string()),
  audience: z.array(z.string()),
  major: z.boolean(),
};

/** `foundAt`: когда источник в последний раз показал событие. */
export type CachedEvent = ContestEvent & { foundAt: number };

/** Негодная запись пропускается, остальные остаются. Негодно всё: строка испорчена. */
function tolerant<T>(item: z.ZodType<T>): z.ZodType<T[]> {
  return z.array(z.unknown()).transform((values, context) => {
    const good = values.flatMap((value) => {
      const parsed = item.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    });
    if (values.length > 0 && good.length === 0) context.addIssue({ code: 'custom', message: 'Нет ни одной годной записи' });
    return good;
  });
}

const sourceSchema = tolerant<CachedEvent>(z.object({ ...eventShape, foundAt: z.number() }));

const aliasesSchema = z.array(z.object({ key: z.string(), url: z.string() }));
export type Aliases = z.output<typeof aliasesSchema>;

export interface ListRow {
  today: string;
  /** `listKey` настроек, с которыми собран список. */
  key: string;
  events: FoundContest[];
}
const listSchema: z.ZodType<ListRow> = z.object({
  today: z.string(),
  key: z.string(),
  events: tolerant<FoundContest>(
    z.object({
      ...eventShape,
      key: z.string(),
      also: z.array(z.object({ source: z.string(), url: z.string().regex(/^https?:\/\//i), key: z.string() })),
      aliases: aliasesSchema.default([]),
      priority: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
      isNew: z.boolean(),
    }),
  ),
});

const seenSchema: z.ZodType<SeenState> = z.object({ firstRun: z.string(), seen: z.record(z.string(), z.string()) });

export interface SourceRecord {
  state: 'done' | 'partial' | 'failed';
  found: number;
  /** На русском. Пусто, если всё в порядке. */
  error: string;
  /** Последняя попытка. */
  at: number;
  /** Последний ответ. `null`: источник ещё ни разу не ответил. */
  okAt: number | null;
}

export interface StatusRow {
  /** Последний поиск по всем источникам, на который хоть кто-то ответил. */
  updatedAt: number | null;
  attemptAt: number;
  /** `searchKey` настроек последнего поиска. */
  key: string;
  sources: Partial<Record<SourceName, SourceRecord>>;
}
const statusSchema = z.object({
  updatedAt: z.number().nullable(),
  attemptAt: z.number(),
  key: z.string(),
  sources: z.record(
    z.string(),
    z.object({
      state: z.enum(['done', 'partial', 'failed']),
      found: z.number(),
      error: z.string(),
      at: z.number(),
      okAt: z.number().nullable(),
    }),
  ),
}) as z.ZodType<StatusRow>;

function entry<T>(key: string, schema: z.ZodType<T>) {
  const parse = (row: CacheRow | null | undefined): T | null => {
    const parsed = schema.safeParse(row?.data);
    return parsed.success ? parsed.data : null;
  };
  return {
    key,
    parse,
    read: async (): Promise<T | null> => parse(await contestCache.get(key)),
    write: (value: T): Promise<void> => contestCache.put(key, value as JsonValue),
  };
}

export const listCache = entry('list', listSchema);
export const seenCache = entry('seen', seenSchema);
export const statusCache = entry('status', statusSchema);
/** Под какими ещё ключами и адресами событие отметки встречалось при поиске. Ключ: id отметки. */
export const aliasCache = entry('aliases', z.record(z.string(), aliasesSchema));
/** Чем была отметка до «Скрыть». Ключ: id отметки. */
export const hiddenFromCache = entry('hidden-from', z.record(z.string(), z.enum(['saved', 'applied'])));
export const sourceCache = (name: SourceName) => entry(`source:${name}`, sourceSchema);
