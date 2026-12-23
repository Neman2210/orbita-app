import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import { externalEvents } from '@/data';
import { deadlineEvents, scheduleEvents, type EventBatch } from './events';
import { buildLessons } from './lessons';
import { campusSources } from './page';
import { demoSite, type DemoProps } from './testing/site';

const now = new Date('2026-12-23T06:30:00Z');
const today = '2026-12-23';
const all = { from: '2000-01-01', to: '2100-12-31' };

function batches(change?: (props: DemoProps) => void): { deadlines: EventBatch; lessons: EventBatch } {
  const site = demoSite({ now }, change);
  const { assignments } = campusSources.assignments.parse(site['/ru/assignments']?.body ?? '');
  const { schedule } = campusSources.schedule.parse(site['/ru/schedule']?.body ?? '');
  if (!assignments?.ok || !schedule?.ok) throw new Error('Не разобрано');
  const { lessons } = buildLessons(schedule.data, { today });
  return { deadlines: deadlineEvents(assignments.data.assignments, now), lessons: scheduleEvents(lessons, schedule.data, { today }) };
}
const save = ({ range, events }: EventBatch) => externalEvents.replaceRange('campus', range, events, 5_000);

afterEach(() => externalEvents.clear('campus'));

it('набор принимает настоящее хранилище, повтор ничего не удваивает', async () => {
  const { deadlines, lessons } = batches();
  await save(deadlines);
  await save(lessons);
  const first = await externalEvents.list(all);
  expect(first).toHaveLength(deadlines.events.length + lessons.events.length);
  await save(batches().deadlines);
  await save(batches().lessons);
  expect(await externalEvents.list(all)).toEqual(first);
  expect(new Set(first.map(({ kind }) => kind))).toEqual(new Set(['lecture', 'practice', 'exam', 'deadline']));
});

it('срок: день и время Алматы, состояние, задание без срока не попадает', () => {
  const { range, events } = batches().deadlines;
  expect(range.kinds).toEqual(['deadline']);
  expect(events).toHaveLength(10);
  expect(events[0]).toEqual({
    externalId: 'deadline:asg-1',
    kind: 'deadline',
    title: 'Эссе о спутниках Юпитера',
    courseId: 'crs-nav',
    date: today,
    startTime: '23:59',
    url: 'https://campus.example.edu/ru/assignments',
    status: 'OPEN',
  });
  expect(events.map(({ status }) => status)).toEqual(['OPEN', 'OPEN', 'OPEN', 'SUBMITTED', 'GRADED', 'RETURNED', 'CLOSED', 'NO_SUBMISSION', 'OPEN', 'OPEN']);
});

it('перенесённый и исчезнувший срок не оставляет следов', async () => {
  await save(batches().deadlines);
  const moved = batches(({ assignments: { assignments } }) => {
    Object.assign(assignments[0] ?? {}, { deadline: new Date('2027-03-01T18:59:00Z') });
    assignments.splice(1, 1);
  });
  await save(moved.deadlines);
  const rows = await externalEvents.list(all);
  expect(rows.filter(({ externalId }) => externalId === 'deadline:asg-1')).toMatchObject([{ date: '2027-03-01' }]);
  expect(rows.some(({ externalId }) => externalId === 'deadline:asg-2')).toBe(false);
});

it('укороченный семестр убирает лишние занятия, прошлый период остаётся', async () => {
  await externalEvents.replaceRange('campus', { from: '2026-05-01', to: '2026-05-01', kinds: ['lecture'] }, [{ externalId: 'old', kind: 'lecture', title: 'Прошлое', date: '2026-05-01' }]);
  await save(batches().lessons);
  const before = await externalEvents.list(all);
  const shorter = batches(({ schedule }) => schedule.sections.forEach((section) => section.meetingDates.splice(-2)));
  await save(shorter.lessons);
  const after = await externalEvents.list(all);
  expect(after).toHaveLength(before.length - 14);
  expect(after.some(({ externalId }) => externalId === 'old')).toBe(true);
});

it('экзамен берётся из событий расписания, незнакомый тип занятия не пропадает', () => {
  const { events } = batches(({ schedule }) => Object.assign(schedule.sections[0] ?? {}, { activityType: 'STARGAZING' })).lessons;
  expect(events.filter(({ kind }) => kind === 'exam')).toMatchObject([{ externalId: 'exam:evt-2', date: '2027-01-08', startTime: '10:00', endTime: '12:00', room: 'Б-202' }]);
  expect(events.filter(({ externalId }) => externalId.startsWith('lesson:sec-1:')).every(({ kind }) => kind === 'practice')).toBe(true);
});

it('дата вне разумных границ не ломает замену', async () => {
  const { deadlines } = batches(({ assignments }) => Object.assign(assignments.assignments[0] ?? {}, { deadline: '9999-12-31T00:00:00Z' }));
  expect(deadlines.events).toHaveLength(9);
  await expect(save(deadlines)).resolves.toBeUndefined();
});
