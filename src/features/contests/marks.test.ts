import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contestCache, externalEvents, repos, setSetting, store, type ContestMark } from '@/data';
import { addDays, campusNow } from '@/lib/date';
import { setPlatformForTests, type HttpRequest, type Platform } from '@/platform';
import { listCache, seenCache, sourceCache, statusCache, type CachedEvent } from './cache';
import { assemble, defaultConfig, sourceNames, type ContestEvent, type FoundContest } from './engine';
import { setNote, setStatus, unhide } from './marks';
import { publishDates } from './publish';
import { openEngine } from './search/client';
import { cancelSearch, resetSearchForTests, startSearch } from './search/search';
import { channelsSetting, searchKey, readConfig, sourcesSetting } from './settings';
import { matchMarks } from './match';
import { toContests } from './view';

const { date: today } = campusNow();
const base: ContestEvent = {
  source: 'Devpost', title: 'Космическая олимпиада юных инженеров Алматы', url: 'https://devpost.example/a', link: null,
  about: '', type: 'Олимпиада', geo: 'online', place: '', start: null, end: null, deadline: addDays(today, 5), prize: '',
  notes: [], audience: [], major: false,
};
/** То же событие в другом источнике: другое название и другой адрес. */
const twin: ContestEvent = {
  ...base, source: 'MLH', title: 'Олимпиада: космическая, юных инженеров Алматы, 2027', url: 'https://mlh.example/b',
};
const foreign: ContestEvent = { ...base, title: 'Кулинарный турнир поваров', url: 'https://devpost.example/food' };

const list = (...events: ContestEvent[]): FoundContest[] => assemble(events, { config: defaultConfig, today, seen: null }).events;
const first = (events: FoundContest[]) => events[0] as FoundContest;
const marksNow = () => repos.contestMarks.list();
const save = (events: FoundContest[]) => listCache.write({ today, key: '', events });
const plan = async () =>
  (await externalEvents.list({ from: '0000-01-01', to: '9999-12-31', sources: ['contests'] })).map(({ kind, date }) => [kind, date]);
const mark = (change: Partial<ContestMark>): ContestMark => ({
  id: crypto.randomUUID(), createdAt: 1, updatedAt: 1, deletedAt: null, deviceId: 'телефон', eventKey: 'x', status: 'saved',
  note: '', title: 'x', url: 'https://x.example', deadline: null, start: null, source: '', aliases: [], ...change,
});

beforeEach(async () => {
  resetSearchForTests();
  await contestCache.clear();
  await externalEvents.clear('contests');
  for (const { id } of await marksNow()) await repos.contestMarks.softDelete(id);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setPlatformForTests(undefined);
});

describe('отметка и другие источники', () => {
  it('проверочные события склеиваются, а ключ и адрес у них разные', () => {
    const [glued, ...rest] = list(base, twin);
    expect(rest).toEqual([]);
    expect(glued?.also).toMatchObject([{ source: 'MLH', url: twin.url }]);
    expect(glued?.also[0]?.key).not.toBe(glued?.key);
  });

  it('главный источник исчез: скрытое не возвращается, сохранённое не раздваивается', async () => {
    const both = first(list(base, twin));
    for (const status of ['hidden', 'saved'] as const) {
      await setStatus(both, await marksNow(), status);
      const contests = toContests(list(twin, foreign), await marksNow(), today);
      expect(contests.map(({ event, mark: own, gone }) => [event.title, own?.status, gone]).sort()).toEqual(
        [[foreign.title, undefined, false], [twin.title, status, false]].sort(),
      );
    }
  });

  it('второй пост того же источника тоже держит отметку', async () => {
    const repost = { ...twin, source: base.source };
    const both = first(list(base, repost));
    expect(both.also).toEqual([]);
    await setStatus(both, [], 'saved');
    expect(toContests(list(repost), await marksNow(), today)).toMatchObject([{ gone: false, mark: { status: 'saved' } }]);
  });

  it('источники разошлись в сроках: скрыто всё, что было одной строкой', async () => {
    await setStatus(first(list(base, twin)), [], 'hidden');
    const apart = list(base, { ...twin, deadline: addDays(today, 9) });
    expect(apart).toHaveLength(2);
    expect(toContests(apart, await marksNow(), today).map(({ mark: own }) => own?.status)).toEqual(['hidden', 'hidden']);
  });

  it('отметка с другого устройства находит событие по aliases', async () => {
    const remote = mark({
      eventKey: 'исчезло', url: base.url, status: 'applied', updatedAt: Date.now(), aliases: [{ key: first(list(twin)).key, url: twin.url }],
    });
    expect((await store.applyRemote('contestMarks', [remote])).applied).toHaveLength(1);
    expect(toContests(list(twin, foreign), await marksNow(), today).filter((one) => one.mark)).toMatchObject([
      { event: { title: twin.title }, gone: false },
    ]);
  });

  it('источник, найденный позже, помнит только устройство: в очередь отправки ничего не идёт', async () => {
    await save(list(base));
    await setStatus(first(list(base)), [], 'saved');
    const [before] = await marksNow();
    const queued = await store.db.outbox.toArray();
    await save(list(base, twin));
    await publishDates();
    expect(await marksNow()).toEqual([before]);
    expect(await store.db.outbox.toArray()).toEqual(queued);

    await save(list(twin));
    await publishDates();
    expect(await plan()).toEqual([['deadline', twin.deadline]]);
    // Действие владельца переносит узнанное в отметку, прежние приметы остаются.
    const { aliasCache } = await import('./cache');
    const { withLearned } = await import('./match');
    const [contest] = toContests(list(twin), withLearned(await marksNow(), await aliasCache.read()), today);
    if (!contest) throw new Error('Нет события');
    expect(contest.mark?.status).toBe('saved');
    await setStatus(contest.event, contest.marks, 'applied');
    const [after, ...rest] = await marksNow();
    expect(rest).toEqual([]);
    expect(after?.aliases.map(({ url }) => url).sort()).toEqual([base.url, twin.url]);
  });

  it('общий адрес Codeforces в aliases ничего не связывает', () => {
    const url = 'https://codeforces.com/contests';
    const [round] = list({ ...base, title: 'Codeforces Round 77', url, deadline: null, start: addDays(today, 2) });
    const { lost } = matchMarks([round as FoundContest], [mark({ eventKey: 'codeforcesround76', url, aliases: [{ key: 'round76', url }] })]);
    expect(lost).toHaveLength(1);
  });

  it('событие следующего года не получает прошлогоднюю отметку и заметку', async () => {
    const event = first(list(base));
    await repos.contestMarks.upsert((await import('@/data')).contestMarkId(event.key), {
      ...mark({ eventKey: event.key, url: event.url, status: 'hidden', note: 'старое', deadline: addDays(today, -360) }),
    });
    const contests = toContests([event], await marksNow(), today);
    expect(contests.map(({ gone, mark: own }) => [gone, own?.status])).toEqual([[true, 'hidden'], [false, undefined]]);
    await setStatus(event, [], 'saved');
    expect(await marksNow()).toMatchObject([{ status: 'saved', note: '', deadline: base.deadline }]);
  });
});

describe('даты и заметки отметки', () => {
  it('срок пропал из источника, но остаётся в плане и на экране', async () => {
    await setStatus(first(list(base)), [], 'saved');
    await save(list({ ...base, deadline: null }));
    await publishDates();
    expect(await plan()).toEqual([['deadline', base.deadline]]);
    expect(toContests(list({ ...base, deadline: null }), await marksNow(), today)).toMatchObject([{ due: base.deadline, dueWord: 'подать до' }]);
  });

  it('срок подачи пропал, а начало далеко: это то же событие, а не следующий выпуск', async () => {
    const far = { ...base, deadline: addDays(today, 5), start: addDays(today, 200) };
    await setStatus(first(list(far)), [], 'saved');
    const contests = toContests(list({ ...far, deadline: null }), await marksNow(), today);
    expect(contests.map(({ gone, mark: own }) => [gone, own?.status])).toEqual([[false, 'saved']]);
  });

  it('событие без срока подачи исчезло: дата начала остаётся', async () => {
    const start = addDays(today, 8);
    await setStatus(first(list({ ...base, deadline: null, start })), [], 'saved');
    await save(list(foreign));
    await publishDates();
    expect(await plan()).toEqual([['other', start]]);
    expect(toContests([], await marksNow(), today)).toMatchObject([{ gone: true, due: start, dueWord: 'начало', left: 8 }]);
    expect(toContests([], await marksNow(), addDays(today, 20))).toMatchObject([{ left: -12 }]);
  });

  it('две отметки одного события: видны обе заметки, новая заменяет их осознанно', async () => {
    const event = first(list(base, twin));
    const own = mark({ eventKey: event.key, url: event.url, note: 'с ПК', updatedAt: 5 });
    const other = mark({ eventKey: 'другой', url: twin.url, note: 'с телефона', updatedAt: 9, status: 'applied' });
    await store.applyRemote('contestMarks', [own, other]);
    const [contest] = toContests([event], await marksNow(), today);
    expect(contest?.note).toBe('с телефона\nс ПК');
    await setStatus(event, contest?.marks ?? [], 'saved');
    expect(await marksNow()).toMatchObject([{ status: 'saved', note: 'с телефона\nс ПК' }]);
    await setNote(event, await marksNow(), 'одна');
    expect(await marksNow()).toMatchObject([{ note: 'одна' }]);
  });

  it('«Вернуть» отдаёт заявку заявкой, а неотмеченное без отметки', async () => {
    const event = first(list(base));
    await setStatus(event, [], 'applied');
    await setStatus(event, await marksNow(), 'hidden');
    await unhide(event, await marksNow());
    expect(await marksNow()).toMatchObject([{ status: 'applied' }]);
    await setStatus(event, await marksNow(), null);
    await setStatus(event, [], 'hidden');
    await unhide(event, await marksNow());
    // Отметку сняли до скрытия, старая память о заявке к новой не относится.
    expect(await marksNow()).toEqual([]);
  });
});

describe('сбои поиска', () => {
  const only = (...names: string[]) => setSetting(sourcesSetting, { disabled: sourceNames.filter((name) => !names.includes(name)) });
  const round = { ok: true, status: 200, finalUrl: '', contentType: '', body: '{"result":[]}' } as const;
  const platform = (request: (input: HttpRequest) => Promise<unknown>) =>
    setPlatformForTests({ http: { available: true, request } } as unknown as Platform);

  it('одна негодная запись и смена дня не опустошают список', async () => {
    await only('codeforces');
    const cached: CachedEvent[] = [{ ...base, foundAt: 1 }];
    await contestCache.put('source:codeforces', [{ ...cached[0], url: 'javascript:alert(1)' }, ...cached]);
    expect(await sourceCache('codeforces').read()).toEqual(cached);
    await save(list(base));
    const { refreshList } = await import('./search/search');
    await listCache.write({ today: addDays(today, -1), key: '', events: [] });
    await refreshList();
    expect((await listCache.read())?.events.map(({ title }) => title)).toEqual([base.title]);
  });

  it('зависший Worker останавливается по отмене и по молчанию', async () => {
    const terminate = vi.fn();
    vi.stubGlobal('Worker', class { postMessage = () => undefined; terminate = terminate; });
    vi.useFakeTimers();
    const run = (signal: AbortSignal) => openEngine().collect({ config: defaultConfig, only: ['mlh'], signal, onProgress: () => undefined });
    const controller = new AbortController();
    const cancelled = run(controller.signal);
    controller.abort();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await cancelled).toMatchObject({ cancelled: true, status: [] });
    const silent = expect(run(new AbortController().signal)).rejects.toThrow('поиск завис');
    await vi.advanceTimersByTimeAsync(60_000);
    await silent;
    const assembling = expect(openEngine().assemble({ events: [], config: defaultConfig, today, seen: null })).rejects.toThrow('поиск завис');
    await vi.advanceTimersByTimeAsync(60_000);
    await assembling;
  });

  it('отмена хранит прежние настройки поиска, повтор одного источника не считается полным', async () => {
    await only('codeforces', 'hackclub');
    platform(({ url }) => (url.includes('codeforces') ? Promise.resolve(round) : new Promise(() => undefined)));
    const search = startSearch();
    await new Promise((resolve) => setTimeout(resolve, 100));
    cancelSearch();
    await search;
    platform(() => Promise.resolve(round));
    await startSearch(['codeforces']);
    expect(await statusCache.read()).toMatchObject({ updatedAt: null });
    await startSearch();
    const full = await statusCache.read();
    expect(full?.updatedAt).toBeGreaterThan(0);

    await setSetting(channelsSetting, [{ name: 'demo_channel', kz: false }]);
    platform(() => new Promise(() => undefined));
    const second = startSearch();
    await new Promise((resolve) => setTimeout(resolve, 100));
    cancelSearch();
    await second;
    const after = await statusCache.read();
    expect(after?.key).toBe(full?.key);
    expect(after?.key).not.toBe(searchKey(await readConfig()));
    expect(await seenCache.read()).not.toBeNull();
  });
});
