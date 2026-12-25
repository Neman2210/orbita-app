import { useRef, useState } from 'react';
import { repos } from '@/data';
import { Button, Dialog } from '@/design';
import { attempt, type TaskDraft } from './actions';
import styles from './NewTaskDialog.module.css';
import type { DefaultDay } from './parse';
import { QuickAdd, type Added } from './QuickAdd';
import { TaskDialog } from './TaskDialog';

/**
 * «Новое дело» одной строкой, оттуда же полная форма. Окно остаётся открытым: дела на день пишут подряд.
 * `day`: куда встаёт дело, у которого день не назван.
 */
export function NewTaskDialog({ day, onClose }: { day: DefaultDay; onClose: () => void }) {
  const [details, setDetails] = useState<TaskDraft | null>(null);
  const [added, setAdded] = useState<Added[]>([]);
  const line = useRef<HTMLDivElement>(null);
  // Из полной формы возвращаемся к списку, если его уже начали.
  if (details) return <TaskDialog item={null} initial={details} onClose={added.length > 0 ? () => setDetails(null) : onClose} />;

  const undo = async ({ id }: Added) => {
    await attempt(async () => {
      await repos.tasks.softDelete(id);
      setAdded((current) => current.filter((task) => task.id !== id));
    });
    // Нажатая кнопка исчезает, фокус остался бы ни на чём.
    line.current?.querySelector('input')?.focus();
  };

  return (
    <Dialog open onClose={onClose} title="Новое дело">
      <div ref={line}>
        <QuickAdd
          autoFocus
          primary
          day={day}
          onAdded={(task) => setAdded((current) => [task, ...current])}
          onDetails={setDetails}
          onDone={added.length > 0 ? onClose : undefined}
        />
      </div>
      <p className="visually-hidden" role="status">
        {added[0] && `Добавлено: ${added[0].title}. ${added[0].when}`}
      </p>
      {added.length > 0 && (
        <ul className={styles.added} aria-label="Добавлено">
          {added.map((task) => (
            <li key={task.id}>
              <span className={styles.what}>
                <span className={styles.title}>{task.title}</span>
                <span className={styles.when}>{task.when}</span>
              </span>
              <Button size="sm" variant="ghost" aria-label={`Отменить: ${task.title}`} onClick={() => void undo(task)}>
                Отменить
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
