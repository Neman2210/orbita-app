import { describe, expect, it } from 'vitest';
import { assignmentState, deadlineTime, groupAssignments, isLocked, isOverdue } from './assignmentRules';
import { campusSources } from './page';
import type { Assignment } from './sources/assignments';
import { demoSite } from './testing/site';
import { asEndOfDay, parseMoment } from './time';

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
  incomplete: false,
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
  // Выдано не владельцу. Если он всё же сдал или получил оценку, важнее это.
  const lockReasons = [{ code: 'NOT_IN_LIST', text: null }];
  expect(state({ lockReasons })).toBe('not-assigned');
  expect(state({ lockReasons, windowClosed: true, noSubmissionRequired: true })).toBe('not-assigned');
  expect(state({ lockReasons, submission: 'GRADED' })).toBe('graded');
  expect(state({ lockReasons: [{ code: 'OTHER', text: null }] })).toBe('open');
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

it('срок в полночь: предыдущий день, «до полуночи», порядок и просрочка', () => {
  const midnight = parseMoment('2026-12-23T19:00:00Z');
  const work = { ...base, id: 'полночь', deadline: midnight && asEndOfDay(midnight) };
  expect(work.deadline?.date).toBe('2026-12-23');
  expect(work.deadline && deadlineTime(work.deadline)).toBe('до полуночи');
  const before = { ...base, id: '23:59', deadline: at('2026-12-23T18:59:00Z') };
  const after = { ...base, id: '08:00', deadline: at('2026-12-24T03:00:00Z') };
  expect(groupAssignments([after, work, before], now).upcoming.map(({ id }) => id)).toEqual(['23:59', 'полночь', '08:00']);
  expect(isOverdue(work, Date.UTC(2026, 11, 23, 19))).toBe(false);
  expect(isOverdue(work, Date.UTC(2026, 11, 23, 19) + 1)).toBe(true);
});

it('закрытые условием и ещё не открытые', () => {
  expect(isLocked(base, now)).toBe(false);
  expect(isLocked({ ...base, lockReasons: [{ code: null, text: 'Рано' }] }, now)).toBe(true);
  expect(isLocked({ ...base, availableFrom: at('2026-12-24') }, now)).toBe(true);
});

describe('группы', () => {
  it('по сроку, без срока отдельно и на виду', () => {
    const result = campusSources.assignments.parse(demoSite({ now })['/ru/assignments']?.body ?? '').assignments;
    if (!result?.ok) throw new Error('Не разобрано');
    const groups = groupAssignments(result.data.assignments, now);
    const ids = Object.fromEntries(Object.entries(groups).map(([name, list]) => [name, (list as Assignment[]).map(({ id }) => id.slice(4)).join()]));
    expect(ids).toEqual({ overdue: '10', upcoming: '1,7,2,12,3,11', noDeadline: '4', rest: '9,5,8,6', notAssigned: '13' });
  });

  it('ничего не теряет', () => {
    const list = [base, { ...base, id: '2', windowClosed: true }, { ...base, id: '3', deadline: at('2020-01-01') }];
    expect(Object.values(groupAssignments(list, now)).flat()).toHaveLength(3);
  });
});

it('неполная запись видна как неясная, а известное состояние важнее', () => {
  expect(state({ incomplete: true })).toBe('unclear');
  expect(state({ incomplete: true, windowClosed: true })).toBe('unclear');
  expect(state({ incomplete: true, submission: 'GRADED' })).toBe('graded');
  expect(state({ incomplete: true, returnComment: 'Доделать' })).toBe('returned');
  expect(state({ incomplete: true, lockReasons: [{ code: 'NOT_IN_LIST', text: null }] })).toBe('not-assigned');
  const work = { ...base, incomplete: true, deadline: at('2026-12-22T18:59:00Z') };
  expect(groupAssignments([work], now).overdue).toEqual([work]);
  expect(groupAssignments([{ ...work, windowClosed: true }], now).rest).toHaveLength(1);
});
