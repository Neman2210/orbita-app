import { addDays, toMinutes, weekdayOf, type IsoDate } from '@/lib/date';
import type { LessonType, Meeting, ScheduleData, Section } from './sources/schedule';
import { almatyClock, almatyTime } from './time';

/** Занятие в конкретный день. */
export type Lesson = {
  /** Одинаков при каждом обновлении. */
  id: string;
  courseId: string | null;
  title: string;
  type: LessonType;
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
  /** Даты сайта, к которым не подошло ни одно занятие группы. */
  unplaced: number;
}

export interface LessonOptions {
  today: IsoDate;
  /** Границы текущего периода для занятий без дат. Неизвестны: четыре недели от сегодня. */
  term?: { from: IsoDate | null; to: IsoDate | null } | null;
}

/** Дольше учебного года повтор не разворачивается, даже если сайт дал странные границы. */
const maxDays = 370;

function weeklyDates(day: number, from: IsoDate, to: IsoDate): IsoDate[] {
  const dates: IsoDate[] = [];
  const last = to < addDays(from, maxDays) ? to : addDays(from, maxDays);
  for (let date = addDays(from, (day - weekdayOf(from) + 7) % 7); date <= last; date = addDays(date, 7)) dates.push(date);
  return dates;
}

const later = (...dates: (IsoDate | null | undefined)[]) => dates.filter((date) => date != null).sort().at(-1);
const earlier = (...dates: (IsoDate | null | undefined)[]) => dates.filter((date) => date != null).sort()[0];

/** Разворачивает расписание в занятия по датам. Праздники убираются всегда. */
export function buildLessons(schedule: ScheduleData, { today, term }: LessonOptions): LessonPlan {
  const holidays = schedule.events.filter(({ kind }) => kind === 'holiday');
  const isHoliday = (date: IsoDate) => holidays.some(({ from, to }) => date >= from && date <= to);
  // Пустые списки у всех групп сразу значат, что дат ещё нет, а не что занятий не будет.
  const hasDates =
    schedule.dates !== null ||
    schedule.sections.some(({ dates, meetings }) => dates?.length || meetings.some((meeting) => meeting.dates?.length));
  const lessons = new Map<string, Lesson>();
  let exact = true;
  let unplaced = 0;

  const add = (section: Section, meeting: Meeting, date: IsoDate) => {
    if (isHoliday(date)) return;
    const base = `lesson:${section.key}:${meeting.key}:${date}`;
    let id = base;
    for (let copy = 2; lessons.has(id); copy += 1) {
      const same = lessons.get(id);
      if (same?.startTime === meeting.startTime && same.room === meeting.room) return;
      id = `${base}:${copy}`;
    }
    const { startTime, endTime, room, teachers, online, url, type } = meeting;
    lessons.set(id, { id, courseId: section.courseId, title: section.title, type, date, startTime, endTime, room, teachers, online, url });
  };

  for (const section of schedule.sections) {
    const { meetings } = section;
    const within = (date: IsoDate) => (section.from === null || date >= section.from) && (section.to === null || date <= section.to);
    // Дни из дат группы, которые достались занятиям по дню недели.
    const taken = new Set<IsoDate>();
    for (const meeting of meetings) {
      if (hasDates && meeting.dates !== null) {
        meeting.dates.forEach((date) => add(section, meeting, date));
        meeting.dates.forEach((date) => taken.add(date));
        continue;
      }
      const listed = hasDates ? (section.dates ?? schedule.dates?.filter(within) ?? null) : null;
      if (listed !== null) {
        const mine = listed.filter((date) => meeting.day === null ? meetings.length === 1 : weekdayOf(date) === meeting.day);
        mine.forEach((date) => {
          add(section, meeting, date);
          taken.add(date);
        });
        continue;
      }
      exact = false;
      if (meeting.day === null) continue;
      const from = later(section.from, term?.from) ?? today;
      const to = earlier(section.to, term?.to) ?? addDays(from > today ? from : today, 27);
      weeklyDates(meeting.day, from, to).forEach((date) => add(section, meeting, date));
    }

    // Перенос на другой день недели: место ему известно, только если занятие в группе одно.
    const moved = hasDates ? (section.dates ?? []).filter((date) => !taken.has(date) && !isHoliday(date)) : [];
    const only = meetings.length === 1 && meetings[0]?.dates === null ? meetings[0] : null;
    if (only) moved.forEach((date) => add(section, only, date));
    else unplaced += moved.length;
  }

  const sorted = [...lessons.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.title.localeCompare(b.title, 'ru'),
  );
  return { lessons: sorted, exact, unplaced };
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
