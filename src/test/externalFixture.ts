import { addDays, startOfWeek } from '../lib/date.ts';
import type { ExternalEventInput } from '../data/schema.ts';

/** Предметы, преподаватели и аудитории выдуманы. Настоящие данные в тесты не класть. */
const lessons = [
  { day: 0, start: '09:00', end: '09:50', kind: 'lecture', course: 0 },
  { day: 0, start: '10:00', end: '10:50', kind: 'practice', course: 0 },
  { day: 1, start: '11:00', end: '12:50', kind: 'lecture', course: 1 },
  { day: 2, start: '09:00', end: '09:50', kind: 'practice', course: 2 },
  { day: 2, start: '14:00', end: '14:50', kind: 'lecture', course: 1 },
  { day: 3, start: '10:00', end: '11:50', kind: 'practice', course: 1 },
  { day: 4, start: '13:00', end: '13:50', kind: 'lecture', course: 2 },
] as const;

const courses = [
  { id: 'course-1', title: 'Основы звёздной навигации', teacher: 'Лунина А. Б.', room: 'А-101' },
  { id: 'course-2', title: 'Ғарыш тарихы', teacher: 'Кометов В. Г.', room: 'Б-202' },
  { id: 'course-3', title: 'Введение в телескопы', teacher: 'Зорина Д. Е.', room: null },
] as const;

/** Неделя занятий, два дедлайна и экзамен. `date`: любой день нужной недели. */
export function campusWeek(date: string): ExternalEventInput[] {
  const monday = startOfWeek(date);
  return [
    ...lessons.map(({ day, start, end, kind, course }): ExternalEventInput => {
      const { id, title, teacher, room } = courses[course];
      return {
        externalId: `lesson:${id}:${addDays(monday, day)}:${start}`,
        kind,
        title,
        courseId: id,
        date: addDays(monday, day),
        startTime: start,
        endTime: end,
        room,
        teachers: [teacher],
        online: room === null,
        url: room === null ? 'https://example.com/online' : null,
      };
    }),
    {
      externalId: `deadline:1:${monday}`,
      kind: 'deadline',
      title: 'Эссе о спутниках Юпитера',
      courseId: 'course-1',
      date: addDays(monday, 4),
      startTime: '23:59',
    },
    {
      externalId: `deadline:2:${monday}`,
      kind: 'deadline',
      title: 'Карта созвездий',
      courseId: 'course-3',
      date: addDays(monday, 6),
    },
    {
      externalId: `exam:1:${monday}`,
      kind: 'exam',
      title: 'Ғарыш тарихы',
      courseId: 'course-2',
      date: addDays(monday, 5),
      startTime: '10:00',
      endTime: '12:00',
      room: 'Б-202',
    },
  ];
}
