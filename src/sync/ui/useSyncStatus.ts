import { useSyncExternalStore } from 'react';
import { store, useLive } from '@/data';
import { runtime } from '../app';
import { readAccount, readLastRun, readQueue } from '../state';

const subscribeOnline = (listener: () => void) => {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
};

/** `undefined`, пока идёт первое чтение. Данные из базы, поэтому видна и работа другого окна. */
export function useSyncStatus() {
  const state = useSyncExternalStore(runtime.subscribe, runtime.read);
  const isOnline = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  // Все чтения начинаются сразу: после цепочки await живой запрос перестаёт следить за следующими.
  const saved = useLive(async () => {
    const [account, lastRun, queue] = await Promise.all([readAccount(store), readLastRun(store), readQueue(store)]);
    return { account, lastRun, queue };
  }, []);
  return saved && { ...saved, runtime: state, isOnline };
}
