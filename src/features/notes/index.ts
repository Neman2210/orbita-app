import { NotebookPen } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

/** Для виджета iPhone: заметки кратко. */
export { readNoteCards, type NoteCards } from './model/cards';

export const notesFeature: FeatureModule = {
  id: 'notes',
  title: 'Заметки',
  path: '/notes',
  icon: NotebookPen,
  page: () => import('./NotesPage'),
  // Текст, который не успел попасть в базу до закрытия, возвращается, даже если раздел не открывали.
  onAppStart: async () => (await import('./model/journal')).recoverUnsaved(),
  widgets: [
    {
      id: 'notes-recent',
      title: 'Заметки',
      description: 'Последние и закреплённые записи',
      sizes: ['S', 'M', 'L'],
      defaultSize: { desktop: 'M', phone: 'S' },
      order: 100,
      load: () => import('./NotesWidget'),
    },
  ],
};
