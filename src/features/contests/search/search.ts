import { useSyncExternalStore } from 'react';
import { campusNow, addDays } from '@/lib/date';
import { getPlatform } from '@/platform';
import { listCache, seenCache, sourceCache, statusCache, type CachedEvent, type StatusRow } from '../cache';
import {
  dedupKey,
  sourceNames,
  type ContestConfig,
  type ContestEvent,
  type SeenState,
  type SourceName,
  type SourceStatus,
} from '../engine';
import { publishDates } from '../publish';
import { listKey, readConfig, searchKey } from '../settings';
import { openEngine } from './client';
import type { Collected } from './protocol';

/** Чем закончилась последняя попытка, если не обычным успехом. */
export type Problem = { kind: 'offline' | 'cancelled' | 'no-sources' } | { kind: 'crashed'; message: string };

export interface SearchState {
  running: boolean;
  /** Владелец нажал «Отменить», движок ещё останавливается. */
  cancelling: boolean;
  /** Кого опрашиваем сейчас. */
  names: readonly SourceName[];
  progress: Partial<Record<SourceName, SourceStatus>>;
  problem: Problem | null;
}

const idle: SearchState = { running: false, cancelling: false, names: [], progress: {}, problem: null };
let state = idle;
let controller: AbortController | null = null;
const listeners = new Set<() => void>();

function setState(change: Partial<SearchState>): void {
  state = { ...state, ...change };
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Поиск один на приложение: он продолжается, даже если уйти в другой раздел. */
export const useSearch = (): SearchState => useSyncExternalStore(subscribe, () => state);

const hour = 3_600_000;
const staleAfter = 12 * hour;
/** После неудачи раздел не повторяет поиск при каждом открытии. */
const retryAfter = 10 * 60_000;
/** Сколько держать находку, которую частично ответивший источник больше не показал. */
const keepMissing = 14 * 24 * hour;

export const needsSearch = (status: StatusRow | null, now: number): boolean =>
  !status || (now - (status.updatedAt ?? 0) > staleAfter && now - status.attemptAt > retryAfter);

/** Сам, при открытии раздела. */
export async function searchIfStale(): Promise<void> {
  if (getPlatform().http.available && navigator.onLine && needsSearch(await statusCache.read(), Date.now())) {
    await startSearch();
  }
}

export function cancelSearch(): void {
  if (!controller || controller.signal.aborted) return;
  setState({ cancelling: true });
  controller.abort();
}

/** `only`: повторить только эти источники. Никогда не бросает исключение, итог виден в `useSearch`. */
export async function startSearch(only?: readonly SourceName[]): Promise<void> {
  if (state.running || !getPlatform().http.available) return;
  if (!navigator.onLine) {
    setState({ problem: { kind: 'offline' } });
    return;
  }
  const current = new AbortController();
  controller = current;
  setState({ ...idle, running: true });
  const engine = openEngine();
  try {
    const config = await readConfig();
    const names = sourceNames.filter((name) => !config.disabledSources.includes(name) && (!only || only.includes(name)));
    if (!names.length) {
      setState({ problem: { kind: 'no-sources' } });
      return;
    }
    setState({ names });
    const result = await engine.collect({
      config,
      only: names,
      signal: current.signal,
      onProgress: (status) => setState({ progress: { ...state.progress, [status.name]: status } }),
    });
    await save(result, config, only !== undefined);
    const answered = result.status.some((status) => status.state === 'done' || status.state === 'partial');
    if (result.cancelled) setState({ problem: { kind: 'cancelled' } });
    else if (!answered && !navigator.onLine) setState({ problem: { kind: 'offline' } });
  } catch (error) {
    setState({ problem: { kind: 'crashed', message: error instanceof Error ? error.message : String(error) } });
  } finally {
    engine.close();
    controller = null;
    setState({ running: false, cancelling: false, names: [], progress: {} });
  }
}

const identity = ({ url, title }: ContestEvent) => `${url}\n${title}`;

/** Находки источника с учётом прежних: частичный ответ не должен убирать то, до чего поиск не дошёл. */
export function combine(
  fresh: readonly ContestEvent[],
  old: readonly CachedEvent[],
  { partial, now }: { partial: boolean; now: number },
): CachedEvent[] {
  const events = fresh.map((event) => ({ ...event, foundAt: now }));
  if (!partial) return events;
  const known = new Set(fresh.map(identity));
  return [...events, ...old.filter((event) => !known.has(identity(event)) && now - event.foundAt < keepMissing)];
}

async function save({ bySource, status, cancelled }: Collected, config: ContestConfig, isRetry: boolean): Promise<void> {
  const now = Date.now();
  const previous = await statusCache.read();
  const key = searchKey(config);
  const sources: StatusRow['sources'] = { ...previous?.sources };
  let answered = false;
  const firstTime: ContestEvent[] = [];

  for (const { name, state: outcome, found, error } of status) {
    const findings = bySource[name];
    const before = sources[name];
    if (findings?.events) {
      answered = true;
      const cache = sourceCache(name);
      const old = await cache.read();
      if (!old) firstTime.push(...findings.events);
      // Каналы или запросы сменились: находки убранных не держим.
      const partial = findings.state === 'partial' && previous?.key === key;
      await cache.write(combine(findings.events, old ?? [], { partial, now }));
      sources[name] = { state: findings.state, found, error, at: now, okAt: now };
    } else if (outcome === 'failed') {
      sources[name] = { state: 'failed', found: before?.found ?? 0, error, at: now, okAt: before?.okAt ?? null };
    }
  }

  await forgetNovelty(firstTime);
  const kept = previous?.updatedAt ?? null;
  // Повтор одного источника это не полный поиск, если остальных ещё ни разу не спрашивали.
  const everyoneAsked = sourceNames.every((name) => config.disabledSources.includes(name) || sources[name]);
  const complete = answered && !cancelled && (!isRetry || (kept === null && everyoneAsked));
  await rebuild(config);
  await statusCache.write({
    updatedAt: complete ? now : kept,
    attemptAt: now,
    // Отменённый поиск с новыми каналами не считается: подсказка «настройки изменились» должна остаться.
    key: previous && (isRetry || !complete) ? previous.key : key,
    sources,
  });
}

/** Источник ответил впервые: всё, что он принёс, не «новое», а просто раньше не было видно. */
async function forgetNovelty(events: readonly ContestEvent[]): Promise<void> {
  const seen = await seenCache.read();
  if (!seen || !events.length) return;
  const dates = new Map(Object.entries(seen.seen));
  for (const { title } of events) {
    const key = dedupKey(title);
    if (!dates.has(key)) dates.set(key, seen.firstRun);
  }
  await seenCache.write({ ...seen, seen: Object.fromEntries(dates) });
}

/** Год с лишним: столько помнится дата первой находки того, чего в списке уже нет. */
const forgetAfterDays = 400;

export function prune({ firstRun, seen }: SeenState, present: ReadonlySet<string>, today: string): SeenState {
  const edge = addDays(today, -forgetAfterDays);
  return { firstRun, seen: Object.fromEntries(Object.entries(seen).filter(([key, date]) => date >= edge || present.has(key))) };
}

function withoutTime(cached: CachedEvent): ContestEvent {
  const { foundAt, ...event } = cached;
  void foundAt;
  return event;
}

let queue: Promise<unknown> = Promise.resolve();

/** Собирает список из кеша без сети. Сборки идут по очереди: у них общая запись о первой находке. */
export function rebuild(config: ContestConfig): Promise<void> {
  const next = queue.then(async () => {
    const names = sourceNames.filter((name) => !config.disabledSources.includes(name));
    const rows = await Promise.all(names.map((name) => sourceCache(name).read()));
    // Поиска ещё не было: пустой список значил бы «ничего не нашлось».
    if (rows.every((row) => row === null) && !(await listCache.read())) return;
    const { date: today } = campusNow();
    const events = rows.flatMap((row) => (row ?? []).map(withoutTime));
    const engine = openEngine();
    try {
      const { events: list, seen } = await engine.assemble({ events, config, today, seen: await seenCache.read() });
      await seenCache.write(prune(seen, new Set(list.map(({ key }) => key)), today));
      await listCache.write({ today, key: listKey(config), events: list });
    } finally {
      engine.close();
    }
    await publishDates();
  });
  queue = next.catch(() => undefined);
  return next;
}

/** Наступил новый день или сменились настройки: список пересобирается, закрывшееся уходит. */
export async function refreshList(): Promise<void> {
  const [config, list] = [await readConfig(), await listCache.read()];
  if (list && list.today === campusNow().date && list.key === listKey(config)) return;
  await rebuild(config);
}

/** Для модульных тестов: состояние поиска живёт, пока открыта страница. */
export const resetSearchForTests = (): void => {
  controller?.abort();
  controller = null;
  state = idle;
};
