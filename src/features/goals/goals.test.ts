import { describe, expect, it } from 'vitest';
import { repos } from '@/data';
import { countOn, countsOf, goalProgress, streakOf, tapHabit, yearPassed } from './goals';

const goal = { target: null, current: 0, milestones: [], doneAt: null };
const step = (done: boolean) => ({ id: String(done), title: 'Шаг', done });

describe('прогресс цели', () => {
  it('число, шаги и простая цель', () => {
    expect(goalProgress({ ...goal, target: 24, current: 6 })).toBe(0.25);
    expect(goalProgress({ ...goal, target: 24, current: 30 })).toBe(1);
    expect(goalProgress({ ...goal, target: 24, current: -3 })).toBe(0);
    expect(goalProgress({ ...goal, milestones: [step(true), step(false)] })).toBe(0.5);
    expect(goalProgress(goal)).toBe(0);
    expect(goalProgress({ ...goal, doneAt: 1 })).toBe(1);
    // Цель была простой и сделанной, потом стала числом.
    expect(goalProgress({ ...goal, target: 10, current: 0, doneAt: 1 })).toBe(0);
    expect(goalProgress({ ...goal, milestones: [step(false)], doneAt: 1 })).toBe(0);
  });

  it('доля года', () => {
    expect(yearPassed(2026, '2026-12-31')).toBe(1);
    expect(yearPassed(2026, '2026-01-01')).toBeCloseTo(1 / 365);
    expect(yearPassed(2027, '2026-12-23')).toBe(0);
    expect(yearPassed(2025, '2026-12-23')).toBe(1);
  });
});

describe('привычки', () => {
  const habit = { id: 'h', targetPerDay: 2, weekdays: [1, 3, 5] };
  const logs = (days: Record<string, number>) => new Map(Object.entries(days).map(([date, count]) => [`h:${date}`, count]));

  it('серия считает только назначенные дни, сегодня её не рвёт', () => {
    // 23 декабря среда, 21 понедельник, 18 пятница, 16 среда.
    expect(streakOf(logs({ '2026-12-21': 2, '2026-12-18': 2 }), habit, '2026-12-23')).toBe(2);
    expect(streakOf(logs({ '2026-12-23': 2, '2026-12-21': 2, '2026-12-16': 2 }), habit, '2026-12-23')).toBe(2);
    expect(streakOf(logs({ '2026-12-23': 1, '2026-12-21': 1 }), habit, '2026-12-23')).toBe(0);
    expect(streakOf(logs({}), { ...habit, weekdays: [] }, '2026-12-23')).toBe(0);
  });

  it('нажатия складываются, после последнего отметка снимается', async () => {
    const saved = await repos.habits.create({ title: 'Вода', targetPerDay: 3 });
    const shown = async () => countOn(countsOf(await repos.habitLogs.list()), saved, '2026-12-23');
    await Promise.all([1, 2, 3].map(() => tapHabit(saved, '2026-12-23')));
    expect(await shown()).toBe(3);
    await tapHabit(saved, '2026-12-23');
    expect(await shown()).toBe(0);
  });
});
