import { defineSetting, getSetting, useSetting, z } from '@/data';
import { defaultConfig, sourceNames, type ContestConfig } from './engine';

/**
 * Каждый список хранится отдельной настройкой: правка каналов на телефоне не затирает правку запросов на ПК.
 * Пределы нужны, чтобы один поиск не превращался в сотни обращений к чужим сайтам.
 */
export const maxItems = 30;

export const channelName = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

const feedSchema = z.object({
  name: z.string().trim().min(1).max(60),
  url: z.url({ protocol: /^https$/ }).max(500),
  pages: z.number().int().min(1).max(10),
  notes: z.array(z.string().max(120)).max(5),
});
export type Feed = z.output<typeof feedSchema>;
export const isFeed = (value: unknown): value is Feed => feedSchema.safeParse(value).success;

export const sourcesSetting = defineSetting({
  key: 'contests.sources',
  // Незнакомое имя мог записать более новый выпуск приложения: сохраняем его.
  schema: z.object({ disabled: z.array(z.string()) }),
  fallback: { disabled: defaultConfig.disabledSources },
  scope: 'synced',
});

export const channelsSetting = defineSetting({
  key: 'contests.channels',
  schema: z.array(z.object({ name: z.string().regex(channelName), kz: z.boolean() })).max(maxItems),
  fallback: defaultConfig.telegramChannels.map((name) => ({ name, kz: defaultConfig.kzChannels.includes(name) })),
  scope: 'synced',
});

export const feedsSetting = defineSetting({
  key: 'contests.feeds',
  schema: z.array(feedSchema).max(maxItems),
  fallback: defaultConfig.feeds.map((feed): Feed => ({ ...feed })),
  scope: 'synced',
});

export const queriesSetting = defineSetting({
  key: 'contests.queries',
  schema: z.array(z.string().trim().min(1).max(200)).max(maxItems),
  fallback: defaultConfig.searchQueries,
  scope: 'synced',
});

export const majorSetting = defineSetting({
  key: 'contests.major',
  schema: z.object({
    events: z.array(z.string().trim().min(1).max(80)).max(200),
    prizeUsd: z.number().int().min(0).max(1_000_000_000),
  }),
  fallback: { events: defaultConfig.majorEvents, prizeUsd: defaultConfig.majorPrizeUsd },
  scope: 'synced',
});

type ValueOf<S> = S extends { fallback: infer T } ? T : never;
interface Stored {
  sources: ValueOf<typeof sourcesSetting>;
  channels: ValueOf<typeof channelsSetting>;
  feeds: ValueOf<typeof feedsSetting>;
  queries: ValueOf<typeof queriesSetting>;
  major: ValueOf<typeof majorSetting>;
}

export const toConfig = ({ sources, channels, feeds, queries, major }: Stored): ContestConfig => ({
  ...defaultConfig,
  disabledSources: sourceNames.filter((name) => sources.disabled.includes(name)),
  telegramChannels: channels.map(({ name }) => name),
  kzChannels: channels.filter(({ kz }) => kz).map(({ name }) => name),
  feeds,
  searchQueries: queries,
  majorEvents: major.events,
  majorPrizeUsd: major.prizeUsd,
});

export async function readConfig(): Promise<ContestConfig> {
  const [sources, channels, feeds, queries, major] = await Promise.all([
    getSetting(sourcesSetting),
    getSetting(channelsSetting),
    getSetting(feedsSetting),
    getSetting(queriesSetting),
    getSetting(majorSetting),
  ]);
  return toConfig({ sources, channels, feeds, queries, major });
}

/** `undefined`, пока настройки читаются. */
export function useConfig(): ContestConfig | undefined {
  const [sources] = useSetting(sourcesSetting);
  const [channels] = useSetting(channelsSetting);
  const [feeds] = useSetting(feedsSetting);
  const [queries] = useSetting(queriesSetting);
  const [major] = useSetting(majorSetting);
  return sources && channels && feeds && queries && major
    ? toConfig({ sources, channels, feeds, queries, major })
    : undefined;
}

/** От этого зависит готовый список: сменилось, значит его надо собрать заново, но сеть не нужна. */
export const listKey = ({ disabledSources, majorEvents, majorPrizeUsd }: ContestConfig): string =>
  JSON.stringify([disabledSources, majorEvents, majorPrizeUsd]);

/** От этого зависит, что спрашивать у сайтов: сменилось, значит нужен новый поиск. */
export const searchKey = ({ telegramChannels, kzChannels, feeds, searchQueries }: ContestConfig): string =>
  JSON.stringify([telegramChannels, kzChannels, feeds, searchQueries]);

const choice = <const T extends readonly [string, ...string[]]>(values: T) => z.enum(values);

/** Выбранные фильтры помнит каждое устройство отдельно. Слова поиска не хранятся. */
export const filtersSetting = defineSetting({
  key: 'contests.filters',
  schema: z.object({
    geo: choice(['any', 'mine', 'kz', 'online', 'abroad']),
    /** Вид события словами движка, пусто: любой. */
    type: z.string(),
    who: choice(['any', 'школьники', 'студенты']),
    show: choice(['all', 'new', 'week', 'saved', 'applied', 'hidden']),
    order: choice(['priority', 'date']),
  }),
  fallback: { geo: 'any', type: '', who: 'any', show: 'all', order: 'priority' },
  scope: 'device',
});
export type Filters = ValueOf<typeof filtersSetting>;
export const defaultFilters: Filters = filtersSetting.fallback;
