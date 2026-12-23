import { describe, expect, it, vi } from 'vitest';
import type { CampusApi, FailReason } from '@/platform';
import { createCampusLoader, manualInterval, minInterval, startupSources, type RequestLog } from './loader';
import { campusSources } from './page';
import { checkSession } from './session';
import { demoGet, demoSite, expiredResponse, queueResponse, unauthorizedResponse } from './testing/site';

const start = Date.parse('2026-12-23T06:30:00Z');
const site = demoSite({ now: new Date(start) });
const failure = (reason: FailReason) => ({ ok: false, reason, message: 'Ошибка' }) as const;
const answer = (finalUrl: string, status = 200) => ({ ok: true, status, finalUrl, contentType: 'text/html', body: 'тело' }) as const;

function setup(get: CampusApi['get'] = demoGet(site), log?: RequestLog) {
  let time = start;
  const spy = vi.fn(get);
  const saved: RequestLog[] = [];
  const loader = createCampusLoader({ get: spy, log, now: () => time, onRequest: (next) => saved.push(next) });
  return { loader, saved, paths: () => spy.mock.calls.map(([path]) => path), wait: (ms: number) => (time += ms) };
}

describe('сессия', () => {
  const origin = 'https://campus.example.edu';
  it('определяется по статусу и конечному адресу', () => {
    expect(checkSession(answer(`${origin}/ru/assignments`))).toEqual({ state: 'valid', body: 'тело' });
    const cases: [Parameters<typeof checkSession>[0], string][] = [
      [unauthorizedResponse('/api/notifications'), 'expired'],
      [expiredResponse(), 'expired'],
      [answer(`${origin}/ru/login?next=/ru`), 'expired'],
      [answer(`${origin}/login`), 'expired'],
      [queueResponse('/ru'), 'queue'],
      [answer(`${origin}/__queue?next=/ru/login`, 503), 'queue'],
      [answer(`${origin}/ru`, 500), 'server-error'],
      [answer(`${origin}/ru`, 403), 'server-error'],
      [answer('https://campus.example.edu.evil.example/ru'), 'server-error'],
      [answer('http://['), 'server-error'],
      [answer(''), 'server-error'],
      [answer('/ru'), 'server-error'],
      [failure('offline'), 'offline'],
      [failure('timeout'), 'offline'],
      [failure('unsupported'), 'unavailable'],
      [failure('too-large'), 'server-error'],
    ];
    for (const [response, state] of cases) expect(checkSession(response), JSON.stringify(response)).toMatchObject({ state });
  });

  it('похожие адреса не считаются входом', () => {
    for (const path of ['/ru/login-help', '/ru/courses/login', '/ru/news?next=/login', '/ru/__queued'])
      expect(checkSession(answer(`${origin}${path}`)).state, path).toBe('valid');
  });
});

describe('план', () => {
  it('сразу: уведомления, задания, главная и устаревшее расписание', () => {
    expect(startupSources({}, start)).toEqual(['notifications', 'assignments', 'home', 'schedule']);
    expect(startupSources({ schedule: start - 3_600_000 }, start)).toEqual(['notifications', 'assignments', 'home']);
    expect(startupSources({ schedule: start - 7 * 3_600_000, home: start - 60_000 }, start)).toEqual(['notifications', 'assignments', 'schedule']);
  });

  it('загружает все источники, каждый одним запросом', async () => {
    const { loader, paths } = setup();
    const results = await loader.load(['notifications', 'assignments', 'home', 'schedule', 'grades', 'attendance', 'home']);
    expect(results.map(({ status }) => status)).toEqual(Array(6).fill('loaded'));
    expect(paths()).toEqual(Object.values(campusSources).map(({ path }) => path));
    for (const result of results) if (result.status === 'loaded') expect(Object.values(result.parts).every(({ ok }) => ok), result.source).toBe(true);
  });

  it('не чаще раза в десять минут, в том числе после перезапуска и при одновременных вызовах', async () => {
    const { loader, paths, saved, wait } = setup();
    const [first, second] = await Promise.all([loader.load(['home']), loader.load(['home'])]);
    expect([first[0]?.status, second[0]?.status]).toEqual(['loaded', 'throttled']);
    wait(minInterval - 1);
    expect(await loader.load(['home'])).toEqual([{ source: 'home', status: 'throttled', nextAt: start + minInterval }]);
    const restarted = setup(demoGet(site), saved.at(-1));
    expect((await restarted.loader.load(['home']))[0]?.status).toBe('throttled');
    wait(1);
    expect((await loader.load(['home']))[0]?.status).toBe('loaded');
    expect(paths()).toHaveLength(2);
  });

  it('кнопка обходит десять минут, но не чаще раза в минуту', async () => {
    const { loader, paths, wait } = setup();
    await loader.load(['home']);
    wait(manualInterval - 1);
    expect(await loader.load(['home'], { manual: true })).toEqual([{ source: 'home', status: 'throttled', nextAt: start + manualInterval }]);
    wait(1);
    expect((await loader.load(['home'], { manual: true }))[0]?.status).toBe('loaded');
    // Ручной запрос отодвигает и следующий автоматический.
    wait(minInterval - 1);
    expect((await loader.load(['home']))[0]?.status).toBe('throttled');
    expect(paths()).toHaveLength(2);
  });

  it('истёкшая сессия и очередь останавливают остальные запросы, вход снимает ожидание', async () => {
    for (const [response, status] of [[expiredResponse(), 'expired'], [queueResponse('/ru'), 'queue']] as const) {
      const { loader, paths } = setup(() => Promise.resolve(response));
      expect(await loader.load(['home', 'grades'])).toEqual([
        { source: 'home', status, httpStatus: 200 },
        { source: 'grades', status: 'skipped', because: status },
      ]);
      expect((await loader.load(['home']))[0]?.status).toBe('throttled');
      loader.resetAfterLogin();
      expect((await loader.load(['home']))[0]?.status).toBe(status);
      expect(paths()).toEqual(['/ru', '/ru']);
    }
  });

  it('ошибка одной страницы не мешает другим', async () => {
    const { loader } = setup((path) => (path === '/ru' ? Promise.reject(new Error('сбой')) : demoGet(site)(path)));
    expect((await loader.load(['home', 'grades'])).map(({ status }) => status)).toEqual(['server-error', 'loaded']);
  });

  it('без сети ждать не заставляет, после таймаута заставляет', async () => {
    const offline = setup(() => Promise.resolve(failure('offline')));
    await offline.loader.load(['home', 'grades']);
    expect(offline.saved.at(-1)).toEqual({});
    expect((await offline.loader.load(['home']))[0]?.status).toBe('offline');
    const slow = setup(() => Promise.resolve(failure('timeout')));
    await slow.loader.load(['home']);
    expect((await slow.loader.load(['home']))[0]?.status).toBe('throttled');
  });

  it('переведённые назад часы не запирают загрузку', async () => {
    const { loader } = setup(demoGet(site), { home: start + 86_400_000 });
    expect((await loader.load(['home']))[0]?.status).toBe('loaded');
  });

  it('вход во время запроса без сети снимает ожидание со всех адресов', async () => {
    let answerNow: (value: ReturnType<typeof failure>) => void = () => undefined;
    const { loader, saved } = setup(() => new Promise((resolve) => (answerNow = resolve)), { home: start - 1000, grades: start - minInterval });
    const loading = loader.load(['grades']);
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    loader.resetAfterLogin();
    answerNow(failure('offline'));
    await loading;
    expect(saved.at(-1)).toEqual({});
  });

  it('без сети возвращается прежняя отметка', async () => {
    const { loader, saved } = setup(() => Promise.resolve(failure('offline')), { home: start - minInterval, grades: 5 });
    await loader.load(['home']);
    expect(saved.at(-1)).toEqual({ home: start - minInterval, grades: 5 });
  });

  it('ошибка сохранения отметки не мешает загрузке', async () => {
    const thrown = () => {
      throw new Error('нет места');
    };
    for (const onRequest of [thrown, () => Promise.reject(new Error('нет места')) as never]) {
      const loader = createCampusLoader({ get: demoGet(site), now: () => start, onRequest });
      expect((await loader.load(['home']))[0]?.status).toBe('loaded');
      expect((await loader.load(['home']))[0]?.status).toBe('throttled');
      expect(() => loader.resetAfterLogin()).not.toThrow();
    }
  });

  it('незавершённый запрос не запирает очередь, а исключение вместо ответа это ошибка сайта', async () => {
    let calls = 0;
    const get: CampusApi['get'] = (path) => {
      calls += 1;
      if (calls === 1) return new Promise(() => undefined);
      if (calls === 2) throw new Error('сбой');
      return demoGet(site)(path);
    };
    const loader = createCampusLoader({ get, now: () => start, timeoutMs: 20 });
    expect(await loader.load(['home', 'grades'])).toEqual([
      { source: 'home', status: 'offline', httpStatus: null },
      { source: 'grades', status: 'skipped', because: 'offline' },
    ]);
    expect((await loader.load(['grades', 'attendance'])).map(({ status }) => status)).toEqual(['server-error', 'loaded']);
  });

  it('после 429 и 503 остальные страницы не запрашиваются, после 500 запрашиваются', async () => {
    for (const [code, requests] of [[429, 1], [503, 1], [500, 2]] as const) {
      const { loader, paths } = setup((path) => Promise.resolve(answer(`https://campus.example.edu${path}`, code)));
      const [first, second] = await loader.load(['home', 'grades']);
      expect(first).toEqual({ source: 'home', status: 'server-error', httpStatus: code });
      expect(second?.status).toBe(code === 500 ? 'server-error' : 'skipped');
      expect(paths(), String(code)).toHaveLength(requests);
    }
  });
});
