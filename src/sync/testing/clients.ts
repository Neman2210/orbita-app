import { createDatabase } from '@/data/db';
import { newId } from '@/data/ids';
import { createDataStore, type DataStore } from '@/data/store';
import { SyncError, type SyncTransport } from '../protocol';
import { linkAccount } from '../state';

/** Повторяемая случайность. */
export function createRandom(seed: number) {
  let state = seed * 7_919 + 1;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { chance: (share: number) => next() < share, pick: (count: number) => Math.floor(next() * count) };
}

export async function createClient(now: () => number, account = 'общая'): Promise<DataStore> {
  const store = createDataStore({ db: createDatabase(`sync-${newId()}`), now });
  await linkAccount(store, { id: account, email: '' }, 'keep');
  return store;
}

/** Сеть, которая теряет запросы и ответы и доставляет запрос дважды. */
export function flaky(transport: SyncTransport, trouble: () => boolean): SyncTransport {
  const through = async <T>(send: () => Promise<T>): Promise<T> => {
    if (trouble()) throw new SyncError('offline');
    if (trouble()) await send();
    const answer = await send();
    if (trouble()) throw new SyncError('offline');
    return answer;
  };
  return { push: (items) => through(() => transport.push(items)), pull: (after) => through(() => transport.pull(after)) };
}

export class Crash extends Error {}

/** Приложение закрывают посреди записи: транзакция откатывается целиком. */
export const crashing = (store: DataStore, trouble: () => boolean): DataStore => ({
  ...store,
  atomically: (run) =>
    store.atomically(async () => {
      const result = await run();
      if (trouble()) throw new Crash();
      return result;
    }),
});
