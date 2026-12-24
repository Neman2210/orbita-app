import { useSyncExternalStore } from 'react';
import { atomically, getSetting, repos, updateSetting, type Project } from '@/data';
import { toIsoDate } from '@/lib/date';
import { cacheSetting, type SourceState } from './cache';
import { saveSnapshots } from './history';
import { keySignal, readKey } from './keys';
import { adapterOf, adapters, failure, sourceKey, type Adapter, type LoadResult, type SourceRef } from './sources';

const minute = 60_000;
/** Само не чаще раза в час, кнопкой не чаще раза в минуту. */
export const autoEvery = 60 * minute;
export const manualEvery = minute;

/** Мигающая сеть присылает `online` пачками: без паузы они расходовали бы лимит GitHub. */
export const onlineEvery = 5_000;

/** Как часто проверять, не пора ли. Чаще часа, иначе срабатывание чуть раньше срока теряло бы целый час. */
export const checkEvery = 5 * minute;

/** `online`: вернулась сеть, те, кому её не хватило, не ждут. */
export type Reason = 'auto' | 'manual' | 'online';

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
  // Ключ могли ввести в другом окне: само обращение ничего не стоит.
  if (kind === 'nokey' || (kind === 'offline' && reason === 'manual')) return true;
  if (kind === 'offline' && reason === 'online') return now - state.attemptAt >= onlineEvery;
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

/**
 * Неудача меняет только ошибку: прежние цифры и время обновления остаются. Отказ по лимиту не считается попыткой:
 * иначе источник, до которого не дошла очередь, в следующий раз снова оказался бы последним.
 */
function nextState(previous: SourceState, result: LoadResult, now: number): SourceState {
  if (!result.ok) {
    const attemptAt = result.error.kind === 'limit' ? previous.attemptAt : now;
    return { ...previous, attemptAt, error: result.error };
  }
  const { data, missed } = result;
  const kept = previous.items.filter(({ kind }) => missed.includes(kind));
  return { ...data, items: [...data.items, ...kept], fetchedAt: now, attemptAt: now, error: null };
}

const has = ({ sources }: Project, { type, ref }: SourceRef) =>
  sources.some((source) => source.type === type && source.ref === ref);
/** Проекты читаются заново: пока шла очередь, проект могли удалить, а источник убрать. */
const ownersOf = async (source: SourceRef) => (await repos.projects.list()).filter((project) => has(project, source));

const saveFor = async (source: SourceRef, values: SourceState['values'], at: number, onlyMissing = false) => {
  for (const project of await ownersOf(source)) {
    // Один проект, изменённый более новой версией приложения, не мешает остальным.
    await saveSnapshots(project, source, values, toIsoDate(new Date(at)), onlyMissing).catch((error: unknown) =>
      console.warn('Цифры проекта не записаны', error),
    );
  }
};

async function updateSource(adapter: Adapter, source: SourceRef): Promise<void> {
  if ((await ownersOf(source)).length === 0) return;
  const key = sourceKey(source);
  setBusy(key, true);
  try {
    // Сигнал берётся раньше ключа: смена ключа в любой момент после этого обесценивает и запрос, и ответ.
    const signal = keySignal(adapter);
    const secret = await readKey(adapter);
    const { pauses, sources } = await getSetting(cacheSetting);
    const pause = pauses[adapter.id] ?? 0;
    let result: LoadResult;
    if (adapter.needsKey && !secret) {
      if (sources[key]?.error?.kind === 'nokey') return;
      result = failure('nokey');
    } else if (pause > Date.now()) result = failure('limit', pause);
    else result = await adapter.load(source.ref, secret, signal).catch(() => failure('failed'));
    if (signal.aborted) return;

    const now = Date.now();
    // Снимки раньше кеша: если приложение закроют между записями, следующий запуск спросит источник снова,
    // а не решит, что цифры дня уже записаны.
    if (result.ok) await saveFor(source, result.data.values, now);
    const until = result.ok ? result.pausedUntil : result.error.kind === 'limit' ? result.error.retryAt : null;
    await atomically(async () => {
      const isUsed = (await ownersOf(source)).length > 0;
      await updateSetting(cacheSetting, (cache) =>
        // Проверка в той же транзакции: смена ключа сбрасывает ошибки после сигнала, и этот сброс не затереть.
        signal.aborted
          ? cache
          : {
              sources: isUsed
                ? { ...cache.sources, [key]: nextState(cache.sources[key] ?? empty(adapter, source.ref), result, now) }
                : cache.sources,
              pauses: until === null ? cache.pauses : { ...cache.pauses, [adapter.id]: until },
            },
      );
    });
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
      const all = [...refs].map((ref) => {
        const source = { type: adapter.id, ref };
        return { source, state: states[sourceKey(source)] };
      });
      const paused = (pauses[adapter.id] ?? 0) > now;
      // Дольше всех ждавшие первыми: когда лимита на всех не хватает, очередь доходит до каждого.
      for (const { source, state } of all.toSorted((a, b) => (a.state?.attemptAt ?? 0) - (b.state?.attemptAt ?? 0))) {
        try {
          if (isDue(state, reason, now)) {
            // На паузе запроса не будет, источник только получит отметку «лимит».
            if (!paused) asked++;
            await updateSource(adapter, source);
          } else if (state?.fetchedAt) {
            // Источник свежий, но проект новый или только что возвращён: день у него всё равно должен быть.
            await saveFor(source, state.values, state.fetchedAt, true);
          }
        } catch (error) {
          console.warn('Источник не обновлён', error);
        }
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
