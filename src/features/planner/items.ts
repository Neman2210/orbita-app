import { deriveId, type ExternalEvent, type ExternalEventKind, type SwatchName, type Task, type TaskOccurrence } from '@/data';
import { toIsoDate, toMinutes, type IsoDate } from '@/lib/date';
import { minutesInDay } from './dates';
import { occursOn } from './recurrence';

interface Placed {
  /** Меняется вместе с днём повтора. */
  key: string;
  title: string;
  date: IsoDate;
  /** Минуты от полуночи. `null`: без времени. */
  start: number | null;
  end: number | null;
  done: boolean;
}

/** Дело владельца. У повторяющегося `date` это день повтора, а не начало серии. */
export interface TaskItem extends Placed {
  kind: 'task';
  task: Task;
}

/** Пара, экзамен или срок из кампуса и конкурсов. Менять нельзя, занятие можно отметить. */
export interface EventItem extends Placed {
  kind: 'event';
  event: ExternalEvent;
}

export type PlanItem = TaskItem | EventItem;

export const taskKey = (taskId: string, date: IsoDate) => `${taskId}:${date}`;

/** Срок и дело без конца занимают в сетке полчаса, чтобы их было видно. */
export const pointLength = 30;

export function taskItem(task: Task, date: IsoDate, done = task.done): TaskItem {
  return {
    kind: 'task',
    key: taskKey(task.id, date),
    title: task.title,
    date,
    start: task.startTime === null ? null : toMinutes(task.startTime),
    end: task.endTime === null ? null : toMinutes(task.endTime),
    done,
    task,
  };
}

/** Общий корень серии и всех частей, на которые её разделили через «Этот и следующие». */
export const seriesRoot = ({ id, seriesId, recurrence }: Task): string => (recurrence === null ? id : (seriesId ?? id));

export type OccurrenceStatus = TaskOccurrence['status'];

/** Убранный повтор важнее отметки: его уже заменило отдельное дело. */
export const mergeStatus = (a: OccurrenceStatus | undefined, b: OccurrenceStatus): OccurrenceStatus => (a === 'skipped' ? a : b);

/**
 * Кому из частей серии принадлежит день. Обычно части не пересекаются: у прежней стоит `until`. Но два
 * устройства без сети могли разделить серию в разных местах, и тогда день берёт часть, начатая позже.
 */
export function isReplaced(part: Task, others: readonly Task[], day: IsoDate): boolean {
  const root = seriesRoot(part);
  return others.some((other) => {
    if (other.id === part.id || other.id === root || (other.date ?? '') > day) return false;
    if (part.id === root) return true;
    const order = (other.date ?? '').localeCompare(part.date ?? '') || other.updatedAt - part.updatedAt || other.id.localeCompare(part.id);
    return order > 0;
  });
}

/**
 * Дела на указанные дни: разовые и повторы, без убранных. Отметки общие для всех частей серии: другое
 * устройство могло отметить повтор раньше, чем узнало о разделении.
 */
export function taskItems(tasks: readonly Task[], marks: readonly TaskOccurrence[], days: readonly IsoDate[]): TaskItem[] {
  const parts = new Map<string, Task[]>();
  const roots = new Map<string, string>();
  for (const task of tasks) {
    if (task.recurrence === null || task.date === null) continue;
    const root = seriesRoot(task);
    roots.set(task.id, root);
    parts.set(root, [...(parts.get(root) ?? []), task]);
  }
  const statuses = new Map<string, OccurrenceStatus>();
  for (const { taskId, date, status } of marks) {
    const key = taskKey(roots.get(taskId) ?? taskId, date);
    statuses.set(key, mergeStatus(statuses.get(key), status));
  }
  return tasks.flatMap((task) => {
    const { date, recurrence } = task;
    if (date === null) return [];
    if (recurrence === null) return days.includes(date) ? [taskItem(task, date)] : [];
    const root = seriesRoot(task);
    return days
      .filter((day) => occursOn({ date, recurrence }, day) && statuses.get(taskKey(root, day)) !== 'skipped')
      .filter((day) => !isReplaced(task, parts.get(root) ?? [], day))
      .map((day) => taskItem(task, day, statuses.get(taskKey(root, day)) === 'done'));
  });
}

/**
 * Несделанное дело прошлого дня: его видно и сегодня. Повторы, даже вынесенные отдельно, не переходят: у них
 * есть свой следующий раз. Отмеченное сегодня остаётся до конца дня, чтобы отметку можно было снять.
 */
export function isCarried({ date, done, doneAt, recurrence, seriesId }: Task, today: IsoDate): boolean {
  if (date === null || date >= today || recurrence !== null || seriesId !== null) return false;
  return !done || (doneAt !== null && toIsoDate(new Date(doneAt)) === today);
}

/** Сначала несделанные, свежие выше. */
export const byRecent = (a: TaskItem, b: TaskItem) => Number(a.done) - Number(b.done) || b.date.localeCompare(a.date) || byStart(a, b);

interface StatusView {
  title: string;
  /** Делать больше нечего. */
  isDone: boolean;
  /** Неизвестно, касается ли это владельца: серым и мимо счёта оставшегося. */
  isUnclear?: boolean;
}

/** Слова кампуса (`deadlineStatus` в его движке) и отметок конкурсов. */
const statuses: Partial<Record<string, StatusView>> = {
  OPEN: { title: 'Не сдано', isDone: false },
  SUBMITTED: { title: 'Сдано', isDone: true },
  GRADED: { title: 'Оценено', isDone: true },
  RETURNED: { title: 'Вернули на доработку', isDone: false },
  CLOSED: { title: 'Приём закрыт', isDone: false },
  NO_SUBMISSION: { title: 'Сдавать не нужно', isDone: true },
  // Страница кампуса пришла неполной: неизвестно, назначено ли задание.
  UNCLEAR: { title: 'Уточняется', isDone: false, isUnclear: true },
  saved: { title: 'Сохранено', isDone: false },
  applied: { title: 'Заявка подана', isDone: true },
};

/** Незнакомый статус не показываем: это слово источника, а не текст для владельца. */
export const statusOf = ({ status }: Pick<ExternalEvent, 'status'>): StatusView | null =>
  status !== null && Object.hasOwn(statuses, status) ? (statuses[status] ?? null) : null;

export const isUnclear = (item: PlanItem): boolean => item.kind === 'event' && statusOf(item.event)?.isUnclear === true;

export const kindTitles: Record<ExternalEventKind, string> = {
  lecture: 'Лекция',
  practice: 'Практика',
  exam: 'Экзамен',
  deadline: 'Срок',
  other: 'Событие',
};

const kindColors: Record<ExternalEventKind, SwatchName> = {
  lecture: 'cyan',
  practice: 'blue',
  exam: 'red',
  deadline: 'orange',
  other: 'violet',
};

/** Занятие отмечает владелец. О сроках говорит сам источник: «Сдано», «Заявка подана». */
const isLesson = ({ source, kind }: ExternalEvent) => source === 'campus' && (kind === 'lecture' || kind === 'practice' || kind === 'exam');

export const canMark = (item: PlanItem): boolean => item.kind === 'task' || isLesson(item.event);

/** Чем занятие названо в отметках. Они уходят в синхронизацию, поэтому вместо названия и номера занятия только хеш. */
export const lessonMarkId = ({ id }: Pick<ExternalEvent, 'id'>): string => deriveId('lesson', id);

export function eventItems(events: readonly ExternalEvent[], marks: readonly TaskOccurrence[]): EventItem[] {
  const done = new Set(marks.filter(({ status }) => status === 'done').map(({ taskId }) => taskId));
  return events.map((event) => eventItem(event, isLesson(event) && done.has(lessonMarkId(event))));
}

export function eventItem(event: ExternalEvent, isMarked = false): EventItem {
  const start = event.startTime === null ? null : toMinutes(event.startTime);
  const finish = event.endTime === null ? null : toMinutes(event.endTime);
  // Занятие 23:00–01:00 занимает день до полуночи, а подпись говорит настоящий конец.
  const end = start === null || finish === null || finish === start ? null : finish > start ? finish : event.kind === 'deadline' ? null : minutesInDay;
  return {
    kind: 'event',
    key: event.id,
    title: event.title,
    date: event.date,
    start,
    end,
    done: isMarked || (statusOf(event)?.isDone ?? false),
    event,
  };
}

/** Срок это момент, а не занятое время. */
export const isDeadline = (item: PlanItem): item is EventItem => item.kind === 'event' && item.event.kind === 'deadline';

export const isTimed = (item: PlanItem): item is PlanItem & { start: number } => item.start !== null;

/** Имя цвета. `undefined`: у дела своего цвета нет. */
export const itemSwatch = (item: PlanItem): SwatchName | undefined => (isUnclear(item) ? 'gray' : item.kind === 'event' ? kindColors[item.event.kind] : (item.task.color ?? undefined));

/** `var(--swatch-…)` или цвет темы у дела без пометки. */
export function itemColor(item: PlanItem): string {
  const swatch = itemSwatch(item);
  return swatch ? `var(--swatch-${swatch})` : 'var(--accent)';
}

/** Место в сетке. Срок стоит перед своим временем: «до 23:59» это последние полчаса. */
export function span(item: PlanItem & { start: number }): { from: number; to: number } {
  if (isDeadline(item)) {
    const at = item.event.endTime === '24:00' ? minutesInDay : item.start;
    const from = Math.max(0, at - pointLength);
    return { from, to: from + pointLength };
  }
  const to = item.end ?? Math.min(minutesInDay, item.start + pointLength);
  return { from: Math.min(item.start, to - 5), to };
}

/** «до полуночи», «до 18:00», «16:00–17:00», «весь день». */
export function timeText(item: PlanItem): string {
  if (item.kind === 'event') {
    const { startTime, endTime, kind } = item.event;
    if (startTime === null) return kind === 'deadline' ? 'в течение дня' : 'время не указано';
    if (kind === 'deadline') return endTime === '24:00' ? 'до полуночи' : `до ${startTime}`;
    return item.end === null || endTime === null ? startTime : `${startTime}–${endTime}`;
  }
  const { startTime, endTime } = item.task;
  if (startTime === null) return 'без времени';
  return endTime === null ? startTime : `${startTime}–${endTime}`;
}

/** Подробности в одну строку: «Лекция, А-101», «Срок, вернули на доработку». */
export function detailText(item: PlanItem): string {
  if (item.kind === 'task') return item.task.note;
  const { kind, room, online } = item.event;
  return [kindTitles[kind], room ?? (online ? 'онлайн' : null), statusOf(item.event)?.title.toLowerCase()]
    .filter(Boolean)
    .join(', ');
}

/** Всё о деле одной фразой: имя кнопки для диктора. */
export const itemName = (item: PlanItem, clash?: readonly PlanItem[]): string =>
  [
    item.title,
    timeText(item),
    detailText(item),
    item.done && canMark(item) && 'сделано',
    clash && `пересекается: ${clash.map(({ title }) => title).join(', ')}`,
  ]
    .filter(Boolean)
    .join(', ');

/** Без времени первыми, потом по началу. */
export const byStart = (a: PlanItem, b: PlanItem) =>
  (a.start ?? -1) - (b.start ?? -1) || (a.end ?? 0) - (b.end ?? 0) || a.title.localeCompare(b.title, 'ru') || a.key.localeCompare(b.key);

/** С чем каждое дело или занятие идёт одновременно. Сделанное и сроки времени не занимают. */
export function findOverlaps(items: readonly PlanItem[]): Map<string, PlanItem[]> {
  const busy = items.filter(isTimed).filter((item) => !item.done && !isDeadline(item));
  const overlaps = new Map<string, PlanItem[]>();
  for (const item of busy) {
    const own = span(item);
    const others = busy.filter((other) => {
      const theirs = span(other);
      return other !== item && other.date === item.date && theirs.from < own.to && own.from < theirs.to;
    });
    if (others.length > 0) overlaps.set(item.key, others);
  }
  return overlaps;
}

export interface Block {
  item: PlanItem;
  from: number;
  to: number;
  lane: number;
  lanes: number;
}

/** Не поместилось рядом: одна кнопка «ещё N». */
export interface More {
  key: string;
  items: PlanItem[];
  from: number;
  to: number;
  lanes: number;
}

/**
 * Раскладывает день по дорожкам: пересекающиеся стоят рядом и не закрывают друг друга.
 * `minimum`: сколько минут занимает самая низкая карточка, чтобы короткие не налезали.
 */
export function layoutDay(items: readonly PlanItem[], maxLanes: number, minimum = pointLength): { blocks: Block[]; more: More[] } {
  const blocks: Block[] = [];
  const more: More[] = [];
  let group: Block[] = [];
  let ends: number[] = [];

  const close = () => {
    const lanes = ends.length;
    if (lanes <= maxLanes) blocks.push(...group.map((block) => ({ ...block, lanes })));
    else {
      const shown = group.filter(({ lane }) => lane < maxLanes - 1);
      const rest = group.filter(({ lane }) => lane >= maxLanes - 1);
      blocks.push(...shown.map((block) => ({ ...block, lanes: maxLanes })));
      more.push({
        key: rest.map(({ item }) => item.key).join(),
        items: rest.map(({ item }) => item),
        from: Math.min(...rest.map(({ from }) => from)),
        to: Math.max(...rest.map(({ to }) => to)),
        lanes: maxLanes,
      });
    }
    group = [];
    ends = [];
  };

  const placed = items
    .filter(isTimed)
    .map((item) => {
      const { from, to } = span(item);
      const visibleTo = Math.min(minutesInDay, Math.max(to, from + minimum));
      return { item, from: Math.min(from, visibleTo - minimum), to: visibleTo };
    })
    .sort((a, b) => a.from - b.from || b.to - a.to || a.item.key.localeCompare(b.item.key));

  for (const { item, from, to } of placed) {
    if (ends.length > 0 && ends.every((end) => end <= from)) close();
    let lane = ends.findIndex((end) => end <= from);
    if (lane === -1) lane = ends.length;
    ends[lane] = to;
    group.push({ item, from, to, lane, lanes: 1 });
  }
  if (group.length > 0) close();
  return { blocks, more };
}

/** С чем пересечётся дело, которого ещё нет в плане. */
export function overlapsAt(items: readonly PlanItem[], date: IsoDate, startTime: string, endTime: string | null): PlanItem[] {
  const from = toMinutes(startTime);
  const to = endTime === null ? from + pointLength : toMinutes(endTime);
  return items.filter(isTimed).filter((item) => {
    const theirs = span(item);
    return item.date === date && !item.done && !isDeadline(item) && theirs.from < to && from < theirs.to;
  });
}
