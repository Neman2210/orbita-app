import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSetting, metricSnapshotId, repos, setSetting, store } from '@/data';
import { addDays, toIsoDate } from '@/lib/date';
import { setPlatformForTests } from '@/platform';
import { webPlatform } from '@/platform/web';
import { cacheSetting, type SourceState } from './cache';
import { changeOf, currentOf, lastDays, runsOf, scaleOf } from './history';
import { deleteKey, saveKey } from './keys';
import { createProject, listProjects, moveProject, removeProject } from './projects';
import { isDue, refresh, refreshAfterKey } from './refresh';
import { github } from './sources/github';
import { youtube } from './sources/youtube';
import { start } from './start';
import { demoApi, githubBadKey, githubLimit, githubRepo, youtubeBadKey, youtubeQuota, type DemoReply } from './testing/answers';
import { fakeFetch } from './testing/fetch';

const today = toIsoDate(new Date());
const repo = { type: 'github', ref: 'sputnik-lab/antenna' };
const channel = { type: 'youtube', ref: '@orbital-demo' };
const main = 'api.github.com/repos/sputnik-lab/antenna';
const key = 'demo-key-000000';
const states = async () => (await getSetting(cacheSetting)).sources;
/** Прошло достаточно времени для любого обновления. */
const forgetTimes = async () => {
  const { sources } = await getSetting(cacheSetting);
  const old = Object.entries(sources).map(([id, state]) => [id, { ...state, attemptAt: 0 }] as const);
  await setSetting(cacheSetting, { sources: Object.fromEntries(old), pauses: {} });
};

beforeEach(async () => {
  setPlatformForTests(webPlatform);
  await Promise.all(store.db.tables.map((table) => table.clear()));
});
afterEach(async () => {
  await deleteKey(github);
  await deleteKey(youtube);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('обновление', () => {
  it('пишет снимок дня, а повтор за тот же день обновляет его', async () => {
    const { answer } = fakeFetch(demoApi());
    const project = await createProject({ title: 'Антенна', sources: [repo] });
    await refresh('auto');
    const id = metricSnapshotId({ projectId: project.id, source: 'github', ref: repo.ref, metric: 'stars', date: today });
    expect(await repos.metricSnapshots.get(id)).toMatchObject({ value: 128, date: today });
    expect(await repos.metricSnapshots.list()).toHaveLength(3);

    await forgetTimes();
    answer({ ...demoApi(), [main]: githubRepo(131) });
    const before = await repos.metricSnapshots.list();
    await refresh('auto');
    const after = await repos.metricSnapshots.list();
    expect(after).toHaveLength(3);
    expect((await repos.metricSnapshots.get(id))?.value).toBe(131);
    // Форки не изменились: запись не переписана и в очередь синхронизации заново не встала.
    const forks = (list: typeof after) => list.find(({ metric }) => metric === 'forks')?.updatedAt;
    expect(forks(after)).toBe(forks(before));
  });

  it('снимок пишется раньше отметки об обновлении: закрытое посреди записи приложение спросит снова', async () => {
    fakeFetch(demoApi());
    await createProject({ title: 'Антенна', sources: [repo] });
    const order: string[] = [];
    const [snapshots, settings] = [store.db.table('metricSnapshots'), store.db.table('deviceSettings')];
    const note = (name: string) => () => void order.push(name);
    const [onSnapshot, onCache] = [note('снимок'), note('отметка')];
    snapshots.hook('creating', onSnapshot);
    settings.hook('creating', onCache);
    await refresh('auto');
    snapshots.hook('creating').unsubscribe(onSnapshot);
    settings.hook('creating').unsubscribe(onCache);
    expect(order).toEqual(['снимок', 'снимок', 'снимок', 'отметка']);
  });

  it('само не чаще раза в час, кнопкой не чаще раза в минуту', async () => {
    const { asked } = fakeFetch(demoApi());
    await createProject({ title: 'Антенна', sources: [repo] });
    await Promise.all([refresh('auto'), refresh('auto'), refresh('manual')]);
    expect(asked).toHaveLength(3);
    const state: SourceState = { name: '', url: '', values: {}, hidden: [], items: [], fetchedAt: 0, attemptAt: 0, error: null };
    expect(isDue(state, 'manual', 59_000)).toBe(false);
    expect(isDue(state, 'manual', 60_000)).toBe(true);
    expect(isDue(state, 'auto', 59 * 60_000)).toBe(false);
    expect(isDue(state, 'auto', 60 * 60_000)).toBe(true);
    const limited: SourceState = { ...state, error: { kind: 'limit', retryAt: 90 * 60_000 } };
    expect(isDue(limited, 'manual', 80 * 60_000)).toBe(false);
    expect(isDue(limited, 'auto', 90 * 60_000)).toBe(true);
    const offline: SourceState = { ...state, error: { kind: 'offline', retryAt: null } };
    expect([4_999, 5_000].map((now) => isDue(offline, 'online', now))).toEqual([false, true]);
    expect(isDue(offline, 'manual', 1)).toBe(true);
  });

  it('сбой одного источника не мешает другому, прежние цифры и время остаются', async () => {
    const { answer } = fakeFetch(demoApi());
    await saveKey(youtube, key);
    await createProject({ title: 'Антенна', sources: [repo, channel] });
    await refresh('auto');
    const first = await states();
    await forgetTimes();
    answer({ ...demoApi(), '/youtube/v3/channels': youtubeBadKey, [main]: githubRepo(140) });
    await refresh('auto');
    const second = await states();
    expect(second['github:sputnik-lab/antenna']).toMatchObject({ values: { stars: 140 }, error: null });
    expect(second['youtube:@orbital-demo']).toMatchObject({
      values: { subscribers: 1240 },
      fetchedAt: first['youtube:@orbital-demo']?.fetchedAt,
      error: { kind: 'key' },
    });
  });

  it('лимит общий на сервис: остальные его источники не спрашиваем, новый ключ снимает паузу', async () => {
    const { asked, answer } = fakeFetch({ 'api.github.com': githubLimit(Date.now() + 1_200_000) });
    await createProject({ title: 'Два', sources: [repo, { type: 'github', ref: 'sputnik-lab/tracker' }] });
    await refresh('auto');
    expect(asked).toHaveLength(1);
    expect(Object.values(await states()).map(({ error }) => error?.kind)).toEqual(['limit', 'limit']);
    expect(await refresh('manual')).toBe(0);
    expect(asked).toHaveLength(1);

    answer({ ...demoApi(), 'repos/sputnik-lab/tracker': githubRepo(3, 'Sputnik-Lab/Tracker') });
    await saveKey(github, key);
    await refreshAfterKey(github);
    expect(Object.values(await states()).map(({ error }) => error)).toEqual([null, null]);
    expect(asked[1]?.headers.authorization).toBe(`Bearer ${key}`);
  });

  it('источник, убранный во время запроса, снимков не получает', async () => {
    fakeFetch(demoApi());
    const project = await createProject({ title: 'Антенна', sources: [repo] });
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      await repos.projects.update(project.id, { sources: [] });
      return answer(url, init);
    });
    await refresh('auto');
    expect(await repos.metricSnapshots.list()).toEqual([]);
  });

  it('ключа нет ни в одной таблице', async () => {
    fakeFetch({ ...demoApi(), '/youtube/v3/channels': youtubeBadKey });
    await saveKey(github, key);
    await saveKey(youtube, key);
    await createProject({ title: 'Антенна', sources: [repo, channel] });
    await refresh('auto');
    const everything = JSON.stringify(await Promise.all(store.db.tables.map((table) => table.toArray())));
    expect(everything).toContain('sputnik-lab');
    expect(everything).not.toContain(key);
  });
});

/** Ответ, который тест отпускает сам. `asked` сработает, когда запрос уже ушёл. */
function held() {
  let release: (reply: DemoReply) => void = () => undefined;
  let reached: () => void = () => undefined;
  const reply = new Promise<DemoReply>((resolve) => (release = resolve));
  const asked = new Promise<void>((resolve) => (reached = resolve));
  return { asked, release, wait: () => (reached(), reply) };
}
const reply = (url: string) => Object.entries(demoApi()).find(([part]) => url.includes(part))?.[1] ?? { status: 404, body: {} };

describe('смена ключа посреди запроса', () => {
  it.each([
    [github, repo, 'authorization'],
    [youtube, channel, 'x-goog-api-key'],
  ])('удалённый ключ больше не уходит: $id', async (adapter, source, header) => {
    const gate = held();
    let isFirst = true;
    const { asked } = fakeFetch((url) => (isFirst ? ((isFirst = false), gate.wait()) : reply(url)));
    await saveKey(adapter, key);
    await createProject({ title: 'Антенна', sources: [source] });
    const running = refresh('auto');
    await gate.asked;
    await deleteKey(adapter);
    const before = asked.length;
    gate.release(reply(asked[0]?.url ?? ''));
    await running;
    await refreshAfterKey(adapter);
    expect(asked.slice(before).filter(({ headers }) => header in headers)).toEqual([]);
  });

  it.each([
    ['отказ', github, repo, githubBadKey],
    ['лимит', github, repo, githubLimit(Date.now() + 3_000_000)],
    ['отказ', youtube, channel, youtubeBadKey],
    ['квота', youtube, channel, youtubeQuota],
  ])('поздний %s старому ключу не достаётся новому, %#', async (_name, adapter, source, late) => {
    const gate = held();
    const fresh = 'fresh-key-111111';
    fakeFetch((url, headers) => (Object.values(headers).join().includes(fresh) ? reply(url) : gate.wait()));
    await saveKey(adapter, key);
    await createProject({ title: 'Антенна', sources: [source] });
    const running = refresh('auto');
    await gate.asked;
    await saveKey(adapter, fresh);
    // Сброс прошёл раньше, чем пришёл старый ответ: именно так ошибка возвращалась.
    const renewed = refreshAfterKey(adapter);
    await new Promise((resolve) => setTimeout(resolve, 30));
    gate.release(late);
    await Promise.all([running, renewed]);
    const cache = await getSetting(cacheSetting);
    expect(cache.sources[`${source.type}:${source.ref}`]).toMatchObject({ error: null, fetchedAt: expect.any(Number) as number });
    expect(cache.pauses).toEqual({});
  });

  it('поздний ответ старому ключу не оставляет следа и без нового запроса', async () => {
    const gate = held();
    fakeFetch(() => gate.wait());
    await saveKey(github, key);
    await createProject({ title: 'Антенна', sources: [repo] });
    const running = refresh('auto');
    await gate.asked;
    await deleteKey(github);
    gate.release(githubLimit(Date.now() + 3_000_000));
    await running;
    expect(await getSetting(cacheSetting)).toEqual({ sources: {}, pauses: {} });
  });
});

describe('удаление посреди обновления', () => {
  const other = { type: 'github', ref: 'sputnik-lab/tracker' };

  it.each([
    ['источники убрали', (id: string) => repos.projects.update(id, { sources: [] })],
    ['проект удалили', (id: string) => removeProject(id)],
  ])('%s: следующий в очереди не спрашивается, начатый не остаётся в кеше', async (_name, remove) => {
    const gate = held();
    const { asked } = fakeFetch((url) => (url.endsWith('/antenna') ? gate.wait() : reply(url)));
    const project = await createProject({ title: 'а', sources: [repo, other] });
    const running = refresh('auto');
    await gate.asked;
    await remove(project.id);
    gate.release(githubRepo());
    await running;
    expect(asked.filter(({ url }) => url.includes('tracker'))).toEqual([]);
    expect(await states()).toEqual({});
    expect(await repos.metricSnapshots.list()).toEqual([]);
  });

  it('проект, возвращённый после ответа, получает цифры дня без нового запроса', async () => {
    const gate = held();
    const { asked } = fakeFetch((url) => (url.endsWith('/antenna') ? gate.wait() : reply(url)));
    const project = await createProject({ title: 'а', sources: [repo] });
    await createProject({ title: 'б', sources: [repo] });
    const running = refresh('auto');
    await gate.asked;
    const undo = await removeProject(project.id);
    gate.release(githubRepo());
    await running;
    await undo();
    const before = asked.length;
    await refresh('auto');
    expect(asked).toHaveLength(before);
    expect(await repos.metricSnapshots.list({ where: { field: 'projectId', equals: project.id } })).toHaveLength(3);
  });
});

describe('расписание', () => {
  it('само обновляет каждый час, а не через раз', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    // Ответ приходит через две секунды после запроса: раньше из-за этого каждое второе срабатывание пропадало.
    const rounds: number[] = [];
    fakeFetch((url) => {
      if (url.endsWith('/antenna')) rounds.push(Date.now());
      vi.advanceTimersByTime(2000);
      return reply(url);
    });
    await createProject({ title: 'Антенна', sources: [repo] });
    const started = Date.now();
    await start();
    // Часы переводятся ровно на следующее срабатывание, и оно успевает отработать в своё время.
    while (Date.now() < started + 4 * 3_600_000) {
      vi.advanceTimersToNextTimer();
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    const minutes = rounds.slice(1).map((at, index) => Math.round((at - (rounds[index] ?? 0)) / 60_000));
    expect(minutes.length).toBeGreaterThanOrEqual(3);
    expect(Math.min(...minutes)).toBeGreaterThanOrEqual(60);
    expect(Math.max(...minutes)).toBeLessThanOrEqual(65);
  });

  it('сеть вернулась или приложение снова открыли: обновляется без открытого раздела', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const net = fakeFetch(null);
    await createProject({ title: 'Антенна', sources: [repo] });
    await start();
    expect((await states())['github:sputnik-lab/antenna']?.error?.kind).toBe('offline');
    const failed = net.asked.length;
    for (let blink = 0; blink < 10; blink += 1) window.dispatchEvent(new Event('online'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(net.asked).toHaveLength(failed);
    net.answer(demoApi());
    vi.setSystemTime(Date.now() + 5_000);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(async () => expect((await states())['github:sputnik-lab/antenna']?.error).toBeNull());
    const before = net.asked.length;
    // Таймеры во сне не идут, часы идут.
    vi.setSystemTime(Date.now() + 3 * 3_600_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(net.asked).toHaveLength(before + 3));
  });

  it('без ключа лимита на всех не хватает, но очередь доходит до каждого', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let [left, reset] = [60, 0];
    fakeFetch((url) => {
      if (Date.now() >= reset) [left, reset] = [60, Date.now() + 3_600_000];
      if (left === 0) return githubLimit(reset);
      left--;
      const answer = url.includes('/releases') || url.includes('/commits') ? reply(url) : githubRepo();
      return { ...answer, headers: { 'x-ratelimit-remaining': String(left), 'x-ratelimit-reset': String(Math.ceil(reset / 1000)) } };
    });
    const sources = Array.from({ length: 25 }, (_, index) => ({ type: 'github', ref: `sputnik-lab/repo-${index}` }));
    await createProject({ title: 'Много', sources });
    const started = Date.now();
    for (let hour = 0; hour < 5; hour++) {
      vi.setSystemTime(started + hour * 65 * 60_000);
      await refresh('auto');
      if (hour === 1) expect(Object.values(await states()).filter(({ fetchedAt }) => fetchedAt === null)).toEqual([]);
    }
    const oldest = Math.min(...Object.values(await states()).map(({ fetchedAt }) => fetchedAt ?? 0));
    expect(Date.now() - oldest).toBeLessThan(3 * 3_600_000);
  });

  it('второй проект со свежим источником получает цифры дня сразу', async () => {
    const { asked } = fakeFetch(demoApi());
    await createProject({ title: 'а', sources: [repo] });
    await refresh('auto');
    const second = await createProject({ title: 'б', sources: [repo] });
    await refresh('auto');
    expect(asked).toHaveLength(3);
    expect(await repos.metricSnapshots.list({ where: { field: 'projectId', equals: second.id } })).toHaveLength(3);
  });
});

describe('ключ', () => {
  it('не принимает то, что нельзя передать заголовком, и не повторяет его в ошибке', async () => {
    for (const bad of ['', 'два слова 123', 'ключ-кириллицей', 'abc\ndefghijk']) {
      const problem = await saveKey(github, bad);
      expect(problem).toBeTruthy();
      if (bad) expect(problem).not.toContain(bad);
    }
  });

  it('недоступное хранилище: понятный отказ', async () => {
    const broken = { ...webPlatform.secrets, set: () => Promise.reject(new Error(`сбой ${key}`)) };
    setPlatformForTests({ ...webPlatform, secrets: broken });
    expect(await saveKey(github, key)).toMatch(/^Не удалось сохранить ключ: хранилище/);
    setPlatformForTests(webPlatform);
  });
});

describe('проекты', () => {
  const titles = async () => (await listProjects()).map(({ title }) => title);

  it('меняются местами, даже если место одинаковое', async () => {
    const a = await createProject({ title: 'а' });
    await createProject({ title: 'б' });
    const c = await createProject({ title: 'в' });
    await moveProject(c.id, -1);
    expect(await titles()).toEqual(['а', 'в', 'б']);
    await moveProject(a.id, 1);
    expect(await titles()).toEqual(['в', 'а', 'б']);
    for (const { id } of await listProjects()) await repos.projects.update(id, { order: 5 });
    const [first, second] = await titles();
    await moveProject((await listProjects())[0]?.id ?? '', 1);
    expect((await titles()).slice(0, 2)).toEqual([second, first]);
  });

  it('удаление уносит историю, отмена возвращает', async () => {
    fakeFetch(demoApi());
    const project = await createProject({ title: 'Антенна', sources: [repo] });
    await refresh('auto');
    const undo = await removeProject(project.id);
    expect(await listProjects()).toEqual([]);
    expect(await repos.metricSnapshots.list()).toEqual([]);
    await undo();
    expect(await listProjects()).toHaveLength(1);
    expect(await repos.metricSnapshots.list()).toHaveLength(3);
  });
});

describe('история', () => {
  const day = (offset: number, value: number) => ({ date: addDays('2026-12-24', offset), value });

  it('пропущенные дни разрывают линию', () => {
    const points = [day(-9, 5), day(-8, 6), day(-4, 9), day(0, 9)];
    expect(runsOf(points).map((run) => run.length)).toEqual([2, 1, 1]);
    expect(lastDays(points, '2026-12-24', 5)).toHaveLength(2);
    expect(changeOf(points)).toEqual({ by: 4, since: '2026-12-15' });
    expect(changeOf([day(0, 1)])).toBeNull();
  });

  it('деления ровные и охватывают данные', () => {
    expect(scaleOf([128, 141])).toEqual({ min: 125, max: 145, ticks: [125, 130, 135, 140, 145] });
    expect(scaleOf([7, 7])).toEqual({ min: 6, max: 8, ticks: [6, 7, 8] });
    expect(scaleOf([0, 0]).min).toBe(0);
    for (const values of [[0, 3], [999, 1001], [1_240_000, 1_310_000]]) {
      const { min, max, ticks } = scaleOf(values);
      expect(min).toBeLessThanOrEqual(Math.min(...values));
      expect(max).toBeGreaterThanOrEqual(Math.max(...values));
      expect(ticks.length).toBeLessThanOrEqual(6);
      expect(ticks.every(Number.isInteger)).toBe(true);
    }
  });

  it('свежий снимок с другого устройства важнее старого кеша, скрытое важнее старого снимка', () => {
    const state: SourceState = {
      name: 'x', url: 'https://github.com/a/b', values: { stars: 10 }, hidden: ['subscribers'], items: [], fetchedAt: 1, attemptAt: 1, error: null,
    };
    expect(currentOf(state, '2026-12-20', [day(0, 12)], 'stars')).toEqual({ kind: 'value', value: 12, date: '2026-12-24' });
    expect(currentOf(state, '2026-12-24', [day(0, 12)], 'stars')).toEqual({ kind: 'value', value: 10, date: null });
    expect(currentOf(state, '2026-12-24', [day(-3, 500)], 'subscribers')).toEqual({ kind: 'hidden' });
    expect(currentOf(undefined, null, [], 'stars')).toEqual({ kind: 'none' });
  });
});
