import { NotebookPen } from 'lucide-react';
import { Card, EmptyState } from '@/design';

export default function NotesWidget() {
  return (
    <Card icon={NotebookPen} caption="Заметки">
      <EmptyState compact title="Записей пока нет" text="Закреплённые и последние записи будут под рукой." />
    </Card>
  );
}
