import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import { externalEvents } from '@/data';
import { deadlineEvents, scheduleEvents, type EventBatch } from './events';
import { buildLessons } from './lessons';
import { campusSources } from './page';
import { demoSite, type DemoProps } from './testing/site';

const now = new Date('2026-12-23T06:30:00Z');
const today = '2026-12-23';
const exam = { id: 'evt-2', type: 'EXAM', title: 'Ғарыш тарихы', date: '2027-01-08', startTime: '10:00:00', endTime: '12:00:00', roomNumber: 'Б-202' };
const withExam = ({ schedule }: DemoProps) => void schedule.events.push(exam);
const all = { from: '2000-01-01', to: '2100-12-31' };

function batches(change?: (props: DemoProps) => void): { deadlines: EventBatch; lessons: EventBatch } {
  const site = demoSite({ now }, change);
  const { assignments } = campusSources.assignments.parse(site['/ru/assignments']?.body ?? '');
  const { schedule } = campusSources.schedule.parse(site['/ru/schedule']?.body ?? '');
  if (!assignments?.ok || !schedule?.ok) throw new Error('Не разобрано');
  const { lessons } = buildLessons(schedule.data, today);
  return { deadlines: deadlineEvents(assignments.data.assignments, now), lessons: scheduleEvents(lessons, schedule.data, { today }) };
}
const save = ({ range, events }: EventBatch) => externalEvents.replaceRange('campus', range, events, 5_000);

afterEach(() => externalEvents.clear('campus'));

it('набор принимает настоящее хранилище, повтор ничего не удваивает', async () => {
  const { deadlines, lessons } = batches(withExam);
  await save(deadlines);
  await save(lessons);
  const first = await externalEvents.list(all);
  expect(first).toHaveLength(deadlines.events.length + lessons.events.length);
  await save(batches(withExam).deadlines);
  await save(batches(withExam).lessons);
  expect(await externalEvents.list(all)).toEqual(first);
  expect(new Set(first.map(({ kind }) => kind))).toEqual(new Set(['lecture', 'practice', 'exam', 'deadline']));
});

it('срок: день и время Алматы, состояние, задание без срока не попадает', () => {
  const { range, events } = batches().deadlines;
  expect(range.kinds).toEqual(['deadline']);
  expect(events).toHaveLength(11);
  expect(events[0]).toEqual({
    externalId: 'deadline:asg-1',
    kind: 'deadline',
    title: 'Эссе о спутниках Юпитера',
    courseId: 'crs-nav',
    date: today,
    startTime: '23:59',
    endTime: null,
    url: 'https://campus.example.edu/ru/assignments',
    status: 'OPEN',
  });
  expect(events.map(({ status }) => status)).toEqual(['OPEN', 'OPEN', 'OPEN', 'SUBMITTED', 'GRADED', 'RETURNED', 'CLOSED', 'NO_SUBMISSION', 'OPEN', 'OPEN', 'OPEN']);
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
  const shorter = batches(({ schedule }) => Object.values(schedule.meetingDates).forEach((dates) => dates.splice(-2)));
  await save(shorter.lessons);
  const after = await externalEvents.list(all);
  expect(after).toHaveLength(before.length - 14);
  expect(after.some(({ externalId }) => externalId === 'old')).toBe(true);
});

it('полночь записывается 23:59 предыдущего дня, на границе месяца и года тоже', async () => {
  const cases = { '2026-12-23T19:00:00Z': '2026-12-23', '2026-11-30T19:00:00Z': '2026-11-30', '2026-12-31T19:00:00.000Z': '2026-12-31' };
  for (const [deadline, date] of Object.entries(cases)) {
    await save(batches(({ assignments }) => Object.assign(assignments.assignments[0] ?? {}, { deadline })).deadlines);
    const rows = await externalEvents.list({ ...all, kinds: ['deadline'] });
    expect(rows.filter(({ externalId }) => externalId === 'deadline:asg-1'), deadline).toMatchObject([{ date, startTime: '23:59', endTime: '24:00' }]);
  }
});

it('не назначенное владельцу не становится сроком', () => {
  expect(batches().deadlines.events.some(({ externalId }) => externalId === 'deadline:asg-13')).toBe(false);
});

it('экзамен берётся из событий расписания, незнакомый тип занятия не пропадает', () => {
  const { events } = batches((props) => {
    Object.assign(props.schedule.sections[0] ?? {}, { activityType: 'STARGAZING' });
    withExam(props);
  }).lessons;
  expect(events.filter(({ kind }) => kind === 'exam')).toMatchObject([{ externalId: 'exam:evt-2', date: '2027-01-08', startTime: '10:00', endTime: '12:00', room: 'Б-202' }]);
  expect(events.filter(({ externalId }) => externalId.startsWith('lesson:mtg-1:')).map(({ kind }) => kind)).toEqual(Array(10).fill('practice'));
});

it('дата вне разумных границ не ломает замену', async () => {
  const { deadlines } = batches(({ assignments }) => Object.assign(assignments.assignments[0] ?? {}, { deadline: '9999-12-31T00:00:00Z' }));
  expect(deadlines.events).toHaveLength(10);
  await expect(save(deadlines)).resolves.toBeUndefined();
});
