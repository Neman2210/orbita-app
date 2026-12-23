import type { IsoDate } from '@/lib/date';
import type { ContestConfig } from './config';
import type { ContestEvent } from './event';

/** Что нужно чистому разбору страницы. */
export interface ParseContext {
  config: ContestConfig;
  today: IsoDate;
  /** Год, за который ищем: с сентября это следующий год. */
  season: number;
}

/** Что collect() даёт источнику. Сеть, время и отмена только отсюда. */
export interface SourceContext extends ParseContext {
  /** Начало поиска, секунды unix. */
  now: number;
  get(url: string): Promise<string>;
  json(url: string, body?: unknown): Promise<unknown>;
  form(url: string, fields: Record<string, string>): Promise<string>;
  pause(ms: number): Promise<void>;
  /** Источник ответил не полностью. Причина видна в списке источников. */
  partial(message: string): void;
  /**
   * Выполняет задания, не больше `limit` сразу, и сохраняет их порядок. Упавшее задание попадает
   * в `partial`. Если не удалось ни одно, бросается ошибка; при `required = false` остаётся пустой список.
   */
  each<T, R>(
    items: readonly T[],
    limit: number,
    job: (item: T) => Promise<R>,
    label: (item: T) => string,
    required?: boolean,
  ): Promise<R[]>;
}

export interface Source {
  title: string;
  run(context: SourceContext): Promise<ContestEvent[]>;
}

export const isEvent = (event: ContestEvent | null): event is ContestEvent => event !== null;

/**
 * Страница с кодом 200 может оказаться проверкой «вы не робот» или новой вёрсткой. Без знакомых меток
 * это ошибка источника, а не «ничего не найдено».
 */
export function recognised(page: string, ...marks: string[]): string {
  if (marks.some((mark) => page.includes(mark))) return page;
  throw new Error('страница не распознана: сайт сменил вёрстку или просит подтвердить, что вы не робот');
}

/** Число страниц из настроек, которые правит владелец. */
export const pageCount = (value: number, max: number): number =>
  Math.min(max, Math.max(1, Math.trunc(value) || 1));

export const range = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);

/**
 * Страницы одного списка по порядку. Первая обязательна, сбой следующей оставляет уже найденное.
 * `load` возвращает `false`, когда дальше страниц нет.
 */
export async function eachPage(
  context: SourceContext,
  label: string,
  count: number,
  load: (page: number) => Promise<boolean>,
): Promise<void> {
  for (const page of range(1, count)) {
    try {
      if (!(await load(page))) return;
    } catch (error) {
      if (page === 1 || isCancelled(error)) throw error;
      context.partial(`${label}, страница ${page}: ${messageOf(error)}`);
      return;
    }
  }
}

export class CancelledError extends Error {
  constructor() {
    super('поиск отменён');
  }
}

export const isCancelled = (error: unknown): boolean => error instanceof CancelledError;
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
