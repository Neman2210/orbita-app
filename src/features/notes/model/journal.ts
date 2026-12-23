import { atomically, deriveId, RecordOutdatedError, repos, z, type JsonValue, type Note } from '@/data';
import { showToast } from '@/design';
import { unsaved, type Handover, type Holder } from './unsaved';

/**
 * Журнал несохранённого. База пишется с задержкой и асинхронно: закрытое в эту секунду окно не дождалось бы её.
 * Поэтому каждая правка сразу ложится в localStorage, запись туда синхронная, и убирается после записи в базу.
 * Что осталось после закрытия, переносится в базу при следующем запуске.
 */
const prefix = 'orbita.notes.unsaved.';
/** Место в `sessionStorage` считается отдельно. Оно переживает перезагрузку, но не закрытие окна. */
const stores = () => [localStorage, sessionStorage];
export const retryDelay = 5_000;

const entrySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  content: z.json(),
  plainText: z.string(),
  folderId: z.uuid().nullable(),
  conflictOf: z.uuid().nullable().default(null),
  /** Отпечатки текста, поверх которого шла правка: сохранённого и того, что как раз сохранялся. */
  over: z.array(z.string()),
});

export type JournalEntry = z.output<typeof entrySchema>;

/** Отпечаток текста: по нему видно, менял ли запись кто-то другой. */
export const fingerprint = (title: string, content: JsonValue): string => deriveId(title, JSON.stringify(content));

const hasLocks = 'locks' in navigator;

const readRaw = (key: string) => stores().map((store) => store.getItem(key)).find((raw) => raw !== null) ?? null;
const removeRaw = (key: string) => stores().forEach((store) => store.removeItem(key));

const newKey = () => prefix + crypto.getRandomValues(new Uint32Array(3)).join('-');

/** Место одного открытого редактора в журнале. Пока оно занято, другое окно его не трогает. */
export function openJournal() {
  /**
   * Каждый раз новое. Другое окно могло встать в очередь за прежним: займи мы то же место снова,
   * очередь дошла бы до него, и оно перенесло бы текст, который здесь ещё набирают.
   */
  let key = newKey();
  let release: (() => void) | null = null;
  return {
    /** `false`: текст переживёт не больше, чем перезагрузку, с базой нельзя медлить. */
    write(entry: JournalEntry): boolean {
      if (!release) {
        const done = new Promise<void>((resolve) => (release = resolve));
        if (hasLocks) navigator.locks.request(key, () => done).catch(() => undefined);
      }
      const raw = JSON.stringify(entry);
      for (const store of stores()) {
        try {
          store.setItem(key, raw);
          if (store === localStorage) sessionStorage.removeItem(key);
          return store === localStorage;
        } catch {
          // Нет места. Старая строка хуже никакой: перенос вернул бы прошлый текст.
          store.removeItem(key);
        }
      }
      return false;
    },
    clear(): void {
      removeRaw(key);
      if (!release) return;
      release();
      release = null;
      key = newKey();
    },
  };
}

/** Сохранения, которые ещё идут после закрытия редактора. */
export const closing = new Map<string, Promise<void>>();

/** Запись, готовая к открытию: начатые сохранения закончены. Что база не приняла, лежит в `unsaved`. */
export async function prepareNote(id: string): Promise<Note | null> {
  await recoverUnsaved();
  await closing.get(id);
  return (await repos.notes.get(id)) ?? null;
}

let recovery: Promise<void> | undefined;

/** Один раз за загрузку страницы. Запись открывают после этого, иначе показался бы старый текст. */
export const recoverUnsaved = (): Promise<void> => (recovery ??= recoverAll());

export async function recoverAll(): Promise<void> {
  const keys = new Set(stores().flatMap((store) => Object.keys(store)).filter((key) => key.startsWith(prefix)));
  await Promise.all([...keys].map(recoverKey));
}

/** Готово, когда строка перенесена или ждёт базу в `unsaved`. Место строки занято, пока она не перенесена. */
const recoverKey = (key: string): Promise<void> =>
  new Promise((ready) => {
    const work = async () => {
      try {
        await recoverOne(key);
      } catch (error) {
        console.error('Заметки: несохранённый текст пока не перенесён', error);
        const waiting = await waitForDatabase(key).catch(() => null);
        ready();
        await waiting?.done;
      }
      ready();
    };
    if (!hasLocks) {
      void work();
      return;
    }
    // Прошлая страница отпускает своё место не мгновенно. Не дождались: скорее всего, текст пишут в другом окне.
    // Очередь не бросаем: закроется то окно с несохранённым, и текст перенесётся сразу, а не при следующем запуске.
    setTimeout(ready, 700);
    navigator.locks.request(key, work).catch(() => ready());
  });

/**
 * База не приняла строку журнала. Текст виден и правится, как в открытом редакторе, а перенос повторяется.
 * Возвращает обещание внутри объекта: вызывающему нужно знать, что строка уже в `unsaved`, не дожидаясь базы.
 */
async function waitForDatabase(key: string): Promise<{ done: Promise<void> } | null> {
  const entry = read(readRaw(key) ?? '');
  if (!entry) return null;
  const current = (await repos.notes.get(entry.id)) ?? null;
  // Запись успели изменить в другом месте: текст станет отдельной копией, как и при удачном переносе.
  const separate = current !== null && !entry.over.includes(fingerprint(current.title, current.content));
  const base = separate ? null : current;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let moved: Note | null = null;
  let retired = false;
  let finish: () => void = () => undefined;
  const done = new Promise<void>((resolve) => (finish = resolve));

  const holder: Holder = {
    id: separate ? copyId(key) : entry.id,
    failed: true,
    draft: () => ({
      title: separate ? copyTitle(entry.title) : entry.title,
      content: entry.content,
      base,
      folderId: entry.folderId,
      conflictOf: separate ? entry.id : entry.conflictOf,
    }),
    prints: () => [fingerprint(entry.title, entry.content)],
    async retire(): Promise<Handover> {
      retired = true;
      clearTimeout(timer);
      unsaved.remove(holder);
      removeRaw(key);
      await running;
      finish();
      const { title, content, folderId } = moved ?? holder.draft();
      const saved = moved ?? base;
      return {
        id: moved?.id ?? holder.id,
        base: saved,
        discarded: null,
        folderId,
        text: { title, content },
        saved: { title: saved?.title ?? '', content: saved?.content ?? null },
        owed: null,
      };
    },
  };
  const again = () => {
    timer = setTimeout(() => {
      running = recoverOne(key).then(
        (record) => {
          moved = record;
          unsaved.remove(holder);
          finish();
        },
        () => {
          if (!retired) again();
        },
      );
    }, retryDelay);
  };
  unsaved.add(holder);
  again();
  return { done };
}

/** Возвращает запись, в которой теперь лежит текст. */
async function recoverOne(key: string): Promise<Note | null> {
  const raw = readRaw(key);
  if (raw === null) return null;
  const entry = read(raw);
  const record = entry && (await apply(entry, key));
  removeRaw(key);
  return record;
}

function read(raw: string): JournalEntry | null {
  try {
    return entrySchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** id выводится из места в журнале: повтор после обрыва не создаст вторую копию. */
const copyId = (key: string) => deriveId('note-unsaved', key);

async function apply(entry: JournalEntry, key: string): Promise<Note> {
  const { id, title, content, plainText, folderId, conflictOf, over } = entry;
  const text = { title, content, plainText };
  const keepSeparately = (color: Note['color'] = null) =>
    repos.notes.upsert(copyId(key), { ...text, title: copyTitle(title), folderId, color, conflictOf: id });
  try {
    const { record, separate } = await atomically(async () => {
      const current = await repos.notes.get(id);
      const into = (written: Note) => ({ record: written, separate: false });
      if (!current) return into(await repos.notes.upsert(id, { ...text, folderId, conflictOf }));
      const now = fingerprint(current.title, current.content);
      if (now === fingerprint(title, content)) return into(current);
      if (!over.includes(now)) return { record: await keepSeparately(current.color), separate: true };
      if (current.deletedAt === null) return into(await repos.notes.update(id, text));
      await repos.notes.restore(id);
      return into(await repos.notes.update(id, { ...text, trashedAt: null }));
    });
    if (separate) showToast({ text: 'Запись успели изменить в другом месте. Несохранённый текст лежит рядом копией.' });
    return record;
  } catch (error) {
    if (!(error instanceof RecordOutdatedError)) throw error;
    const record = await keepSeparately();
    showToast({ tone: 'danger', text: 'Обнови приложение. Несохранённый текст лежит отдельной записью.' });
    return record;
  }
}

export const copyTitle = (title: string) => `${title.trim() || 'Без названия'} (копия)`;
