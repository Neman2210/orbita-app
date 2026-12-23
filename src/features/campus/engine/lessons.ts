import { addDays, weekdayOf, type IsoDate } from '@/lib/date';
import type { AttendedLesson } from './sources/attendance';
import type { LessonType, Meeting, ScheduleData, Section } from './sources/schedule';
import { almatyClock, almatyTime, spanOf } from './time';

/** Занятие в конкретный день. */
export type Lesson = {
  /** Одинаков при каждом обновлении. */
  id: string;
  courseId: string | null;
  title: string;
  type: LessonType;
  /** Тип словами сайта, для подписи незнакомого типа. */
  typeName: string | null;
  date: IsoDate;
  startTime: string;
  /** Бывает `24:00`. Раньше начала: занятие кончается на следующий день. */
  endTime: string | null;
  room: string | null;
  teachers: string[];
  online: boolean;
  url: string | null;
};

export interface LessonPlan {
  lessons: Lesson[];
  /** `false`: часть занятий поставлена по дням недели, без дат сайта. Чётность и переносы могут не совпасть. */
  exact: boolean;
  /** Занятия без дат и без дня недели: поставить их некуда. */
  unplaced: number;
}

/** Дольше учебного года повтор не разворачивается, даже если сайт дал странные границы. */
const maxDays = 370;

function weeklyDates(day: number, from: IsoDate, to: IsoDate): IsoDate[] {
  const dates: IsoDate[] = [];
  const last = to < addDays(from, maxDays) ? to : addDays(from, maxDays);
  for (let date = addDays(from, (day - weekdayOf(from) + 7) % 7); date <= last; date = addDays(date, 7)) dates.push(date);
  return dates;
}

/** Быстрая проверка даты по праздникам: пересекающиеся сливаются, остальные ищутся делением пополам. */
function holidayCheck(events: ScheduleData['events']): (date: IsoDate) => boolean {
  const ranges: { from: IsoDate; to: IsoDate }[] = [];
  for (const { from, to } of events.filter(({ kind }) => kind === 'holiday').sort((a, b) => a.from.localeCompare(b.from))) {
    const last = ranges.at(-1);
    if (!last || from > last.to) ranges.push({ from, to });
    else if (to > last.to) last.to = to;
  }
  return (date) => {
    let low = 0;
    let high = ranges.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((ranges[middle]?.to ?? '') < date) low = middle + 1;
      else high = middle;
    }
    const range = ranges[low];
    return range !== undefined && range.from <= date;
  };
}

/** Чем различаются занятия с одним номером в один день. Полное совпадение это повтор. */
const traitsOf = ({ startTime, room, title, courseId, typeName, endTime }: Lesson) =>
  JSON.stringify([startTime, room ?? '', title, courseId, typeName, endTime]);

/**
 * Разворачивает расписание в занятия по датам. Праздники убирают только занятия, поставленные по дню
 * недели: точная дата сайта важнее нашего толкования его событий.
 */
export function buildLessons({ sections, events, term }: ScheduleData, today: IsoDate): LessonPlan {
  const isHoliday = holidayCheck(events);
  // Пустые списки у всех занятий сразу значат, что дат ещё нет, а не что занятий не будет.
  const hasDates = sections.some(({ meetings }) => meetings.some(({ dates }) => dates?.length));
  const byId = new Map<string, Map<string, Lesson>>();
  let exact = true;
  let unplaced = 0;

  const add = (section: Section, meeting: Meeting, date: IsoDate) => {
    const id = `lesson:${meeting.key}:${date}`;
    const { startTime, endTime, room, teachers, online, url, type, typeName } = meeting;
    const { courseId, title } = section;
    const lesson = { id, courseId, title, type, typeName, date, startTime, endTime, room, teachers, online, url };
    const same = byId.get(id) ?? new Map<string, Lesson>();
    byId.set(id, same);
    const traits = traitsOf(lesson);
    if (!same.has(traits)) same.set(traits, lesson);
  };

  for (const section of sections) {
    for (const meeting of section.meetings) {
      if (hasDates && meeting.dates !== null) {
        meeting.dates.forEach((date) => add(section, meeting, date));
        continue;
      }
      exact = false;
      if (meeting.day === null) {
        unplaced += 1;
        continue;
      }
      // Границ нет: четыре недели от сегодня.
      const from = term.from ?? today;
      const to = term.to ?? addDays(from > today ? from : today, 27);
      weeklyDates(meeting.day, from, to)
        .filter((date) => !isHoliday(date))
        .forEach((date) => add(section, meeting, date));
    }
  }

  // Порядок записей в ответе может меняться, поэтому номера повторам раздаются по содержанию.
  const lessons = [...byId.values()].flatMap((same) =>
    [...same]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, lesson], index) => (index === 0 ? lesson : { ...lesson, id: `${lesson.id}:${index + 1}` })),
  );
  const sorted = lessons.sort(
    (a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.title.localeCompare(b.title, 'ru'),
  );
  return { lessons: sorted, exact, unplaced };
}

type Slot = { date: IsoDate; startTime: string | null };
const slotOf = ({ date, startTime }: Slot) => `${date} ${startTime ?? ''}`;

function groupBySlot<T extends Slot>(items: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(slotOf(item));
    if (group) group.push(item);
    else groups.set(slotOf(item), [item]);
  }
  return groups;
}

/**
 * Уточняет аудиторию и «онлайн» по страницам посещаемости: там запись о конкретном дне, а в расписании
 * одна на весь период. Занятие узнаётся по дню, началу и предмету. Без предмета в записи совпадение
 * принимается, только если в это время занятие одно.
 */
export function applyAttendance(lessons: readonly Lesson[], attended: readonly AttendedLesson[]): Lesson[] {
  const timed = attended.filter(({ startTime }) => startTime !== null);
  const records = groupBySlot(timed);
  // По названию и по номеру курса отдельно: номер на двух страницах может быть разного рода.
  const bySubject = new Map<string, { record: AttendedLesson; order: number }>();
  const subject = (slot: Slot, kind: 'title' | 'course', value: string) => JSON.stringify([slotOf(slot), kind, value]);
  timed.forEach((record, order) => {
    for (const [kind, value] of [['title', record.title], ['course', record.courseId]] as const) {
      if (value === null) continue;
      const key = subject(record, kind, value);
      if (!bySubject.has(key)) bySubject.set(key, { record, order });
    }
  });
  const slots = groupBySlot(lessons);
  return lessons.map((lesson) => {
    const candidates = records.get(slotOf(lesson)) ?? [];
    const alone = candidates.length === 1 && slots.get(slotOf(lesson))?.length === 1;
    const byTitle = bySubject.get(subject(lesson, 'title', lesson.title));
    const byCourse = lesson.courseId === null ? undefined : bySubject.get(subject(lesson, 'course', lesson.courseId));
    const named = byTitle && byCourse ? (byTitle.order <= byCourse.order ? byTitle : byCourse) : (byTitle ?? byCourse);
    const only = alone ? candidates[0] : undefined;
    const record = named?.record ?? (only?.title === null && only.courseId === null ? only : undefined);
    if (!record) return lesson;
    const online = record.online ?? lesson.online;
    // Аудитория из расписания у онлайн-занятия отправила бы владельца в пустой кабинет.
    return { ...lesson, online, room: record.room ?? (online ? null : lesson.room) };
  });
}

type Timed = { date: IsoDate; startTime: string | null; endTime: string | null };

export interface NextLesson<T> {
  lesson: T;
  /** `now`: уже идёт. */
  state: 'now' | 'next';
  /** Минут до начала, а у идущего до конца. */
  minutes: number;
}

/** Без времени окончания занятие считается часовым. */
const endOf = ({ date, startTime, endTime }: Timed): number => {
  const start = startTime ?? '00:00';
  return almatyTime(date, start) + (endTime === null ? 60 : spanOf(start, endTime)) * 60_000;
};

/**
 * Идущее или ближайшее занятие. Подходит и для `Lesson`, и для строк `externalEvents`.
 * Занятие через полночь стоит на вчерашней дате, поэтому передавай и вчерашний день.
 * Начавшееся позже важнее: при наложении важно то, что началось последним.
 */
export function nextLesson<T extends Timed>(lessons: readonly T[], now: Date | number): NextLesson<T> | null {
  const { at } = almatyClock(now);
  const timed = lessons
    .filter(({ startTime }) => startTime !== null)
    .map((lesson) => ({ lesson, start: almatyTime(lesson.date, lesson.startTime ?? ''), end: endOf(lesson) }))
    .filter(({ end }) => end > at)
    .sort((a, b) => a.start - b.start);
  const current = timed.filter(({ start }) => start <= at).at(-1);
  if (current) return { lesson: current.lesson, state: 'now', minutes: Math.ceil((current.end - at) / 60_000) };
  const next = timed[0];
  return next ? { lesson: next.lesson, state: 'next', minutes: Math.ceil((next.start - at) / 60_000) } : null;
}

/** Длительность в минутах для подписи. `null`: конец неизвестен. */
export const lessonLength = ({ startTime, endTime }: Pick<Lesson, 'startTime' | 'endTime'>): number | null =>
  endTime === null ? null : spanOf(startTime, endTime);
