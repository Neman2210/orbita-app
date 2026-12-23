import { describe, expect, it } from 'vitest';
import type { Recurrence } from '@/data';
import { addDays } from '@/lib/date';
import { describeRecurrence, nextOccurrence, occursOn, type Series } from './recurrence';

const series = (date: string, rule: Partial<Recurrence> & Pick<Recurrence, 'freq'>): Series => ({
  date,
  recurrence: { interval: 1, weekdays: [], until: null, ...rule },
});
const days = (target: Series, from: string, count: number) =>
  Array.from({ length: count }, (_, index) => addDays(from, index)).filter((day) => occursOn(target, day));

describe('повторы', () => {
  it('каждые N дней от первого, не раньше начала и не позже конца', () => {
    expect(days(series('2026-12-30', { freq: 'daily', interval: 2, until: '2027-01-05' }), '2026-12-25', 20)).toEqual([
      '2026-12-30', '2027-01-01', '2027-01-03', '2027-01-05',
    ]);
  });

  it('раз в две недели считается по календарным неделям, через Новый год', () => {
    expect(days(series('2026-12-23', { freq: 'weekly', interval: 2, weekdays: [1, 3] }), '2026-12-21', 30)).toEqual([
      '2026-12-23', '2027-01-04', '2027-01-06', '2027-01-18',
    ]);
  });

  it('без списка дней берётся день первого повтора', () => {
    expect(days(series('2026-12-23', { freq: 'weekly' }), '2026-12-20', 14)).toEqual(['2026-12-23', '2026-12-30']);
  });

  it('31-е число в коротком месяце это последний день', () => {
    expect(days(series('2026-12-31', { freq: 'monthly' }), '2027-01-01', 120)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  });

  it('следующий повтор находится, а после конца его нет', () => {
    expect(nextOccurrence(series('2026-12-31', { freq: 'monthly', interval: 12 }), '2027-01-01')).toBe('2027-12-31');
    expect(nextOccurrence(series('2026-12-23', { freq: 'weekly', until: '2026-12-29' }), '2026-12-24')).toBeNull();
  });

  it('словами', () => {
    const say = (target: Series) => describeRecurrence(target, '2026-12-23');
    expect(say(series('2026-12-23', { freq: 'weekly', weekdays: [5, 1, 3] }))).toBe('каждую неделю: пн, ср, пт');
    expect(say(series('2026-12-23', { freq: 'weekly', weekdays: [1, 2, 3, 4, 5] }))).toBe('по будням');
    expect(say(series('2026-12-15', { freq: 'monthly' }))).toBe('каждый месяц, 15 числа');
    expect(say(series('2026-12-23', { freq: 'daily', until: '2027-01-31' }))).toBe('каждый день, до вс, 31 января 2027');
  });
});
