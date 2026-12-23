import type { IsoDate } from '@/lib/date';
import type { Assignment, AssignmentsData, Course, Term } from './sources/assignments';
import type { CampusMoment } from './time';

export type AssignmentState =
  /** Не сдано, сдать можно или скоро будет можно. */
  | 'open'
  | 'submitted'
  | 'graded'
  /** Преподаватель вернул на доработку. */
  | 'returned'
  /** Не сдано, и приём закончился. */
  | 'closed'
  /** Ничего отправлять не нужно. */
  | 'no-submission'
  /** Выдано по списку, в котором владельца нет. Не срок и не долг, видно только под фильтром. */
  | 'not-assigned'
  /** Похоже на несданное, но часть сведений не дошла: может быть уже возвращено или не назначено владельцу. */
  | 'unclear';

const submissionStates = new Map<string, AssignmentState>([
  ['GRADED', 'graded'],
  ['SUBMITTED', 'submitted'],
  ['RETURNED', 'returned'],
]);

/** Толкование кода наше, сайт его не поясняет. */
const isNotAssigned = ({ lockReasons }: Assignment) => lockReasons.some(({ code }) => code === 'NOT_IN_LIST');

/**
 * Состояние на момент `now`. Незнакомый статус сдачи считается «не сдано»: лишнее напоминание лучше,
 * чем спрятанный долг.
 */
export function assignmentState(assignment: Assignment, now: Date | number): AssignmentState {
  const known = submissionStates.get(assignment.submission?.toUpperCase() ?? '');
  if (known) return known;
  // Возврат сильнее закрытого приёма: про него всё равно нужно узнать.
  if (assignment.returnedAt !== null || assignment.returnComment !== null) return 'returned';
  if (isNotAssigned(assignment)) return 'not-assigned';
  if (assignment.noSubmissionRequired) return 'no-submission';
  if (assignment.incomplete) return 'unclear';
  return isWindowClosed(assignment, now) ? 'closed' : 'open';
}

export const isWindowClosed = ({ windowClosed, availableUntil }: Assignment, now: Date | number): boolean =>
  windowClosed || (availableUntil !== null && availableUntil.at < Number(now));

/** Ещё не открылось или закрыто условием сайта. */
export const isLocked = ({ availableFrom, lockReasons }: Assignment, now: Date | number): boolean =>
  lockReasons.length > 0 || (availableFrom !== null && availableFrom.at > Number(now));

/** Ждёт действия владельца. */
export const needsAction = (assignment: Assignment, now: Date | number): boolean => {
  const state = assignmentState(assignment, now);
  return state === 'open' || ((state === 'returned' || state === 'unclear') && !isWindowClosed(assignment, now));
};

/** Срок прошёл, а работа ещё не сдана и принимается. */
export const isOverdue = (assignment: Assignment, now: Date | number): boolean =>
  assignment.deadline !== null && assignment.deadline.at < Number(now) && needsAction(assignment, now);

/** Ближайший срок первым, без срока в конце. */
export const byDeadline = (a: Assignment, b: Assignment): number =>
  (a.deadline?.at ?? Infinity) - (b.deadline?.at ?? Infinity) || a.title.localeCompare(b.title, 'ru') || a.id.localeCompare(b.id);

/** Время срока для показа. Дату бери из `deadline.date`: у полуночи это уже предыдущий день. */
export const deadlineTime = ({ time }: CampusMoment): string | null => (time === '24:00' ? 'до полуночи' : time);

export interface AssignmentGroups {
  overdue: Assignment[];
  upcoming: Assignment[];
  /** Нужно сдать, но срока сайт не дал. Прятать нельзя. */
  noDeadline: Assignment[];
  /** Сдано, оценено, закрыто или сдавать не нужно. Последние сверху. */
  rest: Assignment[];
  /** Не назначено владельцу. */
  notAssigned: Assignment[];
}

export function groupAssignments(assignments: readonly Assignment[], now: Date | number): AssignmentGroups {
  const groups: AssignmentGroups = { overdue: [], upcoming: [], noDeadline: [], rest: [], notAssigned: [] };
  for (const assignment of [...assignments].sort(byDeadline)) {
    if (assignmentState(assignment, now) === 'not-assigned') groups.notAssigned.push(assignment);
    else if (!needsAction(assignment, now)) groups.rest.push(assignment);
    else if (assignment.deadline === null) groups.noDeadline.push(assignment);
    else if (isOverdue(assignment, now)) groups.overdue.push(assignment);
    else groups.upcoming.push(assignment);
  }
  const dated = groups.rest.filter(({ deadline }) => deadline !== null).reverse();
  groups.rest = [...dated, ...groups.rest.filter(({ deadline }) => deadline === null)];
  return groups;
}

/** Период, который открыл сам сайт. Если он его не назвал, тот, в который попадает сегодня. */
export function currentTerm({ terms, initialTermId }: AssignmentsData, today: IsoDate): Term | null {
  return (
    terms.find(({ id }) => id === initialTermId) ??
    terms.find(({ from, to }) => from !== null && to !== null && from <= today && today <= to) ??
    null
  );
}

/** Задания периода. Задание, про курс которого период неизвестен, показывается всегда. */
export function assignmentsOfTerm({ assignments, courses }: AssignmentsData, term: Term | null): Assignment[] {
  if (term === null) return [...assignments];
  const other = new Map(courses.map(({ id, termIds }) => [id, termIds.length > 0 && !termIds.includes(term.id)]));
  return assignments.filter(({ courseId }) => other.get(courseId ?? '') !== true);
}

export const courseOf = ({ courses }: AssignmentsData, { courseId }: Assignment): Course | null =>
  courses.find(({ id }) => id === courseId) ?? null;
