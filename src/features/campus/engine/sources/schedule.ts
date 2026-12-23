import { z } from '@/data';
import type { IsoDate } from '@/lib/date';
import { firstOf, idField, labelOf, labelsField, linkField, momentField, optionalId, softFlag, softMoment, softText } from '../fields';
import { findList, findNear, isRecord, readList, Report, type Parsed } from '../find';
import type { FlightPage } from '../flight';
import { parseMoment, parseTimeOfDay, parseWeekday } from '../time';

export type LessonType = 'lecture' | 'practice' | 'exam' | 'other';

export type Meeting = {
  /** Стабилен между обновлениями: на нём держится id занятия. */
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
  teachers: string[];
  /** Даты именно этого занятия. `null`: сайт их не дал. */
  dates: IsoDate[] | null;
};

export type Section = {
  key: string;
  courseId: string | null;
  title: string;
  meetings: Meeting[];
  /** Даты всей группы занятий. */
  dates: IsoDate[] | null;
  from: IsoDate | null;
  to: IsoDate | null;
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
  /** Учебные дни для всех групп сразу, если сайт дал их одним списком. */
  dates: IsoDate[] | null;
  events: ScheduleEvent[];
  timeslots: { startTime: string; endTime: string }[];
  /** Следующее занятие по мнению сайта. Своё считает `nextLesson`, это только для сверки. */
  next: { title: string; date: IsoDate; startTime: string | null } | null;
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
  day: z
    .union([z.string(), z.number()])
    .nullish()
    .transform((value, context): number | null => {
      if (value === null || value === undefined) return null;
      const day = parseWeekday(value);
      if (day === null) context.addIssue({ code: 'custom', message: 'Не день недели' });
      return day;
    }),
  startTime: timeField,
  endTime: timeField.nullable().catch(null),
  online: softFlag,
  onlineUrl: linkField,
  meetingUrl: linkField,
  link: linkField,
  url: linkField,
  meetingDates: z.unknown().optional(),
  dates: z.unknown().optional(),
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
    meetingDates: z.unknown().optional(),
    startDate: softMoment,
    endDate: softMoment,
  })
  .transform((raw, context) => {
    const title = firstOf(raw.courseTitle, labelOf(raw.course), labelOf(raw), labelOf(raw.meetings[0]));
    if (title !== null) return { ...raw, title };
    context.addIssue({ code: 'custom', path: ['courseTitle'], message: 'Нет названия' });
    return z.NEVER;
  });

/** Дата занятия и то, к чему она относится. Без ключа она общая для всего, где лежит. */
interface DateEntry {
  date: IsoDate;
  key: string | null;
}

interface DateTable {
  entries: DateEntry[];
  /** Все названные группы и занятия, в том числе с пустым списком дат: у них занятий нет. */
  keys: Set<string>;
}

const isCancelled = (item: Record<string, unknown>) =>
  item.cancelled === true || item.canceled === true || /^CANCELL?ED$/i.test(typeof item.status === 'string' ? item.status : '');

const keyOf = (item: Record<string, unknown>): string | null =>
  idField.safeParse(firstOf(item.meetingId, item.sectionId, item.scheduleId)).data ?? null;

/**
 * Даты занятий. Их форма в описании не названа, поэтому принимаются список дат, список записей с датой и
 * таблицы `{номер: [даты]}` и `{дата: [номера]}`. `null`: дат нет или форма незнакома.
 */
function readDates(raw: unknown): DateTable | null {
  if (raw === null || raw === undefined) return null;
  const entries: DateEntry[] = [];
  const keys = new Set<string>();
  let understood = false;
  const put = (date: IsoDate, key: string | null, cancelled = false) => {
    understood = true;
    if (key !== null) keys.add(key);
    if (!cancelled) entries.push({ date, key });
  };
  const add = (value: unknown, key: string | null) => {
    const item = isRecord(value) ? value : { date: value };
    const date = typeof item.date === 'string' ? parseMoment(item.date)?.date : undefined;
    if (date !== undefined) put(date, keyOf(item) ?? key, isCancelled(item));
  };

  if (Array.isArray(raw)) {
    if (raw.length === 0) understood = true;
    (raw as unknown[]).forEach((item) => add(item, null));
  } else if (isRecord(raw)) {
    const pairs = Object.entries(raw);
    if (pairs.length === 0) understood = true;
    for (const [name, value] of pairs) {
      const date = parseMoment(name)?.date;
      if (date !== undefined) {
        for (const item of (Array.isArray(value) ? value : [value]) as unknown[])
          put(date, idField.safeParse(isRecord(item) ? firstOf(keyOf(item), item.id) : item).data ?? null, isRecord(item) && isCancelled(item));
      } else if (Array.isArray(value)) {
        if (value.length === 0) {
          understood = true;
          keys.add(name);
        }
        (value as unknown[]).forEach((item) => add(item, name));
      } else add(value, name);
    }
  }
  return understood ? { entries, keys } : null;
}

const uniqueDates = (entries: readonly DateEntry[]): IsoDate[] => [...new Set(entries.map(({ date }) => date))].sort();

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
  .looseObject({ date: momentField, startTime: timeField.nullable().catch(null) })
  .transform((raw) => ({ title: labelOf(raw), date: raw.date.date, startTime: raw.startTime }));

export const scheduleKeys = ['sections', 'meetingDates', 'next', 'timeslots', 'events'] as const;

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

  // Общий список лежит рядом с `sections`. Найденный внутри секции сюда попасть не должен.
  const shared = Object.hasOwn(found.owner, 'meetingDates') ? page.value(found.owner.meetingDates) : undefined;
  const table = readDates(shared);
  if (table === null && shared !== undefined && shared !== null) report.note('meetingDates');

  const sectionKeys = found.items.map((section, index) => section.id ?? section.sectionId ?? `${section.courseId ?? section.title}:${section.activityType ?? index}`);
  const meetingIds = new Set(rawMeetings.flat().map(({ id }) => id));
  const keys = [...(table?.keys ?? [])];
  const bySection = keys.filter((key) => sectionKeys.includes(key)).length;
  const byMeeting = keys.filter((key) => meetingIds.has(key)).length;
  // Номера групп и занятий могут совпасть, поэтому решает большинство.
  const keysAreMeetings = byMeeting > bySection;

  const datesFor = (own: unknown, key: string | null, matches: boolean): IsoDate[] | null => {
    const mine = readDates(own);
    if (mine !== null) return uniqueDates(mine.entries);
    if (own !== null && own !== undefined) report.note('meetingDates');
    if (!table || !matches || key === null || !table.keys.has(key)) return null;
    return uniqueDates(table.entries.filter((entry) => entry.key === key));
  };

  const sections = found.items.map((section, index): Section => {
    const key = sectionKeys[index] ?? String(index);
    const meetings = (rawMeetings[index] ?? []).map((meeting): Meeting => {
      const type = lessonType(meeting.activityType ?? section.activityType);
      const room = firstOf(meeting.roomNumber, meeting.room, section.roomNumber, section.room);
      return {
        key: meeting.id ?? `${meeting.day ?? ''}-${meeting.startTime}`,
        day: meeting.day,
        startTime: meeting.startTime,
        endTime: meeting.endTime === '00:00' ? '24:00' : meeting.endTime,
        room,
        online: meeting.online,
        url: firstOf(meeting.onlineUrl, meeting.meetingUrl, meeting.link, meeting.url),
        type,
        teachers: meeting.instructorNames.length > 0 ? meeting.instructorNames : section.instructorNames,
        dates: datesFor(firstOf(meeting.meetingDates, meeting.dates), meeting.id, keysAreMeetings),
      };
    });
    return {
      key,
      courseId: section.courseId,
      title: section.title,
      meetings,
      dates: datesFor(section.meetingDates, key, !keysAreMeetings),
      from: section.startDate?.date ?? null,
      to: section.endDate?.date ?? null,
    };
  });

  const common = (table?.entries ?? []).filter(({ key }) => key === null);
  const near = (name: string): unknown[] => {
    const value = findNear(page, found.owner, name, Array.isArray);
    if (value === undefined) report.missingField(name);
    return (value as unknown[] | undefined) ?? [];
  };
  const next = nextSchema.safeParse(findNear(page, found.owner, 'next', isRecord));
  const nextTitle = next.data?.title;
  const data: ScheduleData = {
    sections,
    dates: common.length > 0 ? uniqueDates(common) : null,
    events: readList(near('events'), eventSchema, 'events', report),
    timeslots: readList(near('timeslots'), timeslotSchema, 'timeslots', report),
    next: next.data && nextTitle ? { title: nextTitle, date: next.data.date, startTime: next.data.startTime } : null,
  };
  return report.done(data, sections.length);
}
