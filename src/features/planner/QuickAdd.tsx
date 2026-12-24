import { useState } from 'react';
import { repos } from '@/data';
import { Button, Input, showToast } from '@/design';
import { cx } from '@/lib/cx';
import { toIsoDate } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import { attempt, createTask, emptyDraft, type TaskDraft } from './actions';
import { dayTitle, timeRange } from './dates';
import { overlapsAt } from './items';
import { parseLine, type DefaultDay, type ParsedLine } from './parse';
import styles from './QuickAdd.module.css';
import { describeRecurrence } from './recurrence';
import { useFocusOnOpen } from './useFocusOnOpen';
import { usePlan } from './usePlan';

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

const draftFrom = ({ title, date, startTime, endTime, recurrence }: ParsedLine): TaskDraft => ({ ...emptyDraft, title, date, startTime, endTime, recurrence });

/** Одна строка обычными словами. Под полем сразу видно, что получится, и только потом «Добавить». */
export function QuickAdd({
  autoFocus,
  primary,
  day = null,
  onDetails,
  onAdded,
}: {
  autoFocus?: boolean;
  day?: DefaultDay;
  /** Главное действие экрана: только в окне. */
  primary?: boolean;
  /** Открыть полную форму с тем, что уже разобрано. */
  onDetails?: (draft: TaskDraft) => void;
  onAdded?: () => void;
}) {
  const now = useNow();
  const today = toIsoDate(now);
  const field = useFocusOnOpen<HTMLInputElement>(autoFocus ?? false);
  const [text, setText] = useState('');
  const [isSaving, setSaving] = useState(false);
  const isEmpty = text.trim() === '';
  const read = (at: Date) => parseLine(text, { today: toIsoDate(at), minutes: at.getHours() * 60 + at.getMinutes(), day });
  const parsed = read(now);
  const { title, date, startTime, endTime, problem, hint } = parsed;
  const around = usePlan([date ?? today]);
  const clash = date && startTime && around ? overlapsAt(around, date, startTime, endTime) : [];

  const save = async () => {
    if (isEmpty || problem || isSaving) return;
    // Окно могло простоять за полночь: «сегодня» считается от нажатия, а не от последней перерисовки.
    const saved = read(new Date());
    if (saved.problem) return;
    setSaving(true);
    const task = await attempt(() => createTask(draftFrom(saved)));
    setSaving(false);
    if (!task) return;
    setText('');
    showToast({
      text: `Добавлено: ${saved.title}. ${whenText(saved, toIsoDate(new Date()))}`,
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
            <Button variant="ghost" onClick={() => onDetails(problem ? { ...emptyDraft, title: text.trim() } : draftFrom(parsed))}>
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
