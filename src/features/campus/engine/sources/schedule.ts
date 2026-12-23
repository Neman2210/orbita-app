import { z } from '@/data';
import type { IsoDate } from '@/lib/date';
import { firstOf, labelOf, labelsField, linkField, momentField, optionalId, softFlag, softMoment, softText } from '../fields';
import { findList, findNear, isRecord, readList, Report, type Parsed } from '../find';
import type { FlightPage } from '../flight';
import { parseTimeOfDay, parseWeekday } from '../time';

export type LessonType = 'lecture' | 'practice' | 'exam' | 'other';

export type Meeting = {
  /** Номер занятия в расписании. Стабилен между обновлениями: на нём держится id. */
  key: string;
  /** 1 = понедельник. `null`: день известен только из дат. */
  day: number | null;
  startTime: string;
  /** Может быть `24:00`. */
  endTime: string | null;
  room: string | null;
  online: boolean;
  url: string | null;
  type: LessonType;
  /** Тип словами сайта: `LECTURE`. Нужен для подписи, когда `type` это `other`. */
  typeName: string | null;
  teachers: string[];
  /** Все даты этого занятия. `null`: сайт их не дал. */
  dates: IsoDate[] | null;
};

export type Section = {
  courseId: string | null;
  title: string;
  meetings: Meeting[];
};

export type ScheduleEvent = {
  id: string;
  kind: 'holiday' | 'exam' | 'other';
  title: string;
  from: IsoDate;
  /** Включительно. */
  to: IsoDate;
  startTime: string | null;
  endTime: string | null;
  room: string | null;
};

export type ScheduleData = {
  sections: Section[];
  term: { from: IsoDate | null; to: IsoDate | null };
  events: ScheduleEvent[];
  timeslots: { startTime: string; endTime: string }[];
  /** Следующее занятие по мнению сайта. Своё считает `nextLesson`, это только для сверки. */
  next: { title: string | null; date: IsoDate; startTime: string | null } | null;
};

function lessonType(raw: string | null): LessonType {
  const type = raw?.toUpperCase() ?? '';
  if (type.includes('LECTURE')) return 'lecture';
  if (/PRACTI|SEMINAR|LAB|TUTORIAL/.test(type)) return 'practice';
  if (type.includes('EXAM')) return 'exam';
  return 'other';
}

const timeField = z.string().transform((value, context): string => {
  const time = parseTimeOfDay(value);
  if (time !== null) return time;
  context.addIssue({ code: 'custom', message: 'Не время' });
  return z.NEVER;
});

const roomField = z.unknown().optional().transform((value) => (typeof value === 'number' ? String(value) : labelOf(value)));
const teachersField = labelsField;

const placeFields = {
  activityType: softText,
  instructorNames: teachersField,
  roomNumber: roomField,
  room: roomField,
};

const meetingSchema = z.looseObject({
  ...placeFields,
  id: optionalId,
  day: z.unknown().optional().transform(parseWeekday),
  startTime: timeField,
  endTime: timeField.nullable().catch(null),
  online: softFlag,
  onlineUrl: linkField,
  meetingUrl: linkField,
  link: linkField,
  url: linkField,
});

const sectionSchema = z
  .looseObject({
    ...placeFields,
    id: optionalId,
    sectionId: optionalId,
    courseId: optionalId,
    courseTitle: softText,
    course: z.unknown().optional(),
    meetings: z.array(z.unknown()),
  })
  .transform((raw, context) => {
    const title = firstOf(raw.courseTitle, labelOf(raw.course), labelOf(raw), labelOf(raw.meetings[0]));
    if (title !== null) return { ...raw, title };
    context.addIssue({ code: 'custom', path: ['courseTitle'], message: 'Нет названия' });
    return z.NEVER;
  });

/**
 * Таблица `{ номер занятия: ["ГГГГ-ММ-ДД", …] }`. Пустой список значит, что занятий нет. Другая форма даёт
 * `null`: лучше честно вернуться к дням недели, чем угадывать.
 */
function readDates(raw: unknown, report: Report): Map<string, IsoDate[]> | null {
  if (!isRecord(raw)) {
    if (raw === undefined) report.missingField('meetingDates');
    else report.note('meetingDates');
    return null;
  }
  const table = new Map<string, IsoDate[]>();
  for (const [key, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) {
      report.note('meetingDates');
      continue;
    }
    const dates = readList(value as unknown[], momentField, 'meetingDates', report).map(({ date }) => date);
    // Все даты испорчены: это не «занятий нет».
    if (dates.length > 0 || value.length === 0) table.set(key, [...new Set(dates)].sort());
  }
  return table;
}

const eventSchema = z
  .looseObject({
    id: optionalId,
    type: softText,
    kind: softText,
    category: softText,
    isHoliday: softFlag,
    date: softMoment,
    startDate: softMoment,
    startsAt: softMoment,
    endDate: softMoment,
    endsAt: softMoment,
    startTime: timeField.nullable().catch(null),
    endTime: timeField.nullable().catch(null),
    roomNumber: roomField,
    room: roomField,
  })
  .transform((raw, context): ScheduleEvent => {
    const title = labelOf(raw);
    const start = firstOf(raw.startsAt, raw.startDate, raw.date);
    if (title === null || start === null) {
      context.addIssue({ code: 'custom', path: [title === null ? 'title' : 'date'], message: 'Нет названия или даты' });
      return z.NEVER;
    }
    const end = firstOf(raw.endsAt, raw.endDate) ?? start;
    const type = [raw.type, raw.kind, raw.category].join(' ').toUpperCase();
    const kind = raw.isHoliday || /HOLIDAY|DAY_OFF|VACATION|BREAK/.test(type) ? 'holiday' : /EXAM/.test(type) ? 'exam' : 'other';
    // Время из даты годится, только если сайт назвал поле моментом: у `date` полночь по UTC это 05:00.
    const timed = raw.startsAt !== null;
    return {
      id: raw.id ?? `${start.date}:${title}`,
      kind,
      title,
      from: start.date,
      to: end.date < start.date ? start.date : end.date,
      startTime: raw.startTime ?? (timed ? start.time : null),
      endTime: raw.endTime ?? (raw.endsAt !== null ? end.time : null),
      room: raw.roomNumber ?? raw.room,
    };
  });

const timeslotSchema = z.looseObject({ startTime: timeField, endTime: timeField }).transform(({ startTime, endTime }) => ({ startTime, endTime }));

const nextSchema = z
  .looseObject({ startsAt: momentField })
  .transform((raw) => ({ title: labelOf(raw), date: raw.startsAt.date, startTime: raw.startsAt.time }));

export const scheduleKeys = ['sections', 'meetingDates', 'next', 'timeslots', 'events', 'termStart', 'termEnd'] as const;

export function parseSchedule(page: FlightPage): Parsed<ScheduleData> {
  const report = new Report();
  const found = findList(
    page,
    { name: 'sections', schema: sectionSchema, fields: ['courseTitle', 'activityType', 'meetings'], critical: ['meetings'] },
    report,
  );
  if (!found) return report.changed('sections');

  const rawMeetings = found.items.map((section) => readList(section.meetings, meetingSchema, 'meetings', report));
  const expected = found.items.reduce((total, { meetings }) => total + meetings.length, 0);
  // Занятия есть, но ни одно не прочиталось: показывать пустую неделю нельзя.
  if (expected > 0 && rawMeetings.every((list) => list.length === 0)) return report.changed('meetings');

  const dates = readDates(findNear(page, found.owner, 'meetingDates', (value) => value !== undefined), report);
  const sections = found.items.map((section, index): Section => {
    const sectionKey = section.id ?? section.sectionId ?? `${section.courseId ?? section.title}:${section.activityType ?? index}`;
    const meetings = (rawMeetings[index] ?? []).map((meeting): Meeting => {
      const typeName = meeting.activityType ?? section.activityType;
      return {
        key: meeting.id ?? `${sectionKey}:${meeting.day ?? ''}-${meeting.startTime}`,
        day: meeting.day,
        startTime: meeting.startTime,
        endTime: meeting.endTime === '00:00' ? '24:00' : meeting.endTime,
        room: firstOf(meeting.roomNumber, meeting.room, section.roomNumber, section.room),
        online: meeting.online,
        url: firstOf(meeting.onlineUrl, meeting.meetingUrl, meeting.link, meeting.url),
        type: lessonType(typeName),
        typeName,
        teachers: meeting.instructorNames.length > 0 ? meeting.instructorNames : section.instructorNames,
        dates: dates?.get(meeting.id ?? '') ?? null,
      };
    });
    return { courseId: section.courseId, title: section.title, meetings };
  });

  const termDate = (name: string): IsoDate | null => {
    const value = softMoment.parse(findNear(page, found.owner, name, (date) => typeof date === 'string'));
    if (value === null) report.missingField(name);
    return value?.date ?? null;
  };
  const near = (name: string): unknown[] => {
    const value = findNear(page, found.owner, name, Array.isArray);
    if (value === undefined) report.missingField(name);
    return (value as unknown[] | undefined) ?? [];
  };
  const next = nextSchema.safeParse(findNear(page, found.owner, 'next', isRecord));
  const data: ScheduleData = {
    sections,
    term: { from: termDate('termStart'), to: termDate('termEnd') },
    events: readList(near('events'), eventSchema, 'events', report),
    timeslots: readList(near('timeslots'), timeslotSchema, 'timeslots', report),
    next: next.data ?? null,
  };
  return report.done(data, sections.length);
}
