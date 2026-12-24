import { checkEvery, forgetUnused, onlineEvery, refresh, type Reason } from './refresh';

/** Приложение неделями живёт в трее: цифры дня должны записываться, даже если раздел не открывали. */
export async function start(): Promise<void> {
  const check = (reason: Reason) => void refresh(reason).catch(() => undefined);
  setInterval(() => check('auto'), checkEvery);
  let later: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener('online', () => {
    check('online');
    // Сеть вернулась сразу после неудачи: одна проверка чуть позже, сколько бы раз она ни мигнула.
    clearTimeout(later);
    later = setTimeout(() => check('online'), onlineEvery);
  });
  // После сна ПК и из фона iPhone таймер опаздывает.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check('auto');
  });
  await forgetUnused();
  await refresh('auto');
}
