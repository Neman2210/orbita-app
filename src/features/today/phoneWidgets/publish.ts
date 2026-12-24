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
    timer ??= setTimeout(() => void send(), Math.max(0, lastAt + pause - Date.now()));
  };

  /** Окно в семь дней сдвигается вместе с датой. */
  function follow(): void {
    const next = JSON.stringify(snapshotDays(new Date()));
    if (next === days) return;
    days = next;
    stopWatching();
    stopWatching = watch(
      () => readContent(),
      (content) => {
        latest = content;
        schedule();
      },
      report,
    );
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
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
