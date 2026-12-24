import { useState } from 'react';
import { Dialog } from '@/design';
import type { TaskDraft } from './actions';
import type { DefaultDay } from './parse';
import { QuickAdd } from './QuickAdd';
import { TaskDialog } from './TaskDialog';

/** «Новое дело» одной строкой, оттуда же полная форма. `day`: куда встаёт дело, у которого день не назван. */
export function NewTaskDialog({ day, onClose }: { day: DefaultDay; onClose: () => void }) {
  const [details, setDetails] = useState<TaskDraft | null>(null);
  if (details) return <TaskDialog item={null} initial={details} onClose={onClose} />;
  return (
    <Dialog open onClose={onClose} title="Новое дело">
      <QuickAdd autoFocus primary day={day} onAdded={onClose} onDetails={setDetails} />
    </Dialog>
  );
}
