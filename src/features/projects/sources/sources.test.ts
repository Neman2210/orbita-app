import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  channelId, demoApi, githubBadKey, githubEmptyCommits, githubLimit, githubMissing, githubRepo, githubSecondaryLimit,
  youtubeBadKey, youtubeChannel, youtubeDisabled, youtubeForbiddenChannel, youtubeHidden, youtubeNothing, youtubeQuota,
  youtubeTooFast, type DemoApi,
} from '../testing/answers';
import { fakeFetch } from '../testing/fetch';
import { github } from './github';
import { parseSource } from './index';
import { youtube } from './youtube';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const repo = 'sputnik-lab/antenna';
const key = 'demo-key-000000';
const main = 'api.github.com/repos/sputnik-lab/antenna';
const loadGithub = (api: DemoApi | null, secret: string | null = null) => {
  const net = fakeFetch(api);
  return github.load(repo, secret, new AbortController().signal).then((result) => ({ result, ...net }));
};
const loadYoutube = (api: DemoApi | null, ref = '@orbital-demo') => {
  const net = fakeFetch(api);
  return youtube.load(ref, key, new AbortController().signal).then((result) => ({ result, ...net }));
};

describe('адрес источника', () => {
  it.each([
    ['Sputnik-Lab/Antenna', { type: 'github', ref: repo }],
    [' https://github.com/Sputnik-Lab/Antenna/tree/main/src?tab=readme#top ', { type: 'github', ref: repo }],
    ['github.com/Sputnik-Lab/Antenna.git', { type: 'github', ref: repo }],
    ['git@github.com:Sputnik-Lab/Antenna.git', { type: 'github', ref: repo }],
    ['@Orbital-Demo', { type: 'youtube', ref: '@orbital-demo' }],
    ['https://www.youtube.com/@Orbital-Demo/videos', { type: 'youtube', ref: '@orbital-demo' }],
    ['https://youtube.com/%40%D0%BE%D1%80%D0%B1%D0%B8%D1%82%D0%B0', { type: 'youtube', ref: '@орбита' }],
    [`https://m.youtube.com/channel/${channelId}?view=0`, { type: 'youtube', ref: channelId }],
    [channelId, { type: 'youtube', ref: channelId }],
    ['youtube.com/user/OrbitalDemo', { type: 'youtube', ref: 'user/orbitaldemo' }],
  ])('%s', (input, expected) => expect(parseSource(input)).toEqual(expected));

  it.each([
    'https://github.com/sputnik-lab', 'https://github.com/settings/tokens', 'github.com/orgs/sputnik-lab', '@sputnik/antenna', 'https://example.com/a/b', 'a/b/c', 'a/..', 'просто текст', '100%',
    'https://www.youtube.com/watch?v=demoVid0001', 'https://youtu.be/demoVid0001', 'https://www.youtube.com/c/OldName',
  ])('не подходит: %s', (input) => expect(typeof parseSource(input)).toBe('string'));
});

describe('GitHub', () => {
  it('читает цифры, последний выпуск без черновиков и последний коммит', async () => {
    const { result, asked } = await loadGithub(demoApi());
    expect(result).toEqual({
      ok: true,
      missed: [],
      pausedUntil: null,
      data: {
        name: 'Sputnik-Lab/Antenna',
        url: 'https://github.com/Sputnik-Lab/Antenna',
        values: { stars: 128, forks: 14, openIssues: 6 },
        hidden: [],
        items: [
          { kind: 'release', title: 'Антенна v1.4.0', url: 'https://github.com/Sputnik-Lab/Antenna/releases/tag/v1.4.0', at: '2026-12-10T08:15:00Z' },
          { kind: 'commit', title: 'Точнее наводим антенну', url: expect.stringContaining('/commit/a1b2') as string, at: '2026-12-22T09:25:00Z' },
        ],
      },
    });
    expect(asked).toHaveLength(3);
    expect(asked.every(({ headers }) => !('authorization' in headers))).toBe(true);
  });

  it('ключ только в заголовке', async () => {
    const { asked } = await loadGithub(demoApi(), key);
    expect(asked.map(({ headers }) => headers.authorization)).toEqual(Array(3).fill(`Bearer ${key}`));
    expect(asked.some(({ url }) => url.includes(key))).toBe(false);
  });

  it('пустой репозиторий без выпусков это не ошибка', async () => {
    const { result } = await loadGithub({ '/releases': { body: [] }, '/commits': githubEmptyCommits, [main]: githubRepo(0) });
    expect(result).toMatchObject({ ok: true, missed: [], data: { values: { stars: 0 }, items: [] } });
  });

  it('сбой второстепенного запроса не прячет цифры', async () => {
    const { result } = await loadGithub({ '/releases': { status: 500, body: '' }, '/commits': { status: 502, body: '' }, [main]: githubRepo() });
    expect(result).toMatchObject({ ok: true, missed: ['release', 'commit'], data: { values: { stars: 128 } } });
  });

  it('лимит: время из заголовков, код 403 и 429', async () => {
    const reset = Date.now() + 20 * 60_000;
    const { result } = await loadGithub({ [main]: githubLimit(reset) });
    expect(result).toMatchObject({ ok: false, error: { kind: 'limit' } });
    expect(Math.abs((result.ok ? 0 : (result.error.retryAt ?? 0)) - reset)).toBeLessThan(2000);

    const second = await loadGithub({ [main]: githubSecondaryLimit });
    const wait = (second.result.ok ? 0 : (second.result.error.retryAt ?? 0)) - Date.now();
    expect(wait).toBeGreaterThan(115_000);
    expect(wait).toBeLessThanOrEqual(120_000);
  });

  it('последний разрешённый запрос: цифры есть, дальше пауза', async () => {
    const last = githubRepo();
    const { result, asked } = await loadGithub({ ...demoApi(), [main]: { ...last, headers: { ...last.headers, 'x-ratelimit-remaining': '0' } } });
    expect(result).toMatchObject({ ok: true, missed: ['release', 'commit'] });
    expect(result.ok && result.pausedUntil).toBeGreaterThan(Date.now());
    expect(asked).toHaveLength(1);
  });

  it.each([
    ['неверный ключ', { [main]: githubBadKey }, 'key'],
    ['не найдено', { [main]: githubMissing }, 'missing'],
    ['нет доступа', { [main]: { status: 403, body: { message: 'Forbidden' } } }, 'missing'],
    ['сбой сервера', { [main]: { status: 503, body: '<html>' } }, 'failed'],
    ['незнакомый формат', { [main]: { body: { full_name: 'a/b' } } }, 'failed'],
    ['нет сети', null, 'offline'],
  ])('%s', async (_name, api, kind) => {
    expect((await loadGithub(api)).result).toEqual({ ok: false, error: { kind, retryAt: null } });
  });
});

it('ответ с чужого адреса после перенаправления не принимается', async () => {
  vi.stubGlobal('fetch', () => {
    const response = new Response(JSON.stringify(githubRepo().body));
    Object.defineProperty(response, 'url', { value: 'https://example.com/repos/sputnik-lab/antenna' });
    return Promise.resolve(response);
  });
  const result = await github.load(repo, key, new AbortController().signal);
  expect(result).toMatchObject({ ok: false, error: { kind: 'offline' } });
});

describe('YouTube', () => {
  it('читает цифры строками и видео от новых к старым, закрытые пропускает', async () => {
    const { result, asked } = await loadYoutube(demoApi());
    expect(result).toMatchObject({
      ok: true,
      missed: [],
      data: {
        name: 'Орбитальная мастерская',
        url: `https://www.youtube.com/channel/${channelId}`,
        values: { subscribers: 1240, views: 48210, videos: 37 },
        items: [
          { title: 'Как ловить сигнал дома', url: 'https://www.youtube.com/watch?v=demoVid0003' },
          { title: 'Собираем спутник из картона' },
        ],
      },
    });
    expect(new URL(asked[0]?.url ?? '').searchParams.get('forHandle')).toBe('@orbital-demo');
    expect(asked.every(({ url, headers }) => headers['x-goog-api-key'] === key && !url.includes(key))).toBe(true);
  });

  it('канал по id и по старому имени', async () => {
    expect((await loadYoutube(demoApi(), channelId)).asked[0]?.url).toContain(`id=${channelId}`);
    expect((await loadYoutube(demoApi(), 'user/orbitaldemo')).asked[0]?.url).toContain('forUsername=orbitaldemo');
  });

  it('скрытое число подписчиков не ноль', async () => {
    const { result } = await loadYoutube({ ...demoApi(), '/youtube/v3/channels': youtubeHidden });
    expect(result).toMatchObject({ ok: true, data: { hidden: ['subscribers'] } });
    expect(result.ok && 'subscribers' in result.data.values).toBe(false);
  });

  it('у канала без видео список не запрашивается', async () => {
    const { result, asked } = await loadYoutube({ '/youtube/v3/channels': youtubeChannel({ videoCount: '0' }) });
    expect(result).toMatchObject({ ok: true, missed: [], data: { items: [] } });
    expect(asked).toHaveLength(1);
  });

  it('квота ждёт полуночи по тихоокеанскому времени', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T06:30:00Z') });
    const { result } = await loadYoutube({ '/channels': youtubeQuota });
    // 22:30 в Калифорнии: до полуночи полтора часа.
    expect(result).toEqual({ ok: false, error: { kind: 'limit', retryAt: Date.parse('2026-12-24T08:00:00Z') } });
  });

  it.each([
    ['частые запросы', { '/channels': youtubeTooFast }, 'limit'],
    ['неверный ключ', { '/channels': youtubeBadKey }, 'key'],
    ['API не включён', { '/channels': youtubeDisabled }, 'key'],
    ['канала нет', { '/channels': youtubeNothing }, 'missing'],
    ['канал закрыт', { '/channels': youtubeForbiddenChannel }, 'missing'],
    ['сбой', { '/channels': { status: 500, body: '' } }, 'failed'],
    ['нет сети', null, 'offline'],
  ])('%s', async (_name, api, kind) => {
    expect((await loadYoutube(api)).result).toMatchObject({ ok: false, error: { kind } });
  });

  it('ключ не уходит по перенаправлению', async () => {
    const { asked } = await loadYoutube(demoApi());
    expect(asked.map(({ redirect }) => redirect)).toEqual(['error', 'error']);
  });

  it('без ключа запроса нет', async () => {
    const { asked } = fakeFetch(demoApi());
    expect(await youtube.load('@orbital-demo', null, new AbortController().signal)).toMatchObject({ ok: false, error: { kind: 'nokey' } });
    expect(asked).toEqual([]);
  });
});
