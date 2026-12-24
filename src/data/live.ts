import { liveQuery } from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import type { DependencyList } from 'react';

/**
 * Живой запрос: перерисовывает компонент, когда меняются прочитанные записи,
 * в том числе после синхронизации. `undefined`, пока идёт первое чтение.
 *
 *   const notes = useLive(() => repos.notes.list(), []);
 */
export function useLive<T>(query: () => Promise<T>, deps: DependencyList): T | undefined {
  return useLiveQuery(query, [...deps]);
}

/** То же без React: `onValue` приходит после первого чтения и после каждого изменения прочитанного. Возвращает отписку. */
export function watch<T>(query: () => Promise<T>, onValue: (value: T) => void, onError: (error: unknown) => void): () => void {
  const subscription = liveQuery(query).subscribe({ next: onValue, error: onError });
  return () => subscription.unsubscribe();
}
