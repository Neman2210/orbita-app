import { atomically, RecordDeletedError, RecordOutdatedError, repos, type Folder, type Note } from '@/data';
import { showToast } from '@/design';
import { moveTargets, subtreeIds } from './folders';

export const outdatedText = 'Эту запись изменила более новая версия приложения. Обнови приложение, чтобы её править.';

/** Действие владельца: ожидаемая ошибка становится понятным сообщением. `false`: не получилось. */
export async function attempt(action: () => Promise<unknown>): Promise<boolean> {
  try {
    await action();
    return true;
  } catch (error) {
    if (error instanceof RecordOutdatedError) showToast({ tone: 'danger', text: outdatedText });
    else if (error instanceof RecordDeletedError) showToast({ tone: 'danger', text: 'Это уже удалили в другом окне или на другом устройстве.' });
    else {
      console.error('Заметки: действие не выполнено', error);
      showToast({ tone: 'danger', text: 'Не получилось сохранить. Попробуй ещё раз.' });
    }
    return false;
  }
}

export const listFolders = () => repos.folders.list();

/** Проверка внутри транзакции: в другом окне папки могли переставить секунду назад. */
export const moveFolder = (id: string, parentId: string | null): Promise<void> =>
  atomically(async () => {
    const allowed = parentId === null || moveTargets(await listFolders(), id).some((folder) => folder.id === parentId);
    if (!allowed) throw new Error('Папку нельзя положить внутрь самой себя');
    await repos.folders.update(id, { parentId });
  });

export interface RemovedFolder {
  folderIds: string[];
  noteIds: string[];
}

/** Папка удаляется вместе с вложенными, а их записи уходят в корзину и помнят свою папку. */
export const deleteFolder = (id: string): Promise<RemovedFolder> =>
  atomically(async () => {
    const folderIds = subtreeIds(await listFolders(), id);
    const own = new Set(folderIds);
    const inside = await repos.notes.list({
      filter: (note) => note.trashedAt === null && note.folderId !== null && own.has(note.folderId),
    });
    const trashedAt = Date.now();
    for (const note of inside) await repos.notes.update(note.id, { trashedAt });
    for (const folderId of folderIds) await repos.folders.softDelete(folderId);
    return { folderIds, noteIds: inside.map((note) => note.id) };
  });

export const undoDeleteFolder = ({ folderIds, noteIds }: RemovedFolder): Promise<void> =>
  atomically(async () => {
    for (const id of folderIds) await repos.folders.restore(id);
    for (const id of noteIds) {
      if ((await repos.notes.get(id))?.deletedAt === null) await repos.notes.update(id, { trashedAt: null });
    }
  });

export const trashNote = (id: string) => repos.notes.update(id, { trashedAt: Date.now() });

/** Возвращает из корзины. Папки больше нет: запись остаётся без папки, а не пропадает. */
export const untrashNote = (id: string): Promise<Note> =>
  atomically(async () => {
    const note = await repos.notes.get(id);
    if (note?.deletedAt) await repos.notes.restore(id);
    const folder = note?.folderId ? await repos.folders.get(note.folderId) : undefined;
    return repos.notes.update(id, { trashedAt: null, folderId: folder?.deletedAt === null ? folder.id : null });
  });

/** Удаляет навсегда всё, что сейчас в корзине. */
export const emptyTrash = (): Promise<void> =>
  atomically(async () => {
    for (const { id } of await repos.notes.list({ filter: (note) => note.trashedAt !== null })) {
      await repos.notes.softDelete(id);
    }
  });

/** Папка записи, если она ещё существует. */
export const folderOf = (note: Note, folders: readonly Folder[]): Folder | undefined =>
  folders.find((folder) => folder.id === note.folderId);
