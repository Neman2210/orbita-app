import { z } from '@/data';
import type { IsoDate } from '@/lib/date';
import { firstOf, labelOf, momentField, numberField, optionalId, softNumber, softText } from '../fields';
import { findList, Report, type Parsed } from '../find';
import type { FlightPage } from '../flight';
import { parseTimeOfDay } from '../time';

export type CourseAttendance = {
  courseId: string | null;
  title: string;
  /** `null`: занятий ещё не отмечали. */
  rate: number | null;
  present: number;
  absent: number;
  late: number;
  threshold: number | null;
  missesLeft: number | null;
};

export type AttendedLesson = {
  id: string | null;
  courseId: string | null;
  title: string | null;
  date: IsoDate;
  startTime: string | null;
  endTime: string | null;
  room: string | null;
  /** `null`: сайт не сказал. */
  online: boolean | null;
  /** Отметка словами сайта: `PRESENT`, `ABSENT`, `LATE`. `null`: ещё не отмечено. */
  status: string | null;
};

const attendanceSchema = z
  .looseObject({
    id: optionalId,
    courseId: optionalId,
    ratePct: numberField,
    present: softNumber,
    absent: softNumber,
    late: softNumber,
    attendanceThresholdPct: softNumber,
    missesLeft: softNumber,
  })
  .transform((raw, context): CourseAttendance => {
    const title = labelOf(raw);
    if (title === null) {
      context.addIssue({ code: 'custom', path: ['title'], message: 'Нет названия' });
      return z.NEVER;
    }
    const marks = [raw.present, raw.absent, raw.late];
    return {
      courseId: firstOf(raw.courseId, raw.id),
      title,
      // Без единой отметки 0% или 100% ничего не значат.
      rate: marks.every((count) => count === 0) ? null : raw.ratePct,
      present: raw.present ?? 0,
      absent: raw.absent ?? 0,
      late: raw.late ?? 0,
      threshold: raw.attendanceThresholdPct,
      missesLeft: raw.missesLeft,
    };
  });

const lessonSchema = z
  .looseObject({
    id: optionalId,
    courseId: optionalId,
    date: momentField,
    startTime: softText,
    endTime: softText,
    roomNumber: softText,
    room: z.unknown().optional(),
    online: z.boolean().nullable().catch(null),
    status: softText,
  })
  .transform((raw): AttendedLesson => ({
    id: raw.id,
    courseId: raw.courseId,
    title: labelOf(raw),
    date: raw.date.date,
    startTime: raw.startTime === null ? null : parseTimeOfDay(raw.startTime),
    endTime: raw.endTime === null ? null : parseTimeOfDay(raw.endTime),
    room: raw.roomNumber ?? labelOf(raw.room),
    online: raw.online,
    status: raw.status,
  }));

export const attendanceKeys = ['courses', 'lessons'] as const;

export function parseAttendance(page: FlightPage): Parsed<CourseAttendance[]> {
  const report = new Report();
  const shape = {
    name: 'courses',
    schema: attendanceSchema,
    fields: ['ratePct', 'present', 'absent', 'late', 'attendanceThresholdPct', 'missesLeft'],
    critical: ['ratePct'],
  };
  const found = findList(page, shape, report);
  return found ? report.done(found.items, found.items.length) : report.changed('courses');
}

export function parseAttendedLessons(page: FlightPage): Parsed<AttendedLesson[]> {
  const report = new Report();
  const shape = { name: 'lessons', schema: lessonSchema, fields: ['date', 'startTime', 'endTime', 'roomNumber', 'status'] };
  const found = findList(page, shape, report);
  return found ? report.done(found.items, found.items.length) : report.changed('lessons');
}
