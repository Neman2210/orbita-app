import { describe, expect, it } from 'vitest';
import type { ExternalEvent, Task } from '@/data';
import { canMark, eventItem, eventItems, findOverlaps, isCarried, isUnclear, itemColor, itemName, layoutDay, lessonMarkId, span, statusOf, taskItem, taskItems, timeText, type PlanItem } from './items';

const task = (id: string, startTime: string | null, endTime: string | null, fields: Partial<Task> = {}): Task => ({
  id, createdAt: 0, updatedAt: 0, deletedAt: null, deviceId: 'd', title: id, note: '', date: '2026-12-23', startTime, endTime,
  done: false, doneAt: null, top3Slot: null, recurrence: null, seriesId: null, goalId: null, color: null, sourceRef: null, order: 0,
  ...fields,
});
const event = (id: string, startTime: string | null, endTime: string | null, fields: Partial<ExternalEvent> = {}): ExternalEvent => ({
  id, source: 'campus', externalId: id, kind: 'lecture', title: id, courseId: null, date: '2026-12-23', startTime, endTime,
  room: null, teachers: [], online: false, url: null, status: null, updatedAt: 0,
  ...fields,
});
const item = (id: string, from: string | null, to: string | null, fields?: Partial<Task>) => taskItem(task(id, from, to, fields), '2026-12-23');
const names = (map: Map<string, PlanItem[]>) => Object.fromEntries([...map].map(([key, items]) => [key.split(':')[0] ?? '', items.map(({ title }) => title)]));

describe('дела на дни', () => {
  it('повторы раскладываются по дням, убранные не видны, отметка у каждого своя', () => {
    const gym = task('зал', '07:00', '08:00', { recurrence: { freq: 'daily', interval: 1, weekdays: [], until: null } });
    const mark = (date: string, status: 'done' | 'skipped') => ({ id: date, createdAt: 0, updatedAt: 0, deletedAt: null, deviceId: 'd', taskId: 'зал', date, status });
    const items = taskItems([gym], [mark('2026-12-24', 'skipped'), mark('2026-12-25', 'done')], ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
    expect(items.map(({ date, done }) => [date, done])).toEqual([['2026-12-23', false], ['2026-12-25', true]]);
  });
});

describe('отметки занятий', () => {
  const mark = (taskId: string, status: 'done' | 'skipped' = 'done') => ({ id: taskId, createdAt: 0, updatedAt: 0, deletedAt: null, deviceId: 'd', taskId, date: '2026-12-23', status });

  it('отмечено только своё занятие, время оно больше не занимает', () => {
    const [first, second] = [event('campus:a', '10:00', '11:00'), event('campus:b', '10:30', '11:30')];
    const items = eventItems([first, second], [mark(lessonMarkId(first)), mark('чужое')]);
    expect(items.map(({ done }) => done)).toEqual([true, false]);
    expect(names(findOverlaps(items))).toEqual({});
    expect(items.map((item) => itemName(item).includes('сделано'))).toEqual([true, false]);
  });

  it('отметка не выдаёт данных кампуса', () => {
    expect(lessonMarkId(event('campus:lesson:алгебра', null, null))).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('отмечаются пары и экзамены, а сроки и конкурсы говорят о себе сами', () => {
    const kinds = (['lecture', 'practice', 'exam', 'deadline', 'other'] as const).map((kind) => canMark(eventItem(event('а', null, null, { kind }))));
    expect(kinds).toEqual([true, true, true, false, false]);
    expect(canMark(eventItem(event('а', null, null, { source: 'contests', kind: 'exam' })))).toBe(false);
    const deadline = event('срок', '10:00', null, { kind: 'deadline', status: 'OPEN' });
    expect(eventItems([deadline], [mark(lessonMarkId(deadline))])[0]?.done).toBe(false);
  });
});

describe('пересечения', () => {
  const lecture = eventItem(event('лекция', '10:00', '11:00'));

  it('дело поверх пары отмечается с двух сторон, соседние вплотную нет', () => {
    const overlaps = findOverlaps([lecture, item('врач', '10:30', '11:30'), item('обед', '11:30', '12:00')]);
    expect(names(overlaps)).toEqual({ лекция: ['врач'], врач: ['лекция'] });
  });

  it('сделанное, сроки и дела без времени не мешают', () => {
    const deadline = eventItem(event('эссе', '10:30', null, { kind: 'deadline' }));
    expect(findOverlaps([lecture, deadline, item('готово', '10:00', '11:00', { done: true }), item('цветы', null, null)]).size).toBe(0);
  });

  it('пересекающиеся стоят на разных дорожках, лишние уходят в «ещё»', () => {
    const items = [lecture, item('а', '10:00', '12:00'), item('б', '10:30', '11:00'), item('в', '10:45', '11:15'), item('г', '13:00', '14:00')];
    const wide = layoutDay(items, 4);
    expect(wide.more).toEqual([]);
    expect(wide.blocks.map(({ item: { title }, lane, lanes }) => [title, lane, lanes])).toEqual([
      ['а', 0, 4], ['лекция', 1, 4], ['б', 2, 4], ['в', 3, 4], ['г', 0, 1],
    ]);
    const narrow = layoutDay(items, 2);
    expect(narrow.blocks.map(({ item: { title } }) => title)).toEqual(['а', 'г']);
    expect(narrow.more.map(({ items: rest, from, to }) => [rest.length, from, to])).toEqual([[3, 600, 675]]);
  });
});

it('занятие через полночь не теряет конец', () => {
  const late = eventItem(event('ночная', '23:00', '01:00'));
  expect(timeText(late)).toBe('23:00–01:00');
  expect(layoutDay([late], 3).blocks[0]).toMatchObject({ from: 1380, to: 1440 });
  expect(findOverlaps([late, item('созвон', '23:40', '24:00')]).size).toBe(2);
});

describe('дела прошлых дней', () => {
  const today = '2026-12-23';
  const past = (fields: Partial<Task>) => isCarried(task('а', '10:00', '11:00', { date: '2026-12-22', ...fields }), today);

  it('переходят только разовые несделанные', () => {
    expect(past({})).toBe(true);
    expect(past({ date: '2025-01-01' })).toBe(true);
    expect(past({ date: today })).toBe(false);
    expect(past({ date: null })).toBe(false);
    expect(past({ recurrence: { freq: 'daily', interval: 1, weekdays: [], until: null } })).toBe(false);
    expect(past({ seriesId: 'серия' })).toBe(false);
  });

  it('отмеченное сегодня видно до конца дня, отмеченное раньше нет', () => {
    expect(past({ done: true, doneAt: new Date(2026, 11, 23, 0, 5).getTime() })).toBe(true);
    expect(past({ done: true, doneAt: new Date(2026, 11, 22, 23, 55).getTime() })).toBe(false);
    expect(past({ done: true, doneAt: null })).toBe(false);
  });
});

describe('сроки', () => {
  const deadline = (startTime: string | null, endTime: string | null = null, status: string | null = null) =>
    eventItem(event('эссе', startTime, endTime, { kind: 'deadline', status }));

  it('полночь это конец дня, а не занятие на минуту', () => {
    const midnight = deadline('23:59', '24:00');
    expect(timeText(midnight)).toBe('до полуночи');
    expect(midnight.start !== null && span({ ...midnight, start: midnight.start })).toEqual({ from: 1410, to: 1440 });
    expect(timeText(deadline('18:00'))).toBe('до 18:00');
    expect(timeText(deadline(null))).toBe('в течение дня');
    expect(layoutDay([deadline('00:10')], 3).blocks[0]).toMatchObject({ from: 0, to: 30 });
  });

  it('неясный срок серый и с подписью, не сделан и не обычный долг', () => {
    const unclear = deadline('18:00', null, 'UNCLEAR');
    expect(itemName(unclear)).toBe('эссе, до 18:00, Срок, уточняется');
    expect([unclear.done, isUnclear(unclear), itemColor(unclear)]).toEqual([false, true, 'var(--swatch-gray)']);
    const unknown = deadline('18:00', null, 'NEW_THING');
    expect(itemName(unknown)).toBe('эссе, до 18:00, Срок');
    expect([unknown.done, isUnclear(unknown), itemColor(unknown)]).toEqual([false, false, 'var(--swatch-orange)']);
  });

  it('все статусы кампуса понятны, незнакомый не показывается', () => {
    const known = ['OPEN', 'SUBMITTED', 'GRADED', 'RETURNED', 'CLOSED', 'NO_SUBMISSION'].map((status) => [statusOf({ status })?.title, deadline('18:00', null, status).done]);
    expect(known).toEqual([
      ['Не сдано', false], ['Сдано', true], ['Оценено', true], ['Вернули на доработку', false], ['Приём закрыт', false], ['Сдавать не нужно', true],
    ]);
    expect(statusOf({ status: 'NEW_THING' })).toBeNull();
    // Имена из прототипа объекта не должны сойти за статус.
    expect(statusOf({ status: 'constructor' })).toBeNull();
    expect(statusOf({ status: null })).toBeNull();
  });
});
