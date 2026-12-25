import {
  externalEvents,
  repos,
  type ExternalEvent,
  type ExternalEventKind,
  type ExternalSource,
  type SwatchName,
  type Task,
  type TaskOccurrence,
} from '@/data';
import { readCampusFreshness, type CampusFreshness } from '@/features/campus';
import { readNoteCards, type NoteCards } from '@/features/notes';
import { addDays, campusNow, toIsoDate, type IsoDate } from '@/lib/date';
import { top3Of, top3Slots } from '../../planner/actions';
import { byStart, eventItems, isCarried, isUnclear, taskItems, type EventItem, type TaskItem } from '../../planner/items';

/**
 * Снимок для виджетов iPhone. Читает его Swift: ios/App/Rules/Sources/Rules/Widgets/WidgetSnapshot.swift.
 * Меняешь смысл поля: увеличь версию и поправь общие примеры в widgets.json. Здесь только то, что виджет
 * показывает: описаний дел, оценок, ссылок и преподавателей нет, а заметки есть, только если стоит «Мой день».
 */
export const snapshotVersion = 1;

export interface SnapshotEvent {
  /** День и время на часах в Алматы, как в приложении. */
  day: IsoDate;
  start?: string;
  /** Бывает `24:00`: срок «до полуночи». */
  end?: string;
  kind: ExternalEventKind;
  source: ExternalSource;
  title: string;
  room?: string;
  online?: true;
  /** Сдано, сдавать не нужно, заявка подана или занятие отметил владелец: ждать нечего. */
  done?: true;
  /** Неизвестно, касается ли это владельца. */
  unclear?: true;
}

export interface SnapshotTask {
  /** По нему виджет ставит галочку. У повторов одного дела он общий, их различает день. */
  id: string;
  /** День по часам телефона. */
  day: IsoDate;
  start?: string;
  end?: string;
  title: string;
  done?: true;
  top?: 1 | 2 | 3;
  color?: SwatchName;
  /** Несделанным перейдёт на следующий день с пометкой «вчера». */
  carries?: true;
  /** День, когда отметили дело прошлого дня: до полуночи его ещё видно, и отметку можно снять. */
  doneOn?: IsoDate;
}

export interface SnapshotNote {
  /** По нему нажатие открывает заметку. */
  id: string;
  title: string;
  /** Начало текста. */
  text?: string;
  pinned?: true;
  color?: SwatchName;
}

export interface SnapshotContent {
  version: typeof snapshotVersion;
  /** Пояс событий. Дела живут по часам телефона, где бы он ни был. */
  timeZone: 'Asia/Almaty';
  /** Дни, за которые виджет может ручаться, обе границы включены. */
  from: IsoDate;
  to: IsoDate;
  /** Владелец входил в кампус на этом устройстве. */
  campus: boolean;
  /** Сессия кампуса кончилась: новых данных не будет, пока владелец не войдёт. */
  expired?: true;
  /** Когда пришли расписание и сроки кампуса, миллисекунды. Нет поля: ещё не приходили. */
  lessonsAt?: number;
  deadlinesAt?: number;
  events: SnapshotEvent[];
  tasks: SnapshotTask[];
  /** Закреплённые, потом последние. Нет поля: виджета с заметками нет, и текста в снимке тоже. */
  notes?: SnapshotNote[];
  /** Сколько заметок всего: виджет пишет «ещё N». */
  noteCount?: number;
}

export type Snapshot = SnapshotContent & { createdAt: number };

const daysAhead = 6;
/** Сроки и экзамены видны дальше недели: о них полезно знать заранее. */
const farDaysAhead = 30;
const maxTitle = 90;
const maxPerDay = 40;
const maxCarried = 20;
/** С запасом на всю страницу iPhone: заметка без текста занимает там всего 16 pt. */
const maxNotes = 30;
/** Три строки подписи в виджете. */
const maxNoteText = 140;
/** Предел JSON в байтах. Обычная неделя занимает 5–10 КБ. */
export const maxBytes = 32 * 1024;

function cut(text: string, limit = maxTitle): string {
  const letters = Array.from(text.trim());
  return letters.length > limit ? `${letters.slice(0, limit - 1).join('').trimEnd()}…` : letters.join('');
}

/** Убирает поля без значения: в JSON их нет совсем. */
const flag = (value: boolean) => (value ? true : undefined);

function snapshotEvent(item: EventItem): SnapshotEvent {
  const { event } = item;
  return {
    day: event.date,
    start: event.startTime ?? undefined,
    end: event.endTime ?? undefined,
    kind: event.kind,
    source: event.source,
    title: cut(event.title),
    room: event.room === null ? undefined : cut(event.room),
    online: flag(event.online),
    // Как в «Плане дня»: «Приём закрыт» не значит «сделано», такой срок ждёт, пока не пройдёт.
    done: flag(item.done),
    unclear: flag(isUnclear(item)),
  };
}

const canCarry = ({ recurrence, seriesId }: Task) => recurrence === null && seriesId === null;

function doneOn(task: Task): IsoDate | undefined {
  const day = canCarry(task) && task.done && task.doneAt !== null ? toIsoDate(new Date(task.doneAt)) : '';
  return day > (task.date ?? '') ? day : undefined;
}

const snapshotTask = ({ task, date, title, done }: TaskItem, top?: 1 | 2 | 3): SnapshotTask => ({
  id: task.id,
  day: date,
  start: task.startTime ?? undefined,
  end: task.endTime ?? undefined,
  title: cut(title),
  done: flag(done),
  top,
  color: task.color ?? undefined,
  carries: flag(canCarry(task)),
  doneOn: doneOn(task),
});

const snapshotNote = ({ id, title, text, pinned, color }: NoteCards['cards'][number]): SnapshotNote => ({
  id,
  title: cut(title),
  text: cut(text, maxNoteText) || undefined,
  pinned: flag(pinned),
  color: color ?? undefined,
});

interface Input {
  now: Date;
  tasks: readonly Task[];
  marks: readonly TaskOccurrence[];
  events: readonly ExternalEvent[];
  /** `null`: владелец не входил в кампус. */
  campus: CampusFreshness | null;
  /** `null`: показывать их негде. */
  notes?: NoteCards | null;
}

/** День телефона и день Алматы в поездке разные, поэтому снимок накрывает оба. */
export function snapshotDays(now: Date): { from: IsoDate; to: IsoDate } {
  const [from = '', last = from] = [toIsoDate(now), campusNow(now).date].sort();
  return { from, to: addDays(last, daysAhead) };
}

/** Занятие 23:00–01:00 стоит на вчерашней дате, но после полуночи ещё идёт. */
const isOvernight = ({ startTime, endTime }: ExternalEvent) => startTime !== null && endTime !== null && endTime < startTime;

export function buildContent({ now, tasks, marks, events, campus, notes = null }: Input): SnapshotContent {
  const { from, to } = snapshotDays(now);
  const days: IsoDate[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);

  const items = taskItems(tasks, marks, days);
  const planned = days.flatMap((day) => {
    const own = items.filter(({ date }) => date === day).sort(byStart);
    const slots = top3Of(own);
    const topOf = (item: TaskItem) => top3Slots.find((slot) => slots[slot] === item);
    const chosen = own.filter((item) => topOf(item) !== undefined);
    const rest = own.filter((item) => topOf(item) === undefined);
    return [...chosen, ...rest].slice(0, maxPerDay).map((item) => snapshotTask(item, topOf(item)));
  });
  const carried = tasks
    .filter((task) => (task.date ?? '') < from && isCarried(task, toIsoDate(now)))
    .sort((a, b) => Number(a.done) - Number(b.done) || (b.date ?? '').localeCompare(a.date ?? '') || a.title.localeCompare(b.title, 'ru'))
    .slice(0, maxCarried)
    .map((task): SnapshotTask => ({
      id: task.id,
      day: task.date ?? '',
      title: cut(task.title),
      done: flag(task.done),
      color: task.color ?? undefined,
      carries: true,
      doneOn: doneOn(task),
    }));

  const perDay = new Map<IsoDate, number>();
  const visible = events.filter((event) => {
    if (event.status === 'hidden') return false;
    if (event.date < from) return event.date === addDays(from, -1) && isOvernight(event);
    if (event.date > to && event.kind !== 'deadline' && event.kind !== 'exam') return false;
    const count = (perDay.get(event.date) ?? 0) + 1;
    perDay.set(event.date, count);
    return count <= maxPerDay;
  });

  return {
    version: snapshotVersion,
    timeZone: 'Asia/Almaty',
    from,
    to,
    campus: campus !== null,
    expired: flag(campus?.isExpired === true),
    lessonsAt: campus?.lessonsAt ?? undefined,
    deadlinesAt: campus?.deadlinesAt ?? undefined,
    events: eventItems(visible, marks).map(snapshotEvent),
    tasks: [...carried, ...planned],
    notes: notes?.cards.map(snapshotNote),
    noteCount: notes?.total,
  };
}

const sizeOf = (content: SnapshotContent) => new TextEncoder().encode(JSON.stringify(content)).length;

/**
 * Не влезает: сначала уходят заметки с конца, потом сроки за пределами недели, потом дальние дни. `to` честно
 * сдвигается вместе с ними, `noteCount` остаётся прежним.
 */
export function fitContent(content: SnapshotContent, limit = maxBytes): SnapshotContent {
  let next = content;
  while (next.notes?.length && sizeOf(next) > limit) next = { ...next, notes: next.notes.slice(0, -1) };
  while (sizeOf(next) > limit) {
    const { from, to, events, tasks } = next;
    const isWeekOnly = events.every(({ day }) => day <= to);
    if (isWeekOnly && to <= from) break;
    const last = isWeekOnly ? addDays(to, -1) : to;
    next = {
      ...next,
      to: last,
      events: events.filter(({ day }) => day <= last),
      tasks: tasks.filter(({ day }) => day <= last),
    };
  }
  return next;
}

/**
 * Читает всё одним запросом: внутри `watch` он повторится, когда изменится любая из прочитанных записей.
 * `withNotes`: стоит виджет, который показывает заметки. Без него они не читаются.
 */
export async function readContent(now = new Date(), withNotes = false): Promise<SnapshotContent> {
  const { from, to } = snapshotDays(now);
  const [tasks, marks, events, campus, notes] = await Promise.all([
    repos.tasks.list({
      range: { field: 'date', from: '', to },
      filter: (task) => task.recurrence !== null || (task.date ?? '') >= from || isCarried(task, toIsoDate(now)),
    }),
    // Отметки занятий нужны на все дни событий: экзамен виден за месяц, ночная пара после полуночи.
    repos.taskOccurrences.list({ range: { field: 'date', from: addDays(from, -1), to: addDays(from, farDaysAhead) } }),
    externalEvents.list({ from: addDays(from, -1), to: addDays(from, farDaysAhead) }),
    readCampusFreshness(),
    withNotes ? readNoteCards(maxNotes) : null,
  ]);
  return fitContent(buildContent({ now, tasks, marks, events, campus, notes }));
}
