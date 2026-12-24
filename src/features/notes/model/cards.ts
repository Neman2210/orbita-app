import { repos, type SwatchName } from '@/data';
import { byRecent, notePreview, noteTitle } from './view';

/** Запись в кратком виде: для виджета iPhone. */
export interface NoteCard {
  id: string;
  title: string;
  /** Начало текста без названия. Бывает пустым. */
  text: string;
  pinned: boolean;
  color: SwatchName | null;
}

export interface NoteCards {
  /** Всех записей, кроме корзины. */
  total: number;
  cards: NoteCard[];
}

/** Закреплённые, потом последние. Корзины и удалённых здесь нет. */
export async function readNoteCards(limit: number): Promise<NoteCards> {
  const notes = await repos.notes.list({ filter: (note) => note.trashedAt === null, sort: byRecent });
  return {
    total: notes.length,
    cards: notes.slice(0, limit).map((note) => ({
      id: note.id,
      title: noteTitle(note),
      text: notePreview(note),
      pinned: note.pinned,
      color: note.color,
    })),
  };
}
