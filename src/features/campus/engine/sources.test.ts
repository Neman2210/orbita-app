import { describe, expect, it } from 'vitest';
import { assignmentsOfTerm, currentTerm } from './assignmentRules';
import type { CampusPart, CampusParts, CampusSource, ParsedParts } from './page';
import { campusSources } from './page';
import { parseUnreadCount } from './sources/notifications';
import { buildFlightPage } from './testing/flight';
import { createRandom, randomInt } from './testing/random';
import { demoSite, type DemoOptions, type DemoProps } from './testing/site';

const now = new Date('2026-12-23T06:30:00Z');

function parseAll(change?: (props: DemoProps) => void, options: Partial<DemoOptions> = {}): ParsedParts {
  const site = demoSite({ now, ...options }, change);
  return Object.assign({}, ...Object.values(campusSources).map(({ path, parse }) => parse(site[path]?.body ?? ''))) as ParsedParts;
}

function part<K extends CampusPart>(name: K, change?: (props: DemoProps) => void) {
  const result = parseAll(change)[name];
  if (!result) throw new Error(`Нет части ${name}`);
  return result;
}

function data<K extends CampusPart>(name: K, change?: (props: DemoProps) => void): CampusParts[K] {
  const result = part(name, change);
  if (!result.ok) throw new Error(`Не разобрано: ${result.missing.join()}`);
  return result.data;
}

/** Правка сырых данных, которую типы набора не разрешают. */
const edit = (target: object, change: Record<string, unknown>) => Object.assign(target, change);
const fromPage = (source: CampusSource, props: unknown) => campusSources[source].parse(buildFlightPage(props));

describe('все источники', () => {
  it('читаются без пропусков, а результат это обычный JSON для кеша', () => {
    const parts = parseAll();
    expect(Object.keys(parts).sort()).toEqual(
      ['announcements', 'assignments', 'attendance', 'attendedLessons', 'grades', 'notifications', 'observations', 'schedule'].sort(),
    );
    for (const [name, result] of Object.entries(parts)) {
      expect(result.ok, name).toBe(true);
      expect(result.report, name).toMatchObject({ skipped: 0, problems: [], missingFields: [] });
      expect(JSON.parse(JSON.stringify(result)), name).toEqual(result);
    }
  });

  it('разрезы и вынос в отдельные строки не меняют результат', () => {
    const expected = parseAll();
    for (let seed = 1; seed <= 40; seed += 1) {
      const random = createRandom(seed);
      const options = { seed, outline: random(), chunkSize: randomInt(random, 3, 3000), textFrom: randomInt(random, 8, 1024) };
      expect(parseAll(undefined, options), `зерно ${seed}`).toEqual(expected);
    }
  });

  it('пустая, чужая и испорченная страница это «формат изменился», а не пустой список', () => {
    const random = createRandom(3);
    const good = demoSite({ now })['/ru/assignments']?.body ?? '';
    const pages = ['', '<html><body>Технические работы</body></html>', '{"items":5}', 'null', '[]', '{"items":[{"id":1}]}', good.slice(0, 900)];
    for (const body of pages)
      for (const { parse } of Object.values(campusSources))
        for (const result of Object.values(parse(body))) expect(result, body).toMatchObject({ ok: false, reason: 'format-changed' });
    // Случайные порчи: любой исход, кроме исключения.
    for (let run = 0; run < 60; run += 1) {
      const at = randomInt(random, 0, good.length);
      const broken = good.slice(0, at) + '"}]\\' + good.slice(at + randomInt(random, 0, 50));
      for (const { parse } of Object.values(campusSources)) expect(() => parse(broken)).not.toThrow();
    }
  });

  it('необязательных полей может не быть совсем', () => {
    const deadline = '2026-12-23T18:59:00Z';
    const parsed: ParsedParts = {
      ...fromPage('assignments', { assignments: [{ id: 1, title: 'Т', deadline, mySubmissionStatus: null }] }),
      ...fromPage('home', {
        news: { ok: true, unread: 1, items: [{ id: 1, title: 'Т', body: '', publishedAt: deadline }] },
        observations: [{ type: 'NEW', messageRu: 'Т' }],
      }),
      ...fromPage('grades', { courseGrades: [{ courseId: 1, courseTitle: 'Т', componentScores: [{ name: 'Т' }], totalPct: null }] }),
      ...fromPage('schedule', { sections: [{ courseTitle: 'Т', meetings: [{ day: 'MONDAY', startTime: '09:00:00' }] }] }),
      ...fromPage('attendance', { courses: [{ title: 'Т', ratePct: 90 }], lessons: [{ date: '2026-12-23' }] }),
      ...campusSources.notifications.parse(JSON.stringify({ items: [{ id: 1, title: 'Т', createdAt: deadline }] })),
    };
    for (const [name, { ok, report }] of Object.entries(parsed)) expect({ name, ok, skipped: report.skipped, records: report.records }).toEqual({ name, ok: true, skipped: 0, records: 1 });
  });

  it('страница в 500 КБ разбирается быстро', () => {
    const site = demoSite({ now }, ({ assignments: { assignments } }) => {
      const samples = [...assignments];
      for (let index = 0; index < 1200; index += 1) assignments.push({ ...samples[index % samples.length]!, id: `more-${index}` });
    });
    const body = site['/ru/assignments']?.body ?? '';
    expect(new TextEncoder().encode(body).length).toBeGreaterThan(500_000);
    const started = performance.now();
    expect(campusSources.assignments.parse(body).assignments).toMatchObject({ ok: true, report: { records: 1213 } });
    // На ПК разработчика около 40 мс. Запас большой: проверки идут параллельно и на слабых машинах.
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('отчёт не содержит значений из ответа', () => {
    const result = part('assignments', ({ assignments }) => edit(assignments.assignments[0] ?? {}, { deadline: 'секретная дата' }));
    expect(result.report.problems).toEqual(['assignments[].deadline']);
    expect(JSON.stringify(result.report)).not.toContain('секретная');
  });
});

describe('задания', () => {
  it('поля, курсы и периоды', () => {
    const { assignments, courses, terms, initialTermId } = data('assignments');
    expect(assignments).toHaveLength(13);
    expect(assignments[0]).toEqual({
      id: 'asg-1',
      courseId: 'crs-nav',
      title: 'Эссе о спутниках Юпитера',
      status: 'PUBLISHED',
      deadline: { at: Date.UTC(2026, 11, 23, 18, 59), date: '2026-12-23', time: '23:59' },
      availableFrom: { at: Date.UTC(2026, 11, 3, 4), date: '2026-12-03', time: '09:00' },
      availableUntil: null,
      windowClosed: false,
      submission: null,
      noSubmissionRequired: false,
      lockReasons: [],
      returnComment: null,
      returnedAt: null,
      hasPriorAttempt: false,
    });
    expect(assignments[3]?.deadline).toBeNull();
    expect(courses[1]).toEqual({ id: 'crs-his', title: 'Ғарыш тарихы', code: 'HIS 110', termIds: ['2026-2027~2'] });
    expect(terms).toEqual([
      { id: '2026-2027~1', title: 'Триместр 1, 2026–2027', from: null, to: null },
      { id: '2026-2027~2', title: 'Триместр 2, 2026–2027', from: null, to: null },
    ]);
    expect(initialTermId).toBe('2026-2027~2');
    expect(assignments[10]?.lockReasons).toEqual([{ code: 'NOT_OPEN_YET', text: 'Сначала сдайте «Чистка линзы»' }]);
    expect(assignments[11]?.deadline).toEqual({ at: Date.UTC(2026, 11, 27, 19), date: '2026-12-27', time: '24:00' });
    expect(assignments[12]?.lockReasons).toEqual([{ code: 'NOT_IN_LIST', text: null }]);
  });

  it('испорченная запись пропускается и считается', () => {
    const result = part('assignments', ({ assignments: { assignments } }) => {
      edit(assignments[0] ?? {}, { deadline: 'завтра' });
      edit(assignments[1] ?? {}, { title: null });
      edit(assignments[2] ?? {}, { mySubmissionStatus: 5 });
    });
    expect(result).toMatchObject({
      ok: true,
      report: { records: 10, skipped: 3, problems: ['assignments[].deadline', 'assignments[].title', 'assignments[].mySubmissionStatus'] },
    });
  });

  it('пустой список это «заданий нет»', () => {
    const result = part('assignments', ({ assignments }) => edit(assignments, { assignments: [] }));
    expect(result).toMatchObject({ ok: true, data: { assignments: [] }, report: { records: 0 } });
  });

  it('пропавший список и переименованный срок это смена формата', () => {
    expect(part('assignments', ({ assignments }) => edit(assignments, { assignments: undefined }))).toMatchObject({ ok: false, missing: ['assignments'] });
    expect(part('assignments', ({ assignments }) => edit(assignments, { assignments: { list: [] } }))).toMatchObject({ ok: false });
    const renamed = part('assignments', ({ assignments: { assignments } }) => {
      for (const item of assignments) {
        edit(item, { dueAt: item.deadline });
        Reflect.deleteProperty(item, 'deadline');
      }
    });
    expect(renamed).toMatchObject({ ok: false, report: { missingFields: ['assignments[].deadline'] } });
  });

  it('пустой список рядом с нечитаемым не выдаётся за «заданий нет»', () => {
    const broken = [{ id: null, courseId: 'c', title: 'Т', status: 'S', deadline: null, windowClosed: false, mySubmissionStatus: null }];
    const result = fromPage('assignments', { card: { assignments: [] }, main: { assignments: broken } });
    expect(result.assignments).toMatchObject({ ok: false, report: { skipped: 1 } });
  });

  it('чужой список с тем же именем не мешает', () => {
    const real = demoSite({ now });
    const props = { menu: { assignments: [{ href: '/ru', label: 'Меню' }] }, main: { assignments: [] } };
    expect(fromPage('assignments', props).assignments).toMatchObject({ ok: true, data: { assignments: [] } });
    expect(real['/ru/assignments']?.status).toBe(200);
  });

  it('курсы раскладываются по периодам, курс без периода остаётся на виду', () => {
    const all = data('assignments', ({ assignments }) =>
      edit(assignments, { coursePeriods: { 'crs-nav': ['2026-2027~1'], 'crs-his': ['2026-2027~1', '2026-2027~2'], 'crs-tel': ['нет такого'] } }),
    );
    expect(all.courses.map(({ termIds }) => termIds)).toEqual([['2026-2027~1'], ['2026-2027~1', '2026-2027~2'], [], []]);
    const shown = new Set(assignmentsOfTerm(all, currentTerm(all, '2026-12-23')).map(({ courseId }) => courseId));
    expect([...shown].sort()).toEqual(['crs-his', 'crs-map', 'crs-tel']);
  });

  it('без initialTerm период находится по датам, а без дат показывается всё', () => {
    const without = part('assignments', ({ assignments }) => edit(assignments, { initialTerm: undefined }));
    expect(without).toMatchObject({ ok: true, data: { initialTermId: null }, report: { missingFields: ['initialTerm'] } });
    const dated = data('assignments', ({ assignments }) => {
      edit(assignments, { initialTerm: 'нет такого' });
      edit(assignments.periods[1] ?? {}, { startDate: '2026-12-01', endDate: '2027-02-01' });
    });
    expect(currentTerm(dated, '2026-12-23')?.id).toBe('2026-2027~2');
    expect(currentTerm(dated, '2030-01-01')).toBeNull();
    expect(assignmentsOfTerm(dated, null)).toHaveLength(13);
  });

  it('ключи прототипа в данных безвредны', () => {
    const evil = JSON.parse('{"__proto__":["2026-2027~2"],"constructor":["2026-2027~2"]}') as Record<string, unknown>;
    const all = data('assignments', ({ assignments }) => {
      edit(assignments, { coursePeriods: evil });
      edit(assignments.assignments[0] ?? {}, { courseId: '__proto__' });
    });
    expect(all.assignments).toHaveLength(13);
    expect(assignmentsOfTerm(all, currentTerm(all, '2026-12-23'))).toHaveLength(13);
    expect(({} as Record<string, unknown>)[0]).toBeUndefined();
  });
});

describe('главная', () => {
  it('объявления и наблюдения', () => {
    const { items, unread } = data('announcements');
    expect(unread).toBe(2);
    expect(items[0]).toMatchObject({
      author: 'Лунина А. Б.',
      courses: ['Введение в телескопы 🔭'],
      attachments: [{ title: 'план.pdf', url: 'https://campus.example.edu/api/files/f1' }],
      publishedAt: { date: '2026-12-23', time: '08:30' },
    });
    expect(items[1]?.body).toContain('Айнаға қол тигізбеңіз. ✨');
    expect(data('observations')[0]).toMatchObject({ type: 'DEADLINES_SOON', link: 'https://campus.example.edu/ru/assignments', seen: false });
  });

  it('части страницы независимы, а ok: false не значит «объявлений нет»', () => {
    const change = ({ home }: DemoProps) => edit(home, { observations: undefined });
    expect(part('observations', change).ok).toBe(false);
    expect(part('announcements', change).ok).toBe(true);
    expect(part('announcements', ({ home }) => edit(home.announcements, { ok: false, items: [] })).ok).toBe(false);
    expect(part('announcements', ({ home }) => edit(home.announcements, { items: [] }))).toMatchObject({ ok: true, data: { items: [] } });
  });

  it('опасные ссылки пропадают, запись остаётся', () => {
    const items = data('observations', ({ home }) => {
      edit(home.observations[0] ?? {}, { link: 'javascript:alert(1)' });
      edit(home.observations[1] ?? {}, { link: '//evil.example/x' });
    });
    expect(items.map(({ link }) => link)).toEqual([null, null]);
  });
});

describe('оценки', () => {
  it('«оценок ещё нет» это не ноль', () => {
    const grades = data('grades');
    expect(grades[0]).toMatchObject({ hasGrades: true, total: 91.5, letter: 'A', admitted: true });
    expect(grades[0]?.components.map(({ score }) => score)).toEqual([91.5, null]);
    expect(grades[3]).toMatchObject({ hasGrades: false, total: null, letter: null, gpa: null, admissionRating: null, admitted: null });
  });

  it('настоящий ноль остаётся нулём', () => {
    const grades = data('grades', ({ grades: { courseGrades } }) => edit(courseGrades[3]?.componentScores[0] ?? {}, { hasGradedElements: true }));
    expect(grades[3]).toMatchObject({ hasGrades: true, total: 0, letter: 'F', admitted: false });
    expect(grades[3]?.components[0]?.score).toBe(0);
  });

  it('проценты строкой и испорченная составляющая', () => {
    const result = part('grades', ({ grades: { courseGrades } }) => {
      edit(courseGrades[0] ?? {}, { totalPct: '91.50' });
      edit(courseGrades[0]?.componentScores[1] ?? {}, { name: null });
    });
    expect(result).toMatchObject({ ok: true, report: { records: 4, skipped: 1, problems: ['componentScores[].name'] } });
    expect(result.ok && result.data[0]?.total).toBe(91.5);
    expect(result.ok && result.data[0]?.components).toHaveLength(1);
  });

  it('без hasGradedElements предупреждает о смене формата', () => {
    const result = part('grades', ({ grades }) =>
      grades.courseGrades.forEach(({ componentScores }) => componentScores.forEach((item) => Reflect.deleteProperty(item, 'hasGradedElements'))),
    );
    expect(result.report.missingFields).toEqual(['componentScores[].hasGradedElements']);
  });
});

describe('посещаемость', () => {
  it('курсы и занятия', () => {
    expect(data('attendance')[2]).toEqual({ courseId: 'crs-tel', title: 'Введение в телескопы 🔭', rate: 72, present: 13, absent: 4, late: 1, threshold: 70, missesLeft: 1 });
    expect(data('attendance')[3]?.rate).toBeNull();
    expect(data('attendedLessons')[2]).toMatchObject({ date: '2026-12-23', room: null, online: true, status: null });
    expect(data('attendedLessons')[0]).toEqual({ id: 'les-1', courseId: null, title: 'Ғарыш тарихы', date: '2026-12-22', startTime: '10:00', endTime: '11:50', room: 'Б-202', online: false, status: 'PRESENT' });
  });
});

describe('уведомления', () => {
  it('незнакомый вид остаётся обычным уведомлением', () => {
    const { items, unread, oldestId } = data('notifications');
    expect(items.map(({ kind }) => kind)).toEqual(['grade', 'general', 'schedule']);
    expect(items[1]).toMatchObject({ id: '911', type: 'COMET_VISIBLE', title: 'Комета видна' });
    expect({ unread, oldestId }).toEqual({ unread: 2, oldestId: '910' });
  });

  it('испорченная запись не мешает, а пустой список допустим', () => {
    const result = part('notifications', ({ notifications }) => edit(notifications.items[2] ?? {}, { createdAt: 'вчера' }));
    expect(result).toMatchObject({ ok: true, data: { oldestId: '910' }, report: { records: 2, skipped: 1 } });
    expect(campusSources.notifications.parse('{"items":[],"unread":0}').notifications).toMatchObject({ ok: true, data: { items: [], oldestId: null } });
  });

  it('счётчик', () => {
    expect(parseUnreadCount('{"unread":4}')).toMatchObject({ ok: true, data: 4 });
    for (const body of ['{"unread":"4"}', '{}', '<html>', '-1']) expect(parseUnreadCount(body).ok, body).toBe(false);
  });
});
