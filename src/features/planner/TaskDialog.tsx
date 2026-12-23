import { Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import type { Recurrence } from '@/data';
import { Button, Checkbox, Dialog, Input, SegmentedControl, showToast, SwatchPicker, Textarea } from '@/design';
import { fromMinutes, toMinutes, weekdayOf } from '@/lib/date';
import { attempt, createTask, deleteTask, saveTask, setDone, type Scope, type TaskDraft } from './actions';
import { minutesInDay } from './dates';
import type { TaskItem } from './items';
import { describeRecurrence } from './recurrence';
import styles from './TaskDialog.module.css';
import { useFocusOnOpen } from './useFocusOnOpen';
import { useClock } from './usePlan';
import { WeekdayPicker } from './WeekdayPicker';

type Freq = Recurrence['freq'] | 'none';

const freqOptions = [
  { value: 'none', label: 'Нет' },
  { value: 'daily', label: 'День' },
  { value: 'weekly', label: 'Неделя' },
  { value: 'monthly', label: 'Месяц' },
] as const satisfies readonly { value: Freq; label: string }[];

const everyLabels: Record<Recurrence['freq'], string> = { daily: 'Раз в N дней', weekly: 'Раз в N недель', monthly: 'Раз в N месяцев' };

/** Поле времени не знает «24:00»: полночь в конце дела вводят как 00:00. */
const toField = (time: string | null) => (time === '24:00' ? '00:00' : (time ?? ''));
const endFrom = (value: string) => (value === '00:00' ? '24:00' : value || null);

/** Что мешает сохранить: поле и причина. */
function problemOf({ title, date, startTime, endTime, recurrence }: TaskDraft): Partial<Record<'title' | 'date' | 'start' | 'end' | 'until' | 'interval', string>> {
  if (!title.trim()) return { title: 'Напиши, что сделать' };
  if (date === null && (startTime ?? endTime)) return { date: 'Для времени нужна дата' };
  if (date === null && recurrence) return { date: 'Для повтора нужна дата' };
  if (endTime && !startTime) return { start: 'Укажи начало' };
  if (startTime && endTime && toMinutes(endTime) <= toMinutes(startTime)) return { end: 'Конец раньше начала' };
  if (recurrence && !(recurrence.interval >= 1 && recurrence.interval <= 99)) return { interval: 'От 1 до 99' };
  if (date && recurrence?.until && recurrence.until < date) return { until: 'Раньше первого повтора' };
  return {};
}

/** Создание и правка дела. У повтора выбирается, менять один или все следующие. */
export function TaskDialog({ item, initial, onClose }: { item: TaskItem | null; initial: TaskDraft; onClose: () => void }) {
  const { today } = useClock();
  const formId = useId();
  const titleField = useFocusOnOpen<HTMLInputElement>(!item);
  const [draft, setDraft] = useState(initial);
  const [scope, setScope] = useState<Scope>('one');
  const [done, setDoneShown] = useState(item?.done ?? false);
  const [isChecked, setChecked] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const isSeries = item?.task.recurrence != null;
  const withRepeat = !isSeries || scope === 'following';
  const { date, startTime, endTime, recurrence } = draft;
  const errors = isChecked ? problemOf(draft) : {};

  const patch = (change: Partial<TaskDraft>) => setDraft((current) => ({ ...current, ...change }));

  const changeStart = (value: string) => {
    const next = value || null;
    if (next === null) return patch({ startTime: null, endTime: null });
    // Длина сохраняется, у нового времени час.
    const length = startTime && endTime ? toMinutes(endTime) - toMinutes(startTime) : 60;
    patch({ startTime: next, endTime: startTime && !endTime ? null : fromMinutes(Math.min(minutesInDay, toMinutes(next) + Math.max(length, 15))) });
  };

  const changeFreq = (freq: Freq) => {
    if (freq === 'none') return patch({ recurrence: null });
    const start = date ?? today;
    patch({
      date: start,
      recurrence: { interval: recurrence?.interval ?? 1, until: recurrence?.until ?? null, freq, weekdays: freq === 'weekly' ? [weekdayOf(start)] : [] },
    });
  };
  const patchRule = (change: Partial<Recurrence>) => recurrence && patch({ recurrence: { ...recurrence, ...change } });

  const save = async () => {
    setChecked(true);
    const ready: TaskDraft = { ...draft, title: draft.title.trim(), recurrence: withRepeat ? recurrence : null };
    if (isSaving || Object.keys(problemOf(ready)).length > 0) return;
    setSaving(true);
    const saved = await attempt<unknown>(() => (item ? saveTask({ ...item, done }, ready, scope) : createTask(ready)));
    setSaving(false);
    if (saved) onClose();
  };

  const remove = async () => {
    if (!item) return;
    const undo = await attempt(() => deleteTask(item, scope));
    if (!undo) return;
    onClose();
    showToast({
      text: isSeries && scope === 'following' ? `Удалены повторы: ${item.title}` : `Удалено: ${item.title}`,
      action: { label: 'Вернуть', onSelect: () => void attempt(undo) },
    });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={item ? 'Дело' : 'Новое дело'}
      footer={
        <>
          {item && (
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
        {isSeries && (
          <SegmentedControl<Scope>
            label="Что изменить"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'one', label: 'Только этот раз' },
              { value: 'following', label: 'Этот и следующие' },
            ]}
          />
        )}
        <Input
          label="Название"
          ref={titleField}
          value={draft.title}
          maxLength={300}
          error={errors.title}
          onChange={(event) => patch({ title: event.target.value })}
        />
        {item && (
          <Checkbox
            label="Сделано"
            checked={done}
            onChange={(next) => {
              setDoneShown(next);
              void attempt(() => setDone(item, next));
            }}
          />
        )}
        <div className={styles.row}>
          <Input label="Дата" type="date" value={date ?? ''} error={errors.date} onChange={(event) => patch({ date: event.target.value || null })} />
          <Input label="Начало" type="time" value={toField(startTime)} error={errors.start} onChange={(event) => changeStart(event.target.value)} />
          <Input
            label="Конец"
            type="time"
            value={toField(endTime)}
            error={errors.end}
            hint={endTime === '24:00' ? 'До полуночи' : undefined}
            onChange={(event) => patch({ endTime: endFrom(event.target.value) })}
          />
        </div>
        {withRepeat && (
          <div className={styles.group}>
            <span className={styles.label}>Повтор</span>
            <SegmentedControl<Freq> label="Повтор" options={freqOptions} value={recurrence?.freq ?? 'none'} onChange={changeFreq} />
            {recurrence?.freq === 'weekly' && <WeekdayPicker value={recurrence.weekdays} onChange={(weekdays) => patchRule({ weekdays })} />}
            {recurrence && (
              <>
                <div className={styles.repeat}>
                  <Input
                    label={everyLabels[recurrence.freq]}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={99}
                    value={recurrence.interval || ''}
                    error={errors.interval}
                    onChange={(event) => patchRule({ interval: Math.trunc(Number(event.target.value)) })}
                  />
                  <Input
                    label="Повторять до"
                    type="date"
                    value={recurrence.until ?? ''}
                    error={errors.until}
                    onChange={(event) => patchRule({ until: event.target.value || null })}
                  />
                </div>
                {date && recurrence.interval > 0 && <p className={styles.summary}>{describeRecurrence({ date, recurrence }, today)}</p>}
              </>
            )}
          </div>
        )}
        <Textarea label="Заметка" value={draft.note} onChange={(event) => patch({ note: event.target.value })} />
        <div className={styles.group}>
          <span className={styles.label}>Цвет</span>
          <SwatchPicker label="Цвет" value={draft.color} onChange={(color) => patch({ color })} />
        </div>
      </form>
    </Dialog>
  );
}
