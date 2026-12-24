import { defineSetting, z } from '@/data';

/**
 * Последний ответ каждого источника. Только на этом устройстве и отдельно от снимков: здесь ссылки, время
 * обновления и ошибка. Своей таблицы у раздела нет, поэтому это местная настройка. Ключей API здесь не бывает.
 */
const stateSchema = z.object({
  name: z.string(),
  url: z.string().regex(/^https:\/\//),
  values: z.record(z.string(), z.number()),
  hidden: z.array(z.string()),
  items: z.array(
    z.object({
      kind: z.enum(['release', 'commit', 'video']),
      title: z.string(),
      url: z.string().regex(/^https:\/\//),
      at: z.string(),
    }),
  ),
  /** Последний удачный ответ. `null`: источник ещё ни разу не ответил. */
  fetchedAt: z.number().nullable(),
  attemptAt: z.number(),
  error: z
    .object({
      kind: z.enum(['nokey', 'offline', 'limit', 'key', 'missing', 'failed']),
      retryAt: z.number().nullable(),
    })
    .nullable(),
});
export type SourceState = z.output<typeof stateSchema>;

const cacheSchema = z.object({
  /** По `sourceKey`. */
  sources: z.record(z.string(), stateSchema),
  /** Лимит общий на весь сервис: до этого времени его источники не спрашиваем. */
  pauses: z.record(z.string(), z.number()),
});
export type SourcesCache = z.output<typeof cacheSchema>;

export const cacheSetting = defineSetting<SourcesCache>({
  key: 'projects.cache',
  schema: cacheSchema,
  fallback: { sources: {}, pauses: {} },
  scope: 'device',
});

export const periods = ['7', '30', '90', '365'] as const;
export type Period = (typeof periods)[number];
export const periodSetting = defineSetting<Period>({
  key: 'projects.period',
  schema: z.enum(periods),
  fallback: '30',
  scope: 'device',
});
