import { addDays, startOfWeek } from '../../../../lib/date.ts';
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
  { id: 'crs-nav', code: 'NAV 101', title: 'Основы звёздной навигации', titleKk: 'Жұлдызды навигация негіздері', titleEn: 'Basics of Star Navigation', teacher: 'Лунина А. Б.', room: 'А-101' },
  { id: 'crs-his', code: 'HIS 110', title: 'Ғарыш тарихы', titleKk: 'Ғарыш тарихы', titleEn: 'History of Space', teacher: 'Кометов В. Г.', room: 'Б-202' },
  { id: 'crs-tel', code: 'TEL 205', title: 'Введение в телескопы 🔭', titleKk: 'Телескоптарға кіріспе', titleEn: null, teacher: 'Зорина Д. Е.', room: 'В-303' },
  { id: 'crs-map', code: 'MAP 120', title: 'Картография Марса', titleKk: null, titleEn: null, teacher: 'Орбитов Ж. З.', room: null },
] as const;

const timetable = [
  { course: 0, type: 'LECTURE', day: 'MONDAY', start: '09:00:00', end: '10:50:00' },
  { course: 0, type: 'PRACTICE', day: 'WEDNESDAY', start: '11:10:00', end: '12:50:00' },
  { course: 1, type: 'LECTURE', day: 'TUESDAY', start: '10:00:00', end: '11:50:00' },
  { course: 1, type: 'PRACTICE', day: 'THURSDAY', start: '14:00:00', end: '14:50:00' },
  { course: 2, type: 'LECTURE', day: 'WEDNESDAY', start: '09:00:00', end: '10:50:00' },
  { course: 2, type: 'PRACTICE', day: 'FRIDAY', start: '13:00:00', end: '14:50:00', everyOtherWeek: true },
  { course: 3, type: 'LECTURE', day: 'SATURDAY', start: '16:00:00', end: '17:50:00' },
] as const;

const weekdays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'] as const;
const termKey = (termNo: number) => `2026-2027~${termNo}`;

/** Свойства страниц до упаковки в поток. Меняй их в тесте, чтобы сломать что-то одно. */
export function demoProps(now: Date) {
  const { at, date: today } = almatyClock(now);
  const monday = startOfWeek(today);
  // Десять недель, как в триместре.
  const term = { from: addDays(monday, -28), to: addDays(monday, 41) };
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
    lockReasons: [] as { code: string; message?: string }[],
    myReturnComment: null as string | null,
    myReturnedAt: null as Date | null,
    priorAttempt: null as object | null,
    ...extra,
  });

  const lessonDates = ({ day, ...slot }: (typeof timetable)[number]) => {
    const dates: string[] = [];
    const step = 'everyOtherWeek' in slot ? 14 : 7;
    for (let date = addDays(term.from, weekdays.indexOf(day)); date <= term.to; date = addDays(date, step))
      if (date < holiday.from || date > holiday.to) dates.push(date);
    return dates;
  };

  const meetingDates = Object.fromEntries(timetable.map((slot, index) => [`mtg-${index + 1}`, lessonDates(slot)]));
  const upcoming = timetable
    .flatMap((slot, index) => (meetingDates[`mtg-${index + 1}`] ?? []).map((date) => ({ slot, startsAt: new Date(almatyTime(date, slot.start.slice(0, 5))) })))
    .filter(({ startsAt }) => startsAt.getTime() > at)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
  const wednesday = addDays(monday, 2);
  const next = upcoming && {
    courseTitle: courses[upcoming.slot.course].title,
    activityType: upcoming.slot.type,
    day: upcoming.slot.day,
    dayOfWeek: upcoming.slot.day,
    startTime: upcoming.slot.start,
    endTime: upcoming.slot.end,
    startsAt: upcoming.startsAt.toISOString(),
  };

  return {
    assignments: {
      assignments: [
        assignment(1, 0, 'Эссе о спутниках Юпитера', moment(0, '23:59')),
        assignment(2, 2, 'Карта созвездий', moment(3, '18:00')),
        assignment(3, 1, 'Ғарышкерлер туралы баяндама', moment(6, '23:59')),
        assignment(4, 3, 'Рельеф кратера', null),
        assignment(5, 0, 'Расчёт орбиты', moment(-4, '23:59'), { mySubmissionStatus: 'SUBMITTED' }),
        assignment(6, 1, 'Хронология запусков', moment(-12, '23:59'), { mySubmissionStatus: 'GRADED', windowClosed: true, noSubmissionRequired: true }),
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
          lockReasons: [{ code: 'NOT_OPEN_YET', message: 'Сначала сдайте «Чистка линзы»' }],
        }),
        // Полночь: срок кончается вместе с предыдущим днём.
        assignment(12, 3, 'Легенда карты', moment(5, '00:00')),
        // Выдано по списку, в котором владельца нет.
        assignment(13, 1, 'Пересдача викторины', moment(1, '23:59'), { lockReasons: [{ code: 'NOT_IN_LIST' }] }),
      ],
      courses: courses.map(({ id, code, title, titleKk, titleEn }) => ({ id, code, title, titleKk, titleEn })),
      periods: [
        { academicYear: '2026-2027', termNo: 1, key: termKey(1) },
        { academicYear: '2026-2027', termNo: 2, key: termKey(2) },
      ],
      coursePeriods: Object.fromEntries(courses.map(({ id }) => [id, [termKey(2)]])) as Record<string, string[]>,
      initialTerm: termKey(2),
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
            { id: `mtg-${index + 1}`, day: slot.day, startTime: slot.start, endTime: slot.end, roomNumber: room, online: false },
          ],
        };
      }),
      meetingDates,
      next: next ?? null,
      timeslots: [
        { startTime: '09:00:00', endTime: '10:50:00' },
        { startTime: '11:10:00', endTime: '12:50:00' },
      ],
      // На сайте список пока пуст, форма записей неизвестна. Свои примеры тест добавляет сам.
      events: [] as object[],
      termStart: term.from,
      termEnd: term.to,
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
            { id: 'les-1', courseTitle: courses[1].title, date: addDays(monday, 1), startTime: '10:00:00', endTime: '11:50:00', roomNumber: 'Б-202', online: false, status: 'PRESENT' },
            { id: 'les-2', courseTitle: courses[0].title, date: monday, startTime: '09:00:00', endTime: '10:50:00', roomNumber: 'А-105', online: false, status: 'ABSENT' },
            { id: 'les-3', courseTitle: courses[2].title, date: wednesday, startTime: '09:00:00', endTime: '10:50:00', roomNumber: null, online: true, status: null },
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
