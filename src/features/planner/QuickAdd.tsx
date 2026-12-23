import { useState } from 'react';
import { repos } from '@/data';
import { Button, Input, showToast } from '@/design';
import { cx } from '@/lib/cx';
import { attempt, createTask, emptyDraft, type TaskDraft } from './actions';
import { dayTitle, timeRange } from './dates';
import { overlapsAt } from './items';
import { parseLine, type ParsedLine } from './parse';
import styles from './QuickAdd.module.css';
import { describeRecurrence } from './recurrence';
import { useFocusOnOpen } from './useFocusOnOpen';
import { useClock, usePlan } from './usePlan';

/** «вт, 29 декабря, 16:00–17:00, каждую неделю: вт». */
function whenText({ date, startTime, endTime, recurrence }: ParsedLine, today: string): string {
  if (date === null) return 'Без даты, останется в мыслях';
  return [
    dayTitle(date, today),
    startTime && timeRange(startTime, endTime),
    recurrence && describeRecurrence({ date, recurrence }, today),
  ]
    .filter(Boolean)
    .join(', ');
}

/** Одна строка обычными словами. Под полем сразу видно, что получится, и только потом «Добавить». */
export function QuickAdd({
  autoFocus,
  primary,
  onDetails,
  onAdded,
}: {
  autoFocus?: boolean;
  /** Главное действие экрана: только в окне. */
  primary?: boolean;
  /** Открыть полную форму с тем, что уже разобрано. */
  onDetails?: (draft: TaskDraft) => void;
  onAdded?: () => void;
}) {
  const { today, minutes } = useClock();
  const field = useFocusOnOpen<HTMLInputElement>(autoFocus ?? false);
  const [text, setText] = useState('');
  const [isSaving, setSaving] = useState(false);
  const isEmpty = text.trim() === '';
  const parsed = parseLine(text, { today, minutes });
  const { title, date, startTime, endTime, recurrence, problem, hint } = parsed;
  const around = usePlan([date ?? today]);
  const clash = date && startTime && around ? overlapsAt(around, date, startTime, endTime) : [];
  const draft: TaskDraft = { ...emptyDraft, title, date, startTime, endTime, recurrence };

  const save = async () => {
    if (isEmpty || problem || isSaving) return;
    setSaving(true);
    const task = await attempt(() => createTask(draft));
    setSaving(false);
    if (!task) return;
    setText('');
    showToast({
      text: `Добавлено: ${title}. ${whenText(parsed, today)}`,
      action: { label: 'Отменить', onSelect: () => void attempt(() => repos.tasks.softDelete(task.id)) },
    });
    onAdded?.();
  };

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Input
        label="Что сделать"
        hideLabel
        placeholder="Стоматолог вт 16:00"
        ref={field}
        value={text}
        maxLength={300}
        enterKeyHint="done"
        onChange={(event) => setText(event.target.value)}
      />
      <div aria-live="polite" className={cx(!isEmpty && styles.preview, !isEmpty && problem && styles.bad)}>
        {!isEmpty &&
          (problem ?? (
            <>
              <strong>{title}</strong>
              <span className={styles.when}>{whenText(parsed, today)}</span>
              {hint && <span className={styles.hint}>{hint}</span>}
              {clash.length > 0 && <span className={styles.clash}>Пересекается: {clash.map((item) => item.title).join(', ')}</span>}
            </>
          ))}
      </div>
      {!isEmpty && (
        <div className={styles.buttons}>
          {onDetails && (
            <Button variant="ghost" onClick={() => onDetails(problem ? { ...emptyDraft, title: text.trim() } : draft)}>
              Подробнее
            </Button>
          )}
          <Button type="submit" variant={primary ? 'primary' : 'secondary'} disabled={problem !== null || isSaving}>
            Добавить
          </Button>
        </div>
      )}
    </form>
  );
}
