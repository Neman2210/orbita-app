import { z } from '@/data';
import type { IsoDate } from '@/lib/date';
import { firstOf, labelOf, labelsField, linkField, momentField, optionalId, roomField, softFlag, softMoment, softText } from '../fields';
import { findList, findNear, isRecord, readList, Report, type Parsed } from '../find';
import type { FlightPage } from '../flight';
import { asEndOfDay, parseTimeOfDay, parseWeekday } from '../time';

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
  /** Номер сайта. Без него или при повторе номера составлен из даты, начала и названия. */
  id: string;
  kind: 'holiday' | 'exam' | 'other';
  title: string;
  from: IsoDate;
  /** Включительно. */
  to: IsoDate;
  startTime: string | null;
  /** Может быть `24:00`. */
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

/** Конец в полночь это `24:00` того же дня. */
const endTimeField = z.preprocess(
  (value) => (typeof value === 'string' && /^24:00(?::00)?$/.test(value) ? '00:00' : value),
  timeField.transform((time) => (time === '00:00' ? '24:00' : time)).nullable(),
).catch(null);

const placeFields = {
  activityType: softText,
  instructorNames: labelsField,
  roomNumber: roomField,
  room: roomField,
};

const meetingSchema = z.looseObject({
  ...placeFields,
  id: optionalId,
  day: z.unknown().optional().transform(parseWeekday),
  startTime: timeField,
  endTime: endTimeField,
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
    endTime: endTimeField,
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
    // Полночь это конец предыдущего дня, иначе праздник до 00:00 захватил бы лишние сутки.
    const last = firstOf(raw.endsAt, raw.endDate);
    const end = last && asEndOfDay(last);
    const isAfter = end !== null && end.date >= start.date && (start.time === null || end.time === null || end.at > start.at);
    const type = [raw.type, raw.kind, raw.category].join(' ').toUpperCase();
    const kind = raw.isHoliday || /HOLIDAY|DAY_OFF|VACATION|BREAK/.test(type) ? 'holiday' : /EXAM/.test(type) ? 'exam' : 'other';
    // Время из даты годится, только если сайт назвал поле моментом: у `date` полночь по UTC это 05:00.
    const timed = raw.startsAt !== null;
    return {
      id: raw.id ?? `${start.date}:${raw.startTime ?? (timed ? start.time : null) ?? ''}:${title}`,
      kind,
      title,
      from: start.date,
      to: isAfter ? end.date : start.date,
      startTime: raw.startTime ?? (timed ? start.time : null),
      endTime: raw.endTime ?? (isAfter && raw.endsAt !== null ? end.time : null),
      room: raw.roomNumber ?? raw.room,
    };
  });

/** Чем различаются события с одним номером, от важного к мелочам. */
const eventTraits: ((event: ScheduleEvent) => string | null)[] = [
  ({ from }) => from,
  ({ startTime }) => startTime,
  ({ title }) => title,
  ({ room }) => room,
  ({ endTime }) => endTime,
  ({ to }) => to,
  ({ kind }) => kind,
];

/**
 * Полный повтор убирает, а разным событиям с одним номером даёт разные id. Они зависят только от самих
 * событий, а не от порядка в ответе, поэтому при обновлении не меняются.
 */
export function distinctEvents(events: readonly ScheduleEvent[]): ScheduleEvent[] {
  let result = [...new Map(events.map((event) => [JSON.stringify([event.id, ...eventTraits.map((trait) => trait(event))]), event])).values()];
  for (const trait of eventTraits) {
    const counts = new Map<string, number>();
    for (const { id } of result) counts.set(id, (counts.get(id) ?? 0) + 1);
    if (counts.size === result.length) break;
    result = result.map((event) => ((counts.get(event.id) ?? 0) > 1 ? { ...event, id: `${event.id}:${trait(event) ?? ''}` } : event));
  }
  return result;
}

const timeslotSchema = z.looseObject({ startTime: timeField, endTime: timeField }).transform(({ startTime, endTime }) => ({ startTime, endTime }));

const nextSchema = z
  .looseObject({ startsAt: momentField })
  .transform((raw) => ({ title: labelOf(raw), date: raw.startsAt.date, startTime: raw.startsAt.time }));

export const scheduleKeys = ['sections', 'meetingDates', 'next', 'timeslots', 'events', 'termStart', 'termEnd'] as const;

export function parseSchedule(page: FlightPage): Parsed<ScheduleData> {
  const report = new Report(page);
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

  const dates = readDates(findNear(page, found.owner, 'meetingDates', (value) => value !== undefined, report), report);
  const sections = found.items.map((section, index): Section => {
    const sectionKey = section.id ?? section.sectionId ?? `${section.courseId ?? section.title}:${section.activityType ?? index}`;
    const meetings = (rawMeetings[index] ?? []).map((meeting): Meeting => {
      const typeName = meeting.activityType ?? section.activityType;
      return {
        key: meeting.id ?? `${sectionKey}:${meeting.day ?? ''}-${meeting.startTime}`,
        day: meeting.day,
        startTime: meeting.startTime,
        endTime: meeting.endTime,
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
    const value = softMoment.parse(findNear(page, found.owner, name, (date) => typeof date === 'string', report));
    if (value === null) report.missingField(name);
    return value?.date ?? null;
  };
  const near = (name: string): unknown[] => {
    const value = findNear(page, found.owner, name, Array.isArray, report);
    if (value === undefined) report.missingField(name);
    return (value as unknown[] | undefined) ?? [];
  };
  const next = nextSchema.safeParse(findNear(page, found.owner, 'next', isRecord, report));
  const data: ScheduleData = {
    sections,
    term: { from: termDate('termStart'), to: termDate('termEnd') },
    events: distinctEvents(readList(near('events'), eventSchema, 'events', report)),
    timeslots: readList(near('timeslots'), timeslotSchema, 'timeslots', report),
    next: next.data ?? null,
  };
  return report.done(data, sections.length);
}
