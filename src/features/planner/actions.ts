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
  type TaskOccurrence,
} from '@/data';
import { showToast } from '@/design';
import { addDays, fromMinutes, startOfWeek, toMinutes, weekdayOf, type IsoDate } from '@/lib/date';
import { daysBetween, minutesInDay } from './dates';
import { lessonMarkId, mergeStatus, isReplaced, seriesRoot, taskItem, taskItems, taskKey, type EventItem, type OccurrenceStatus, type TaskItem } from './items';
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

/** Корень и все части серии. Удалённые тоже: их отметки могли прийти с другого устройства. */
async function familyOf(task: Task): Promise<Task[]> {
  const root = seriesRoot(task);
  const [first, parts] = [await repos.tasks.get(root), await repos.tasks.list({ where: { field: 'seriesId', equals: root }, includeDeleted: true })];
  const family = parts.filter(({ recurrence }) => recurrence !== null);
  return first && first.id !== task.id ? [first, ...family] : [task, ...family.filter(({ id }) => id !== task.id)];
}

/** Живые отметки всех частей серии начиная с `from`. `includeDeleted`: и снятые тоже. */
async function marksOf(family: readonly Task[], from: IsoDate, to?: IsoDate, includeDeleted = false): Promise<TaskOccurrence[]> {
  const marks: TaskOccurrence[] = [];
  for (const { id } of family) {
    const own = await repos.taskOccurrences.list({
      where: { field: 'taskId', equals: id },
      includeDeleted,
      filter: ({ date }) => date >= from && (to === undefined || date <= to),
    });
    marks.push(...own);
  }
  return marks;
}

/** Сделан ли повтор по базе: пока форма открыта, его могли отметить в другом окне. */
async function isDoneNow({ task, date }: TaskItem): Promise<boolean> {
  if (task.recurrence === null) return (await repos.tasks.get(task.id))?.done ?? task.done;
  const marks = await marksOf(await familyOf(task), date, date);
  return marks.some(({ status }) => status === 'done') && !marks.some(({ status }) => status === 'skipped');
}

/** Дело на его дне, как оно есть в базе: с отметкой повтора и после разделения серии. `null`: такого уже нет. */
export async function findTask(taskId: string, date: IsoDate | null): Promise<TaskItem | null> {
  const task = await repos.tasks.get(taskId);
  if (!task) return null;
  if (task.recurrence === null) return task.deletedAt === null ? taskItem(task, task.date ?? '') : null;
  const day = date ?? task.date ?? '';
  const family = await familyOf(task);
  const live = family.filter(({ deletedAt }) => deletedAt === null);
  return taskItems(live, await marksOf(family, day, day), [day])[0] ?? null;
}

/** Повтор становится отдельным делом. id выводится: два устройства без сети не создадут два дела. */
async function detach(item: TaskItem, fields: Partial<Task>): Promise<Task> {
  const { task, date } = item;
  const done = await isDoneNow(item);
  await repos.taskOccurrences.upsert(taskOccurrenceId(task.id, date), { taskId: task.id, date, status: 'skipped' });
  return repos.tasks.upsert(deriveId('task-detached', seriesRoot(task), date), {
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

/** Одинаковый на всех устройствах id части, начатой с повтора `date`. Занятый живой записью пропускаем. */
async function partId(root: string, date: IsoDate): Promise<string> {
  for (let attemptNumber = 0; ; attemptNumber++) {
    const id = deriveId('task-following', root, date, attemptNumber);
    const known = await repos.tasks.get(id);
    if (!known || known.deletedAt !== null) return id;
  }
}

const isSameSet = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((day) => b.includes(day));

/**
 * Меняет повтор `item.date` и все следующие. Прошлые вместе с отметками остаются в старой части.
 * Всё, что создаётся, получает выводимый id: одинаковая правка на двух устройствах сойдётся в одну запись,
 * а разные части разведёт `taskItems`.
 */
async function changeFollowing(item: TaskItem, draft: TaskDraft & { date: IsoDate }): Promise<{ id: string; date: IsoDate }> {
  const task = await repos.tasks.get(item.task.id);
  if (!task?.recurrence || task.date === null || task.deletedAt !== null) throw new RecordDeletedError('tasks', item.task.id);
  const series = { date: task.date, recurrence: task.recurrence };
  const root = seriesRoot(task);
  const family = await familyOf(task);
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
      // На другую неделю уходит вся серия: иначе перенос со среды на среду ничего бы не изменил.
      const isSameWeek = startOfWeek(item.date) === startOfWeek(draft.date);
      if (others.length > 0 && recurrence.interval === 1 && isSameWeek) date = cut;
    }
  }
  // Последний повтор унесли за конец серии: конец идёт за ним, иначе дело пропало бы.
  if (recurrence?.until && recurrence.until < date) recurrence = { ...recurrence, until: date };
  let next = aligned({ ...draft, date, recurrence });

  // Повтор 31-го числа в феврале стоит 28-го. Начни серия с него, она навсегда осталась бы на 28-м.
  const shortened: IsoDate[] = [];
  const isMonthly = recurrence?.freq === 'monthly' && series.recurrence.freq === 'monthly' && shift === 0;
  if (recurrence && isMonthly && item.date.slice(8) !== task.date.slice(8)) {
    const rule = { date: task.date, recurrence };
    let day: IsoDate | null = item.date;
    while (day !== null && day.slice(8) !== task.date.slice(8)) {
      shortened.push(day);
      day = nextOccurrence(rule, addDays(day, 1));
    }
    next = day === null ? { ...next, recurrence: null } : { ...next, date: day };
  }

  // День, где повтор показывает другая часть серии: её отметки этой правкой не трогаем.
  const live = family.filter(({ deletedAt }) => deletedAt === null);
  const isForeign = (day: IsoDate) =>
    live.some(
      (part) =>
        part.id !== task.id &&
        part.date !== null &&
        part.recurrence !== null &&
        occursOn({ date: part.date, recurrence: part.recurrence }, day) &&
        !isReplaced(part, live, day),
    );
  const statuses = new Map<IsoDate, OccurrenceStatus>();
  const marks = (await marksOf(family, cut)).filter(
    ({ taskId, date: day }) =>
      !isForeign(day) &&
      (taskId === task.id || occursOn(series, day) || (next.date !== null && next.recurrence !== null && occursOn({ date: next.date, recurrence: next.recurrence }, day))),
  );
  for (const mark of marks) statuses.set(mark.date, mergeStatus(statuses.get(mark.date), mark.status));
  const wasDone = statuses.get(item.date) === 'done';

  // Короткие месяцы до первого настоящего числа становятся разовыми делами с той же правкой.
  for (const day of shortened) {
    if (statuses.get(day) === 'skipped') continue;
    const single = { ...item, task, date: day };
    await detach(single, { ...draft, date: day });
  }
  const isOnlyShortened = shortened.length > 0 && next.recurrence === null;

  const last = { ...task.recurrence, until: addDays(cut, -1) };
  const hasPast = cut > task.date && nextOccurrence({ ...series, recurrence: last }, task.date) !== null;
  // Ушло за другую часть серии: дальше это самостоятельная серия, иначе части спорили бы за дни.
  const target = next.date ?? item.date;
  const leaves = family.some(
    ({ id, date: start, deletedAt }) =>
      id !== task.id && id !== root && deletedAt === null && start !== null && (start > item.date ? target >= start : target <= start),
  );
  let id = task.id;
  if (hasPast || leaves || isOnlyShortened) {
    if (hasPast) await repos.tasks.update(task.id, { recurrence: last });
    else await repos.tasks.softDelete(task.id);
    if (!isOnlyShortened) {
      id = await partId(root, item.date);
      await repos.tasks.upsert(id, {
        ...next,
        goalId: task.goalId,
        sourceRef: task.sourceRef,
        order: task.order,
        seriesId: leaves || next.recurrence === null ? null : root,
        done: next.recurrence === null && wasDone,
        doneAt: next.recurrence === null && wasDone ? Date.now() : null,
      });
    }
    // Другое устройство могло продлить старую часть: убранные дни помечены и отдельно.
    const until = shortened.length > 0 ? cut : (next.date ?? cut);
    for (let day = nextOccurrence(series, cut); day !== null && day < until; day = nextOccurrence(series, addDays(day, 1))) {
      if (!isForeign(day)) await repos.taskOccurrences.upsert(taskOccurrenceId(task.id, day), { taskId: task.id, date: day, status: 'skipped' });
    }
  } else {
    const isSingle = next.recurrence === null;
    await repos.tasks.update(task.id, {
      ...next,
      top3Slot: null,
      done: isSingle && wasDone,
      doneAt: isSingle && wasDone ? Date.now() : null,
      ...(isSingle ? { seriesId: null } : {}),
    });
  }

  // Отметки следующих повторов переезжают вместе с ними.
  if (!isOnlyShortened && (id !== task.id || shift !== 0)) {
    const isDaily = next.recurrence?.freq === 'daily' && next.recurrence.interval === 1;
    const kept = new Set(shortened);
    for (const mark of marks) if (!kept.has(mark.date) && (id === task.id || mark.date >= (next.date ?? ''))) await repos.taskOccurrences.softDelete(mark.id);
    for (const [from, status] of statuses) {
      // Чужие пометки прежней части к этим повторам не относятся.
      if (!occursOn(series, from)) continue;
      const follows = !isDaily && (movedWeekday === null || weekdayOf(from) === movedWeekday);
      const day = follows ? addDays(from, shift) : from;
      if (next.date === null || next.recurrence === null || !occursOn({ date: next.date, recurrence: next.recurrence }, day)) continue;
      if (!leaves && isForeign(day)) continue;
      await repos.taskOccurrences.upsert(taskOccurrenceId(id, day), { taskId: id, date: day, status });
    }
  }
  return shortened.length > 0 ? { id: deriveId('task-detached', root, item.date), date: item.date } : { id, date: draft.date };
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
        // Новая серия сама себе корень: дело могло быть вынесено из другой.
        ...(next.recurrence ? { done: false, doneAt: null, seriesId: null } : {}),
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

/** `at`: когда решено, если отметка дошла до базы позже. См. `settleDone`. */
export async function setDone({ task, date }: TaskItem, done: boolean, at = Date.now()): Promise<void> {
  if (task.recurrence === null) {
    await repos.tasks.update(task.id, { done, doneAt: done ? at : null }, at);
    return;
  }
  await atomically(async () => {
    if (done) {
      await repos.taskOccurrences.upsert(taskOccurrenceId(task.id, date), { taskId: task.id, date, status: 'done' }, at);
      return;
    }
    // Отметка могла остаться у прежней части серии.
    for (const { id } of await marksOf(await familyOf(task), date, date)) await repos.taskOccurrences.softDelete(id, at);
  });
}

/** Отметка занятия. Само занятие остаётся как в кампусе: он пришлёт его заново при каждом обновлении. */
export async function setLessonDone({ event }: EventItem, done: boolean): Promise<void> {
  const taskId = lessonMarkId(event);
  const id = taskOccurrenceId(taskId, event.date);
  if (done) await repos.taskOccurrences.upsert(id, { taskId, date: event.date, status: 'done' });
  else if (await repos.taskOccurrences.get(id)) await repos.taskOccurrences.softDelete(id);
}

export const setItemDone = (item: TaskItem | EventItem, done: boolean): Promise<void> => (item.kind === 'task' ? setDone(item, done) : setLessonDone(item, done));

/** Есть ли решение о «сделано» не старше `at`. У повтора о нём говорят отметки его дня, в том числе снятые. */
async function isDecidedSince(task: Task, date: IsoDate, at: number): Promise<boolean> {
  const versions = task.recurrence === null ? [task] : await marksOf(await familyOf(task), date, date, true);
  return versions.some(({ updatedAt }) => updatedAt >= at);
}

/** Отметка уже проиграла здешней правке или применена. Чужие правки этого не изменят: версии только растут. */
export function isOverruled(taskId: string, date: IsoDate, at: number): Promise<boolean> {
  return atomically(async () => {
    const task = await repos.tasks.get(taskId);
    return task !== undefined && (await isDecidedSince(task, date, at));
  });
}

/** Дело, в которое вынесли этот повтор: «Только этот раз». */
async function findDetached(taskId: string, date: IsoDate): Promise<TaskItem | null> {
  const series = await repos.tasks.get(taskId);
  return series?.recurrence ? findTask(deriveId('task-detached', seriesRoot(series), date), date) : null;
}

/**
 * Отметка, сделанная раньше, чем дошла до базы: галочка в виджете iPhone при закрытом приложении. Меняет только
 * «сделано» у живого дела и только если с тех пор его не трогали: решение новее побеждает, как при синхронизации.
 * Перенесённое дело отмечается на новом дне: сделано само дело, а не место в расписании. Второй раз та же отметка
 * ничего не меняет. Версия записи получает время `at`, поэтому сначала нужны правки с других устройств.
 */
export function settleDone(taskId: string, date: IsoDate, done: boolean, at: number): Promise<void> {
  return atomically(async () => {
    const item = (await findTask(taskId, date)) ?? (await findDetached(taskId, date));
    if (!item || item.done === done || (await isDecidedSince(item.task, date, at))) return;
    await setDone(item, done, at);
  });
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
    const known = await repos.taskOccurrences.get(id);
    const before = known?.deletedAt === null ? known : undefined;
    await repos.taskOccurrences.upsert(id, { taskId: task.id, date, status: 'skipped' });
    return () =>
      before ? repos.taskOccurrences.upsert(id, { taskId: task.id, date, status: before.status }) : repos.taskOccurrences.softDelete(id);
  });
}

export type Top3Slot = 1 | 2 | 3;
export const top3Slots: readonly Top3Slot[] = [1, 2, 3];

/**
 * Дело прошлого дня на сегодня. Время остаётся, если оно ещё впереди: поставить вчерашние 10:00 на
 * сегодняшний вечер значило бы сразу опоздать.
 */
function placeToday({ startTime, endTime }: Task, today: IsoDate, minutes: number): Placement {
  const isAhead = startTime !== null && toMinutes(startTime) >= minutes;
  return { date: today, startTime: isAhead ? startTime : null, endTime: isAhead ? endTime : null };
}

/** Возвращает новое место и отмену. */
export async function bringToday(taskId: string, today: IsoDate, minutes: number): Promise<{ place: Placement; undo: () => Promise<unknown> }> {
  const before = await repos.tasks.get(taskId);
  const saved = await repos.tasks.update(taskId, (task) => ({ ...placeToday(task, today, minutes), top3Slot: null }));
  const undo = () =>
    before
      ? repos.tasks.update(taskId, { date: before.date, startTime: before.startTime, endTime: before.endTime, top3Slot: before.top3Slot })
      : Promise.resolve();
  return { place: saved, undo };
}

/** Ставит дело на место в топ-3 дня. Прежнее дело с этого места остаётся в плане. */
export function setTop3(item: TaskItem, date: IsoDate, slot: Top3Slot, minutes = 0): Promise<void> {
  return atomically(async () => {
    const current = await repos.tasks.list({
      where: { field: 'date', equals: date },
      filter: ({ top3Slot, id }) => top3Slot === slot && id !== item.task.id,
    });
    for (const { id } of current) await repos.tasks.update(id, { top3Slot: null });
    if (item.task.recurrence) await detach(item, { top3Slot: slot });
    else {
      await repos.tasks.update(item.task.id, (task) => ({
        ...(task.date !== null && task.date < date ? placeToday(task, date, minutes) : { date }),
        top3Slot: slot,
      }));
    }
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
