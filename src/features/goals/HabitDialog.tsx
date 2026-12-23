import { Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { repos, type Habit } from '@/data';
import { Button, Dialog, Input, showToast, SwatchPicker } from '@/design';
import { attempt } from '../planner/actions';
import { useFocusOnOpen } from '../planner/useFocusOnOpen';
import { WeekdayPicker } from '../planner/WeekdayPicker';
import styles from './GoalsPage.module.css';

export function HabitDialog({ habit, onClose }: { habit: Habit | null; onClose: () => void }) {
  const formId = useId();
  const titleField = useFocusOnOpen<HTMLInputElement>(!habit);
  const [title, setTitle] = useState(habit?.title ?? '');
  const [weekdays, setWeekdays] = useState(habit?.weekdays ?? [1, 2, 3, 4, 5, 6, 7]);
  const [times, setTimes] = useState(String(habit?.targetPerDay ?? 1));
  const [color, setColor] = useState(habit?.color ?? null);
  const [isChecked, setChecked] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const targetPerDay = Number(times);
  const isTimesValid = Number.isInteger(targetPerDay) && targetPerDay >= 1 && targetPerDay <= 50;

  const save = async () => {
    setChecked(true);
    if (isSaving || !title.trim() || !isTimesValid) return;
    setSaving(true);
    const fields = { title: title.trim(), weekdays, targetPerDay, color };
    const saved = await attempt(() => (habit ? repos.habits.update(habit.id, fields) : repos.habits.create({ ...fields, order: Date.now() })));
    setSaving(false);
    if (saved) onClose();
  };

  const remove = async () => {
    if (!habit) return;
    const isRemoved = await attempt(async () => {
      await repos.habits.softDelete(habit.id);
      return true;
    });
    if (!isRemoved) return;
    onClose();
    showToast({ text: `Удалено: ${habit.title}`, action: { label: 'Вернуть', onSelect: () => void attempt(() => repos.habits.restore(habit.id)) } });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={habit ? 'Привычка' : 'Новая привычка'}
      footer={
        <>
          {habit && (
            <Button variant="danger" icon={Trash2} className={styles.remove} onClick={() => void remove()}>
              Удалить
            </Button>
          )}
          <Button type="submit" form={formId} variant="primary" disabled={isSaving}>
            Сохранить
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Input
          label="Название"
          ref={titleField}
          value={title}
          maxLength={200}
          error={isChecked && !title.trim() ? 'Назови привычку' : null}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className={styles.group}>
          <span className={styles.label}>В какие дни</span>
          <WeekdayPicker value={weekdays} onChange={setWeekdays} />
        </div>
        <Input
          label="Сколько раз в день"
          type="number"
          inputMode="numeric"
          min={1}
          max={50}
          value={times}
          error={isChecked && !isTimesValid ? 'От 1 до 50' : null}
          onChange={(event) => setTimes(event.target.value)}
        />
        <div className={styles.group}>
          <span className={styles.label}>Цвет</span>
          <SwatchPicker label="Цвет" value={color} onChange={setColor} />
        </div>
      </form>
    </Dialog>
  );
}
