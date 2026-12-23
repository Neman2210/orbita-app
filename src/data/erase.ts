import type { OrbitaDatabase } from './db';
import type { BaseRecord, Note, SyncedTable } from './schema';

/** Столько текст удалённой навсегда заметки остаётся в базе этого устройства. */
export const eraseDelay = 60 * 60 * 1_000;

const isErased = (note: Note) => note.title === '' && note.content === null && note.plainText === '';
const erase = (note: Note): Note => ({ ...note, title: '', content: null, plainText: '' });

/** Запись для сервера и резервной копии: у удалённой навсегда заметки текста в ней уже нет. */
export function withoutErasedText<T extends BaseRecord>(table: SyncedTable, record: T): T {
  return table === 'notes' && record.deletedAt !== null ? { ...record, title: '', content: null, plainText: '' } : record;
}

/**
 * Удаление пришло с другого устройства уже без текста. Здешний текст живёт ещё `eraseDelay`: заметка может быть
 * открыта, и редактор, получив `RecordDeletedError`, вернёт её вместе с набранным.
 */
export const keepTextForUndo = (remote: Note, local: Note): Note =>
  remote.deletedAt !== null && isErased(remote)
    ? { ...remote, title: local.title, content: local.content, plainText: local.plainText }
    : remote;

const markOf = (id: string) => `erase:${id}`;

/**
 * Стирает текст заметок, удалённых навсегда больше `eraseDelay` назад. Версия записи не меняется: на сервере
 * текста и так нет. Чужое удаление отсчитывается с первой встречи с ним: оно могло случиться давно, а дойти сейчас.
 */
export async function eraseDeletedNotes(db: OrbitaDatabase, now: number, deviceId: string): Promise<void> {
  await db.transaction('rw', db.notes, db.syncState, async () => {
    const waiting = await db.notes.filter((note) => note.deletedAt !== null && !isErased(note)).toArray();
    const waitingMarks = new Set(waiting.map(({ id }) => markOf(id)));
    const marks = new Map(
      (await db.syncState.where('key').startsWith(markOf('')).toArray()).map(({ key, value }) => [key, Number(value)]),
    );
    // Заметку вернули: если её удалят снова, отсчёт пойдёт заново.
    await db.syncState.bulkDelete([...marks.keys()].filter((key) => !waitingMarks.has(key)));
    for (const note of waiting) {
      const key = markOf(note.id);
      const since = note.deviceId === deviceId ? (note.deletedAt ?? now) : marks.get(key);
      if (since === undefined) await db.syncState.put({ key, value: now });
      // Время «в будущем»: часы перевели назад, ждать до него незачем.
      else if (since > now || now - since >= eraseDelay) {
        await db.notes.put(erase(note));
        await db.syncState.delete(key);
      }
    }
  });
}
