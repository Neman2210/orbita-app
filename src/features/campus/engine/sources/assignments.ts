import { z } from '@/data';
import type { IsoDate } from '@/lib/date';
import { firstOf, flagField, idField, labelOf, optionalDeadline, optionalId, optionalText, softMoment, softNumber, softText, titleField } from '../fields';
import { findList, findNear, isRecord, readList, Report, type Parsed } from '../find';
import type { FlightPage } from '../flight';
import type { CampusMoment } from '../time';

/** Причина, по которой задание закрыто. `text`: пояснение сайта, если оно есть. */
export type LockReason = { code: string | null; text: string | null };

export type Assignment = {
  id: string;
  courseId: string | null;
  title: string;
  /** Состояние самого задания словами сайта. */
  status: string | null;
  /** `null`: срока нет, задание остаётся в списке. Полночь это `24:00` предыдущего дня. */
  deadline: CampusMoment | null;
  availableFrom: CampusMoment | null;
  availableUntil: CampusMoment | null;
  windowClosed: boolean;
  /** `SUBMITTED`, `GRADED`, `null`: ничего не отправлено. */
  submission: string | null;
  noSubmissionRequired: boolean;
  lockReasons: LockReason[];
  returnComment: string | null;
  returnedAt: CampusMoment | null;
  hasPriorAttempt: boolean;
  /** Часть полей не дошла. Среди них могла быть причина «не назначено вам» или возврат работы. */
  incomplete: boolean;
};

export type Term = { id: string; title: string; from: IsoDate | null; to: IsoDate | null };

/** `termIds` пуст, если сайт не сказал, к какому периоду относится курс. */
export type Course = { id: string; title: string; code: string | null; termIds: string[] };

export type AssignmentsData = {
  assignments: Assignment[];
  courses: Course[];
  terms: Term[];
  /** Период, который открывает сам сайт. */
  initialTermId: string | null;
};

const lockReasonsField = z
  .unknown()
  .optional()
  .transform((value): LockReason[] =>
    (Array.isArray(value) ? (value as unknown[]) : []).flatMap((item) => {
      const raw = isRecord(item) ? item.code : item;
      const code = typeof raw === 'string' && /^[A-Z][A-Z\d_]*$/.test(raw) ? raw : null;
      const label = labelOf(item);
      const text = label === code ? null : label;
      return code === null && text === null ? [] : [{ code, text }];
    }),
  );

const assignmentSchema = z
  .object({
    id: idField,
    courseId: optionalId,
    title: titleField,
    status: softText,
    deadline: optionalDeadline,
    availableFrom: softMoment,
    availableUntil: optionalDeadline.catch(null),
    windowClosed: flagField,
    mySubmissionStatus: optionalText,
    noSubmissionRequired: flagField,
    lockReasons: lockReasonsField,
    myReturnComment: softText,
    myReturnedAt: softMoment,
    priorAttempt: z.unknown().optional(),
  })
  .transform(
    ({ mySubmissionStatus, myReturnComment, myReturnedAt, priorAttempt, ...rest }): Omit<Assignment, 'incomplete'> => ({
      ...rest,
      submission: mySubmissionStatus,
      returnComment: myReturnComment,
      returnedAt: myReturnedAt,
      hasPriorAttempt: Boolean(priorAttempt),
    }),
  );

const courseSchema = z
  .looseObject({ id: optionalId, courseId: optionalId, code: softText, courseCode: softText })
  .transform((course, context): Course => {
    const id = firstOf(course.id, course.courseId);
    const title = labelOf(course);
    if (id !== null && title !== null) return { id, title, code: firstOf(course.code, course.courseCode), termIds: [] };
    context.addIssue({ code: 'custom', message: 'Нет id или названия' });
    return z.NEVER;
  });

/** Период узнаётся по `key` вида `2026-2027~2`: на него ссылаются `initialTerm` и `coursePeriods`. */
const termSchema = z
  .looseObject({ key: titleField, academicYear: softText, termNo: softNumber, startDate: softMoment, endDate: softMoment })
  .transform((raw): Term => {
    const composed = raw.termNo === null ? raw.key : [`Триместр ${raw.termNo}`, raw.academicYear?.replace('-', '–')].filter(Boolean).join(', ');
    return { id: raw.key, title: labelOf(raw) ?? composed, from: raw.startDate?.date ?? null, to: raw.endDate?.date ?? null };
  });

export const assignmentKeys = ['assignments', 'courses', 'periods', 'coursePeriods', 'initialTerm'] as const;

export function parseAssignments(page: FlightPage): Parsed<AssignmentsData> {
  const report = new Report(page);
  const found = findList(
    page,
    {
      name: 'assignments',
      schema: assignmentSchema,
      fields: ['id', 'courseId', 'title', 'status', 'deadline', 'windowClosed', 'mySubmissionStatus'],
      critical: ['deadline', 'mySubmissionStatus'],
    },
    report,
  );
  if (!found) return report.changed('assignments');

  const near = (name: string, schema: z.ZodType): unknown[] => {
    const value = findNear(page, found.owner, name, (list) => Array.isArray(list) && list.some((item) => schema.safeParse(item).success), report);
    if (value === undefined) report.missingField(name);
    return (value as unknown[] | undefined) ?? [];
  };
  const courses = readList(near('courses', courseSchema), courseSchema, 'courses', report);
  const terms = readList(near('periods', termSchema), termSchema, 'periods', report);
  const termIds = new Set(terms.map(({ id }) => id));

  // `{ курс: [ключи периодов] }`
  const links = findNear(page, found.owner, 'coursePeriods', isRecord, report);
  if (links === undefined) report.missingField('coursePeriods');
  const known = new Map<unknown, string[]>();
  for (const course of courses) {
    const keys = isRecord(links) && Object.hasOwn(links, course.id) ? links[course.id] : [];
    if (!Array.isArray(keys)) report.note('coursePeriods');
    else {
      const ids = known.get(keys) ?? [...new Set(keys as unknown[])].filter((key) => typeof key === 'string').filter((key) => termIds.has(key));
      known.set(keys, ids);
      course.termIds = ids;
    }
  }

  const initial = findNear(page, found.owner, 'initialTerm', (value) => typeof value === 'string', report);
  const initialTermId = typeof initial === 'string' && termIds.has(initial) ? initial : null;
  if (initialTermId === null) report.missingField('initialTerm');
  const assignments = found.items.map((item): Assignment => ({ ...item, incomplete: found.partial.has(item) }));
  return report.done({ assignments, courses, terms, initialTermId }, found.items.length);
}
