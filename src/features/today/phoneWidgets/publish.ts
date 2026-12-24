import { watch } from '@/data';
import type { PhoneWidgetsApi } from '@/platform';
import { readContent, snapshotDays, type Snapshot, type SnapshotContent } from './snapshot';

/** Правки подряд сливаются в одну запись. Первая после тишины уходит сразу. */
const defaultPause = 2_000;
/** Дольше ответа о стоящих виджетах не ждём: снимок нужен и без него. */
const askLimit = 1_000;

/**
 * Держит снимок для виджетов iPhone свежим: при запуске, при любом изменении прочитанных записей (в том числе
 * после синхронизации, выхода и восстановления копии) и при уходе в фон. Не изменилось: записи нет.
 *
 * Текст заметок уходит в снимок, только пока на телефоне стоит виджет, который их показывает: запись видят и
 * другие приложения, подписанные тем же Apple ID. Стоит ли он, спрашиваем при запуске и при каждом возвращении.
 */
export function startPublishing(api: PhoneWidgetsApi, pause = defaultPause): () => void {
  let watched = '';
  let withNotes = false;
  /** Номер последнего вопроса о стоящих виджетах. */
  let asked = 0;
  let stopped = false;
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
      () => readContent(new Date(), withNotes),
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

  /**
   * Не ответила система: верим прошлому ответу, иначе заметки пропали бы с виджета из-за случайной ошибки.
   * Ждём недолго, но поздний ответ тоже принимаем. Считается только последний вопрос: старый ответ не вернёт текст
   * заметок в Keychain после того, как виджет сняли.
   */
  async function askNotes(): Promise<void> {
    const request = ++asked;
    let isLate = false;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const answer = api.showsNotes().then(
      (shown) => {
        if (request !== asked) return;
        withNotes = shown;
        if (isLate) refresh();
      },
      () => undefined,
    );
    const late = new Promise<void>((done) => {
      limit = setTimeout(() => {
        isLate = true;
        done();
      }, askLimit);
    });
    await Promise.race([answer, late]);
    clearTimeout(limit);
  }

  /** Окно в семь дней сдвигается вместе с датой. `retry`: прошлое чтение не удалось. */
  function refresh(): void {
    const next = JSON.stringify([snapshotDays(new Date()), withNotes]);
    if (stopped || (next === watched && retry === undefined)) return;
    watched = next;
    read();
  }

  async function follow(): Promise<void> {
    await askNotes();
    refresh();
  }

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') return void send();
    void follow();
    schedule();
  };

  void follow();
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    stopped = true;
    stopWatching();
    cancelRetry();
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
