import { addDays, startOfWeek, weekdayOf } from '../../../../lib/date.ts';
import { almatyClock, almatyTime } from '../time.ts';
import { buildFlightPage, type FlightOptions } from './flight.ts';

/**
 * Выдуманный кампус: страницы и JSON того же вида, что у сайта. Люди, предметы, аудитории и номера
 * придуманы. Для модульных тестов и e2e, в приложение не попадает.
 */

const origin = 'https://campus.example.edu';

export interface DemoOptions extends FlightOptions {
  /** «Сейчас» выдуманного кампуса. Все даты считаются от него. */
  now: Date;
}

const courses = [
  { id: 'crs-nav', code: 'NAV 101', title: 'Основы звёздной навигации', teacher: 'Лунина А. Б.', room: 'А-101' },
  { id: 'crs-his', code: 'HIS 110', title: 'Ғарыш тарихы', teacher: 'Кометов В. Г.', room: 'Б-202' },
  { id: 'crs-tel', code: 'TEL 205', title: 'Введение в телескопы 🔭', teacher: 'Зорина Д. Е.', room: 'В-303' },
  { id: 'crs-map', code: 'MAP 120', title: 'Картография Марса', teacher: 'Орбитов Ж. З.', room: null },
] as const;

const timetable = [
  { course: 0, type: 'LECTURE', day: 1, start: '09:00', end: '10:50' },
  { course: 0, type: 'PRACTICE', day: 3, start: '11:00', end: '12:50' },
  { course: 1, type: 'LECTURE', day: 2, start: '10:00', end: '11:50' },
  { course: 1, type: 'PRACTICE', day: 4, start: '14:00', end: '14:50' },
  { course: 2, type: 'LECTURE', day: 3, start: '09:00', end: '10:50' },
  { course: 2, type: 'PRACTICE', day: 5, start: '13:00', end: '14:50', everyOtherWeek: true },
  { course: 3, type: 'LECTURE', day: 4, start: '16:00', end: '17:50' },
] as const;

/** Свойства страниц до упаковки в поток. Меняй их в тесте, чтобы сломать что-то одно. */
export function demoProps(now: Date) {
  const { at, date: today } = almatyClock(now);
  const monday = startOfWeek(today);
  const term = { from: addDays(monday, -70), to: addDays(monday, 41) };
  const holiday = { from: addDays(monday, 8), to: addDays(monday, 9) };
  /** Дата и время в Алматы через `days` дней от сегодня. */
  const moment = (days: number, time: string) => new Date(almatyTime(addDays(today, days), time));
  const ago = (hours: number) => new Date(at - hours * 3_600_000);

  const assignment = (id: number, course: number, title: string, deadline: Date | null, extra: object = {}) => ({
    id: `asg-${id}`,
    courseId: courses[course]?.id,
    title,
    status: 'PUBLISHED',
    deadline,
    availableFrom: moment(-20, '09:00'),
    availableUntil: null as Date | null,
    windowClosed: false,
    mySubmissionStatus: null as string | null,
    noSubmissionRequired: false,
    lockReasons: [] as string[],
    myReturnComment: null as string | null,
    myReturnedAt: null as Date | null,
    priorAttempt: null as object | null,
    ...extra,
  });

  const lessonDates = ({ day, ...slot }: (typeof timetable)[number]) => {
    const dates: string[] = [];
    const step = 'everyOtherWeek' in slot ? 14 : 7;
    for (let date = addDays(term.from, day - weekdayOf(term.from)); date <= term.to; date = addDays(date, step))
      if (date < holiday.from || date > holiday.to) dates.push(date);
    return dates;
  };

  return {
    assignments: {
      assignments: [
        assignment(1, 0, 'Эссе о спутниках Юпитера', moment(0, '23:59')),
        assignment(2, 2, 'Карта созвездий', moment(3, '18:00')),
        assignment(3, 1, 'Ғарышкерлер туралы баяндама', moment(6, '23:59')),
        assignment(4, 3, 'Рельеф кратера', null),
        assignment(5, 0, 'Расчёт орбиты', moment(-4, '23:59'), { mySubmissionStatus: 'SUBMITTED' }),
        assignment(6, 1, 'Хронология запусков', moment(-12, '23:59'), { mySubmissionStatus: 'GRADED' }),
        assignment(7, 2, 'Чистка линзы', moment(2, '12:00'), {
          myReturnComment: 'Добавьте фотографии',
          myReturnedAt: ago(20),
          priorAttempt: { number: 1 },
        }),
        assignment(8, 3, 'Старый маршрут', moment(-9, '23:59'), { windowClosed: true, status: 'CLOSED' }),
        assignment(9, 0, 'Прочитать главу 3', moment(5, '09:00'), { noSubmissionRequired: true }),
        assignment(10, 1, 'Викторина', moment(-1, '23:59')),
        assignment(11, 2, 'Итоговый проект', moment(20, '23:59'), {
          availableFrom: moment(10, '09:00'),
          lockReasons: ['Сначала сдайте «Чистка линзы»'],
        }),
      ],
      courses: courses.map(({ id, code, title }) => ({ id, code, title })),
      periods: [
        { id: 'term-0', title: 'Прошлый триместр', startDate: addDays(term.from, -90), endDate: addDays(term.from, -8) },
        { id: 'term-1', title: 'Текущий триместр', startDate: term.from, endDate: term.to },
      ],
      coursePeriods: Object.fromEntries(courses.map(({ id }) => [id, 'term-1'])),
      initialTerm: 'term-1',
    },
    home: {
      announcements: {
        ok: true,
        unread: 2,
        items: [
          {
            id: 'ann-1',
            title: 'Ночь наблюдений переносится',
            titleKk: 'Бақылау түні ауыстырылды',
            titleEn: null,
            body: 'Из-за облаков встречаемся **в пятницу**.\n\n- возьмите тёплую одежду\n- [карта площадки](https://example.com/map)\n\nВопросы: [почта](mailto:sky@example.com)',
            bodyFormat: 'MARKDOWN',
            publishedAt: ago(3),
            pinned: true,
            important: true,
            read: false,
            createdByName: 'Лунина А. Б.',
            courses: [{ id: 'crs-tel', title: 'Введение в телескопы 🔭' }],
            attachments: [{ id: 'f1', fileName: 'план.pdf', url: '/api/files/f1', size: 12_000 }],
          },
          {
            id: 'ann-2',
            title: 'Правила лаборатории',
            titleKk: null,
            titleEn: null,
            // Длинный текст уходит в отдельную запись потока с длиной в байтах.
            body: `## Главное\n\n${'Не трогайте зеркало руками. Айнаға қол тигізбеңіз. ✨ '.repeat(40)}`,
            bodyFormat: 'MARKDOWN',
            publishedAt: ago(50),
            pinned: false,
            important: false,
            read: true,
            createdByName: null,
            courses: [],
            attachments: [],
          },
        ],
      },
      observations: [
        { type: 'DEADLINES_SOON', messageRu: 'Сегодня срок у одного задания', link: '/ru/assignments', createdAt: ago(5), seen: false },
        { type: 'GRADE_DROP', messageRu: 'Средний балл стал ниже', link: '/ru/grades', createdAt: ago(80), seen: true },
      ],
    },
    schedule: {
      sections: timetable.map((slot, index) => {
        const { id, title, teacher, room } = courses[slot.course];
        return {
          id: `sec-${index + 1}`,
          courseId: id,
          courseTitle: title,
          activityType: slot.type,
          instructorNames: [teacher],
          meetings: [
            { id: `mtg-${index + 1}`, day: slot.day, startTime: slot.start, endTime: slot.end, roomNumber: room, online: room === null },
          ],
          meetingDates: lessonDates(slot),
        };
      }),
      next: null,
      timeslots: [
        { startTime: '09:00', endTime: '10:50' },
        { startTime: '11:00', endTime: '12:50' },
      ],
      events: [
        { id: 'evt-1', type: 'HOLIDAY', title: 'День звездочёта', startDate: holiday.from, endDate: holiday.to },
        { id: 'evt-2', type: 'EXAM', title: 'Ғарыш тарихы', date: addDays(monday, 18), startTime: '10:00', endTime: '12:00', roomNumber: 'Б-202' },
      ],
    },
    grades: {
      courseGrades: courses.map(({ id, code, title }, index) => ({
        courseId: id,
        courseCode: code,
        courseTitle: title,
        componentScores: [
          { code: 'HW', name: 'Домашние работы', kind: 'CURRENT', isExam: false, weightPct: 60, scorePct: index === 3 ? 0 : 91.5 - index * 14, hasGradedElements: index !== 3 },
          { code: 'EX', name: 'Экзамен', kind: 'EXAM', isExam: true, weightPct: 40, scorePct: 0, hasGradedElements: false },
        ],
        totalPct: index === 3 ? 0 : 91.5 - index * 14,
        letterGrade: ['A', 'B', 'C', 'F'][index],
        gpaValue: [4, 3, 2, 0][index],
        admissionRatingPct: index === 3 ? 0 : 91.5 - index * 14,
        admissionThresholdPct: 50,
        admitted: index !== 3,
        status: 'IN_PROGRESS',
      })),
    },
    attendance: {
      courses: courses.map(({ id, title }, index) => ({
        courseId: id,
        courseTitle: title,
        ratePct: [100, 87.5, 72, 0][index],
        present: [20, 14, 13, 0][index],
        absent: [0, 2, 4, 0][index],
        late: [1, 0, 1, 0][index],
        attendanceThresholdPct: 70,
        missesLeft: [6, 4, 1, 7][index],
      })),
      lessons: {
        ok: true,
        data: {
          lessons: [
            { id: 'les-1', courseTitle: courses[0].title, date: addDays(today, -1), startTime: '09:00', endTime: '10:50', roomNumber: 'А-101', status: 'PRESENT' },
            { id: 'les-2', courseTitle: courses[1].title, date: addDays(today, -2), startTime: '10:00', endTime: '11:50', roomNumber: 'Б-202', status: 'ABSENT' },
          ],
        },
      },
    },
    notifications: {
      unread: 2,
      items: [
        { id: 912, type: 'GRADE_POSTED', title: 'Новая оценка', message: 'Хронология запусков: 92', objectType: 'ASSIGNMENT', objectId: 'asg-6', read: false, createdAt: ago(1) },
        { id: 911, type: 'COMET_VISIBLE', title: 'Комета видна', message: 'Новый вид уведомления', objectType: null, objectId: null, read: false, createdAt: ago(7) },
        { id: 910, type: 'SCHEDULE_PUBLISHED', title: 'Расписание обновлено', message: '', objectType: 'SCHEDULE', objectId: null, read: true, createdAt: ago(30) },
      ],
    },
  };
}

export type DemoProps = ReturnType<typeof demoProps>;

export interface DemoResponse {
  ok: true;
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
}

const respond = (path: string, body: string, contentType = 'text/html; charset=utf-8'): DemoResponse => ({
  ok: true,
  status: 200,
  finalUrl: `${origin}${path}`,
  contentType,
  body,
});

/** Ответ страницы, когда сессия истекла: статус 200, но адрес уже другой. */
export const expiredResponse = (): DemoResponse =>
  respond('/ru/auth/clear?next=/login', '<!DOCTYPE html><html><body>Вход</body></html>');

/** Ответ `/api/*` без сессии. */
export const unauthorizedResponse = (path: string): DemoResponse => ({
  ...respond(path, '{"error":"Unauthorized"}', 'application/json'),
  status: 401,
});

export const queueResponse = (path: string): DemoResponse =>
  respond(`/__queue?next=${encodeURIComponent(path)}`, '<!DOCTYPE html><html><body>Очередь</body></html>');

/** Все ответы по адресам. `change` правит данные перед сборкой. */
export function demoSite({ now, ...options }: DemoOptions, change: (props: DemoProps) => void = () => undefined): Record<string, DemoResponse> {
  const props = demoProps(now);
  change(props);
  const page = (path: string, value: unknown, seed: number) =>
    respond(path, buildFlightPage(value, { ...options, seed: (options.seed ?? 1) * 10 + seed }));
  const pages = [
    page('/ru', props.home, 1),
    page('/ru/assignments', props.assignments, 2),
    page('/ru/schedule', props.schedule, 3),
    page('/ru/grades', props.grades, 4),
    page('/ru/attendance', props.attendance, 5),
    respond('/api/notifications?lang=ru&limit=50', JSON.stringify(props.notifications), 'application/json'),
    respond('/api/notifications/count', JSON.stringify({ unread: props.notifications.unread }), 'application/json'),
  ];
  return Object.fromEntries(pages.map((response) => [response.finalUrl.slice(origin.length), response]));
}

/** Замена `getPlatform().campus.get` для тестов. Незнакомый адрес отвечает 404. */
export function demoGet(site: Readonly<Record<string, DemoResponse>>): (path: string) => Promise<DemoResponse> {
  return (path) => Promise.resolve(site[path] ?? { ...respond(path, ''), status: 404 });
}
