import type { ExternalEventInput, ExternalEventKind } from '@/data';
import { campusOrigin } from '@/platform';
import type { IsoDate } from '@/lib/date';
import { assignmentState, type AssignmentState } from './assignmentRules';
import type { Lesson } from './lessons';
import type { Assignment } from './sources/assignments';
import { distinctEvents, type LessonType, type ScheduleData } from './sources/schedule';

/** Готово для `externalEvents.replaceRange('campus', range, events)`. */
export interface EventBatch {
  range: { from: IsoDate; to: IsoDate; kinds: readonly ExternalEventKind[] };
  events: ExternalEventInput[];
  /** Событий с датой вне разумных границ. В `events` их нет. */
  outOfBounds: number;
}

/** Дальше этих дат событий не бывает, поэтому старые строки за краем нового набора не остаются. */
const firstDate = '2000-01-01';
const lastDate = '2100-12-31';

const inBounds = ({ date }: { date: IsoDate }) => date >= firstDate && date <= lastDate;

/** Значение `status` у срока. Читатели сравнивают с этими словами. */
export const deadlineStatus: Record<Exclude<AssignmentState, 'not-assigned'>, string> = {
  open: 'OPEN',
  submitted: 'SUBMITTED',
  graded: 'GRADED',
  returned: 'RETURNED',
  closed: 'CLOSED',
  'no-submission': 'NO_SUBMISSION',
  unclear: 'UNCLEAR',
};

/**
 * Сроки всех заданий. Страница отдаёт их целиком, поэтому и замена целиком: перенесённый срок не
 * останется на старом месте. Задания без срока и не назначенные владельцу сюда не попадают, их
 * показывает сам раздел. Полночь это 23:59 предыдущего дня с `endTime: '24:00'`: начала `24:00` в
 * таблице не бывает, а по концу видно, что срок «до полуночи».
 */
export function deadlineEvents(assignments: readonly Assignment[], now: Date | number): EventBatch {
  const events = new Map<string, ExternalEventInput>();
  let outOfBounds = 0;
  for (const assignment of assignments) {
    const { id, title, courseId, deadline } = assignment;
    const state = assignmentState(assignment, now);
    if (deadline === null || state === 'not-assigned') continue;
    if (!inBounds(deadline)) {
      outOfBounds += 1;
      continue;
    }
    const isMidnight = deadline.time === '24:00';
    events.set(id, {
      externalId: `deadline:${id}`,
      kind: 'deadline',
      title,
      courseId,
      date: deadline.date,
      startTime: isMidnight ? '23:59' : deadline.time,
      endTime: isMidnight ? '24:00' : null,
      url: `${campusOrigin}/ru/assignments`,
      status: deadlineStatus[state],
    });
  }
  return { range: { from: firstDate, to: lastDate, kinds: ['deadline'] }, events: [...events.values()], outOfBounds };
}

/** Незнакомый тип занятия остаётся занятием: иначе оно пропало бы. Его имя лежит в `Lesson.typeName`. */
const lessonKinds: Record<LessonType, ExternalEventKind> = {
  lecture: 'lecture',
  practice: 'practice',
  exam: 'exam',
  other: 'practice',
};

/**
 * Занятия и экзамены из расписания. Заменяется всё от начала периода и дальше: отменённое занятие
 * исчезает, а прошлые периоды остаются.
 */
export function scheduleEvents(
  lessons: readonly Lesson[],
  schedule: Pick<ScheduleData, 'events' | 'term'>,
  { today }: { today: IsoDate },
): EventBatch {
  const placed = lessons.filter(inBounds);
  const exams = distinctEvents(schedule.events.filter(({ kind }) => kind === 'exam'));
  const placedExams = exams.filter(({ from }) => inBounds({ date: from }));
  const rows = placed.map((lesson): ExternalEventInput => ({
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
  for (const exam of placedExams) {
    rows.push({
      externalId: `exam:${exam.id}`,
      kind: 'exam',
      title: exam.title,
      date: exam.from,
      startTime: exam.startTime,
      endTime: exam.endTime,
      room: exam.room,
    });
  }
  // Замена отклоняет весь набор из-за одного повтора id, поэтому он не должен дойти до неё.
  const events = [...new Map(rows.map((row) => [row.externalId, row])).values()];
  const from = [today, schedule.term.from ?? today, ...events.map(({ date }) => date)].sort()[0] ?? today;
  return { range: { from, to: lastDate, kinds: ['lecture', 'practice', 'exam'] }, events, outOfBounds: lessons.length - placed.length + exams.length - placedExams.length };
}
