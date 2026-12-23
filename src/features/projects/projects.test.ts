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
import { demoApi, githubLimit, githubRepo, youtubeBadKey } from './testing/answers';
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
