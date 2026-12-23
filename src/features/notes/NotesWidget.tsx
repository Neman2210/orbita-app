import { NotebookPen } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Card, EmptyState } from '@/design';

export default function NotesWidget({ size }: WidgetProps) {
  return (
    <Card icon={NotebookPen} caption="Заметки">
      <EmptyState
        compact
        title="Записей пока нет"
        text={size !== 'S' && 'Закреплённые и последние записи будут под рукой.'}
      />
    </Card>
  );
}
