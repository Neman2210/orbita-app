import { NotebookPen } from 'lucide-react';
import type { FeatureModule } from '@/app/feature';

export const notesFeature: FeatureModule = {
  id: 'notes',
  title: 'Заметки',
  path: '/notes',
  icon: NotebookPen,
  page: () => import('./NotesPage'),
  widgets: [
    {
      id: 'notes.recent',
      title: 'Заметки',
      description: 'Последние и закреплённые записи',
      size: { cols: 5, rows: 2 },
      order: 90,
      load: () => import('./NotesWidget'),
    },
  ],
};
