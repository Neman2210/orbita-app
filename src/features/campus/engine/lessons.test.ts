import { describe, expect, it } from 'vitest';
import { weekdayOf } from '@/lib/date';
import { buildLessons, lessonLength, nextLesson, type LessonOptions } from './lessons';
import { campusSources } from './page';
import { buildFlightPage } from './testing/flight';
import { demoProps } from './testing/site';

const now = new Date('2026-12-23T06:30:00Z');
const today = '2026-12-23';

function parse(props: unknown) {
  const result = campusSources.schedule.parse(buildFlightPage(props)).schedule;
  if (!result?.ok) throw new Error('Расписание не разобрано');
  return result;
}
const plan = (props: unknown, options: Partial<LessonOptions> = {}) => buildLessons(parse(props).data, { today, ...options });

const meeting = (extra: object = {}) => ({ id: 'm1', day: 'MONDAY', startTime: '09:00', endTime: '09:50', ...extra });
const section = (extra: object = {}) => ({ id: 's1', courseTitle: 'Курс', activityType: 'LECTURE', meetings: [meeting()], ...extra });
const dates = (props: unknown, options?: Partial<LessonOptions>) => plan(props, options).lessons.map(({ date }) => date);

describe('занятия по датам', () => {
  it('выдуманный семестр: праздник, чётность, преподаватель, аудитория', () => {
    const { lessons, exact, unplaced } = plan(demoProps(now).schedule);
    expect({ exact, unplaced }).toEqual({ exact: true, unplaced: 0 });
    // Неделя праздника: 29 и 30 декабря выходные.
    expect(lessons.some(({ date }) => date === '2026-12-29' || date === '2026-12-30')).toBe(false);
    const practice = lessons.filter(({ title, type }) => title.startsWith('Введение') && type === 'practice');
    expect(practice.length).toBe(8);
    expect(lessons.find(({ date }) => date === today)).toEqual({
      id: 'lesson:sec-5:mtg-5:2026-12-23',
      courseId: 'crs-tel',
      title: 'Введение в телескопы 🔭',
      type: 'lecture',
      date: today,
      startTime: '09:00',
      endTime: '10:50',
      room: 'В-303',
      teachers: ['Зорина Д. Е.'],
      online: false,
      url: null,
    });
    expect(new Set(lessons.map(({ id }) => id)).size).toBe(lessons.length);
  });

  it('даты в любом разумном виде дают одно и то же', () => {
    const expected = ['2026-12-21', '2027-01-11'];
    const two = section({ id: 's2', courseTitle: 'Другой', meetings: [meeting({ id: 'm2', day: 2 })] });
    const variants: Record<string, unknown> = {
      'в группе': { sections: [section({ meetingDates: expected })] },
      'моменты UTC': { sections: [section({ meetingDates: ['2026-12-20T19:00:00Z', '2027-01-11T00:00:00.000Z'] })] },
      'в занятии': { sections: [section({ meetings: [meeting({ meetingDates: expected })] })] },
      'записи с отменой': { sections: [section({ meetingDates: [...expected.map((date) => ({ date })), { date: '2026-12-28', cancelled: true }] })] },
      'общий список дней': { sections: [section()], meetingDates: ['2026-12-21', '2026-12-22', '2027-01-11'] },
      'таблица по группам': { sections: [section(), two], meetingDates: { s1: expected, s2: [] } },
      'таблица по занятиям': { sections: [section(), two], meetingDates: { m1: expected, m2: [] } },
      'таблица по датам': { sections: [section()], meetingDates: { '2026-12-21': ['s1'], '2027-01-11': [{ meetingId: 's1' }] } },
      'записи с номером группы': { sections: [section()], meetingDates: expected.map((date) => ({ date, sectionId: 's1' })) },
    };
    for (const [name, props] of Object.entries(variants)) {
      const { lessons, exact } = plan(props);
      expect(lessons.map(({ title, date }) => [title, date]), name).toEqual(expected.map((date) => ['Курс', date]));
      expect(exact, name).toBe(true);
    }
  });

  it('перенос на другой день недели', () => {
    const moved = ['2026-12-21', '2026-12-26'];
    expect(dates({ sections: [section({ meetingDates: moved })] })).toEqual(moved);
    const twice = [meeting(), meeting({ id: 'm2', day: 'WEDNESDAY' })];
    expect(plan({ sections: [section({ meetings: twice, meetingDates: moved })] })).toMatchObject({ lessons: [{ date: '2026-12-21' }], unplaced: 1 });
  });

  it('праздник сильнее даты, а незнакомый вид события ни на что не влияет', () => {
    const props = (type: string) => ({ sections: [section({ meetingDates: ['2026-12-21', '2026-12-28'] })], events: [{ type, title: 'Событие', startDate: '2026-12-27', endDate: '2026-12-31' }] });
    expect(dates(props('HOLIDAY'))).toEqual(['2026-12-21']);
    expect(dates(props('OPEN_DAY'))).toEqual(['2026-12-21', '2026-12-28']);
  });

  it('пустые даты у одной группы это нет занятий, у всех сразу это дат ещё нет', () => {
    const other = section({ id: 's2', courseTitle: 'Другой', meetings: [meeting({ id: 'm2' })], meetingDates: ['2026-12-28'] });
    expect(plan({ sections: [section({ meetingDates: [] }), other] })).toMatchObject({ exact: true, lessons: [{ title: 'Другой' }] });
    expect(plan({ sections: [section({ meetingDates: [] })] }).exact).toBe(false);
  });

  it('незнакомая форма дат отмечается в отчёте, расписание остаётся', () => {
    const props = { sections: [section({ meetingDates: 'каждый понедельник' })] };
    expect(parse(props).report.problems).toEqual(['meetingDates']);
    expect(plan(props)).toMatchObject({ exact: false });
  });
});

describe('занятия без дат', () => {
  it('по дню недели в границах периода и без праздников', () => {
    const props = { sections: [section()], events: [{ type: 'HOLIDAY', title: 'Праздник', date: '2026-12-28' }] };
    const result = plan(props, { term: { from: '2026-12-16', to: '2027-01-11' } });
    expect(result.exact).toBe(false);
    expect(result.lessons.map(({ date }) => date)).toEqual(['2026-12-21', '2027-01-04', '2027-01-11']);
  });

  it('границы группы сужают период, а без границ берутся четыре недели', () => {
    expect(dates({ sections: [section({ startDate: '2027-01-01', endDate: '2027-01-05' })] }, { term: { from: '2026-12-01', to: '2027-02-01' } })).toEqual(['2027-01-04']);
    expect(dates({ sections: [section()] })).toEqual(['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18']);
  });

  it('странные границы не разворачиваются в тысячи занятий', () => {
    expect(dates({ sections: [section({ startDate: '1900-01-01', endDate: '2999-01-01' })] }).length).toBeLessThan(60);
    expect(dates({ sections: [section({ startDate: '2027-01-01', endDate: '2026-01-01' })] })).toEqual([]);
  });

  it('все дни недели попадают в свой день', () => {
    const props = { sections: [1, 2, 3, 4, 5, 6, 7].map((day) => section({ id: `s${day}`, meetings: [meeting({ id: `m${day}`, day })] })) };
    for (const { id, date } of plan(props).lessons) expect(id).toContain(`:m${weekdayOf(date)}:`);
  });
});

describe('поля занятия', () => {
  it('одно испорченное занятие не роняет группу, а все сразу это смена формата', () => {
    const result = parse({ sections: [section({ meetings: [meeting(), meeting({ id: 'm2', startTime: 'утром' }), meeting({ id: 'm3', day: 'когда-нибудь' })] })] });
    expect(result.report).toMatchObject({ skipped: 2, problems: ['meetings[].startTime', 'meetings[].day'] });
    expect(result.data.sections[0]?.meetings).toHaveLength(1);
    const broken = campusSources.schedule.parse(buildFlightPage({ sections: [section({ meetings: [{ weekday: 1, from: '09:00' }] })] })).schedule;
    expect(broken).toMatchObject({ ok: false, missing: ['meetings'] });
  });

  it('пустое расписание это не ошибка', () => {
    expect(parse({ sections: [] }).data.sections).toEqual([]);
  });

  it('тип, конец в полночь, онлайн-ссылка, поля от группы', () => {
    const props = {
      sections: [
        section({
          activityType: 'LAB',
          instructorNames: 'Лунина А. Б., Кометов В. Г.',
          roomNumber: 101,
          meetingDates: ['2026-12-21'],
          meetings: [meeting({ startTime: '1970-01-01T22:10:00.000Z', endTime: '00:00', online: true, meetingUrl: 'https://example.com/room' })],
        }),
      ],
    };
    const [lesson] = plan(props).lessons;
    expect(lesson).toMatchObject({ type: 'practice', startTime: '22:10', endTime: '24:00', room: '101', online: true, url: 'https://example.com/room', teachers: ['Лунина А. Б.', 'Кометов В. Г.'] });
    expect(lesson && lessonLength(lesson)).toBe(110);
  });

  it('без номеров id всё равно стабильны и не совпадают', () => {
    const bare = { courseTitle: 'Курс', courseId: 'c1', activityType: 'LECTURE', meetingDates: ['2026-12-21'] };
    const props = { sections: [{ ...bare, meetings: [{ day: 1, startTime: '09:00' }, { day: 1, startTime: '11:00' }, { day: 1, startTime: '11:00', roomNumber: 'Б' }] }] };
    const ids = plan(props).lessons.map(({ id }) => id);
    expect(ids).toEqual(['lesson:c1:LECTURE:1-09:00:2026-12-21', 'lesson:c1:LECTURE:1-11:00:2026-12-21', 'lesson:c1:LECTURE:1-11:00:2026-12-21:2']);
    expect(plan(props).lessons.map(({ id }) => id)).toEqual(ids);
  });
});

describe('ближайшее занятие', () => {
  const lessons = [
    { date: today, startTime: '09:00', endTime: '10:50' },
    { date: today, startTime: '23:30', endTime: '24:00' },
    { date: '2026-12-24', startTime: '09:00', endTime: null },
  ];
  const at = (time: string) => nextLesson(lessons, new Date(`${time}+05:00`));

  it('идёт, следующее, через полночь, ничего', () => {
    expect(at('2026-12-23T08:15:00')).toMatchObject({ state: 'next', minutes: 45, lesson: lessons[0] });
    expect(at('2026-12-23T09:00:00')).toMatchObject({ state: 'now', minutes: 110 });
    expect(at('2026-12-23T10:50:00')).toMatchObject({ state: 'next', minutes: 760, lesson: lessons[1] });
    expect(at('2026-12-23T23:59:30')).toMatchObject({ state: 'now', minutes: 1 });
    expect(at('2026-12-24T00:00:00')).toMatchObject({ state: 'next', minutes: 540, lesson: lessons[2] });
    expect(at('2026-12-24T09:59:00')).toMatchObject({ state: 'now', minutes: 1 });
    expect(at('2026-12-24T10:00:00')).toBeNull();
  });

  it('при наложении показывает начавшееся позже, а без времени пропускает', () => {
    const overlap = [{ date: today, startTime: '09:00', endTime: '12:00' }, { date: today, startTime: '10:00', endTime: '11:00' }, { date: today, startTime: null, endTime: null }];
    expect(nextLesson(overlap, new Date('2026-12-23T10:30:00+05:00'))?.lesson).toBe(overlap[1]);
  });
});
