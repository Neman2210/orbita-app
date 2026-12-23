// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { Failure, HttpRequest, HttpResponse } from '@/platform';
import { collect, systemClock, type Clock, type SourceStatus } from './collect';
import { defaultConfig } from './config';

const start = Date.UTC(2026, 11, 23, 7);

/** Время идёт только в паузах, ждать по-настоящему не нужно. */
function fakeClock(): Clock & { slept: number[] } {
  let now = start;
  const slept: number[] = [];
  return {
    slept,
    now: () => now,
    sleep: (ms) => {
      if (ms) slept.push(ms);
      now += ms;
      return new Promise((resolve) => setImmediate(resolve));
    },
  };
}

const page = (body: string, status = 200): HttpResponse => ({ ok: true, status, finalUrl: '', contentType: '', body });
const fail = (reason: Failure['reason']): Failure => ({ ok: false, reason, message: `сбой ${reason}` });
const round = (name: string) =>
  page(JSON.stringify({ result: [{ name, phase: 'BEFORE', startTimeSeconds: start / 1000 + 86_400, durationSeconds: 60 }] }));
const feedPage = (title: string) =>
  page(`<rss><channel><item><title>${title}</title><link>https://f.example/${encodeURIComponent(title)}</link></item></channel></rss>`);

const run = (
  http: (request: HttpRequest) => HttpResponse | Failure | Promise<HttpResponse | Failure>,
  options: Partial<Parameters<typeof collect>[0]> = {},
) => {
  const clock = fakeClock();
  const mock = vi.fn((request: HttpRequest) => Promise.resolve(http(request)));
  return { clock, http: mock, result: collect({ http: mock, clock, config: defaultConfig, ...options }) };
};

describe('collect', () => {
  it('работает без DOMParser и window', async () => {
    expect(typeof DOMParser).toBe('undefined');
    const { result } = run(() => round('Round 1'), { only: ['codeforces'] });
    expect(await result).toMatchObject({
      today: '2026-12-23',
      cancelled: false,
      events: [{ title: 'Round 1', priority: 1, isNew: false, key: 'round1' }],
      status: [{ name: 'codeforces', state: 'done', pages: 1, found: 1, open: 1, error: '' }],
      bySource: { codeforces: { state: 'done', events: [{ title: 'Round 1' }] } },
    });
  });

  it('пустой каталог это «найдено 0», а незнакомая страница это сбой', async () => {
    const catalog = (body: string) => run(() => page(body), { only: ['mlh', 'drivendata'] }).result;
    const states = async (body: string) => (await catalog(body)).status.map(({ state, found }) => `${state} ${found}`);
    const empty = '<div data-testid="event-listing-results"></div><div class="row competition-list" id="active"></div>';
    expect(await states(empty)).toEqual(['done 0', 'done 0']);
    expect(await states('<h1>Подтвердите, что вы не робот</h1>')).toEqual(['failed 0', 'failed 0']);
  });

  it('упавшие источники видны в статусе и не мешают остальным', async () => {
    const { result } = run(({ url }) => (url.includes('codeforces') ? round('Round 1') : fail('denied')));
    const { bySource, events, status } = await result;
    expect(bySource.devpost).toEqual({ state: 'failed', events: null });
    expect(events).toHaveLength(1);
    expect(status).toHaveLength(14);
    expect(status.filter(({ state }) => state === 'failed')).toHaveLength(13);
    expect(status.find(({ name }) => name === 'devpost')?.error).toBe('сбой denied');
  });

  it('повторяет один раз при 5xx и сбое сети, но не при 404', async () => {
    let calls = 0;
    const flaky = run(() => (calls++ ? round('Round 1') : page('', 503)), { only: ['codeforces'] });
    expect((await flaky.result).status[0]?.state).toBe('done');
    expect(flaky.clock.slept).toEqual([1000]);

    const down = run(() => fail('timeout'), { only: ['codeforces'] });
    expect((await down.result).status[0]).toMatchObject({ state: 'failed', error: 'сбой timeout' });
    expect(down.http).toHaveBeenCalledTimes(2);

    const missing = run(() => page('', 404), { only: ['codeforces'] });
    expect((await missing.result).status[0]?.error).toBe('сайт ответил кодом 404');
    expect(missing.http).toHaveBeenCalledTimes(1);
  });

  it('частично ответивший источник отдаёт найденное', async () => {
    const config = {
      ...defaultConfig,
      feeds: [
        { name: 'Живая', url: 'https://a.example/feed', pages: 3, notes: [] },
        { name: 'Мёртвая', url: 'https://b.example/feed', pages: 1, notes: [] },
      ],
    };
    const { result } = run(
      ({ url }) => (url === 'https://a.example/feed' ? feedPage('Конкурс эссе') : url.includes('b.') ? page('<!DOCTYPE html>') : page('', 404)),
      { only: ['feeds'], config },
    );
    const { events, status } = await result;
    expect(events.map(({ title }) => title)).toEqual(['Конкурс эссе']);
    expect(status[0]).toMatchObject({ state: 'partial', found: 1 });
    expect(status[0]?.error).toContain('Живая, страница 2: сайт ответил кодом 404');
    expect(status[0]?.error).toContain('Мёртвая: лента с DOCTYPE отклонена');
  });

  it('страница с кодом 200 без знакомого содержимого это ошибка', async () => {
    const { result } = run(() => page('<!DOCTYPE html><title>Checking your browser...</title>'));
    const { events, status } = await result;
    expect(events).toEqual([]);
    expect(status.map(({ name, state }) => [name, state])).toEqual(status.map(({ name }) => [name, 'failed']));
    expect(status.every(({ error }) => error)).toBe(true);
  });

  it('каталог Stavleak может кончиться раньше, это не ошибка', async () => {
    const card = '<a href="https://a.stavleak.example/ru"><h3 data-card-title="true">Hack</h3></a>';
    const menu = '<nav><a href="/ru/hackathons">Хакатоны</a></nav>';
    const { result } = run(({ url }) => page(url.includes('page=1') ? menu + card : menu), { only: ['stavleak'] });
    expect((await result).status[0]).toMatchObject({ state: 'done', found: 1, error: '' });
  });

  it('ошибка в onProgress не мешает поиску', async () => {
    const { result } = run(() => round('Round 1'), {
      only: ['codeforces'],
      onProgress: () => {
        throw new Error('ui');
      },
    });
    expect((await result).events).toHaveLength(1);
  });

  it('в ошибке поиска виден настоящий запрос', async () => {
    const { result } = run(() => fail('denied'), { only: ['search'] });
    const [status] = (await result).status;
    expect(status?.error).toContain('«хакатон Казахстан 2027 регистрация»: сбой denied');
  });

  it('поиск: не больше двух запросов сразу и пауза после каждого', async () => {
    let active = 0;
    let most = 0;
    const { clock, http, result } = run(
      async () => {
        most = Math.max(most, ++active);
        await new Promise((resolve) => setImmediate(resolve));
        active--;
        return page('<form id="challenge">капча</form>');
      },
      { only: ['search'] },
    );
    expect((await result).status[0]).toMatchObject({ state: 'failed', error: 'поисковик временно не отвечает' });
    expect(http).toHaveBeenCalledTimes(defaultConfig.searchQueries.length);
    expect(most).toBe(2);
    expect(clock.slept).toEqual(defaultConfig.searchQueries.map(() => 1000));
    const request = http.mock.calls[0]?.[0];
    expect(request).toMatchObject({ method: 'POST', url: 'https://html.duckduckgo.com/html/' });
    expect(new URLSearchParams(request?.body).get('q')).toBe('хакатон Казахстан 2027 регистрация');
  });

  it('Telegram идёт в историю не дальше настройки', async () => {
    let id = 100;
    const { http, result } = run(() => page(`<section class="tgme_channel_history"><div data-post="c/${(id -= 10)}"></div>`), {
      only: ['telegram'],
      config: { ...defaultConfig, telegramChannels: ['c'], telegramPages: 3 },
    });
    await result;
    expect(http.mock.calls.map(([{ url }]) => url)).toEqual(['https://t.me/s/c', 'https://t.me/s/c?before=90', 'https://t.me/s/c?before=80']);
  });

  it('отмена возвращает уже найденное, даже если сеть зависла', async () => {
    const controller = new AbortController();
    const seen: SourceStatus[] = [];
    const { http, result } = run(
      ({ url }) => (url.includes('codeforces') ? round('Round 1') : new Promise<never>(() => undefined)),
      {
        signal: controller.signal,
        onProgress: (status) => {
          seen.push(status);
          if (status.name === 'codeforces' && status.state === 'done') controller.abort();
        },
      },
    );
    const { bySource, cancelled, events, status } = await result;
    expect(cancelled).toBe(true);
    expect(bySource.codeforces?.events).toHaveLength(1);
    expect(bySource.search).toEqual({ state: 'cancelled', events: null });
    expect(events).toHaveLength(1);
    expect(status.filter(({ state }) => state === 'cancelled')).toHaveLength(13);
    expect(seen.filter(({ state }) => state === 'running').length).toBeGreaterThanOrEqual(14);
    const calls = http.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(http).toHaveBeenCalledTimes(calls);
  });

  it('отменённый до начала поиск не ходит в сеть', async () => {
    const { http, result } = run(() => round('x'), { signal: AbortSignal.abort() });
    expect((await result).cancelled).toBe(true);
    expect(http).not.toHaveBeenCalled();
  });

  it('отключённые источники не запрашиваются, «новое» считается по памяти', async () => {
    const { result } = run(() => round('Round 7'), {
      config: { ...defaultConfig, disabledSources: ['search', 'telegram'] },
      seen: { firstRun: '2026-12-01', seen: {} },
    });
    const { events, seen, status } = await result;
    expect(status.map(({ name }) => name)).not.toContain('search');
    expect(events[0]?.isNew).toBe(true);
    expect(seen.seen).toEqual({ round7: '2026-12-23' });
  });

  it('системные часы: отмена прерывает паузу', async () => {
    const controller = new AbortController();
    const pause = systemClock.sleep(60_000, controller.signal);
    controller.abort();
    await expect(pause).resolves.toBeUndefined();
  });
});
