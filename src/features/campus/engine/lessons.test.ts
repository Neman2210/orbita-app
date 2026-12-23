import { describe, expect, it } from 'vitest';
import { weekdayOf } from '@/lib/date';
import { applyAttendance, buildLessons, lessonLength, nextLesson } from './lessons';
import { campusSources } from './page';
import { buildFlightPage } from './testing/flight';
import { demoProps, demoSite } from './testing/site';

const now = new Date('2026-12-23T06:30:00Z');
const today = '2026-12-23';

function parse(props: unknown) {
  const result = campusSources.schedule.parse(buildFlightPage(props)).schedule;
  if (!result?.ok) throw new Error('Расписание не разобрано');
  return result;
}
const plan = (props: unknown) => buildLessons(parse(props).data, today);

const meeting = (extra: object = {}) => ({ id: 'm1', day: 'MONDAY', startTime: '09:00:00', endTime: '09:50:00', ...extra });
const section = (extra: object = {}) => ({ id: 's1', courseTitle: 'Курс', activityType: 'LECTURE', meetings: [meeting()], ...extra });
const dates = (props: unknown) => plan(props).lessons.map(({ date }) => date);

describe('занятия по датам', () => {
  it('выдуманный триместр: каникулы, чётность, преподаватель, аудитория', () => {
    const { lessons, exact, unplaced } = plan(demoProps(now).schedule);
    expect({ exact, unplaced }).toEqual({ exact: true, unplaced: 0 });
    expect(lessons.some(({ date }) => date === '2026-12-29' || date === '2026-12-30')).toBe(false);
    // Через неделю: пять дат из десяти недель.
    expect(lessons.filter(({ id }) => id.startsWith('lesson:mtg-6:'))).toHaveLength(5);
    expect(lessons.find(({ date }) => date === today)).toEqual({
      id: 'lesson:mtg-5:2026-12-23',
      courseId: 'crs-tel',
      title: 'Введение в телескопы 🔭',
      type: 'lecture',
      typeName: 'LECTURE',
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

  it('следующее занятие сайта из момента UTC совпадает со своим расчётом', () => {
    const { data } = parse(demoProps(now).schedule);
    // 11:30 в Алматы: идёт практика с 11:10, следующая пара завтра.
    expect(data.next).toEqual({ title: 'Ғарыш тарихы', date: '2026-12-24', startTime: '14:00' });
    const { lessons } = buildLessons(data, today);
    expect(nextLesson(lessons, now)).toMatchObject({ state: 'now', lesson: { startTime: '11:10' } });
    const early = new Date('2026-12-23T05:55:00Z');
    const next = parse(demoProps(early).schedule).data.next;
    expect(next).toMatchObject({ date: today, startTime: '11:10' });
    expect(nextLesson(lessons, early)).toMatchObject({ state: 'next', minutes: 15, lesson: { title: next?.title } });
  });

  it('даты главнее дня недели, повтор даты не удваивает занятие', () => {
    const moved = { sections: [section()], meetingDates: { m1: ['2026-12-26', '2026-12-21', '2026-12-21'] } };
    expect(dates(moved)).toEqual(['2026-12-21', '2026-12-26']);
  });

  it('точная дата сильнее праздника, а незнакомый вид события ни на что не влияет', () => {
    const props = (type: string, meetingDates?: object) => ({
      sections: [section()],
      termStart: '2026-12-21',
      termEnd: '2026-12-28',
      meetingDates,
      events: [{ type, title: 'Событие', startDate: '2026-12-27', endDate: '2026-12-31' }],
    });
    expect(dates(props('HOLIDAY', { m1: ['2026-12-21', '2026-12-28'] }))).toEqual(['2026-12-21', '2026-12-28']);
    expect(dates(props('HOLIDAY'))).toEqual(['2026-12-21']);
    expect(dates(props('OPEN_DAY'))).toEqual(['2026-12-21', '2026-12-28']);
  });

  it('пустые даты у одного занятия это нет занятий, у всех сразу это дат ещё нет', () => {
    const sections = [section(), section({ id: 's2', courseTitle: 'Другой', meetings: [meeting({ id: 'm2' })] })];
    expect(plan({ sections, meetingDates: { m1: [], m2: ['2026-12-28'] } })).toMatchObject({ exact: true, lessons: [{ title: 'Другой' }] });
    expect(plan({ sections, meetingDates: { m1: [], m2: [] } }).exact).toBe(false);
  });

  it('испорченная дата пропускается, незнакомая форма отмечается, расписание остаётся', () => {
    const one = parse({ sections: [section()], meetingDates: { m1: ['2026-12-21', 'скоро'] } });
    expect(one.report).toMatchObject({ skipped: 1, problems: ['meetingDates[]'] });
    expect(buildLessons(one.data, today)).toMatchObject({ exact: true, lessons: [{ date: '2026-12-21' }] });
    for (const meetingDates of [['2026-12-21'], 'по понедельникам', { m1: 'скоро' }]) {
      const props = { sections: [section()], meetingDates };
      expect(parse(props).report.problems).toEqual(['meetingDates']);
      expect(plan(props)).toMatchObject({ exact: false, lessons: [{ date: '2026-12-28' }, {}, {}, {}] });
    }
    expect(parse({ sections: [section()] }).report.missingFields).toContain('meetingDates');
  });
});

describe('занятия без дат', () => {
  it('по дню недели в границах периода и без праздников', () => {
    const events = [{ type: 'HOLIDAY', title: 'Праздник', date: '2026-12-28' }];
    const props = { sections: [section()], termStart: '2026-12-16', termEnd: '2027-01-11', events };
    expect(plan(props).exact).toBe(false);
    expect(dates(props)).toEqual(['2026-12-21', '2027-01-04', '2027-01-11']);
  });

  it('без границ берутся четыре недели, странные границы не дают тысяч занятий', () => {
    expect(dates({ sections: [section()] })).toEqual(['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18']);
    expect(dates({ sections: [section()], termStart: '1900-01-01', termEnd: '2999-01-01' }).length).toBeLessThan(60);
    expect(dates({ sections: [section()], termStart: '2027-01-01', termEnd: '2026-01-01' })).toEqual([]);
  });

  it('каждый день недели попадает в свой день, а незнакомый считается непоставленным', () => {
    const days = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY', 'SOMEDAY'];
    const { lessons, unplaced } = plan({ sections: days.map((day, index) => section({ meetings: [meeting({ id: `m${index + 1}`, day })] })) });
    expect(lessons).toHaveLength(28);
    for (const { id, date } of lessons) expect(id).toBe(`lesson:m${weekdayOf(date)}:${date}`);
    expect(unplaced).toBe(1);
  });
});

describe('поля занятия', () => {
  it('одно испорченное занятие не роняет группу, а все сразу это смена формата', () => {
    const result = parse({ sections: [section({ meetings: [meeting(), meeting({ id: 'm2', startTime: 'утром' })] })] });
    expect(result.report).toMatchObject({ skipped: 1, problems: ['meetings[].startTime'] });
    expect(result.data.sections[0]?.meetings).toHaveLength(1);
    const broken = campusSources.schedule.parse(buildFlightPage({ sections: [section({ meetings: [{ weekday: 1, from: '09:00' }] })] })).schedule;
    expect(broken).toMatchObject({ ok: false, missing: ['meetings'] });
  });

  it('пустое расписание это не ошибка', () => {
    expect(parse({ sections: [] }).data.sections).toEqual([]);
  });

  it('незнакомый тип, конец в полночь, онлайн-ссылка, поля от группы', () => {
    const props = {
      sections: [
        section({
          activityType: 'STARGAZING',
          instructorNames: 'Лунина А. Б., Кометов В. Г.',
          roomNumber: 101,
          meetings: [meeting({ startTime: '22:10:00', endTime: '00:00:00', online: true, meetingUrl: 'https://example.com/room' })],
        }),
      ],
      meetingDates: { m1: ['2026-12-21'] },
    };
    const [lesson] = plan(props).lessons;
    expect(lesson).toMatchObject({
      type: 'other',
      typeName: 'STARGAZING',
      startTime: '22:10',
      endTime: '24:00',
      room: '101',
      online: true,
      url: 'https://example.com/room',
      teachers: ['Лунина А. Б.', 'Кометов В. Г.'],
    });
    expect(lesson && lessonLength(lesson)).toBe(110);
  });

  it('без номеров id всё равно стабильны и не совпадают', () => {
    const slot = (startTime: string, roomNumber?: string) => ({ day: 'MONDAY', startTime, roomNumber });
    const meetings = [slot('09:00:00'), slot('11:00:00'), slot('11:00:00', 'Б')];
    const props = { sections: [{ courseTitle: 'Курс', courseId: 'c1', activityType: 'LECTURE', meetings }], termStart: '2026-12-21', termEnd: '2026-12-27' };
    expect(plan(props).lessons.map(({ id }) => id)).toEqual([
      'lesson:c1:LECTURE:1-09:00:2026-12-21',
      'lesson:c1:LECTURE:1-11:00:2026-12-21',
      'lesson:c1:LECTURE:1-11:00:2026-12-21:2',
    ]);
  });
});

describe('уточнение по посещаемости', () => {
  const [lesson] = plan({ sections: [section({ courseId: 'c1', roomNumber: 'А-1' })], meetingDates: { m1: ['2026-12-21'] } }).lessons;
  if (!lesson) throw new Error('Нет занятия');
  const record = { id: null, courseId: null, title: 'Курс', date: '2026-12-21', startTime: '09:00', endTime: null, room: null, online: null, status: null };
  const apply = (...changes: object[]) => applyAttendance([lesson], changes.map((change) => ({ ...record, ...change })))[0];

  it('аудитория и онлайн берутся из записи о дне', () => {
    expect(apply({ room: 'Б-2', online: false })).toEqual({ ...lesson, room: 'Б-2' });
    expect(apply({ online: true })).toEqual({ ...lesson, room: null, online: true });
    // О чём запись молчит, то остаётся из расписания.
    expect(apply({ status: 'PRESENT' })).toEqual(lesson);
  });

  it('чужая запись не подходит', () => {
    for (const change of [{ date: '2026-12-28' }, { startTime: '10:00' }, { startTime: null }, { title: 'Другой' }, { courseId: 'c2', title: null }])
      expect(apply({ room: 'Б-2', ...change }), JSON.stringify(change)).toEqual(lesson);
    expect(apply({ room: 'Б-2', title: 'Кратко', courseId: 'c1' })?.room).toBe('Б-2');
  });

  it('запись без предмета подходит, только если занятие в это время одно', () => {
    expect(apply({ room: 'Б-2', title: null })?.room).toBe('Б-2');
    expect(apply({ room: 'Б-2', title: null }, { room: 'Б-3', title: null })).toEqual(lesson);
    const twin = { ...lesson, id: 'twin', title: 'Другой', courseId: 'c2' };
    expect(applyAttendance([lesson, twin], [{ ...record, title: null, room: 'Б-2' }])).toEqual([lesson, twin]);
  });

  it('выдуманный кампус: занятие в расписании очное, а в посещаемости онлайн', () => {
    const { attendedLessons } = campusSources.attendance.parse(demoSite({ now })['/ru/attendance']?.body ?? '');
    if (!attendedLessons?.ok) throw new Error('Не разобрано');
    const lessons = applyAttendance(plan(demoProps(now).schedule).lessons, attendedLessons.data);
    expect(lessons.find(({ id }) => id === 'lesson:mtg-5:2026-12-23')).toMatchObject({ online: true, room: null });
    expect(lessons.find(({ id }) => id === 'lesson:mtg-1:2026-12-21')).toMatchObject({ online: false, room: 'А-105' });
    expect(lessons.filter(({ online }) => online)).toHaveLength(1);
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

  it('занятие через полночь идёт до конца на следующий день', () => {
    const night = { date: today, startTime: '23:00', endTime: '00:30' };
    expect(lessonLength(night)).toBe(90);
    expect(nextLesson([night], new Date('2026-12-23T22:50:00+05:00'))).toMatchObject({ state: 'next', minutes: 10 });
    expect(nextLesson([night], new Date('2026-12-24T00:10:00+05:00'))).toMatchObject({ state: 'now', minutes: 20 });
    expect(nextLesson([night], new Date('2026-12-24T00:30:00+05:00'))).toBeNull();
  });
});

describe('повторы и праздники', () => {
  it('разные предметы с одним номером, временем и аудиторией остаются оба, в любом порядке', () => {
    const sections = [section(), section({ id: 's2', courseTitle: 'Другой' }), section({ id: 's3' })];
    const meetingDates = { m1: ['2026-12-21'] };
    const { lessons } = plan({ sections, meetingDates });
    expect(lessons.map(({ title }) => title).sort()).toEqual(['Другой', 'Курс']);
    expect(new Set(lessons.map(({ id }) => id)).size).toBe(2);
    expect(plan({ sections: [...sections].reverse(), meetingDates }).lessons).toEqual(lessons);
  });

  it('пересекающиеся и вложенные праздники', () => {
    const holiday = (startDate: string, endDate: string) => ({ type: 'HOLIDAY', title: `П ${startDate}`, startDate, endDate });
    const events = [holiday('2027-01-11', '2027-01-11'), holiday('2026-12-20', '2027-01-04'), holiday('2026-12-22', '2026-12-23')];
    expect(dates({ sections: [section()], termStart: '2026-12-14', termEnd: '2027-01-18', events })).toEqual(['2026-12-14', '2027-01-18']);
  });

  it('праздник до полуночи не захватывает следующий день', () => {
    const weekly = ['WEDNESDAY', 'THURSDAY'].map((day, index) => section({ meetings: [meeting({ id: `m${index}`, day })] }));
    const props = (event: object, meetingDates?: object) => ({ sections: weekly, termStart: '2026-12-21', termEnd: '2026-12-27', meetingDates, events: [{ type: 'HOLIDAY', title: 'П', ...event }] });
    const oneDay = { startsAt: '2026-12-22T19:00:00Z', endsAt: '2026-12-23T19:00:00Z' };
    expect(dates(props(oneDay))).toEqual(['2026-12-24']);
    expect(dates(props({ startDate: '2026-12-23T00:00:00+05:00', endDate: '2026-12-24T00:00:00+05:00' }))).toEqual(['2026-12-24']);
    expect(dates(props({ startDate: '2026-12-23', endDate: '2026-12-24' }))).toEqual([]);
    expect(dates(props(oneDay, { m0: ['2026-12-23'], m1: ['2026-12-24'] }))).toEqual(['2026-12-23', '2026-12-24']);
    // Конец не позже начала ничего не продлевает и не сокращает.
    expect(dates(props({ startsAt: '2026-12-22T19:00:00Z', endsAt: '2026-12-22T19:00:00Z' }))).toEqual(['2026-12-24']);
  });

  it('много праздников и много занятий с одним номером', () => {
    const events = Array.from({ length: 4000 }, (_, index) => ({ type: 'HOLIDAY', title: `П${index}`, date: `${2100 + (index % 800)}-0${1 + (index % 9)}-1${index % 10}` }));
    const sections = Array.from({ length: 3000 }, (_, index) => section({ courseTitle: `К${index}` }));
    const { data } = parse({ sections, events, termStart: '2026-12-21', termEnd: '2027-01-03' });
    const started = performance.now();
    expect(buildLessons(data, today).lessons).toHaveLength(6000);
    expect(performance.now() - started).toBeLessThan(3000);
  }, 60_000);
});
