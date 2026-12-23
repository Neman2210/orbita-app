import { checkEvery, forgetUnused, refresh, type Reason } from './refresh';

/** Приложение неделями живёт в трее: цифры дня должны записываться, даже если раздел не открывали. */
export async function start(): Promise<void> {
  const check = (reason: Reason) => void refresh(reason).catch(() => undefined);
  setInterval(() => check('auto'), checkEvery);
  window.addEventListener('online', () => check('online'));
  // После сна ПК и из фона iPhone таймер опаздывает.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check('auto');
  });
  await forgetUnused();
  await refresh('auto');
}
