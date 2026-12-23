import type { ExternalEventKind } from '@/data';
import type { IsoDate } from '@/lib/date';
import { applyAttendance, buildLessons, scheduleEvents, type AttendedLesson, type EventBatch, type LessonPlan, type ScheduleData } from './engine';

/** Занятие или экзамен в конкретный день: одинаково для экрана и виджета. */
export interface Slot {
  id: string;
  kind: ExternalEventKind;
  /** Незнакомый приложению тип занятия словами сайта. */
  typeName: string | null;
  title: string;
  date: IsoDate;
  startTime: string | null;
  endTime: string | null;
  room: string | null;
  teachers: readonly string[];
  online: boolean;
  url: string | null;
}

export function lessonPlan(schedule: ScheduleData, attended: readonly AttendedLesson[], today: IsoDate): LessonPlan {
  const plan = buildLessons(schedule, today);
  return { ...plan, lessons: applyAttendance(plan.lessons, attended) };
}

export const lessonEvents = ({ lessons }: LessonPlan, schedule: ScheduleData, today: IsoDate): EventBatch =>
  scheduleEvents(lessons, schedule, { today });

/** Занятия и экзамены вместе, по времени. Те же строки, что уходят в «Сегодня» и «Неделю». */
export function slotsOf(plan: LessonPlan, schedule: ScheduleData, today: IsoDate): Slot[] {
  const unknown = new Map(plan.lessons.flatMap(({ id, type, typeName }) => (type === 'other' ? [[id, typeName] as const] : [])));
  return lessonEvents(plan, schedule, today)
    .events.map(({ externalId, kind, title, date, startTime = null, endTime = null, room = null, teachers = [], online = false, url = null }) => ({
      id: externalId,
      kind,
      typeName: unknown.get(externalId) ?? null,
      title,
      date,
      startTime,
      endTime,
      room,
      teachers,
      online,
      url,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));
}
