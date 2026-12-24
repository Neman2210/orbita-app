import { watch } from '@/data';
import type { PhoneWidgetsApi } from '@/platform';
import { readContent, snapshotDays, type Snapshot, type SnapshotContent } from './snapshot';

/** Правки подряд сливаются в одну запись. Первая после тишины уходит сразу. */
const defaultPause = 2_000;

/**
 * Держит снимок для виджетов iPhone свежим: при запуске, при любом изменении прочитанных записей (в том числе
 * после синхронизации, выхода и восстановления копии) и при уходе в фон. Не изменилось: записи нет.
 */
export function startPublishing(api: PhoneWidgetsApi, pause = defaultPause): () => void {
  let days = '';
  let stopWatching = () => {};
  let latest: SnapshotContent | null = null;
  let sent = '';
  let lastAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  /** Повтор после ошибки чтения: живой запрос после неё сам может и не ожить. */
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  /** Имя ошибки, а не текст: в тексте могут быть записи владельца. */
  const report = (error: unknown) =>
    console.error('Виджеты не обновились:', error instanceof Error ? error.name : 'неизвестная ошибка');

  async function send(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    // Изменения, которые придут во время записи, подберёт цикл.
    if (running) return;
    running = true;
    try {
      while (latest) {
        const key = JSON.stringify(latest);
        if (key === sent) break;
        lastAt = Date.now();
        const snapshot: Snapshot = { ...latest, createdAt: lastAt };
        const result = await api.publish(JSON.stringify(snapshot));
        // Следующая попытка при новом изменении или возвращении в приложение.
        if (!result.ok) {
          report(null);
          break;
        }
        sent = key;
      }
    } catch (error) {
      report(error);
    } finally {
      running = false;
    }
  }

  const schedule = () => {
    // В фоне iPhone останавливает таймеры: отложенная запись могла бы не случиться.
    if (document.visibilityState === 'hidden') return void send();
    timer ??= setTimeout(() => void send(), Math.max(0, lastAt + pause - Date.now()));
  };

  const cancelRetry = () => {
    clearTimeout(retry);
    retry = undefined;
  };

  function read(): void {
    cancelRetry();
    stopWatching();
    stopWatching = watch(
      () => readContent(),
      (content) => {
        cancelRetry();
        failures = 0;
        latest = content;
        schedule();
      },
      (error) => {
        report(error);
        cancelRetry();
        // Пауза растёт: база, которая не читается долго, не должна занимать телефон.
        retry = setTimeout(read, Math.min(pause * 5 * 2 ** failures++, pause * 150));
      },
    );
  }

  /** Окно в семь дней сдвигается вместе с датой. `retry`: прошлое чтение не удалось. */
  function follow(): void {
    const next = JSON.stringify(snapshotDays(new Date()));
    if (next === days && retry === undefined) return;
    days = next;
    read();
  }

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') return void send();
    follow();
    schedule();
  };

  follow();
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    stopWatching();
    cancelRetry();
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
