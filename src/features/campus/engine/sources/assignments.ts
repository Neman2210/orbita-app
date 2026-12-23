import { z } from '@/data';
import type { IsoDate } from '@/lib/date';
import { firstOf, flagField, idField, labelOf, labelsField, optionalId, optionalMoment, optionalText, softMoment, softText, titleField } from '../fields';
import { findList, findNear, isRecord, readList, Report, type Parsed } from '../find';
import type { FlightPage } from '../flight';
import type { CampusMoment } from '../time';

export type Assignment = {
  id: string;
  courseId: string | null;
  title: string;
  /** Состояние самого задания словами сайта. */
  status: string | null;
  /** `null`: срока нет. Такое задание остаётся в списке. */
  deadline: CampusMoment | null;
  availableFrom: CampusMoment | null;
  availableUntil: CampusMoment | null;
  windowClosed: boolean;
  /** `SUBMITTED`, `GRADED`, `null`: ничего не отправлено. */
  submission: string | null;
  noSubmissionRequired: boolean;
  lockReasons: string[];
  returnComment: string | null;
  returnedAt: CampusMoment | null;
  hasPriorAttempt: boolean;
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

const assignmentSchema = z
  .object({
    id: idField,
    courseId: optionalId,
    title: titleField,
    status: softText,
    deadline: optionalMoment,
    availableFrom: softMoment,
    availableUntil: softMoment,
    windowClosed: flagField,
    mySubmissionStatus: optionalText,
    noSubmissionRequired: flagField,
    lockReasons: labelsField,
    myReturnComment: softText,
    myReturnedAt: softMoment,
    priorAttempt: z.unknown().optional(),
  })
  .transform(
    ({ mySubmissionStatus, myReturnComment, myReturnedAt, priorAttempt, ...rest }): Assignment => ({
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

/** Период и все имена, под которыми на него ссылаются: `initialTerm` бывает и номером, и кодом. */
const termSchema = z.preprocess(
  (value) => (typeof value === 'string' || typeof value === 'number' ? { id: value, title: String(value) } : value),
  z
    .looseObject({
      id: optionalId,
      key: optionalId,
      code: optionalId,
      startDate: softMoment,
      endDate: softMoment,
      start: softMoment,
      end: softMoment,
    })
    .transform((raw, context): { term: Term; names: string[] } => {
      const names = [raw.id, raw.key, raw.code].filter((name) => name !== null);
      const id = names[0];
      if (id !== undefined) {
        const from = firstOf(raw.startDate, raw.start)?.date ?? null;
        const to = firstOf(raw.endDate, raw.end)?.date ?? null;
        return { term: { id, title: labelOf(raw) ?? id, from, to }, names };
      }
      context.addIssue({ code: 'custom', message: 'Нет id' });
      return z.NEVER;
    }),
);

const idOf = (value: unknown): string | null => {
  const raw = isRecord(value) ? firstOf(value.id, value.periodId, value.termId, value.key, value.code) : value;
  return typeof raw === 'number' || (typeof raw === 'string' && raw !== '') ? String(raw) : null;
};
const idsOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).map(idOf).filter((id) => id !== null);

/**
 * Связь курсов и периодов. Её форма в описании не названа, поэтому принимаются все разумные:
 * `{курс: период | [периоды]}`, `{период: [курсы]}`, пары Map и записи `{courseId, periodId}`.
 */
function readCoursePeriods(
  raw: unknown,
  isCourse: (id: string) => boolean,
  isTerm: (id: string) => boolean,
): [course: string, term: string][] {
  const pairs: [string, string][] = [];
  if (Array.isArray(raw)) {
    for (const item of raw as unknown[]) {
      if (Array.isArray(item)) idsOf(item[1]).forEach((id) => pairs.push([String(item[0]), id]));
      else if (isRecord(item)) {
        const course = idOf(item.courseId);
        const terms = idsOf(firstOf(item.periodIds, item.periodId, item.termId, item.period));
        if (course !== null) terms.forEach((id) => pairs.push([course, id]));
      }
    }
  } else if (isRecord(raw)) {
    for (const [key, value] of Object.entries(raw)) idsOf(value).forEach((id) => pairs.push([key, id]));
  }
  const straight = pairs.filter(([course, term]) => isCourse(course) && isTerm(term));
  const swapped = pairs.filter(([term, course]) => isCourse(course) && isTerm(term));
  return swapped.length > straight.length ? swapped.map(([term, course]) => [course, term]) : straight;
}

export const assignmentKeys = ['assignments', 'courses', 'periods', 'coursePeriods', 'initialTerm'] as const;

export function parseAssignments(page: FlightPage): Parsed<AssignmentsData> {
  const report = new Report();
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
    const value = findNear(page, found.owner, name, (list) => Array.isArray(list) && list.some((item) => schema.safeParse(item).success));
    if (value === undefined) report.missingField(name);
    return (value as unknown[] | undefined) ?? [];
  };
  const courses = readList(near('courses', courseSchema), courseSchema, 'courses', report);
  const terms = readList(near('periods', termSchema), termSchema, 'periods', report);
  const courseById = new Map(courses.map((course) => [course.id, course]));
  const termByName = new Map(terms.flatMap(({ term, names }) => names.map((name) => [name, term.id] as const)));

  const links = findNear(page, found.owner, 'coursePeriods', (value) => typeof value === 'object' && value !== null);
  const pairs = readCoursePeriods(links, (id) => courseById.has(id), (id) => termByName.has(id));
  if (pairs.length === 0 && courses.length > 0) report.missingField('coursePeriods');
  for (const [courseId, name] of pairs) {
    const course = courseById.get(courseId);
    const termId = termByName.get(name);
    if (course && termId !== undefined && !course.termIds.includes(termId)) course.termIds.push(termId);
  }

  const initial = idOf(findNear(page, found.owner, 'initialTerm', (value) => idOf(value) !== null));
  const initialTermId = initial === null ? null : (termByName.get(initial) ?? null);
  if (initialTermId === null) report.missingField('initialTerm');
  const data = { assignments: found.items, courses, terms: terms.map(({ term }) => term), initialTermId };
  return report.done(data, found.items.length);
}
