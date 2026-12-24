import { watch } from '@/data';
import type { AppServices } from '@/app/feature';
import type { PhoneWidgetsApi } from '@/platform';
import { settleMarks } from './marks';
import { readContent, snapshotDays, type Snapshot } from './snapshot';

/** Правки подряд сливаются в одну запись. Первая после тишины уходит сразу. */
const defaultPause = 2_000;
/** Дольше ответа о стоящих виджетах не ждём: снимок нужен и без него. */
const askLimit = 1_000;

/**
 * Держит снимок для виджетов iPhone свежим: при запуске, при любом изменении прочитанных записей (в том числе
 * после синхронизации, выхода и восстановления копии) и при уходе в фон. Не изменилось: записи нет.
 *
 * При запуске и при каждом возвращении забирает галочки из виджетов. Порядок такой: прочитать отметки, дождаться
 * правок с других устройств, отметки в базу, снимок уже с ними, и только вместе со снимком отметки убираются. До этого
 * виджет накладывает их сам, поэтому галочка не отскакивает, а закрытое посреди приложение просто повторит то же самое.
 *
 * Текст заметок уходит в снимок, только пока на телефоне стоит виджет, который их показывает: запись видят и
 * другие приложения, подписанные тем же Apple ID. Стоит ли он, спрашиваем при запуске и при каждом возвращении.
 */
export function startPublishing(api: PhoneWidgetsApi, whenFresh: AppServices['whenFresh'], pause = defaultPause): () => void {
  let watched = '';
  let withNotes = false;
  /** Номер последнего вопроса о стоящих виджетах. */
  let asked = 0;
  let stopped = false;
  let stopWatching = () => {};
  /** База прочиталась хоть раз. */
  let isReady = false;
  let sent = '';
  let lastAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  /** Что-то изменилось, пока шла запись. */
  let again = false;
  /** Отметки, которые база уже учла: уйдут со следующим снимком. */
  let handled: string[] = [];
  /** Ожидание правок для отметок, прочитанных в последний раз. */
  let waiting = new AbortController();
  /** Повтор после ошибки чтения: живой запрос после неё сам может и не ожить. */
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  /** Имя ошибки, а не текст: в тексте могут быть записи владельца. */
  const report = (error: unknown) =>
    console.error('Виджеты не обновились:', error instanceof Error ? error.name : 'неизвестная ошибка');

  async function send(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    again = true;
    if (running || !isReady) return;
    running = true;
    try {
      while (again) {
        again = false;
        // Сначала список, потом содержимое: снимок знает обо всех отметках, которые вместе с ним уберут.
        const settled = handled;
        const content = await readContent(new Date(), withNotes);
        const key = JSON.stringify(content);
        if (key === sent && settled.length === 0) continue;
        lastAt = Date.now();
        const snapshot: Snapshot = { ...content, createdAt: lastAt };
        const result = await api.publish(JSON.stringify(snapshot), settled);
        // Следующая попытка при новом изменении или возвращении в приложение.
        if (!result.ok) {
          report(null);
          break;
        }
        sent = key;
        handled = handled.filter((text) => !settled.includes(text));
      }
      failures = 0;
    } catch (error) {
      report(error);
      readLater();
    } finally {
      running = false;
    }
  }

  /**
   * Правка с ПК могла быть раньше нажатия, а дойти позже. Примени отметку к старой копии, и копия победила бы целиком:
   * переименованное вернулось бы, удалённое ожило. Поэтому применяются только отметки, прочитанные до приёма.
   */
  async function collect(): Promise<void> {
    waiting.abort();
    const { signal } = (waiting = new AbortController());
    const settle = async (texts: readonly string[], isFresh: boolean) => {
      const settled = await settleMarks(texts, isFresh, report);
      if (settled.length > 0) {
        handled = [...new Set([...handled, ...settled])];
        void send();
      }
      return texts.filter((text) => !settled.includes(text));
    };
    try {
      const left = await settle(await api.marks(), false);
      if (left.length > 0 && !signal.aborted && (await whenFresh(signal)) !== 'stopped') await settle(left, true);
    } catch (error) {
      // Отметки на месте: виджет показывает их сам, следующая попытка при возвращении.
      report(error);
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

  /** Пауза растёт: база, которая не читается долго, не должна занимать телефон. */
  const readLater = () => {
    cancelRetry();
    if (!stopped) retry = setTimeout(read, Math.min(pause * 5 * 2 ** failures++, pause * 150));
  };

  function read(): void {
    cancelRetry();
    stopWatching();
    stopWatching = watch(
      () => readContent(new Date(), withNotes),
      () => {
        cancelRetry();
        isReady = true;
        schedule();
      },
      (error) => {
        report(error);
        readLater();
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
    void collect();
    schedule();
  };

  void follow();
  void collect();
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    stopped = true;
    waiting.abort();
    stopWatching();
    cancelRetry();
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
