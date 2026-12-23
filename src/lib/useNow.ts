import { useSyncExternalStore } from 'react';
import { toIsoDate, type IsoDate } from './date';

const minute = 60_000;
const currentMinute = () => Math.floor(Date.now() / minute) * minute;

function subscribe(onChange: () => void): () => void {
  let timer: number;
  const schedule = () => {
    timer = window.setTimeout(
      () => {
        onChange();
        schedule();
      },
      minute - (Date.now() % minute) + 20,
    );
  };
  schedule();
  // После сна устройства таймер опаздывает.
  document.addEventListener('visibilitychange', onChange);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', onChange);
  };
}

/** Текущее время с точностью до минуты. */
export const useNow = (): Date => new Date(useSyncExternalStore(subscribe, currentMinute));

/** Сегодняшняя дата: сама меняется в полночь. */
export const useToday = (): IsoDate => useSyncExternalStore(subscribe, () => toIsoDate(new Date()));
