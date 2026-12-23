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
