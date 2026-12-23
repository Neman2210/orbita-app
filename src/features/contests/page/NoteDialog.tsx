import { useState } from 'react';
import { Button, Dialog, Textarea } from '@/design';
import { setNote } from '../marks';
import type { Contest } from '../view';

/** Заметка сохраняется при любом закрытии окна: набранное не теряется. */
export function NoteDialog({ contest, onClose }: { contest: Contest; onClose: () => void }) {
  const saved = contest.mark?.note ?? '';
  const [text, setText] = useState(saved);
  const close = () => {
    if (text.trim() !== saved) void setNote(contest.event, contest.marks, text);
    onClose();
  };
  return (
    <Dialog
      open
      title="Заметка"
      onClose={close}
      footer={
        <Button variant="primary" onClick={close}>
          Готово
        </Button>
      }
    >
      <Textarea
        label={contest.event.title}
        rows={6}
        maxLength={4000}
        placeholder="Команда, идея, что подготовить"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
    </Dialog>
  );
}
