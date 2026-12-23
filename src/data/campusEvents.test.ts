import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { campusWeek } from '@/test/campusFixture';
import { createCampusEvents } from './campusEvents';
import { createDatabase, type OrbitaDatabase } from './db';
import { newId } from './ids';
import { campusEventKinds, syncedTables, type CampusEventInput } from './schema';

let db: OrbitaDatabase;
let api: ReturnType<typeof createCampusEvents>;
const [from, to] = ['2026-12-21', '2026-12-27'];
const lessonKinds = ['lecture', 'practice'] as const;

beforeEach(() => {
  db = createDatabase(`campus-${newId()}`);
  api = createCampusEvents(db);
});
afterEach(() => db.delete());

const lesson = (id: string, date: string, extra: Partial<CampusEventInput> = {}): CampusEventInput => ({
  id,
  kind: 'lecture',
  title: id,
  date,
  ...extra,
});

it('сохраняет неделю и отдаёт её по порядку: день, затем время', async () => {
  await api.campusEvents.replaceRange(from, to, campusEventKinds, campusWeek(from).reverse(), 5_000);
  const events = await api.campusEvents.list({ from, to });
  expect(events).toHaveLength(10);
  expect(events.map(({ date, startTime }) => `${date} ${startTime ?? ''}`)).toEqual(
    events.map(({ date, startTime }) => `${date} ${startTime ?? ''}`).sort(),
  );
  expect(events[0]).toMatchObject({ teachers: ['Лунина А. Б.'], status: null, updatedAt: 5_000 });
  expect(await api.campusEvents.list({ from: '2026-12-22', to: '2026-12-22' })).toHaveLength(1);
  expect(await api.campusEvents.list({ from, to, kinds: ['deadline'] })).toHaveLength(2);
});

it('replaceRange убирает исчезнувшее, не трогая другие даты и виды', async () => {
  await api.campusEvents.replaceRange(from, to, campusEventKinds, campusWeek(from));
  await api.campusEvents.replaceRange('2026-12-28', '2026-12-28', lessonKinds, [lesson('next', '2026-12-28')]);
  await api.campusEvents.replaceRange(from, to, lessonKinds, [lesson('only', '2026-12-23')]);

  expect((await api.campusEvents.list({ from, to, kinds: lessonKinds })).map(({ id }) => id)).toEqual(['only']);
  expect(await api.campusEvents.list({ from, to, kinds: ['deadline', 'exam'] })).toHaveLength(3);
  expect(await api.campusEvents.list({ from: '2026-12-28', to: '2026-12-28' })).toHaveLength(1);
});

it('перенесённый на другую дату дедлайн не остаётся в двух местах', async () => {
  const deadline = (date: string) => lesson('d', date, { kind: 'deadline' });
  await api.campusEvents.replaceRange('2026-12-01', '2026-12-10', ['deadline'], [deadline('2026-12-05')]);
  await api.campusEvents.replaceRange(from, to, ['deadline'], [deadline('2026-12-25')]);
  expect(await api.campusEvents.list({ from: '2026-12-01', to: '2026-12-31' })).toMatchObject([{ date: '2026-12-25' }]);
});

it('при любой ошибке остаётся прежний набор', async () => {
  await api.campusEvents.replaceRange(from, to, lessonKinds, [lesson('old', from)]);
  const broken = [
    [lesson('new', from), lesson('bad', '2026-02-31')],
    [lesson('new', from), lesson('outside', '2027-01-01')],
    [lesson('new', from), lesson('exam', from, { kind: 'exam' })],
    [lesson('new', from), lesson('link', from, { url: 'javascript:alert(1)' })],
  ];
  for (const events of broken) {
    await expect(api.campusEvents.replaceRange(from, to, lessonKinds, events)).rejects.toThrow();
  }
  await expect(api.campusEvents.replaceRange(to, from, lessonKinds, [])).rejects.toThrow('диапазон');
  expect((await api.campusEvents.list({ from, to })).map(({ id }) => id)).toEqual(['old']);
});

it('живой запрос видит замену и очистку', async () => {
  const { result } = renderHook(() => api.useCampusEvents({ from, to, kinds: ['deadline'] }));
  await waitFor(() => expect(result.current).toEqual([]));
  await act(() => api.campusEvents.replaceRange(from, to, campusEventKinds, campusWeek(from)));
  await waitFor(() => expect(result.current).toHaveLength(2));
  await act(() => api.campusEvents.clear());
  await waitFor(() => expect(result.current).toEqual([]));
});

it('таблица местная: не синхронизируется и ничего не ставит в очередь', async () => {
  await api.campusEvents.replaceRange(from, to, campusEventKinds, campusWeek(from));
  expect(syncedTables).not.toContain('campusEvents');
  expect(await db.outbox.count()).toBe(0);
});
