import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contestCache, contestMarkId, externalEvents, repos, setSetting, type ContestMark } from '@/data';
import { campusNow, addDays } from '@/lib/date';
import { setPlatformForTests, type Failure, type HttpRequest, type HttpResponse, type Platform } from '@/platform';
import { listCache, seenCache, sourceCache, statusCache } from './cache';
import { sourceNames, type FoundContest } from './engine';
import { matchMarks } from './match';
import { setNote, setStatus } from './marks';
import { keepValid, publishDates } from './publish';
import { cancelSearch, combine, needsSearch, prune, refreshList, resetSearchForTests, startSearch } from './search/search';
import { defaultFilters, sourcesSetting } from './settings';
import { dueText, filterContests, groupContests, leftText, plural, shortError, toContests } from './view';

const { date: today } = campusNow();
const all = { from: '0000-01-01', to: '9999-12-31' };
const page = (body: unknown, status = 200): HttpResponse => ({
  ok: true, status, finalUrl: '', contentType: '', body: typeof body === 'string' ? body : JSON.stringify(body),
});
const offline: Failure = { ok: false, reason: 'denied', message: 'сбой' };

/** Два источника: Codeforces и Hack Club. */
let answers: { codeforces: HttpResponse | Failure; hackclub: HttpResponse | Failure };
const request = vi.fn(({ url }: HttpRequest) => Promise.resolve(url.includes('codeforces') ? answers.codeforces : answers.hackclub));

const round = (name: string) =>
  page({ result: [{ name, phase: 'BEFORE', startTimeSeconds: Date.now() / 1000 + 5 * 86_400, durationSeconds: 60 }] });
const jam = (name: string, website = 'https://jam.example/1') =>
  page([{ name, website, virtual: true, start: addDays(today, 6), end: addDays(today, 7) }]);

const event = (change: Partial<FoundContest> = {}): FoundContest => ({
  source: 'Devpost', title: 'Космический хакатон', url: 'https://a.example/1', link: null, about: '', type: 'Хакатон',
  geo: 'online', place: '', start: null, end: null, deadline: addDays(today, 5), prize: '', notes: [], audience: [],
  major: false, key: 'космическийхакатон', also: [], aliases: [], priority: 1, isNew: false, ...change,
});
const mark = (change: Partial<ContestMark> = {}): ContestMark => ({
  id: 'a', createdAt: 1, updatedAt: 1, deletedAt: null, deviceId: 'd', eventKey: 'космическийхакатон', status: 'saved',
  note: '', title: 'Космический хакатон', url: 'https://a.example/1', deadline: null, start: null, source: '', aliases: [], ...change,
});
const marksNow = () => repos.contestMarks.list();
const titles = async () => (await listCache.read())?.events.map(({ title }) => title).sort();

beforeEach(async () => {
  resetSearchForTests();
  request.mockClear();
  answers = { codeforces: round('Раунд один'), hackclub: jam('Космоджем') };
  setPlatformForTests({ http: { available: true, request } } as unknown as Platform);
  await contestCache.clear();
  await externalEvents.clear('contests');
  for (const { id } of await marksNow()) await repos.contestMarks.softDelete(id);
  await setSetting(sourcesSetting, { disabled: sourceNames.filter((name) => name !== 'codeforces' && name !== 'hackclub') });
});
afterEach(() => setPlatformForTests(undefined));

describe('поиск и кеш', () => {
  it('сохраняет находки по источникам и собирает список', async () => {
    await startSearch();
    expect(await titles()).toEqual(['Космоджем', 'Раунд один']);
    const status = await statusCache.read();
    expect(status?.updatedAt).toBeGreaterThan(0);
    expect(status?.sources.codeforces).toMatchObject({ state: 'done', found: 1, error: '' });
  });

  it('упавший источник сохраняет прежние события, а ответивший обновляется', async () => {
    await startSearch();
    answers = { codeforces: offline, hackclub: jam('Новый джем', 'https://jam.example/2') };
    await startSearch();
    expect(await titles()).toEqual(['Новый джем', 'Раунд один']);
    const record = (await statusCache.read())?.sources.codeforces;
    expect(record).toMatchObject({ state: 'failed', error: 'сбой' });
    expect(record?.okAt).toBeLessThanOrEqual(record?.at ?? 0);
  });

  it('повтор только упавших не трогает остальные и время общего поиска', async () => {
    answers.codeforces = offline;
    await startSearch();
    const before = await statusCache.read();
    answers = { codeforces: round('Раунд один'), hackclub: offline };
    await startSearch(['codeforces']);
    const after = await statusCache.read();
    expect(after?.updatedAt).toBe(before?.updatedAt);
    expect(after?.sources.hackclub).toEqual(before?.sources.hackclub);
    const events = (await listCache.read())?.events;
    expect(events).toHaveLength(2);
    // Источник ответил впервые: его события раньше просто не были видны.
    expect(events?.some(({ isNew }) => isNew)).toBe(false);
  });

  it('все источники упали: старый список и время остаются', async () => {
    await startSearch();
    const before = await statusCache.read();
    answers = { codeforces: offline, hackclub: offline };
    await startSearch();
    expect(await titles()).toHaveLength(2);
    expect((await statusCache.read())?.updatedAt).toBe(before?.updatedAt);
  });

  it('отмена оставляет ответившие источники', async () => {
    request.mockImplementation(({ url }) => (url.includes('codeforces') ? Promise.resolve(answers.codeforces) : new Promise(() => undefined)));
    const search = startSearch();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    cancelSearch();
    await search;
    expect(await titles()).toEqual(['Раунд один']);
    expect((await statusCache.read())?.updatedAt).toBeNull();
    request.mockImplementation(({ url }) => Promise.resolve(url.includes('codeforces') ? answers.codeforces : answers.hackclub));
  });

  it('новый день и выключенный источник пересобирают список без сети', async () => {
    await startSearch();
    const list = await listCache.read();
    if (!list) throw new Error('Нет списка');
    await listCache.write({ ...list, today: addDays(today, -1), events: [] });
    request.mockClear();
    await refreshList();
    expect(await titles()).toHaveLength(2);
    await setSetting(sourcesSetting, { disabled: sourceNames.filter((name) => name !== 'hackclub') });
    await refreshList();
    expect(await titles()).toEqual(['Космоджем']);
    expect(request).not.toHaveBeenCalled();
  });

  it('испорченный кеш считается пустым', async () => {
    await contestCache.put('list', { events: 'мусор' });
    await contestCache.put('source:codeforces', [{ url: 'javascript:alert(1)' }]);
    expect(await listCache.read()).toBeNull();
    expect(await sourceCache('codeforces').read()).toBeNull();
    await startSearch();
    expect(await titles()).toHaveLength(2);
  });

  it('частичный ответ не убирает недавнее, но старое уходит', () => {
    const now = 100 * 86_400_000;
    const old = [
      { ...event(), foundAt: now - 86_400_000 },
      { ...event({ url: 'https://a.example/2' }), foundAt: now - 20 * 86_400_000 },
    ];
    const fresh = [event({ url: 'https://a.example/3' })];
    const urls = (partial: boolean) => combine(fresh, old, { partial, now }).map(({ url }) => url.at(-1));
    expect(urls(true)).toEqual(['3', '1']);
    expect(urls(false)).toEqual(['3']);
  });

  it('само обновляется после 12 часов, но не чаще раза в 10 минут', () => {
    const hour = 3_600_000;
    const now = 1000 * hour;
    const row = (updated: number | null, attempt: number) => ({ updatedAt: updated, attemptAt: now - attempt, key: '', sources: {} });
    expect(needsSearch(null, now)).toBe(true);
    expect(needsSearch(row(now - 11 * hour, 11 * hour), now)).toBe(false);
    expect(needsSearch(row(now - 13 * hour, 13 * hour), now)).toBe(true);
    expect(needsSearch(row(now - 13 * hour, 60_000), now)).toBe(false);
    expect(needsSearch(row(null, hour), now)).toBe(true);
  });

  it('дата первой находки забывается через год, если события уже нет', async () => {
    const seen = { firstRun: '2020-01-01', seen: { старое: '2020-01-01', живое: '2020-01-01', свежее: today } };
    expect(Object.keys(prune(seen, new Set(['живое']), today).seen)).toEqual(['живое', 'свежее']);
    await seenCache.write(seen);
  });
});

describe('отметки', () => {
  it('находятся по ключу, по ключам also и по адресу', () => {
    const main = event({ key: 'новыйключ', url: 'https://b.example/x', also: [{ source: 'MLH', url: 'https://a.example/1/', key: 'космическийхакатон' }] });
    const other = event({ key: 'другое', url: 'https://c.example/' });
    const { byEvent, lost } = matchMarks([main, other], [
      mark(),
      mark({ id: 'b', eventKey: 'исчезнувший', url: 'https://C.example', updatedAt: 5 }),
      mark({ id: 'c', eventKey: 'пропало', url: 'https://d.example', updatedAt: 9 }),
    ]);
    expect(byEvent.get(main)?.map(({ id }) => id)).toEqual(['a']);
    expect(byEvent.get(other)?.map(({ id }) => id)).toEqual(['b']);
    expect(lost.map((group) => group.map(({ id }) => id))).toEqual([['c']]);
  });

  it('общий адрес Codeforces не путает раунды', () => {
    const rounds = [event({ key: 'раунд1', url: 'https://codeforces.com/contests' }), event({ key: 'раунд2', url: 'https://codeforces.com/contests' })];
    const { byEvent, lost } = matchMarks(rounds, [mark({ eventKey: 'раунд3', url: 'https://codeforces.com/contests' })]);
    expect([byEvent.size, lost.length]).toEqual([0, 1]);
  });

  it('смена состояния хранит заметку, две отметки сливаются, снятая возвращается', async () => {
    await setNote(event(), [], ' собрать команду ');
    expect(await marksNow()).toMatchObject([{ status: 'saved', note: 'собрать команду', eventKey: 'космическийхакатон' }]);
    const second = await repos.contestMarks.upsert(contestMarkId('второй'), { eventKey: 'второй', status: 'applied', title: 'Он же', url: 'https://a.example/1' });
    await setStatus(event(), [second, ...(await marksNow()).filter(({ id }) => id !== second.id)], 'hidden');
    expect(await marksNow()).toMatchObject([{ status: 'hidden', note: 'собрать команду' }]);
    await setStatus(event(), await marksNow(), null);
    expect(await marksNow()).toEqual([]);
  });

  it('событие из одних значков отмечается по адресу', async () => {
    await setStatus(event({ key: '', title: '***' }), [], 'saved');
    expect(await marksNow()).toMatchObject([{ eventKey: 'https://a.example/1' }]);
  });
});

describe('сроки в плане', () => {
  it('сохранённые и поданные попадают, скрытые и снятые уходят, пропавшее событие остаётся', async () => {
    await setStatus(event(), [], 'saved');
    await setStatus(event({ key: 'второе', url: 'https://a.example/2', title: 'Второе' }), [], 'applied');
    await setStatus(event({ key: 'третье', url: 'https://a.example/3' }), [], 'hidden');
    // Списка в кеше нет вовсе: сроки берутся из отметок.
    const planned = () => externalEvents.list({ ...all, sources: ['contests'] });
    expect((await planned()).map(({ title, status, kind }) => [title, status, kind])).toEqual([
      ['Второе', 'applied', 'deadline'],
      ['Космический хакатон', 'saved', 'deadline'],
    ]);
    const first = (await marksNow()).filter(({ status }) => status === 'applied');
    await setStatus(event({ key: 'второе', url: 'https://a.example/2' }), first, null);
    expect(await planned()).toHaveLength(1);
  });

  it('событие без срока подачи даёт дату начала, а с новым сроком строка меняет вид', async () => {
    const starts = event({ deadline: null, start: addDays(today, 9) });
    const write = (one: FoundContest) => listCache.write({ today, key: '', events: [one] });
    await write(starts);
    await setStatus(starts, [], 'saved');
    const planned = async () => (await externalEvents.list({ ...all, sources: ['contests'] })).map(({ kind, date }) => [kind, date]);
    expect(await planned()).toEqual([['other', addDays(today, 9)]]);
    await write(event({ start: addDays(today, 9) }));
    await publishDates();
    expect(await planned()).toEqual([['deadline', addDays(today, 5)]]);
  });

  it('повтор id и негодное событие не отклоняют всю пачку', async () => {
    const good = { externalId: '1', kind: 'deadline', title: 'А', date: today, online: false, url: null, status: 'saved' } as const;
    const valid = keepValid([
      good,
      { ...good, title: 'повтор' },
      { ...good, externalId: '2', date: '2027-02-31' },
      { ...good, externalId: '3', title: '' },
      { ...good, externalId: '4', url: 'javascript:alert(1)' },
    ]);
    expect(valid.map(({ externalId, title, url }) => [externalId, title, url])).toEqual([['1', 'А', null], ['4', 'А', null]]);
    await externalEvents.replaceRange('contests', { ...all, kinds: ['deadline'] }, valid);
  });
});

describe('список на экране', () => {
  const events = [
    event({ key: 'а', title: 'Робот-шоу', url: 'https://a.example/a', geo: 'kz', priority: 2, audience: ['школьники'] }),
    event({ key: 'б', title: 'Robotics cup', url: 'https://a.example/b', geo: 'abroad', priority: 5, isNew: true, deadline: addDays(today, 40) }),
    event({ key: 'в', title: 'Вчерашний', url: 'https://a.example/v', deadline: addDays(today, -1) }),
  ];
  const show = (change: object, query = '', marks: ContestMark[] = []) =>
    filterContests(toContests(events, marks, today), { ...defaultFilters, ...change }, query).map(({ event: { key } }) => key);

  it('закрывшееся не видно, фильтры складываются, русское слово находит английское', () => {
    expect(show({})).toEqual(['а', 'б']);
    expect(show({}, 'роботы')).toEqual(['а', 'б']);
    expect(show({ geo: 'mine' }, 'робот')).toEqual(['а']);
    expect(show({ who: 'студенты' })).toEqual(['б']);
    expect(show({ show: 'new' })).toEqual(['б']);
    expect(show({ show: 'week' })).toEqual(['а']);
  });

  it('сохранённое с прошедшим сроком остаётся в «Сохранённых»', () => {
    const past = mark({ eventKey: 'в', url: 'https://a.example/v', deadline: addDays(today, -1) });
    const contests = toContests(events, [past], today);
    const filters = { ...defaultFilters, show: 'saved' } as const;
    expect(groupContests(filterContests(contests, filters, ''), filters).map(({ title }) => title)).toEqual(['Срок прошёл']);
    expect(show({}, '', [past])).toEqual(['а', 'б']);
    expect(show({}, '', [mark({ eventKey: 'а', url: 'https://a.example/a', status: 'hidden' })])).toEqual(['б']);
  });

  it('слова и причины сбоя', () => {
    expect([1, 2, 5, 11, 21, 112].map((count) => plural(count, 'день', 'дня', 'дней'))).toEqual(['1 день', '2 дня', '5 дней', '11 дней', '21 день', '112 дней']);
    expect([-1, 0, 1, 3].map(leftText)).toEqual(['срок прошёл', 'сегодня', 'завтра', '3 дня']);
    const due = (dueWord: 'подать до' | 'начало' | 'идёт до') => [0, 1, 2, 40].map((left) => dueText({ dueWord, left }));
    expect(due('подать до')).toEqual(['подать сегодня', 'подать до завтра', 'на подачу 2 дня', 'подать до']);
    expect(due('начало')).toEqual(['начало сегодня', 'начало завтра', 'начало через 2 дня', 'начало']);
    expect(due('идёт до')).toEqual(['последний день', 'идёт до завтра', 'идёт ещё 2 дня', 'идёт до']);
    expect(shortError('@а: сбой; @б: сбой; @в: сбой; @г: нет ответа')).toBe('Сбой (3 запроса). @г: нет ответа');
    expect(shortError('сайт ответил кодом 404')).toBe('Сайт ответил кодом 404');
  });
});
