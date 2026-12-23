import type { ExternalEvent, ExternalEventKind, SwatchName, Task, TaskOccurrence } from '@/data';
import { toMinutes, type IsoDate } from '@/lib/date';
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

/** Пара, экзамен или срок из кампуса и конкурсов. Менять нельзя. */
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

/** Дела на указанные дни: разовые и повторы, без убранных. */
export function taskItems(tasks: readonly Task[], marks: readonly TaskOccurrence[], days: readonly IsoDate[]): TaskItem[] {
  const statuses = new Map(marks.map(({ taskId, date, status }) => [taskKey(taskId, date), status]));
  return tasks.flatMap((task) => {
    const { date, recurrence } = task;
    if (date === null) return [];
    if (recurrence === null) return days.includes(date) ? [taskItem(task, date)] : [];
    return days
      .filter((day) => occursOn({ date, recurrence }, day) && statuses.get(taskKey(task.id, day)) !== 'skipped')
      .map((day) => taskItem(task, day, statuses.get(taskKey(task.id, day)) === 'done'));
  });
}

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

export function eventItem(event: ExternalEvent): EventItem {
  const start = event.startTime === null ? null : toMinutes(event.startTime);
  const end = event.endTime === null ? null : toMinutes(event.endTime);
  return {
    kind: 'event',
    key: event.id,
    title: event.title,
    date: event.date,
    start,
    end: start !== null && end !== null && end > start ? end : null,
    done: statusOf(event)?.isDone ?? false,
    event,
  };
}

/** Срок это момент, а не занятое время. */
export const isDeadline = (item: PlanItem): item is EventItem => item.kind === 'event' && item.event.kind === 'deadline';

export const isTimed = (item: PlanItem): item is PlanItem & { start: number } => item.start !== null;

/** `var(--swatch-…)` или цвет темы у дела без пометки. */
export function itemColor(item: PlanItem): string {
  const swatch = isUnclear(item) ? 'gray' : item.kind === 'event' ? kindColors[item.event.kind] : item.task.color;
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
    item.done && item.kind === 'task' && 'сделано',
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
