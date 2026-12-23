import { autoEvery, forgetUnused, refresh } from './refresh';

/** Приложение неделями живёт в трее: цифры дня должны записываться, даже если раздел не открывали. */
export async function start(): Promise<void> {
  setInterval(() => void refresh('auto').catch(() => undefined), autoEvery);
  await forgetUnused();
  await refresh('auto');
}
