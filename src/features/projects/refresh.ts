import { useSyncExternalStore } from 'react';
import { getSetting, repos, updateSetting, type Project } from '@/data';
import { toIsoDate } from '@/lib/date';
import { cacheSetting, type SourceState } from './cache';
import { saveSnapshots } from './history';
import { readKey } from './keys';
import { adapterOf, adapters, failure, sourceKey, type Adapter, type LoadResult, type SourceRef } from './sources';

const minute = 60_000;
/** Само не чаще раза в час, кнопкой не чаще раза в минуту. */
export const autoEvery = 60 * minute;
export const manualEvery = minute;

export type Reason = 'auto' | 'manual';

/** Сейчас загружаются. */
let busy: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
function setBusy(key: string, on: boolean): void {
  const next = new Set(busy);
  if (on) next.add(key);
  else next.delete(key);
  busy = next;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useBusy = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => busy);

export function isDue(state: SourceState | undefined, reason: Reason, now: number): boolean {
  if (!state || state.attemptAt > now) return true;
  const kind = state.error?.kind;
  // Ключ могли ввести в другом окне, сеть могла вернуться: само обращение ничего не стоит или нужно сразу.
  if (kind === 'nokey' || (kind === 'offline' && reason === 'manual')) return true;
  if (state.error?.kind === 'limit') return now >= (state.error.retryAt ?? 0);
  const pause = reason === 'manual' || kind === 'offline' ? manualEvery : autoEvery;
  return now - state.attemptAt >= pause;
}

const empty = (adapter: Adapter, ref: string): SourceState => ({
  name: ref,
  url: adapter.pageUrl(ref),
  values: {},
  hidden: [],
  items: [],
  fetchedAt: null,
  attemptAt: 0,
  error: null,
});

/** Неудача меняет только ошибку: прежние цифры и время обновления остаются. */
function nextState(previous: SourceState, result: LoadResult, now: number): SourceState {
  if (!result.ok) return { ...previous, attemptAt: now, error: result.error };
  const { data, missed } = result;
  const kept = previous.items.filter(({ kind }) => missed.includes(kind));
  return { ...data, items: [...data.items, ...kept], fetchedAt: now, attemptAt: now, error: null };
}

async function updateSource(adapter: Adapter, { type, ref }: SourceRef, projects: readonly Project[]): Promise<void> {
  const key = sourceKey({ type, ref });
  setBusy(key, true);
  try {
    const { pauses } = await getSetting(cacheSetting);
    const pause = pauses[adapter.id] ?? 0;
    const secret = await readKey(adapter);
    let result: LoadResult;
    if (adapter.needsKey && !secret) result = failure('nokey');
    else if (pause > Date.now()) result = failure('limit', pause);
    else result = await adapter.load(ref, secret).catch(() => failure('failed'));

    const now = Date.now();
    const values = result.ok ? result.data.values : {};
    // Снимки раньше кеша: если приложение закроют между записями, следующий запуск спросит источник снова,
    // а не решит, что цифры дня уже записаны.
    for (const project of result.ok ? projects : []) {
      // Один проект, изменённый более новой версией приложения, не мешает остальным.
      await saveSnapshots(project, { type, ref }, values, toIsoDate(new Date(now))).catch((error: unknown) =>
        console.warn('Цифры проекта не записаны', error),
      );
    }
    const until = result.ok ? result.pausedUntil : result.error.kind === 'limit' ? result.error.retryAt : null;
    await updateSetting(cacheSetting, (cache) => ({
      sources: { ...cache.sources, [key]: nextState(cache.sources[key] ?? empty(adapter, ref), result, now) },
      pauses: until === null ? cache.pauses : { ...cache.pauses, [adapter.id]: until },
    }));
  } finally {
    setBusy(key, false);
  }
}

async function run(reason: Reason): Promise<number> {
  const projects = await repos.projects.list();
  const { sources: states, pauses } = await getSetting(cacheSetting);
  const now = Date.now();
  let asked = 0;
  // Сервисы независимы, поэтому идут рядом, а источники одного сервиса по очереди: так виден его лимит.
  await Promise.all(
    adapters.map(async (adapter) => {
      const refs = new Set(
        projects.flatMap(({ sources }) => sources.filter(({ type }) => type === adapter.id).map(({ ref }) => ref)),
      );
      const paused = (pauses[adapter.id] ?? 0) > now;
      for (const ref of refs) {
        const source = { type: adapter.id, ref };
        const state = states[sourceKey(source)];
        if (!isDue(state, reason, now)) continue;
        // На паузе запроса не будет, источник только получит отметку «лимит».
        if (!paused) asked++;
        const owners = projects.filter(({ sources }) => sources.some((other) => other.type === adapter.id && other.ref === ref));
        await updateSource(adapter, source, owners).catch((error: unknown) => console.warn('Источник не обновлён', error));
      }
    }),
  );
  return asked;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Обновляет источники, которым пора. Возвращает, сколько из них спросили. Запуски идут по очереди, а окна
 * приложения договариваются через Web Locks: второй запуск видит свежие отметки и ничего не повторяет.
 */
export function refresh(reason: Reason): Promise<number> {
  const locked = (): Promise<number> =>
    'locks' in navigator ? navigator.locks.request('orbita-projects', () => run(reason)) : run(reason);
  const next = queue.then(locked, locked);
  queue = next;
  return next;
}

/** Ключ сменился: прежние отказы и лимит относились к старому, спрашиваем заново. */
export async function refreshAfterKey(adapter: Adapter): Promise<void> {
  await updateSetting(cacheSetting, ({ sources, pauses }) => ({
    sources: Object.fromEntries(
      Object.entries(sources).map(([key, state]) =>
        key.startsWith(`${adapter.id}:`) ? [key, { ...state, error: null, attemptAt: 0 }] : [key, state],
      ),
    ),
    pauses: Object.fromEntries(Object.entries(pauses).filter(([id]) => id !== adapter.id)),
  }));
  await refresh('auto');
}

/** Убирает из местного кеша источники, которых больше нет ни в одном проекте. */
export async function forgetUnused(): Promise<void> {
  const projects = await repos.projects.list();
  const used = new Set(projects.flatMap(({ sources }) => sources.filter(({ type }) => adapterOf(type)).map(sourceKey)));
  const { sources } = await getSetting(cacheSetting);
  if (Object.keys(sources).every((key) => used.has(key))) return;
  await updateSetting(cacheSetting, (cache) => ({
    ...cache,
    sources: Object.fromEntries(Object.entries(cache.sources).filter(([key]) => used.has(key))),
  }));
}
