import type { JsonValue, Note } from '@/data';

/** Текст, которого ещё нет в базе, и запись, поверх которой он набран. */
export interface Draft {
  title: string;
  content: JsonValue;
  /** `null`: в базе записи ещё нет. */
  base: Note | null;
  folderId: string | null;
  conflictOf: string | null;
}

/**
 * Чем закончил прежний владелец. Его последнее сохранение могло успеть, свести текст с чужой правкой
 * или уйти в новую запись, поэтому базы мало: нужен и текст, и то, что из него уже лежит в базе.
 */
export interface Handover {
  id: string;
  base: Note | null;
  /** Новая запись, которую начали и стёрли. */
  discarded: Note | null;
  folderId: string | null;
  text: { title: string; content: JsonValue };
  /** Последний общий с базой текст. */
  saved: { title: string; content: JsonValue };
  /** `base` ещё не показана и копии не имеет: до первой записи поверх неё нужна копия. */
  owed: Note | null;
}

/** Кто отвечает за несохранённый текст: открытый или уже закрытый редактор либо строка журнала. */
export interface Holder {
  readonly id: string;
  /** База отказала, идут повторы. */
  readonly failed: boolean;
  draft(): Draft;
  /** Отпечатки текста, который он уже мог записать в базу. */
  prints(): string[];
  /**
   * Передаёт текст новому редактору: больше ничего не сохраняет и освобождает место в журнале сразу.
   * Ждёт только уже начатую запись.
   */
  retire(): Promise<Handover>;
}

export interface FailedNote {
  id: string;
  title: string;
}

const holders = new Set<Holder>();
const listeners = new Set<() => void>();
let failed: readonly FailedNote[] = [];

function refresh(): void {
  const next = [...holders].filter((holder) => holder.failed).map((holder) => ({ id: holder.id, title: holder.draft().title }));
  if (JSON.stringify(next) === JSON.stringify(failed)) return;
  failed = next;
  listeners.forEach((listener) => listener());
}

/** Весь несохранённый текст этого окна: по нему запись открывается такой, какой её оставили. */
export const unsaved = {
  find: (id: string): Holder | undefined => [...holders].find((holder) => holder.id === id),
  /** Повторный вызов обновляет подпись. */
  add(holder: Holder): void {
    holders.add(holder);
    refresh();
  },
  remove(holder: Holder): void {
    if (holders.delete(holder)) refresh();
  },
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Записи, которые база не приняла. */
  readFailed: () => failed,
};
