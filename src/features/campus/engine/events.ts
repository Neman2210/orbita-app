import type { ExternalEventInput, ExternalEventKind } from '@/data';
import { campusOrigin } from '@/platform';
import type { IsoDate } from '@/lib/date';
import { assignmentState, type AssignmentState } from './assignmentRules';
import type { Lesson } from './lessons';
import type { Assignment } from './sources/assignments';
import type { LessonType, ScheduleData } from './sources/schedule';

/** Готово для `externalEvents.replaceRange('campus', range, events)`. */
export interface EventBatch {
  range: { from: IsoDate; to: IsoDate; kinds: readonly ExternalEventKind[] };
  events: ExternalEventInput[];
}

/** Дальше этих дат событий не бывает, поэтому старые строки за краем нового набора не остаются. */
const firstDate = '2000-01-01';
const lastDate = '2100-12-31';

const inBounds = ({ date }: { date: IsoDate }) => date >= firstDate && date <= lastDate;

/** Значение `status` у срока. Читатели сравнивают с этими словами. */
export const deadlineStatus: Record<AssignmentState, string> = {
  open: 'OPEN',
  submitted: 'SUBMITTED',
  graded: 'GRADED',
  returned: 'RETURNED',
  closed: 'CLOSED',
  'no-submission': 'NO_SUBMISSION',
};

/**
 * Сроки всех заданий. Страница отдаёт их целиком, поэтому и замена целиком: перенесённый срок не
 * останется на старом месте. Задания без срока сюда не попадают, их показывает сам раздел.
 */
export function deadlineEvents(assignments: readonly Assignment[], now: Date | number): EventBatch {
  const events = new Map<string, ExternalEventInput>();
  for (const assignment of assignments) {
    const { id, title, courseId, deadline } = assignment;
    if (deadline === null || !inBounds(deadline)) continue;
    events.set(id, {
      externalId: `deadline:${id}`,
      kind: 'deadline',
      title,
      courseId,
      date: deadline.date,
      startTime: deadline.time,
      url: `${campusOrigin}/ru/assignments`,
      status: deadlineStatus[assignmentState(assignment, now)],
    });
  }
  return { range: { from: firstDate, to: lastDate, kinds: ['deadline'] }, events: [...events.values()] };
}

/** Незнакомый тип занятия остаётся занятием: иначе оно пропало бы из расписания. */
const lessonKinds: Record<LessonType, ExternalEventKind> = {
  lecture: 'lecture',
  practice: 'practice',
  exam: 'exam',
  other: 'practice',
};

/**
 * Занятия и экзамены из расписания. Заменяется всё от начала периода и дальше: отменённое занятие
 * исчезает, а прошлые периоды остаются. `termStart`: начало периода, если известно.
 */
export function scheduleEvents(
  lessons: readonly Lesson[],
  schedule: Pick<ScheduleData, 'events'>,
  { today, termStart = null }: { today: IsoDate; termStart?: IsoDate | null },
): EventBatch {
  const events: ExternalEventInput[] = lessons.filter(inBounds).map((lesson) => ({
    externalId: lesson.id,
    kind: lessonKinds[lesson.type],
    title: lesson.title,
    courseId: lesson.courseId,
    date: lesson.date,
    startTime: lesson.startTime,
    endTime: lesson.endTime,
    room: lesson.room,
    teachers: lesson.teachers,
    online: lesson.online,
    url: lesson.url,
  }));
  for (const exam of schedule.events) {
    if (exam.kind !== 'exam' || !inBounds({ date: exam.from })) continue;
    events.push({
      externalId: `exam:${exam.id}`,
      kind: 'exam',
      title: exam.title,
      date: exam.from,
      startTime: exam.startTime,
      endTime: exam.endTime,
      room: exam.room,
    });
  }
  const from = [today, termStart ?? today, ...events.map(({ date }) => date)].sort()[0] ?? today;
  return { range: { from, to: lastDate, kinds: ['lecture', 'practice', 'exam'] }, events };
}
