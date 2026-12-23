import { addDays, toMinutes, weekdayOf, type IsoDate } from '@/lib/date';
import type { AttendedLesson } from './sources/attendance';
import type { LessonType, Meeting, ScheduleData, Section } from './sources/schedule';
import { almatyClock, almatyTime } from './time';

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

/** Разворачивает расписание в занятия по датам. Праздники убираются всегда. */
export function buildLessons({ sections, events, term }: ScheduleData, today: IsoDate): LessonPlan {
  const holidays = events.filter(({ kind }) => kind === 'holiday');
  const isHoliday = (date: IsoDate) => holidays.some(({ from, to }) => date >= from && date <= to);
  // Пустые списки у всех занятий сразу значат, что дат ещё нет, а не что занятий не будет.
  const hasDates = sections.some(({ meetings }) => meetings.some(({ dates }) => dates?.length));
  const lessons = new Map<string, Lesson>();
  let exact = true;
  let unplaced = 0;

  const add = (section: Section, meeting: Meeting, date: IsoDate) => {
    if (isHoliday(date)) return;
    const base = `lesson:${meeting.key}:${date}`;
    let id = base;
    for (let copy = 2; lessons.has(id); copy += 1) {
      const same = lessons.get(id);
      if (same?.startTime === meeting.startTime && same.room === meeting.room) return;
      id = `${base}:${copy}`;
    }
    const { startTime, endTime, room, teachers, online, url, type, typeName } = meeting;
    const { courseId, title } = section;
    lessons.set(id, { id, courseId, title, type, typeName, date, startTime, endTime, room, teachers, online, url });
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
      weeklyDates(meeting.day, from, to).forEach((date) => add(section, meeting, date));
    }
  }

  const sorted = [...lessons.values()].sort(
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
  const records = groupBySlot(attended.filter(({ startTime }) => startTime !== null));
  const slots = groupBySlot(lessons);
  return lessons.map((lesson) => {
    const candidates = records.get(slotOf(lesson)) ?? [];
    const alone = candidates.length === 1 && slots.get(slotOf(lesson))?.length === 1;
    const record = candidates.find(({ courseId, title }) => {
      // Номер курса на двух страницах может быть разного рода, поэтому хватает и названия.
      if (title === lesson.title || (courseId !== null && courseId === lesson.courseId)) return true;
      return title === null && courseId === null && alone;
    });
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
const endOf = ({ date, startTime, endTime }: Timed): number =>
  endTime === null ? almatyTime(date, startTime ?? '00:00') + 3_600_000 : almatyTime(date, endTime);

/**
 * Идущее или ближайшее занятие. Подходит и для `Lesson`, и для строк `externalEvents`.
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
  endTime === null ? null : toMinutes(endTime) - toMinutes(startTime);
