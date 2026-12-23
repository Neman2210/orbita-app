import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { campusWeek } from '@/test/externalFixture';
import { createExternalEvents } from './externalEvents';
import { createDatabase, type OrbitaDatabase } from './db';
import { newId } from './ids';
import { externalEventKinds, syncedTables, type ExternalEventInput } from './schema';

let db: OrbitaDatabase;
let api: ReturnType<typeof createExternalEvents>;
const [from, to] = ['2026-12-21', '2026-12-27'];
const lessonKinds = ['lecture', 'practice'] as const;

beforeEach(() => {
  db = createDatabase(`external-${newId()}`);
  api = createExternalEvents(db);
});
afterEach(() => db.delete());

const lesson = (id: string, date: string, extra: Partial<ExternalEventInput> = {}): ExternalEventInput => ({
  externalId: id,
  kind: 'lecture',
  title: id,
  date,
  ...extra,
});

it('сохраняет неделю и отдаёт её по порядку: день, затем время', async () => {
  await api.externalEvents.replaceRange('campus', { from, to, kinds: externalEventKinds }, campusWeek(from).reverse(), 5_000);
  const events = await api.externalEvents.list({ from, to });
  expect(events).toHaveLength(10);
  expect(events.map(({ date, startTime }) => `${date} ${startTime ?? ''}`)).toEqual(
    events.map(({ date, startTime }) => `${date} ${startTime ?? ''}`).sort(),
  );
  expect(events[0]).toMatchObject({ teachers: ['Лунина А. Б.'], status: null, updatedAt: 5_000 });
  expect(await api.externalEvents.list({ from: '2026-12-22', to: '2026-12-22' })).toHaveLength(1);
  expect(await api.externalEvents.list({ from, to, kinds: ['deadline'] })).toHaveLength(2);
});

it('replaceRange убирает исчезнувшее, не трогая другие даты и виды', async () => {
  await api.externalEvents.replaceRange('campus', { from, to, kinds: externalEventKinds }, campusWeek(from));
  await api.externalEvents.replaceRange('campus', { from: '2026-12-28', to: '2026-12-28', kinds: lessonKinds }, [lesson('next', '2026-12-28')]);
  await api.externalEvents.replaceRange('campus', { from, to, kinds: lessonKinds }, [lesson('only', '2026-12-23')]);

  expect((await api.externalEvents.list({ from, to, kinds: lessonKinds })).map(({ externalId }) => externalId)).toEqual(['only']);
  expect(await api.externalEvents.list({ from, to, kinds: ['deadline', 'exam'] })).toHaveLength(3);
  expect(await api.externalEvents.list({ from: '2026-12-28', to: '2026-12-28' })).toHaveLength(1);
});

it('перенесённый на другую дату дедлайн не остаётся в двух местах', async () => {
  const deadline = (date: string) => lesson('d', date, { kind: 'deadline' });
  await api.externalEvents.replaceRange('campus', { from: '2026-12-01', to: '2026-12-10', kinds: ['deadline'] }, [deadline('2026-12-05')]);
  await api.externalEvents.replaceRange('campus', { from, to, kinds: ['deadline'] }, [deadline('2026-12-25')]);
  expect(await api.externalEvents.list({ from: '2026-12-01', to: '2026-12-31' })).toMatchObject([{ date: '2026-12-25' }]);
});

it('источники не трогают строки друг друга, даже с одинаковыми id, датой и видом', async () => {
  const range = { from, to, kinds: ['deadline'] } as const;
  const deadline = (title: string) => lesson('1', from, { kind: 'deadline', title });
  await api.externalEvents.replaceRange('campus', range, [deadline('Эссе')]);
  await api.externalEvents.replaceRange('contests', range, [deadline('Хакатон')]);
  expect(await api.externalEvents.list({ from, to })).toHaveLength(2);

  await api.externalEvents.replaceRange('contests', range, []);
  expect(await api.externalEvents.list({ from, to })).toMatchObject([{ id: 'campus:1', title: 'Эссе' }]);

  await api.externalEvents.replaceRange('contests', range, [deadline('Хакатон')]);
  await api.externalEvents.clear('campus');
  expect(await api.externalEvents.list({ from, to })).toMatchObject([{ id: 'contests:1', title: 'Хакатон' }]);
  expect(await api.externalEvents.list({ from, to, sources: ['campus'] })).toEqual([]);
});

it('две недели одного расписания не затирают друг друга', async () => {
  const next = { from: '2026-12-28', to: '2027-01-03' };
  await api.externalEvents.replaceRange('campus', { from, to, kinds: externalEventKinds }, campusWeek(from));
  await api.externalEvents.replaceRange('campus', { ...next, kinds: externalEventKinds }, campusWeek(next.from));
  expect(await api.externalEvents.list({ from, to })).toHaveLength(10);
  expect(await api.externalEvents.list(next)).toHaveLength(10);
});

it('повтор id внутри одной пачки отклоняется целиком', async () => {
  const range = { from, to, kinds: lessonKinds };
  await api.externalEvents.replaceRange('campus', range, [lesson('old', from)]);
  await expect(
    api.externalEvents.replaceRange('campus', range, [lesson('a', from), lesson('a', to)]),
  ).rejects.toThrow('дважды');
  expect((await api.externalEvents.list({ from, to })).map(({ externalId }) => externalId)).toEqual(['old']);
});

it('занятие, перенесённое в другой диапазон, не оставляет старую строку', async () => {
  const moved = '2026-12-29';
  await api.externalEvents.replaceRange('campus', { from, to, kinds: lessonKinds }, [lesson('a', to, { courseId: 'c' })]);
  await api.externalEvents.replaceRange('campus', { from: moved, to: moved, kinds: lessonKinds }, [
    lesson('a', moved, { courseId: 'c', title: 'Другое название' }),
  ]);
  expect(await api.externalEvents.list({ from, to: moved })).toMatchObject([{ date: moved }]);
});

it.each([
  ['другой вид', { kind: 'exam' }],
  ['другой курс', { courseId: 'other' }],
] as const)('занятый чужим событием id отклоняется, а не стирает его: %s', async (_name, change) => {
  await api.externalEvents.replaceRange('campus', { from, to, kinds: lessonKinds }, [lesson('a', from, { courseId: 'c' })]);
  const later = { from: '2026-12-29', to: '2026-12-29', kinds: externalEventKinds };
  await expect(
    api.externalEvents.replaceRange('campus', later, [lesson('a', later.from, { courseId: 'c', ...change })]),
  ).rejects.toThrow('занят');
  expect(await api.externalEvents.list({ from, to: later.to })).toMatchObject([{ date: from, kind: 'lecture' }]);
});

it('при любой ошибке остаётся прежний набор', async () => {
  await api.externalEvents.replaceRange('campus', { from, to, kinds: lessonKinds }, [lesson('old', from)]);
  const broken = [
    [lesson('new', from), lesson('bad', '2026-02-31')],
    [lesson('new', from), lesson('outside', '2027-01-01')],
    [lesson('new', from), lesson('exam', from, { kind: 'exam' })],
    [lesson('new', from), lesson('link', from, { url: 'javascript:alert(1)' })],
  ];
  for (const events of broken) {
    await expect(api.externalEvents.replaceRange('campus', { from, to, kinds: lessonKinds }, events)).rejects.toThrow();
  }
  await expect(api.externalEvents.replaceRange('campus', { from: to, to: from, kinds: lessonKinds }, [])).rejects.toThrow('диапазон');
  expect((await api.externalEvents.list({ from, to })).map(({ externalId }) => externalId)).toEqual(['old']);
});

it('живой запрос видит замену и очистку', async () => {
  const { result } = renderHook(() => api.useExternalEvents({ from, to, kinds: ['deadline'] }));
  await waitFor(() => expect(result.current).toEqual([]));
  await act(() => api.externalEvents.replaceRange('campus', { from, to, kinds: externalEventKinds }, campusWeek(from)));
  await waitFor(() => expect(result.current).toHaveLength(2));
  await act(() => api.externalEvents.clear('campus'));
  await waitFor(() => expect(result.current).toEqual([]));
});

it('таблица местная: не синхронизируется и ничего не ставит в очередь', async () => {
  await api.externalEvents.replaceRange('campus', { from, to, kinds: externalEventKinds }, campusWeek(from));
  expect(syncedTables).not.toContain('externalEvents');
  expect(await db.outbox.count()).toBe(0);
});
