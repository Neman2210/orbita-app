import {
  atomically,
  deriveId,
  RecordDeletedError,
  RecordOutdatedError,
  repos,
  taskOccurrenceId,
  type Recurrence,
  type SwatchName,
  type Task,
} from '@/data';
import { showToast } from '@/design';
import { addDays, fromMinutes, toMinutes, weekdayOf, type IsoDate } from '@/lib/date';
import { daysBetween, minutesInDay } from './dates';
import { taskKey, type TaskItem } from './items';
import { nextOccurrence, occursOn, ruleWeekdays } from './recurrence';

export interface TaskDraft {
  title: string;
  note: string;
  date: IsoDate | null;
  startTime: string | null;
  endTime: string | null;
  recurrence: Recurrence | null;
  color: SwatchName | null;
}

export interface Placement {
  date: IsoDate | null;
  startTime: string | null;
  endTime: string | null;
}

/** Повторы до этого дня остаются как были. */
export type Scope = 'one' | 'following';

export const emptyDraft: TaskDraft = {
  title: '',
  note: '',
  date: null,
  startTime: null,
  endTime: null,
  recurrence: null,
  color: null,
};

export const draftOf = ({ task, date }: TaskItem): TaskDraft => ({
  title: task.title,
  note: task.note,
  date: task.date === null ? null : date,
  startTime: task.startTime,
  endTime: task.endTime,
  recurrence: task.recurrence,
  color: task.color,
});

/** Дата серии это её первый повтор. */
function aligned(draft: TaskDraft): TaskDraft {
  const { date, recurrence } = draft;
  if (date === null || recurrence === null) return { ...draft, recurrence: null };
  const first = nextOccurrence({ date, recurrence: { ...recurrence, interval: 1 } }, date);
  return { ...draft, date: first ?? date };
}

export async function createTask(draft: TaskDraft): Promise<Task> {
  return repos.tasks.create({ ...aligned(draft), order: Date.now() });
}

const markOf = async (taskId: string, date: IsoDate) => {
  const mark = await repos.taskOccurrences.get(taskOccurrenceId(taskId, date));
  return mark?.deletedAt === null ? mark : undefined;
};

/** Повтор становится отдельным делом. id выводится: два устройства без сети не создадут два дела. */
async function detach({ task, date, done }: TaskItem, fields: Partial<Task>): Promise<Task> {
  await repos.taskOccurrences.upsert(taskOccurrenceId(task.id, date), { taskId: task.id, date, status: 'skipped' });
  return repos.tasks.upsert(deriveId('task-detached', task.id, date), {
    title: task.title,
    note: task.note,
    date,
    startTime: task.startTime,
    endTime: task.endTime,
    color: task.color,
    goalId: task.goalId,
    sourceRef: task.sourceRef,
    order: task.order,
    done,
    doneAt: done ? Date.now() : null,
    ...fields,
    recurrence: null,
    seriesId: task.id,
  });
}

const isSameSet = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((day) => b.includes(day));

/** Меняет повтор `item.date` и все следующие. Прошлые вместе с отметками остаются в старой серии. */
async function changeFollowing(item: TaskItem, draft: TaskDraft & { date: IsoDate }): Promise<{ id: string; date: IsoDate }> {
  const task = await repos.tasks.get(item.task.id);
  if (!task?.recurrence || task.date === null || task.deletedAt !== null) throw new RecordDeletedError('tasks', item.task.id);
  const series = { date: task.date, recurrence: task.recurrence };
  const shift = daysBetween(item.date, draft.date);
  const cut = draft.date < item.date ? draft.date : item.date;

  let { recurrence } = draft;
  let movedWeekday: number | null = null;
  let date = draft.date;
  if (recurrence?.freq === 'weekly') {
    const before = ruleWeekdays(series);
    const wanted = recurrence.weekdays.length > 0 ? recurrence.weekdays : before;
    recurrence = { ...recurrence, weekdays: wanted };
    if (shift !== 0 && isSameSet(before, wanted)) {
      // Перенесли среду на четверг: понедельник и пятница остаются.
      movedWeekday = weekdayOf(item.date);
      const others = before.filter((day) => day !== movedWeekday);
      recurrence.weekdays = [...new Set([...others, weekdayOf(draft.date)])].sort((a, b) => a - b);
      if (others.length > 0 && recurrence.interval === 1) date = cut;
    }
  }
  const next = aligned({ ...draft, date, recurrence });
  const marks = await repos.taskOccurrences.list({
    where: { field: 'taskId', equals: task.id },
    filter: (mark) => mark.date >= cut,
  });

  const hasPast = cut > task.date && nextOccurrence({ ...series, recurrence: { ...task.recurrence, until: addDays(cut, -1) } }, task.date) !== null;
  const reset = next.recurrence === null ? { done: item.done, doneAt: item.done ? Date.now() : null } : { done: false, doneAt: null, top3Slot: null };
  let id = task.id;
  if (hasPast) {
    await repos.tasks.update(task.id, ({ recurrence: current }) => ({
      recurrence: current && { ...current, until: addDays(cut, -1) },
    }));
    ({ id } = await repos.tasks.create({ ...next, goalId: task.goalId, sourceRef: task.sourceRef, order: task.order }));
  } else {
    await repos.tasks.update(task.id, { ...next, ...reset });
  }

  // Отметки следующих повторов переезжают вместе с ними.
  const moved = marks.map((mark) => {
    const follows = movedWeekday === null || weekdayOf(mark.date) === movedWeekday;
    const isDaily = next.recurrence?.freq === 'daily' && next.recurrence.interval === 1;
    return { mark, date: follows && !isDaily ? addDays(mark.date, shift) : mark.date };
  });
  if (id !== task.id || shift !== 0) {
    for (const { mark } of moved) await repos.taskOccurrences.softDelete(mark.id);
    for (const { mark, date: day } of moved) {
      if (next.date === null || next.recurrence === null || !occursOn({ date: next.date, recurrence: next.recurrence }, day)) continue;
      await repos.taskOccurrences.upsert(taskOccurrenceId(id, day), { taskId: id, date: day, status: mark.status });
    }
  }
  return { id, date: draft.date };
}

/** Сохраняет правку. Возвращает ключ, под которым дело теперь видно. */
export function saveTask(item: TaskItem, draft: TaskDraft, scope: Scope = 'one'): Promise<string> {
  return atomically(async () => {
    const { task } = item;
    const { date } = draft;
    if (task.recurrence === null) {
      const next = aligned(draft);
      const { id } = await repos.tasks.update(task.id, (current) => ({
        ...next,
        // Место в топ-3 относится к дню, повторы отмечаются отдельно.
        ...(next.date !== current.date || next.recurrence ? { top3Slot: null } : {}),
        ...(next.recurrence ? { done: false, doneAt: null } : {}),
      }));
      return taskKey(id, next.date ?? '');
    }
    if (scope === 'one' || date === null) {
      const { id } = await detach(item, { ...draft, recurrence: null });
      return taskKey(id, date ?? '');
    }
    const saved = await changeFollowing(item, { ...draft, date });
    return taskKey(saved.id, saved.date);
  });
}

export const moveTask = (item: TaskItem, to: Placement, scope?: Scope): Promise<string> =>
  saveTask(item, { ...draftOf(item), ...to }, scope);

export interface Nudge {
  days?: number;
  minutes?: number;
  length?: number;
}

export const gridStep = 15;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Сдвиг стрелками от данного места. Время остаётся внутри дня. */
export function nudged({ date, startTime, endTime }: Placement, { days = 0, minutes = 0, length = 0 }: Nudge): Placement {
  const nextDate = date && addDays(date, days);
  if (startTime === null) return { date: nextDate, startTime, endTime };
  const start = toMinutes(startTime);
  const end = endTime === null ? null : toMinutes(endTime);
  const to = length === 0 ? end : clamp((end ?? start + 30) + length, start + gridStep, minutesInDay);
  const by = clamp(minutes, -start, minutesInDay - (to ?? start + gridStep));
  return { date: nextDate, startTime: fromMinutes(start + by), endTime: to === null ? null : fromMinutes(to + by) };
}

/** Правка от сохранённого значения: частые нажатия складываются. Только для разового дела. */
export async function nudgeTask(taskId: string, by: Nudge): Promise<Task> {
  return repos.tasks.update(taskId, (current) => {
    const next = nudged(current, by);
    return next.date === current.date ? next : { ...next, top3Slot: null };
  });
}

export async function setDone({ task, date }: TaskItem, done: boolean): Promise<void> {
  if (task.recurrence === null) await repos.tasks.update(task.id, { done, doneAt: done ? Date.now() : null });
  else if (done) await repos.taskOccurrences.upsert(taskOccurrenceId(task.id, date), { taskId: task.id, date, status: 'done' });
  else await repos.taskOccurrences.softDelete(taskOccurrenceId(task.id, date));
}

/** Удаляет дело или повтор. Возвращает отмену. */
export function deleteTask({ task, date }: TaskItem, scope: Scope = 'one'): Promise<() => Promise<unknown>> {
  return atomically(async () => {
    const { recurrence } = task;
    if (recurrence === null || (scope === 'following' && (task.date === null || date <= task.date))) {
      await repos.tasks.softDelete(task.id);
      return () => repos.tasks.restore(task.id);
    }
    if (scope === 'following') {
      await repos.tasks.update(task.id, { recurrence: { ...recurrence, until: addDays(date, -1) } });
      return () => repos.tasks.update(task.id, { recurrence });
    }
    const id = taskOccurrenceId(task.id, date);
    const before = await markOf(task.id, date);
    await repos.taskOccurrences.upsert(id, { taskId: task.id, date, status: 'skipped' });
    return () =>
      before ? repos.taskOccurrences.upsert(id, { taskId: task.id, date, status: before.status }) : repos.taskOccurrences.softDelete(id);
  });
}

export type Top3Slot = 1 | 2 | 3;
export const top3Slots: readonly Top3Slot[] = [1, 2, 3];

/** Ставит дело на место в топ-3 дня. Прежнее дело с этого места остаётся в плане. */
export function setTop3(item: TaskItem, date: IsoDate, slot: Top3Slot): Promise<void> {
  return atomically(async () => {
    const current = await repos.tasks.list({
      where: { field: 'date', equals: date },
      filter: ({ top3Slot, id }) => top3Slot === slot && id !== item.task.id,
    });
    for (const { id } of current) await repos.tasks.update(id, { top3Slot: null });
    if (item.task.recurrence) await detach(item, { top3Slot: slot });
    else await repos.tasks.update(item.task.id, { date, top3Slot: slot });
  });
}

/** Топ-3 дня. Два устройства могли занять одно место: лишнее дело встаёт на свободное. */
export function top3Of(items: readonly TaskItem[]): Record<Top3Slot, TaskItem | null> {
  const slots: Record<Top3Slot, TaskItem | null> = { 1: null, 2: null, 3: null };
  const chosen = items
    .filter(({ task }) => task.top3Slot !== null && task.recurrence === null)
    .sort((a, b) => a.task.updatedAt - b.task.updatedAt || a.key.localeCompare(b.key));
  for (const item of chosen) {
    const wanted = item.task.top3Slot;
    const slot = wanted && slots[wanted] === null ? wanted : top3Slots.find((free) => slots[free] === null);
    if (slot) slots[slot] = item;
  }
  return slots;
}

/** Выполняет правку и объясняет неудачу. `null`: не вышло. */
export async function attempt<T>(action: () => Promise<T>): Promise<T | null> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof RecordDeletedError) showToast({ tone: 'danger', text: 'Эту запись уже удалили на другом устройстве' });
    else if (error instanceof RecordOutdatedError) {
      showToast({ tone: 'danger', text: 'Запись изменена в новой версии. Обнови приложение' });
    } else {
      showToast({ tone: 'danger', text: 'Не получилось сохранить. Попробуй ещё раз' });
      console.error(error);
    }
    return null;
  }
}
