import { useState } from 'react';
import { repos, useLive } from '@/data';
import { Button, Dialog, Input } from '@/design';
import { attempt, createTask, emptyDraft, setTop3, type Top3Slot } from './actions';
import { pastDayTitle } from './dates';
import { byStart, taskItem, timeText, type TaskItem } from './items';
import styles from './Top3Dialog.module.css';
import { useFocusOnOpen } from './useFocusOnOpen';
import { useCarried, useClock, usePlan } from './usePlan';

/** Что поставить на место в топ-3: новое дело, дело на сегодня или мысль без даты. */
export function Top3Dialog({ slot, onClose }: { slot: Top3Slot; onClose: () => void }) {
  const { today, minutes } = useClock();
  const field = useFocusOnOpen<HTMLInputElement>();
  const [title, setTitle] = useState('');
  const plan = usePlan([today]);
  const thoughts = useLive(() => repos.tasks.list({ filter: ({ date, done }) => date === null && !done }), []);
  const carried = useCarried(today);
  const choices = [
    ...(plan ?? []).filter((item): item is TaskItem => item.kind === 'task' && !item.done && item.task.top3Slot === null).sort(byStart),
    ...(carried ?? []).filter(({ done }) => !done),
    ...(thoughts ?? []).map((task) => taskItem(task, today)),
  ];

  const choose = async (find: () => Promise<TaskItem>) => {
    const saved = await attempt(async () => {
      await setTop3(await find(), today, slot, minutes);
      return true;
    });
    if (saved) onClose();
  };

  return (
    <Dialog open onClose={onClose} title={`Топ-3, место ${slot}`}>
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          const name = title.trim();
          if (name) void choose(async () => taskItem(await createTask({ ...emptyDraft, title: name, date: today }), today));
        }}
      >
        <Input label="Главное дело" hideLabel placeholder="Главное дело" ref={field} maxLength={300} value={title} onChange={(event) => setTitle(event.target.value)} />
        <Button type="submit" variant="primary" disabled={!title.trim()}>
          Поставить
        </Button>
      </form>
      {choices.length > 0 && (
        <>
          <p className={styles.label}>Или выбери из записанного</p>
          <ul className={styles.choices}>
            {choices.map((item) => (
              <li key={item.key}>
                <button type="button" onClick={() => void choose(() => Promise.resolve(item))}>
                  <span>{item.title}</span>
                  <span>{item.task.date === null ? 'без даты' : item.date < today ? pastDayTitle(item.date, today) : timeText(item)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}
