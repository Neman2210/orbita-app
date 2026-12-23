import { describe, expect, it } from 'vitest';
import { assemble, dedupKey, dueDate, isOpen, majorTest, markSeen, merge, priorityOf, prizeUsd } from './assemble';
import { defaultConfig } from './config';
import { makeEvent, type ContestEvent, type EventDraft } from './event';

const today = '2026-12-23';
const isMajor = majorTest(defaultConfig);

function event(title: string, draft: Partial<EventDraft> = {}): ContestEvent {
  const made = makeEvent({ source: 'A', title, url: `https://x.example/${encodeURIComponent(title)}`, ...draft });
  if (!made) throw new Error('пустое событие');
  return made;
}

describe('открыто ли', () => {
  it.each<[string, Partial<EventDraft>, boolean]>([
    ['срок вчера', { deadline: '2026-12-22' }, false],
    ['срок сегодня', { deadline: today }, true],
    ['закончилось', { start: '2026-12-01', end: '2026-12-02' }, false],
    ['идёт онлайн', { geo: 'online', start: '2026-12-01', end: '2027-01-02' }, true],
    ['идёт очно', { geo: 'kz', place: 'Астана', start: '2026-12-01', end: '2027-01-02' }, false],
    ['идёт очно, есть пометка', { geo: 'kz', start: '2026-12-01', end: '2027-01-02', notes: ['этап: отбор'] }, true],
    ['без дат', {}, true],
  ])('%s', (_name, draft, want) => {
    expect(isOpen(event('a', draft), today)).toBe(want);
  });
});

describe('приоритет', () => {
  it.each<[number, Partial<EventDraft>]>([
    [1, { geo: 'online' }],
    [1, { geo: 'kz', place: 'Казахстан, очно и онлайн' }],
    [2, { geo: 'kz', place: 'Астана' }],
    [3, { geo: 'abroad', title: 'ETHGlobal Tokyo 2027' }],
    [3, { geo: 'abroad', major: true }],
    [3, { geo: 'abroad', prize: '$12,500' }],
    [4, { geo: 'unknown' }],
    [4, { geo: 'online', notes: ['проверь, берут ли из Казахстана'] }],
    [5, { geo: 'abroad', prize: '₹ 100,000' }],
    [5, { geo: 'abroad', title: 'Summit Hacks' }],
    [5, { geo: 'abroad', prize: '$50,000', notes: ['проверь, берут ли не из Индии'] }],
  ])('%i: %o', (want, { title = 'Хакатон', ...draft }) => {
    expect(priorityOf(event(title, draft), isMajor)).toBe(want);
  });

  it('пустой или странный список масштабных событий ничего не ломает', () => {
    expect(majorTest({ majorEvents: [' '], majorPrizeUsd: 1e9 })(event('Хакатон'))).toBe(false);
    expect(majorTest({ majorEvents: ['C++ (Cup)'], majorPrizeUsd: 1e9 })(event('Big C++ (Cup) 2027'))).toBe(true);
  });

  it.each([['$10,000', 10000], ['1 020 000 $', 1020000], ['$10 000.00', 10000], ['1 000 000 ₸', 2000], ['Подарки', 0], ['2 приза', 0]])(
    'приз %s',
    (text, want) => {
      expect(prizeUsd(text)).toBe(want);
    },
  );
});

describe('склейка', () => {
  it('дубли по названию и по словам при общем сроке', () => {
    const source = [
      event('HackOut! 2027 — онлайн'),
      event('HackOut 2027', { source: 'B', prize: '$5' }),
      event('Конкурс юннатских работ имени Мантейфеля', { deadline: '2027-01-01' }),
      event('Всероссийский конкурс юннатских исследовательских работ имени Мантейфеля', { source: 'B', deadline: '2027-01-01' }),
      event('Hello 2027'),
      event('Good Bye 2026'),
    ];
    const before = structuredClone(source);
    const merged = merge(source);
    expect(merged).toHaveLength(4);
    expect(merged[0]).toMatchObject({ prize: '$5', key: 'hackout2027', also: [{ source: 'B', key: 'hackout2027' }] });
    expect(source).toEqual(before);
  });

  it('по адресу, но не для Codeforces', () => {
    const merged = merge([
      event('Первое имя', { url: 'https://a.example/x/' }),
      event('Second title', { url: 'https://A.example/x#top', source: 'B' }),
      event('Round 1', { url: 'https://codeforces.com/contests' }),
      event('Round 2', { url: 'https://codeforces.com/contests' }),
    ]);
    expect(merged.map(({ title }) => title)).toEqual(['Первое имя', 'Round 1', 'Round 2']);
    expect(merged[0]?.also).toEqual([{ source: 'B', url: 'https://A.example/x#top', key: 'secondtitle' }]);
  });

  it('срок, полученный от дубля, участвует в сравнении дальше', () => {
    const merged = merge([
      event('Открытый фестиваль школьных театров Алматы'),
      event('Открытый фестиваль школьных театров Алматы', { source: 'B', deadline: '2027-02-01' }),
      event('Фестиваль школьных театров Алматы открытый приём', { source: 'C', deadline: '2027-02-01' }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.also.map(({ source }) => source)).toEqual(['B', 'C']);
  });

  it('ключ не зависит от знаков и регистра', () => {
    expect(dedupKey('AI_Hack 2027 | Astana')).toBe('aihack2027');
    expect(dedupKey('CTF | Astana')).toBe('ctfastana');
  });
});

describe('новое', () => {
  it('первый поиск ничего не помечает, потом три дня', () => {
    const first = markSeen(['старый'], null, today);
    expect([...first.fresh]).toEqual([]);
    const second = markSeen(['старый', 'свежий'], first.state, '2026-12-25');
    expect([...second.fresh]).toEqual(['свежий']);
    expect(markSeen(['свежий'], second.state, '2026-12-28').fresh.has('свежий')).toBe(true);
    const last = markSeen(['свежий'], second.state, '2026-12-30');
    expect([...last.fresh]).toEqual([]);
    expect(Object.keys(last.state.seen)).toHaveLength(2);
    expect(Object.keys(first.state.seen)).toHaveLength(1);
  });

  it('имена встроенных свойств не путают память', () => {
    const { fresh } = markSeen(['constructor', 'tostring'], { firstRun: '2026-12-01', seen: {} }, today);
    expect(fresh.size).toBe(2);
  });
});

describe('список', () => {
  it('порядок: приоритет, дата, название', () => {
    const { events } = assemble(
      [
        event('Б за рубежом', { geo: 'abroad' }),
        event('В онлайн позже', { geo: 'online', deadline: '2027-02-01' }),
        event('Г онлайн идёт', { geo: 'online', start: '2026-12-01', end: '2027-01-05' }),
        event('А онлайн без даты', { geo: 'online' }),
        event('Закрыто', { deadline: '2026-01-01' }),
      ],
      { config: defaultConfig, today, seen: null },
    );
    expect(events.map(({ title }) => title)).toEqual(['Г онлайн идёт', 'В онлайн позже', 'А онлайн без даты', 'Б за рубежом']);
    expect(events.every(({ isNew }) => !isNew)).toBe(true);
  });

  it('к какой дате успеть', () => {
    expect(dueDate({ deadline: '2027-01-01', start: '2027-02-01', end: null }, today)).toBe('2027-01-01');
    expect(dueDate({ deadline: null, start: '2027-02-01', end: '2027-02-03' }, today)).toBe('2027-02-01');
    expect(dueDate({ deadline: null, start: '2026-12-01', end: '2027-02-03' }, today)).toBe('2027-02-03');
  });
});
