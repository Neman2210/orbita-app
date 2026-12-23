import { describe, expect, it } from 'vitest';
import { assignmentState, groupAssignments, isLocked, isOverdue } from './assignmentRules';
import { campusSources } from './page';
import type { Assignment } from './sources/assignments';
import { demoSite } from './testing/site';
import { parseMoment } from './time';

const now = new Date('2026-12-23T06:30:00Z');
const base: Assignment = {
  id: '1',
  courseId: null,
  title: 'Работа',
  status: 'PUBLISHED',
  deadline: null,
  availableFrom: null,
  availableUntil: null,
  windowClosed: false,
  submission: null,
  noSubmissionRequired: false,
  lockReasons: [],
  returnComment: null,
  returnedAt: null,
  hasPriorAttempt: false,
};
const at = (value: string) => parseMoment(value);
const state = (change: Partial<Assignment>) => assignmentState({ ...base, ...change }, now);

it('состояния', () => {
  expect(state({})).toBe('open');
  expect(state({ submission: 'SUBMITTED' })).toBe('submitted');
  expect(state({ submission: 'GRADED', windowClosed: true })).toBe('graded');
  expect(state({ returnedAt: at('2026-12-22') })).toBe('returned');
  expect(state({ returnComment: 'Доделать', windowClosed: true })).toBe('returned');
  expect(state({ returnedAt: at('2026-12-22'), submission: 'SUBMITTED' })).toBe('submitted');
  expect(state({ windowClosed: true })).toBe('closed');
  expect(state({ availableUntil: at('2026-12-23T11:29:00+05:00') })).toBe('closed');
  expect(state({ availableUntil: at('2026-12-23T11:31:00+05:00') })).toBe('open');
  expect(state({ noSubmissionRequired: true, windowClosed: true })).toBe('no-submission');
  expect(state({ noSubmissionRequired: true, submission: 'GRADED' })).toBe('graded');
  // Незнакомый статус не прячет долг.
  expect(state({ submission: 'IN_REVIEW_V2' })).toBe('open');
});

it('просрочка наступает по времени Алматы, а не устройства', () => {
  const work = { ...base, deadline: at('2026-12-23T18:59:59Z') };
  expect(work.deadline).toMatchObject({ date: '2026-12-23', time: '23:59' });
  expect(isOverdue(work, new Date('2026-12-23T23:59:00+05:00'))).toBe(false);
  expect(isOverdue(work, new Date('2026-12-24T00:00:00+05:00'))).toBe(true);
  // Срок датой действует весь день.
  const dated = { ...base, deadline: at('2026-12-23') };
  expect(isOverdue(dated, new Date('2026-12-23T23:59:00+05:00'))).toBe(false);
  expect(isOverdue(dated, new Date('2026-12-24T00:00:00+05:00'))).toBe(true);
  expect(isOverdue({ ...work, submission: 'SUBMITTED' }, new Date('2027-01-01'))).toBe(false);
});

it('закрытые условием и ещё не открытые', () => {
  expect(isLocked(base, now)).toBe(false);
  expect(isLocked({ ...base, lockReasons: ['Рано'] }, now)).toBe(true);
  expect(isLocked({ ...base, availableFrom: at('2026-12-24') }, now)).toBe(true);
});

describe('группы', () => {
  it('по сроку, без срока отдельно и на виду', () => {
    const result = campusSources.assignments.parse(demoSite({ now })['/ru/assignments']?.body ?? '').assignments;
    if (!result?.ok) throw new Error('Не разобрано');
    const groups = groupAssignments(result.data.assignments, now);
    const ids = Object.fromEntries(Object.entries(groups).map(([name, list]) => [name, (list as Assignment[]).map(({ id }) => id.slice(4)).join()]));
    expect(ids).toEqual({ overdue: '10', upcoming: '1,7,2,3,11', noDeadline: '4', rest: '9,5,8,6' });
  });

  it('ничего не теряет', () => {
    const list = [base, { ...base, id: '2', windowClosed: true }, { ...base, id: '3', deadline: at('2020-01-01') }];
    expect(Object.values(groupAssignments(list, now)).flat()).toHaveLength(3);
  });
});
