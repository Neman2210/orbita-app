/** Договор адаптера. Новый источник: файл рядом и строка в `sources/index.ts`, экраны менять не нужно. */
export type AdapterId = 'github' | 'youtube';

export type ErrorKind =
  /** Источнику нужен ключ, а его нет. */
  | 'nokey'
  /** Нет сети или сервер не ответил. */
  | 'offline'
  | 'limit'
  | 'key'
  /** Не найдено или нет доступа: оба сервиса намеренно отвечают одинаково. */
  | 'missing'
  | 'failed';

export interface SourceError {
  kind: ErrorKind;
  /** Когда есть смысл попробовать снова. Только для `limit`. */
  retryAt: number | null;
}

export type ItemKind = 'release' | 'commit' | 'video';

export interface SourceItem {
  kind: ItemKind;
  title: string;
  url: string;
  /** ISO со временем. */
  at: string;
}

export interface SourceData {
  name: string;
  url: string;
  /** Чего источник не прислал, того здесь нет: ноль это только настоящий ноль. */
  values: Record<string, number>;
  /** Показатели, которые владелец канала скрыл. */
  hidden: string[];
  items: SourceItem[];
}

export type LoadResult =
  | {
      ok: true;
      data: SourceData;
      /** Что в этот раз не загрузилось: остаётся прежнее. */
      missed: ItemKind[];
      /** Лимит кончился на этом ответе: до этого времени источник не спрашиваем. */
      pausedUntil: number | null;
    }
  | { ok: false; error: SourceError };

export interface Metric {
  id: string;
  title: string;
  /** Подпись в виджете: «звёзды». */
  short: string;
  /** Пояснение под графиком. */
  note?: string;
}

export interface Adapter {
  id: AdapterId;
  title: string;
  /** Имя ключа в `secrets` платформы. */
  secret: string;
  needsKey: boolean;
  /** Сколько источников помещается в часовой лимит без ключа. */
  perHour?: number;
  metrics: readonly Metric[];
  /** `ref` из ссылки или короткой записи. `null`: это не наш адрес. */
  parse(input: string): string | null;
  /** Адрес страницы, пока источник ни разу не ответил. */
  pageUrl(ref: string): string;
  /** После `signal` запросов с этим ключом больше нет. */
  load(ref: string, key: string | null, signal: AbortSignal): Promise<LoadResult>;
}

export const failure = (kind: ErrorKind, retryAt: number | null = null): { ok: false; error: SourceError } => ({
  ok: false,
  error: { kind, retryAt },
});
