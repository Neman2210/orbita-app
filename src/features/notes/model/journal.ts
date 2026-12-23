import { atomically, deriveId, RecordOutdatedError, repos, z, type JsonValue, type Note } from '@/data';
import { showToast } from '@/design';

/**
 * Журнал несохранённого. База пишется с задержкой и асинхронно: закрытое в эту секунду окно не дождалось бы её.
 * Поэтому каждая правка сразу ложится в localStorage, запись туда синхронная, и убирается после записи в базу.
 * Что осталось после закрытия, переносится в базу при следующем запуске.
 */
const prefix = 'orbita.notes.unsaved.';

const entrySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  content: z.json(),
  plainText: z.string(),
  folderId: z.uuid().nullable(),
  /** Отпечатки текста, поверх которого шла правка: сохранённого и того, что как раз сохранялся. */
  over: z.array(z.string()),
});

export type JournalEntry = z.output<typeof entrySchema>;

/** Отпечаток текста: по нему видно, менял ли запись кто-то другой. */
export const fingerprint = (title: string, content: JsonValue): string => deriveId(title, JSON.stringify(content));

const hasLocks = 'locks' in navigator;

/** Место одного открытого редактора в журнале. Пока оно занято, другое окно его не трогает. */
export function openJournal() {
  const key = prefix + crypto.getRandomValues(new Uint32Array(3)).join('-');
  let release: (() => void) | null = null;
  return {
    write(entry: JournalEntry): void {
      if (!release) {
        const done = new Promise<void>((resolve) => (release = resolve));
        if (hasLocks) navigator.locks.request(key, () => done).catch(() => undefined);
      }
      try {
        localStorage.setItem(key, JSON.stringify(entry));
      } catch {
        // Нет места: старая строка хуже никакой, остаётся запись в базу.
        localStorage.removeItem(key);
      }
    },
    clear(): void {
      localStorage.removeItem(key);
      release?.();
      release = null;
    },
  };
}

/** Сохранения, которые ещё идут после закрытия редактора. */
export const closing = new Map<string, Promise<void>>();

/** Запись, готовая к открытию: всё набранное раньше уже в базе. */
export async function prepareNote(id: string): Promise<Note | null> {
  await recoverUnsaved();
  await closing.get(id);
  return (await repos.notes.get(id)) ?? null;
}

let recovery: Promise<void> | undefined;

/** Один раз за загрузку страницы. Запись открывают после этого, иначе показался бы старый текст. */
export const recoverUnsaved = (): Promise<void> => (recovery ??= recoverAll());

export async function recoverAll(): Promise<void> {
  const keys = Object.keys(localStorage).filter((key) => key.startsWith(prefix));
  await Promise.all(
    keys.map(async (key) => {
      try {
        // Прошлая страница отпускает своё место не мгновенно. Не дождались: текст пишут в другом окне.
        if (hasLocks) await navigator.locks.request(key, { signal: AbortSignal.timeout(700) }, () => recoverOne(key));
        else await recoverOne(key);
      } catch (error) {
        const busy = error instanceof DOMException && ['TimeoutError', 'AbortError'].includes(error.name);
        if (!busy) console.error('Заметки: несохранённый текст пока не перенесён', error);
      }
    }),
  );
}

async function recoverOne(key: string): Promise<void> {
  const raw = localStorage.getItem(key);
  if (raw === null) return;
  const entry = read(raw);
  if (entry) await apply(entry, key);
  localStorage.removeItem(key);
}

function read(raw: string): JournalEntry | null {
  try {
    return entrySchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function apply(entry: JournalEntry, key: string): Promise<void> {
  const { id, title, content, plainText, folderId, over } = entry;
  const text = { title, content, plainText };
  const keepSeparately = (color: Note['color'] = null) =>
    // id выводится из места в журнале: повтор после обрыва не создаст вторую копию.
    repos.notes.upsert(deriveId('note-unsaved', key), {
      ...text,
      title: copyTitle(title),
      folderId,
      color,
      conflictOf: id,
    });
  try {
    const separate = await atomically(async () => {
      const current = await repos.notes.get(id);
      if (!current) {
        await repos.notes.upsert(id, { ...text, folderId });
        return false;
      }
      const now = fingerprint(current.title, current.content);
      if (now === fingerprint(title, content)) return false;
      if (!over.includes(now)) {
        await keepSeparately(current.color);
        return true;
      }
      if (current.deletedAt === null) await repos.notes.update(id, text);
      else {
        await repos.notes.restore(id);
        await repos.notes.update(id, { ...text, trashedAt: null });
      }
      return false;
    });
    if (separate) showToast({ text: 'Запись успели изменить в другом месте. Несохранённый текст лежит рядом копией.' });
  } catch (error) {
    if (!(error instanceof RecordOutdatedError)) throw error;
    await keepSeparately();
    showToast({ tone: 'danger', text: 'Обнови приложение. Несохранённый текст лежит отдельной записью.' });
  }
}

export const copyTitle = (title: string) => `${title.trim() || 'Без названия'} (копия)`;
